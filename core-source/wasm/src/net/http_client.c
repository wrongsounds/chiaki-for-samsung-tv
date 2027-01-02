// See http_client.h. Shares the exact TCP+TLS setup pattern as ws_client.c's
// ws_connect() (same mbedTLS version, same "no cert verification unless a
// ca_file is given" spike posture) so it builds/runs the same way on every
// target that file already runs on.

#include "http_client.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <ctype.h>
#include <errno.h>
#include <fcntl.h>
#include <unistd.h>
#include <sys/socket.h>
#include <sys/select.h>
#include <sys/time.h>
#include <netdb.h>
#include <time.h>
#include <pthread.h>

#include <mbedtls/net_sockets.h>
#include <mbedtls/ssl.h>
#include <mbedtls/entropy.h>
#include <mbedtls/ctr_drbg.h>
#include <mbedtls/x509_crt.h>

// DIAGNOSTIC: see http_client.h. Remove once the reqId:2 hang is diagnosed.
static http_debug_hook_fn g_debug_hook = NULL;
void http_set_debug_hook(http_debug_hook_fn fn) { g_debug_hook = fn; }
static void dbg_stage(int req_id, const char *stage)
{
	if(g_debug_hook && req_id)
		g_debug_hook(req_id, stage);
}

const char *http_strerror(http_status s)
{
	switch(s)
	{
		case HTTP_OK: return "ok";
		case HTTP_ERR_ARG: return "bad argument";
		case HTTP_ERR_TCP: return "tcp connect failed";
		case HTTP_ERR_TLS: return "tls handshake failed";
		case HTTP_ERR_IO: return "i/o error";
		case HTTP_ERR_MEM: return "out of memory";
		case HTTP_ERR_PROTO: return "malformed response";
	}
	return "unknown";
}

void http_response_free(http_response *out)
{
	if(!out)
		return;
	free(out->body);
	out->body = NULL;
	out->body_len = 0;
}

// Growable buffer, used both for the outgoing request and the incoming
// response (two separate instances).
typedef struct {
	uint8_t *data;
	size_t len;
	size_t cap;
} buf_t;

static int buf_reserve(buf_t *b, size_t extra)
{
	if(b->len + extra <= b->cap)
		return 0;
	size_t ncap = b->cap ? b->cap * 2 : 1024;
	while(ncap < b->len + extra)
		ncap *= 2;
	uint8_t *nd = realloc(b->data, ncap);
	if(!nd)
		return -1;
	b->data = nd;
	b->cap = ncap;
	return 0;
}

static int buf_append(buf_t *b, const void *p, size_t n)
{
	if(n == 0)
		return 0;
	if(buf_reserve(b, n) != 0)
		return -1;
	memcpy(b->data + b->len, p, n);
	b->len += n;
	return 0;
}

static int buf_append_str(buf_t *b, const char *s)
{
	return buf_append(b, s, strlen(s));
}

// Portable substring search: avoids relying on memmem, which not every libc
// this module is built against provides.
static uint8_t *find_bytes(uint8_t *haystack, size_t hlen, const uint8_t *needle, size_t nlen)
{
	if(nlen == 0 || hlen < nlen)
		return NULL;
	for(size_t i = 0; i + nlen <= hlen; i++)
		if(memcmp(haystack + i, needle, nlen) == 0)
			return haystack + i;
	return NULL;
}

// Overall wall-clock deadlines, independent of the per-socket SO_RCVTIMEO:
// mbedtls's net layer turns a recv() timeout into MBEDTLS_ERR_SSL_WANT_READ
// (its normal "try again" signal), so without this every loop below would
// just busy-retry forever past that socket timeout instead of ever giving up.
static int deadline_passed(time_t deadline)
{
	return time(NULL) >= deadline;
}

static http_status tls_write_all(mbedtls_ssl_context *ssl, const uint8_t *buf, size_t len, time_t deadline)
{
	size_t off = 0;
	while(off < len)
	{
		int r = mbedtls_ssl_write(ssl, buf + off, len - off);
		if(r == MBEDTLS_ERR_SSL_WANT_READ || r == MBEDTLS_ERR_SSL_WANT_WRITE)
		{
			if(deadline_passed(deadline))
				return HTTP_ERR_IO;
			continue;
		}
		if(r < 0)
			return HTTP_ERR_IO;
		off += (size_t)r;
	}
	return HTTP_OK;
}

// Reads the response incrementally and stops as soon as the message is known
// to be complete (per Content-Length, or the chunked terminator), rather than
// waiting for the peer to close the connection: some of Sony's hosts keep
// the TLS connection open even after a "Connection: close" request, which
// made an earlier read-to-EOF version of this hang forever once the full
// (already-usable) response had already arrived.
static const char *find_header(const char *headers, size_t headers_len, const char *name);
static size_t parse_size_field(const char *v, const char *limit, int base);

static http_status tls_read_response(mbedtls_ssl_context *ssl, buf_t *resp, time_t deadline)
{
	uint8_t tmp[2048];
	uint8_t *hdr_end = NULL;
	size_t target_total = 0;    // 0 = not known yet
	int chunked = -1;           // -1 = not known yet, 0 = no, 1 = yes

	for(;;)
	{
		if(!hdr_end)
		{
			hdr_end = find_bytes(resp->data, resp->len, (const uint8_t *)"\r\n\r\n", 4);
			if(hdr_end)
			{
				size_t headers_len = (size_t)(hdr_end - resp->data);
				size_t body_off = headers_len + 4;
				const char *te = find_header((const char *)resp->data, headers_len, "Transfer-Encoding");
				chunked = (te && strncasecmp(te, "chunked", 7) == 0) ? 1 : 0;
				if(!chunked)
				{
					const char *cl = find_header((const char *)resp->data, headers_len, "Content-Length");
					if(cl)
					{
						size_t want = parse_size_field(cl, (const char *)resp->data + resp->len, 10);
						target_total = body_off + want;
					}
					else
					{
						target_total = 0; // unknown length: fall back to reading until close
					}
				}
			}
		}
		else if(chunked == 1)
		{
			// Cheap check: a full chunked body ends with a zero-size chunk,
			// i.e. "\r\n0\r\n\r\n" somewhere after the header terminator.
			if(find_bytes(hdr_end, resp->len - (size_t)(hdr_end - resp->data),
				(const uint8_t *)"0\r\n\r\n", 5))
				return HTTP_OK;
		}
		else if(target_total && resp->len >= target_total)
		{
			return HTTP_OK;
		}

		int r = mbedtls_ssl_read(ssl, tmp, sizeof(tmp));
		if(r == MBEDTLS_ERR_SSL_WANT_READ || r == MBEDTLS_ERR_SSL_WANT_WRITE)
		{
			if(deadline_passed(deadline))
				return resp->len ? HTTP_OK : HTTP_ERR_IO;
			continue;
		}
		if(r == 0 || r == MBEDTLS_ERR_SSL_PEER_CLOSE_NOTIFY)
			return HTTP_OK; // peer closed: whatever we have is the whole response
		if(r < 0)
			return resp->len ? HTTP_OK : HTTP_ERR_IO;
		if(buf_append(resp, tmp, (size_t)r) != 0)
			return HTTP_ERR_MEM;
	}
}

static const char *find_header(const char *headers, size_t headers_len, const char *name)
{
	size_t nlen = strlen(name);
	const char *p = headers;
	const char *end = headers + headers_len;
	while(p < end)
	{
		const char *line_end = memchr(p, '\n', (size_t)(end - p));
		if(!line_end)
			line_end = end;
		if((size_t)(line_end - p) > nlen && strncasecmp(p, name, nlen) == 0 && p[nlen] == ':')
		{
			const char *v = p + nlen + 1;
			while(v < line_end && (*v == ' ' || *v == '\t'))
				v++;
			return v; // caller reads up to \r or \n
		}
		p = line_end + 1;
	}
	return NULL;
}

static size_t parse_size_field(const char *v, const char *limit, int base)
{
	char tmp[32];
	size_t n = 0;
	while(v + n < limit && n < sizeof(tmp) - 1 && v[n] != '\r' && v[n] != '\n' && v[n] != ';')
		n++;
	memcpy(tmp, v, n);
	tmp[n] = 0;
	return (size_t)strtoul(tmp, NULL, base);
}

// Decodes an HTTP/1.1 chunked body in place, starting right after the chunk
// stream begins (i.e. at the first chunk-size line). Returns the decoded
// length, or (size_t)-1 on a malformed stream.
static size_t dechunk(uint8_t *data, size_t len)
{
	size_t in = 0, out = 0;
	while(in < len)
	{
		size_t chunk_len = parse_size_field((const char *)data + in, (const char *)data + len, 16);
		const uint8_t *nl = memchr(data + in, '\n', len - in);
		if(!nl)
			return (size_t)-1;
		in = (size_t)(nl - data) + 1;
		if(chunk_len == 0)
			break; // final chunk
		if(in + chunk_len > len)
			return (size_t)-1;
		memmove(data + out, data + in, chunk_len);
		out += chunk_len;
		in += chunk_len;
		if(in < len && data[in] == '\r') in++;
		if(in < len && data[in] == '\n') in++;
	}
	return out;
}

// Plain mbedtls_net_connect() blocks forever on a dropped/black-holed SYN,
// with no way to bound it -- which is exactly what made an earlier version
// of this hang indefinitely against one of Sony's hosts (the official
// client sets an explicit 10s CURLOPT_TIMEOUT around this exact call, which
// is a hint it can be slow). Do our own non-blocking connect + select() with
// a timeout, then hand the now-connected fd to mbedtls as usual.
#define HTTP_CONNECT_TIMEOUT_MS 8000
#define HTTP_IO_TIMEOUT_MS 8000

// Bounds every later blocking recv()/send() on this fd (TLS handshake and
// body reads included), so a peer that accepts the connection but then goes
// silent can't hang this thread forever either.
static void set_socket_io_timeout(int fd)
{
	struct timeval tv;
	tv.tv_sec = HTTP_IO_TIMEOUT_MS / 1000;
	tv.tv_usec = (HTTP_IO_TIMEOUT_MS % 1000) * 1000;
	setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
	setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));
}

// getaddrinfo() itself has no timeout knob, and on this target it is backed
// by the Tizen Sockets Extension's own (JS-bridged) resolver rather than a
// plain libc one -- which can behave very differently per hostname. Bound it
// with a watchdog thread rather than trust it to ever return. If it times
// out, the lookup thread is abandoned (heap ctx frees itself when/if it
// eventually finishes) rather than relied on to unblock us.
typedef struct {
	char host[256];
	char port[16];
	struct addrinfo *result;
	int rc;
	int done;
	int abandoned;
	int debug_req_id; // DIAGNOSTIC: remove once the reqId:2 hang is diagnosed.
	pthread_mutex_t mutex;
	pthread_cond_t cond;
} dns_lookup_ctx;

static void *dns_lookup_thread(void *arg)
{
	dns_lookup_ctx *ctx = (dns_lookup_ctx *)arg;
	dbg_stage(ctx->debug_req_id, "dnsThreadStarted");
	struct addrinfo hints;
	struct addrinfo *res = NULL;
	memset(&hints, 0, sizeof(hints));
	hints.ai_family = AF_UNSPEC;
	hints.ai_socktype = SOCK_STREAM;
	int rc = getaddrinfo(ctx->host, ctx->port, &hints, &res);
	dbg_stage(ctx->debug_req_id, "dnsThreadGetaddrinfoReturned");

	pthread_mutex_lock(&ctx->mutex);
	if(ctx->abandoned)
	{
		pthread_mutex_unlock(&ctx->mutex);
		if(res)
			freeaddrinfo(res);
		pthread_mutex_destroy(&ctx->mutex);
		pthread_cond_destroy(&ctx->cond);
		free(ctx);
		return NULL;
	}
	ctx->rc = rc;
	ctx->result = res;
	ctx->done = 1;
	pthread_cond_signal(&ctx->cond);
	pthread_mutex_unlock(&ctx->mutex);
	return NULL;
}

#define DNS_TIMEOUT_MS 5000
static int getaddrinfo_with_timeout(const char *host, const char *port, struct addrinfo **out, int debug_req_id)
{
	dns_lookup_ctx *ctx = calloc(1, sizeof(*ctx));
	if(!ctx)
		return -1;
	snprintf(ctx->host, sizeof(ctx->host), "%s", host);
	snprintf(ctx->port, sizeof(ctx->port), "%s", port);
	ctx->debug_req_id = debug_req_id;
	pthread_mutex_init(&ctx->mutex, NULL);
	pthread_cond_init(&ctx->cond, NULL);

	dbg_stage(debug_req_id, "dnsPthreadCreate");
	pthread_t th;
	if(pthread_create(&th, NULL, dns_lookup_thread, ctx) != 0)
	{
		dbg_stage(debug_req_id, "dnsPthreadCreateFailed");
		pthread_mutex_destroy(&ctx->mutex);
		pthread_cond_destroy(&ctx->cond);
		free(ctx);
		return -1;
	}
	pthread_detach(th);

	struct timespec ts;
	clock_gettime(CLOCK_REALTIME, &ts);
	ts.tv_sec += DNS_TIMEOUT_MS / 1000;
	ts.tv_nsec += (long)(DNS_TIMEOUT_MS % 1000) * 1000000L;
	if(ts.tv_nsec >= 1000000000L) { ts.tv_sec++; ts.tv_nsec -= 1000000000L; }

	pthread_mutex_lock(&ctx->mutex);
	int rc = -1;
	struct addrinfo *res = NULL;
	while(!ctx->done)
	{
		int r = pthread_cond_timedwait(&ctx->cond, &ctx->mutex, &ts);
		if(r == ETIMEDOUT)
			break;
	}
	if(ctx->done)
	{
		rc = ctx->rc;
		res = ctx->result;
		pthread_mutex_unlock(&ctx->mutex);
		pthread_mutex_destroy(&ctx->mutex);
		pthread_cond_destroy(&ctx->cond);
		free(ctx);
	}
	else
	{
		ctx->abandoned = 1; // dns_lookup_thread frees ctx itself when it eventually wakes up
		pthread_mutex_unlock(&ctx->mutex);
	}
	*out = res;
	return rc;
}

// NOTE: this cannot use fcntl(F_SETFL, O_NONBLOCK) to arm a select()-based
// connect timeout -- Tizen's Emscripten socket shim hard-aborts the whole
// runtime on F_SETFL for a socket fd (library_syscall.js: "Calling fcntl
// with F_SETFL command on socket is not supported"), it doesn't just fail
// the call. Instead, request non-blocking mode as a socket() creation flag
// (SOCK_NONBLOCK bit in the type argument) -- the same shim handles that
// one natively (see SOCKFS.createSocket's SOCK_NONBLOCK handling) without
// ever touching fcntl, so connect() can return EINPROGRESS and select()
// can wait for writability/the deadline, same as a normal POSIX target.
static http_status tcp_connect_timeout(const char *host, const char *port, mbedtls_net_context *net, int debug_req_id)
{
	struct addrinfo *res = NULL, *rp;
	dbg_stage(debug_req_id, "dnsResolving");
	if(getaddrinfo_with_timeout(host, port, &res, debug_req_id) != 0 || !res)
	{
		dbg_stage(debug_req_id, "dnsFailed");
		return HTTP_ERR_TCP;
	}
	dbg_stage(debug_req_id, "dnsResolved");

	http_status status = HTTP_ERR_TCP;
	for(rp = res; rp; rp = rp->ai_next)
	{
		int fd = socket(rp->ai_family, rp->ai_socktype | SOCK_NONBLOCK, rp->ai_protocol);
		if(fd < 0)
			continue;

		int r = connect(fd, rp->ai_addr, rp->ai_addrlen);
		if(r == 0)
		{
			set_socket_io_timeout(fd);
			net->fd = fd;
			status = HTTP_OK;
			break;
		}
		if(errno != EINPROGRESS)
		{
			close(fd);
			continue;
		}
		fd_set wfds;
		FD_ZERO(&wfds);
		FD_SET(fd, &wfds);
		struct timeval tv;
		tv.tv_sec = HTTP_CONNECT_TIMEOUT_MS / 1000;
		tv.tv_usec = (HTTP_CONNECT_TIMEOUT_MS % 1000) * 1000;
		int sel = select(fd + 1, NULL, &wfds, NULL, &tv);
		int err = -1;
		socklen_t elen = sizeof(err);
		if(sel > 0 && getsockopt(fd, SOL_SOCKET, SO_ERROR, &err, &elen) == 0 && err == 0)
		{
			set_socket_io_timeout(fd);
			net->fd = fd;
			status = HTTP_OK;
			break;
		}
		close(fd);
	}
	freeaddrinfo(res);
	return status;
}

// mbedtls_net_send/recv decide whether a negative return means "would
// block" (-> MBEDTLS_ERR_SSL_WANT_READ/WRITE, retry) by calling
// fcntl(fd, F_GETFL) and checking O_NONBLOCK on the result. On Tizen a
// socket's non-blocking-ness is set via the SOCK_NONBLOCK bit at socket()
// creation time (see tcp_connect_timeout above), not via fcntl -- and
// fcntl(F_GETFL) on this target does not reflect that back, so mbedtls
// always treats the socket as blocking and turns a plain EAGAIN into a
// hard failure instead of retrying. These replace mbedtls_net_send/recv
// as the TLS bio with the same logic but deciding on errno alone, with no
// fcntl call at all.
static int bio_send(void *ctx, const unsigned char *buf, size_t len)
{
	int fd = *(int *)ctx;
	int ret = (int)send(fd, buf, len, 0);
	if(ret < 0)
	{
		if(errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR)
			return MBEDTLS_ERR_SSL_WANT_WRITE;
		return MBEDTLS_ERR_NET_SEND_FAILED;
	}
	return ret;
}

static int bio_recv(void *ctx, unsigned char *buf, size_t len)
{
	int fd = *(int *)ctx;
	int ret = (int)recv(fd, buf, len, 0);
	if(ret < 0)
	{
		if(errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR)
			return MBEDTLS_ERR_SSL_WANT_READ;
		return MBEDTLS_ERR_NET_RECV_FAILED;
	}
	return ret;
}

http_status https_request(const http_config *cfg, http_response *out)
{
	if(!cfg || !cfg->host || !cfg->port || !cfg->method || !cfg->path || !out)
		return HTTP_ERR_ARG;

	mbedtls_net_context net;
	mbedtls_ssl_context ssl;
	mbedtls_ssl_config conf;
	mbedtls_ctr_drbg_context drbg;
	mbedtls_entropy_context entropy;
	mbedtls_x509_crt cacert;
	int have_cacert = 0;

	mbedtls_net_init(&net);
	mbedtls_ssl_init(&ssl);
	mbedtls_ssl_config_init(&conf);
	mbedtls_ctr_drbg_init(&drbg);
	mbedtls_entropy_init(&entropy);
	mbedtls_x509_crt_init(&cacert);

	http_status status = HTTP_ERR_TLS;
	buf_t req = {0};
	buf_t resp = {0};

	static const char pers[] = "chiaki-tizen-http";
	if(mbedtls_ctr_drbg_seed(&drbg, mbedtls_entropy_func, &entropy,
		(const unsigned char *)pers, sizeof(pers) - 1) != 0)
		goto done;

	dbg_stage(cfg->debug_req_id, "connecting");
	status = tcp_connect_timeout(cfg->host, cfg->port, &net, cfg->debug_req_id);
	if(status != HTTP_OK)
	{
		dbg_stage(cfg->debug_req_id, "connectFailed");
		status = HTTP_ERR_TCP;
		goto done;
	}
	dbg_stage(cfg->debug_req_id, "connected");

	if(mbedtls_ssl_config_defaults(&conf, MBEDTLS_SSL_IS_CLIENT,
		MBEDTLS_SSL_TRANSPORT_STREAM, MBEDTLS_SSL_PRESET_DEFAULT) != 0)
		goto done;

	if(cfg->verify_peer && cfg->ca_file)
	{
		if(mbedtls_x509_crt_parse_file(&cacert, cfg->ca_file) != 0)
			goto done;
		mbedtls_ssl_conf_ca_chain(&conf, &cacert, NULL);
		mbedtls_ssl_conf_authmode(&conf, MBEDTLS_SSL_VERIFY_REQUIRED);
		have_cacert = 1;
	}
	else
	{
		// Matches ws_client.c's current posture: no cert verification yet.
		mbedtls_ssl_conf_authmode(&conf, MBEDTLS_SSL_VERIFY_NONE);
	}
	(void)have_cacert;

	mbedtls_ssl_conf_rng(&conf, mbedtls_ctr_drbg_random, &drbg);

	if(mbedtls_ssl_setup(&ssl, &conf) != 0)
		goto done;
	if(mbedtls_ssl_set_hostname(&ssl, cfg->host) != 0)
		goto done;
	mbedtls_ssl_set_bio(&ssl, &net.fd, bio_send, bio_recv, NULL);

	time_t io_deadline = time(NULL) + (HTTP_IO_TIMEOUT_MS / 1000);
	dbg_stage(cfg->debug_req_id, "tlsHandshake");
	int hs;
	while((hs = mbedtls_ssl_handshake(&ssl)) != 0)
	{
		if(hs != MBEDTLS_ERR_SSL_WANT_READ && hs != MBEDTLS_ERR_SSL_WANT_WRITE)
		{
			dbg_stage(cfg->debug_req_id, "tlsHandshakeFailed");
			status = HTTP_ERR_TLS;
			goto done;
		}
		if(deadline_passed(io_deadline))
		{
			dbg_stage(cfg->debug_req_id, "tlsHandshakeTimedOut");
			status = HTTP_ERR_TLS;
			goto done;
		}
	}
	dbg_stage(cfg->debug_req_id, "tlsHandshakeDone");

	// Build the request.
	char line[512];
	int n = snprintf(line, sizeof(line), "%s %s HTTP/1.1\r\n", cfg->method, cfg->path);
	if(n < 0 || (size_t)n >= sizeof(line) || buf_append(&req, line, (size_t)n) != 0)
	{ status = HTTP_ERR_MEM; goto done; }

	n = snprintf(line, sizeof(line), "Host: %s\r\n", cfg->host);
	if(n < 0 || (size_t)n >= sizeof(line) || buf_append(&req, line, (size_t)n) != 0)
	{ status = HTTP_ERR_MEM; goto done; }

	if(buf_append_str(&req, "Connection: close\r\n") != 0)
	{ status = HTTP_ERR_MEM; goto done; }

	for(int i = 0; i < cfg->n_headers; i++)
	{
		if(buf_append_str(&req, cfg->headers[i]) != 0 || buf_append_str(&req, "\r\n") != 0)
		{ status = HTTP_ERR_MEM; goto done; }
	}

	if(cfg->body && cfg->body_len > 0)
	{
		n = snprintf(line, sizeof(line), "Content-Length: %zu\r\n", cfg->body_len);
		if(n < 0 || (size_t)n >= sizeof(line) || buf_append(&req, line, (size_t)n) != 0)
		{ status = HTTP_ERR_MEM; goto done; }
	}

	if(buf_append_str(&req, "\r\n") != 0)
	{ status = HTTP_ERR_MEM; goto done; }

	if(cfg->body && cfg->body_len > 0 && buf_append(&req, cfg->body, cfg->body_len) != 0)
	{ status = HTTP_ERR_MEM; goto done; }

	dbg_stage(cfg->debug_req_id, "writing");
	status = tls_write_all(&ssl, req.data, req.len, io_deadline);
	if(status != HTTP_OK)
	{
		dbg_stage(cfg->debug_req_id, "writeFailed");
		goto done;
	}
	dbg_stage(cfg->debug_req_id, "reading");

	status = tls_read_response(&ssl, &resp, io_deadline);
	if(status != HTTP_OK)
	{
		dbg_stage(cfg->debug_req_id, "readFailed");
		goto done;
	}
	dbg_stage(cfg->debug_req_id, "readDone");

	// Parse: status line, headers, body.
	if(resp.len < 12 || strncmp((const char *)resp.data, "HTTP/1.", 7) != 0)
	{ status = HTTP_ERR_PROTO; goto done; }
	const char *sp = memchr(resp.data, ' ', resp.len);
	if(!sp)
	{ status = HTTP_ERR_PROTO; goto done; }
	int status_code = atoi(sp + 1);

	uint8_t *hdr_end = find_bytes(resp.data, resp.len, (const uint8_t *)"\r\n\r\n", 4);
	if(!hdr_end)
	{ status = HTTP_ERR_PROTO; goto done; }
	size_t headers_len = (size_t)(hdr_end - resp.data);
	uint8_t *body_start = hdr_end + 4;
	size_t body_len = resp.len - (size_t)(body_start - resp.data);

	const char *te = find_header((const char *)resp.data, headers_len, "Transfer-Encoding");
	int chunked = te && strncasecmp(te, "chunked", 7) == 0;
	if(chunked)
	{
		size_t decoded = dechunk(body_start, body_len);
		if(decoded == (size_t)-1)
		{ status = HTTP_ERR_PROTO; goto done; }
		body_len = decoded;
	}
	else
	{
		const char *cl = find_header((const char *)resp.data, headers_len, "Content-Length");
		if(cl)
		{
			size_t want = parse_size_field(cl, (const char *)resp.data + resp.len, 10);
			if(want < body_len)
				body_len = want;
		}
	}

	char *final_body = malloc(body_len + 1);
	if(!final_body)
	{ status = HTTP_ERR_MEM; goto done; }
	if(body_len)
		memcpy(final_body, body_start, body_len);
	final_body[body_len] = 0;

	out->status_code = status_code;
	out->body = final_body;
	out->body_len = body_len;
	status = HTTP_OK;

done:
	free(req.data);
	free(resp.data);
	mbedtls_ssl_free(&ssl);
	mbedtls_ssl_config_free(&conf);
	mbedtls_ctr_drbg_free(&drbg);
	mbedtls_entropy_free(&entropy);
	mbedtls_x509_crt_free(&cacert);
	mbedtls_net_free(&net);
	return status;
}
