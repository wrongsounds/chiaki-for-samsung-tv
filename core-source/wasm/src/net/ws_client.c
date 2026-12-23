// chiaki-tizen spike: minimal mbedTLS + RFC 6455 WebSocket client.
// See ws_client.h for intent. Targets mbedTLS 2.28 (the version the module
// already links; Ubuntu 22.04 ships the same, so this builds/runs natively).

#include "ws_client.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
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
#include <mbedtls/sha1.h>
#include <mbedtls/base64.h>

static const char WS_GUID[] = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

// DIAGNOSTIC: lets the bridge tag the one push-WS connection attempt with
// stage events, the same way http_client.c's debug hook does. Remove once
// the "timeout waiting for psnWsOpen" hang is diagnosed.
static ws_debug_hook_fn g_ws_debug_hook = NULL;
void ws_set_debug_hook(ws_debug_hook_fn fn) { g_ws_debug_hook = fn; }
static void ws_dbg(const char *stage)
{
	if(g_ws_debug_hook)
		g_ws_debug_hook(stage);
}

// Plain mbedtls_net_connect() (and a blocking getaddrinfo() in general) can
// hang indefinitely on this target -- see http_client.c's tcp_connect_timeout
// for the full explanation (same Sony-host-level black-holed-SYN risk, plus
// the Tizen Sockets Extension's JS-bridged getaddrinfo() having no timeout
// of its own). This file used to call mbedtls_net_connect() directly, which
// made it vulnerable to the exact same indefinite hang that was already
// fixed in http_client.c. Duplicate that fix here: a watchdog-bounded DNS
// lookup, then a non-blocking connect() + select() with a timeout.
#define WS_CONNECT_TIMEOUT_MS 8000
#define WS_IO_TIMEOUT_MS 8000
#define WS_DNS_TIMEOUT_MS 5000

static int ws_deadline_passed(time_t deadline)
{
	return time(NULL) >= deadline;
}

typedef struct {
	char host[256];
	char port[16];
	struct addrinfo *result;
	int rc;
	int done;
	int abandoned;
	pthread_mutex_t mutex;
	pthread_cond_t cond;
} ws_dns_lookup_ctx;

static void *ws_dns_lookup_thread(void *arg)
{
	ws_dns_lookup_ctx *ctx = (ws_dns_lookup_ctx *)arg;
	ws_dbg("dnsThreadStarted");
	struct addrinfo hints;
	struct addrinfo *res = NULL;
	memset(&hints, 0, sizeof(hints));
	hints.ai_family = AF_UNSPEC;
	hints.ai_socktype = SOCK_STREAM;
	int rc = getaddrinfo(ctx->host, ctx->port, &hints, &res);
	ws_dbg("dnsThreadGetaddrinfoReturned");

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

static int ws_getaddrinfo_with_timeout(const char *host, const char *port, struct addrinfo **out)
{
	ws_dns_lookup_ctx *ctx = calloc(1, sizeof(*ctx));
	if(!ctx)
		return -1;
	snprintf(ctx->host, sizeof(ctx->host), "%s", host);
	snprintf(ctx->port, sizeof(ctx->port), "%s", port);
	pthread_mutex_init(&ctx->mutex, NULL);
	pthread_cond_init(&ctx->cond, NULL);

	ws_dbg("dnsPthreadCreate");
	pthread_t th;
	if(pthread_create(&th, NULL, ws_dns_lookup_thread, ctx) != 0)
	{
		ws_dbg("dnsPthreadCreateFailed");
		pthread_mutex_destroy(&ctx->mutex);
		pthread_cond_destroy(&ctx->cond);
		free(ctx);
		return -1;
	}
	pthread_detach(th);

	struct timespec ts;
	clock_gettime(CLOCK_REALTIME, &ts);
	ts.tv_sec += WS_DNS_TIMEOUT_MS / 1000;
	ts.tv_nsec += (long)(WS_DNS_TIMEOUT_MS % 1000) * 1000000L;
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
		ctx->abandoned = 1; // ws_dns_lookup_thread frees ctx itself when it eventually wakes up
		pthread_mutex_unlock(&ctx->mutex);
	}
	*out = res;
	return rc;
}

// See http_client.c's tcp_connect_timeout: cannot use fcntl(F_SETFL,
// O_NONBLOCK) here either -- Tizen hard-aborts the whole runtime on that for
// a socket fd. Non-blocking is requested via the SOCK_NONBLOCK bit in
// socket()'s type argument instead.
static ws_status ws_tcp_connect_timeout(const char *host, const char *port, mbedtls_net_context *net)
{
	struct addrinfo *res = NULL, *rp;
	ws_dbg("dnsResolving");
	if(ws_getaddrinfo_with_timeout(host, port, &res) != 0 || !res)
	{
		ws_dbg("dnsFailed");
		return WS_ERR_TCP;
	}
	ws_dbg("dnsResolved");

	ws_status status = WS_ERR_TCP;
	for(rp = res; rp; rp = rp->ai_next)
	{
		int fd = socket(rp->ai_family, rp->ai_socktype | SOCK_NONBLOCK, rp->ai_protocol);
		if(fd < 0)
			continue;

		int r = connect(fd, rp->ai_addr, rp->ai_addrlen);
		if(r == 0)
		{
			net->fd = fd;
			status = WS_OK;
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
		tv.tv_sec = WS_CONNECT_TIMEOUT_MS / 1000;
		tv.tv_usec = (WS_CONNECT_TIMEOUT_MS % 1000) * 1000;
		int sel = select(fd + 1, NULL, &wfds, NULL, &tv);
		int err = -1;
		socklen_t elen = sizeof(err);
		if(sel > 0 && getsockopt(fd, SOL_SOCKET, SO_ERROR, &err, &elen) == 0 && err == 0)
		{
			net->fd = fd;
			status = WS_OK;
			break;
		}
		close(fd);
	}
	freeaddrinfo(res);
	return status;
}

// mbedtls_net_send/recv decide "would block" via fcntl(F_GETFL)/O_NONBLOCK,
// which doesn't reflect Tizen's SOCK_NONBLOCK-at-creation-time flag -- see
// http_client.c's bio_send/bio_recv for the full explanation. Same fix here.
//
// Unlike http_client.c's one-shot request, this socket stays open and idle
// for the whole life of the push WebSocket (often minutes between
// notifications). The callers (tls_write_all/tls_read_all) retry WANT_READ/
// WANT_WRITE in a tight loop with no sleep of their own, which was harmless
// for http_client.c's short-lived blocking-socket connect+one-shot-request,
// but would peg the CPU at 100% here: on a non-blocking socket, recv()
// returns EAGAIN *immediately* when idle, so with no wait at all the retry
// loop would spin as fast as the CPU allows for up to WS_IO_TIMEOUT_MS. Block
// in select() for a short slice on EAGAIN before returning the WANT_*
// code, so each retry costs one timer tick instead of a CPU core.
#define WS_BIO_POLL_MS 200
static int ws_bio_send(void *ctx, const unsigned char *buf, size_t len)
{
	int fd = *(int *)ctx;
	int ret = (int)send(fd, buf, len, 0);
	if(ret < 0)
	{
		if(errno == EAGAIN || errno == EWOULDBLOCK)
		{
			fd_set wfds;
			FD_ZERO(&wfds);
			FD_SET(fd, &wfds);
			struct timeval tv = { 0, WS_BIO_POLL_MS * 1000 };
			select(fd + 1, NULL, &wfds, NULL, &tv);
			return MBEDTLS_ERR_SSL_WANT_WRITE;
		}
		if(errno == EINTR)
			return MBEDTLS_ERR_SSL_WANT_WRITE;
		return MBEDTLS_ERR_NET_SEND_FAILED;
	}
	return ret;
}

static int ws_bio_recv(void *ctx, unsigned char *buf, size_t len)
{
	int fd = *(int *)ctx;
	int ret = (int)recv(fd, buf, len, 0);
	if(ret < 0)
	{
		if(errno == EAGAIN || errno == EWOULDBLOCK)
		{
			fd_set rfds;
			FD_ZERO(&rfds);
			FD_SET(fd, &rfds);
			struct timeval tv = { 0, WS_BIO_POLL_MS * 1000 };
			select(fd + 1, &rfds, NULL, NULL, &tv);
			return MBEDTLS_ERR_SSL_WANT_READ;
		}
		if(errno == EINTR)
			return MBEDTLS_ERR_SSL_WANT_READ;
		return MBEDTLS_ERR_NET_RECV_FAILED;
	}
	return ret;
}

struct ws_client {
	mbedtls_net_context net;
	mbedtls_ssl_context ssl;
	mbedtls_ssl_config conf;
	mbedtls_ctr_drbg_context drbg;
	mbedtls_entropy_context entropy;
	mbedtls_x509_crt cacert;
	int have_ca;
	// small buffer to hold bytes read past the HTTP header terminator
	uint8_t stash[512];
	size_t stash_len;
};

const char *ws_strerror(ws_status s)
{
	switch(s)
	{
		case WS_OK: return "ok";
		case WS_ERR_ARG: return "bad argument";
		case WS_ERR_TCP: return "tcp connect failed";
		case WS_ERR_TLS: return "tls handshake failed";
		case WS_ERR_HTTP: return "websocket upgrade rejected (not 101)";
		case WS_ERR_ACCEPT: return "Sec-WebSocket-Accept mismatch";
		case WS_ERR_PROTO: return "malformed frame";
		case WS_ERR_IO: return "i/o error";
		case WS_ERR_CLOSED: return "peer closed";
		case WS_ERR_MEM: return "out of memory";
	}
	return "unknown";
}

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested)
// ---------------------------------------------------------------------------

ws_status ws_compute_accept(const char *client_key, char *out, size_t out_size)
{
	if(!client_key || !out)
		return WS_ERR_ARG;
	char concat[128];
	int n = snprintf(concat, sizeof(concat), "%s%s", client_key, WS_GUID);
	if(n < 0 || (size_t)n >= sizeof(concat))
		return WS_ERR_ARG;

	uint8_t digest[20];
#if defined(MBEDTLS_VERSION_MAJOR) && MBEDTLS_VERSION_MAJOR >= 3
	if(mbedtls_sha1((const unsigned char *)concat, (size_t)n, digest) != 0)
		return WS_ERR_PROTO;
#else
	if(mbedtls_sha1_ret((const unsigned char *)concat, (size_t)n, digest) != 0)
		return WS_ERR_PROTO;
#endif

	size_t olen = 0;
	if(mbedtls_base64_encode((unsigned char *)out, out_size, &olen, digest, sizeof(digest)) != 0)
		return WS_ERR_ARG;
	return WS_OK;
}

size_t ws_build_header(uint8_t *hdr, int opcode, size_t payload_len,
	const uint8_t mask[4])
{
	size_t i = 0;
	hdr[i++] = (uint8_t)(0x80 | (opcode & 0x0f)); // FIN + opcode
	if(payload_len < 126)
	{
		hdr[i++] = (uint8_t)(0x80 | payload_len); // MASK bit + len
	}
	else if(payload_len <= 0xffff)
	{
		hdr[i++] = 0x80 | 126;
		hdr[i++] = (uint8_t)((payload_len >> 8) & 0xff);
		hdr[i++] = (uint8_t)(payload_len & 0xff);
	}
	else
	{
		hdr[i++] = 0x80 | 127;
		for(int s = 56; s >= 0; s -= 8)
			hdr[i++] = (uint8_t)((payload_len >> s) & 0xff);
	}
	memcpy(hdr + i, mask, 4);
	i += 4;
	return i;
}

void ws_mask(uint8_t *data, size_t len, const uint8_t mask[4])
{
	for(size_t i = 0; i < len; i++)
		data[i] ^= mask[i & 3];
}

ws_status ws_verify_accept(const char *response, const char *sent_key)
{
	if(!response || !sent_key)
		return WS_ERR_ARG;
	if(strncmp(response, "HTTP/1.1 101", 12) != 0 && strncmp(response, "HTTP/1.0 101", 12) != 0)
		return WS_ERR_HTTP;

	char expect[32];
	if(ws_compute_accept(sent_key, expect, sizeof(expect)) != WS_OK)
		return WS_ERR_ACCEPT;

	// Find the header name case-insensitively, but read its base64 value from
	// the ORIGINAL response so case is preserved (base64 is case-sensitive).
	static const char needle[] = "sec-websocket-accept:";
	const size_t nlen = sizeof(needle) - 1;
	size_t n = strlen(response);
	for(size_t i = 0; i + nlen <= n; i++)
	{
		size_t j = 0;
		for(; j < nlen; j++)
		{
			char c = response[i + j];
			if(c >= 'A' && c <= 'Z')
				c = (char)(c + 32);
			if(c != needle[j])
				break;
		}
		if(j != nlen)
			continue;
		const char *val = response + i + nlen;
		while(*val == ' ' || *val == '\t')
			val++;
		return (strncmp(val, expect, strlen(expect)) == 0) ? WS_OK : WS_ERR_ACCEPT;
	}
	return WS_ERR_ACCEPT;
}

// ---------------------------------------------------------------------------
// TLS I/O
// ---------------------------------------------------------------------------

// IO_TIMEOUT-bounded: a WANT_READ/WANT_WRITE loop with no deadline check can
// hang forever on this target just like the raw connect() used to -- see the
// WS_IO_TIMEOUT_MS comment above.
static ws_status tls_write_all(ws_client *c, const uint8_t *buf, size_t len)
{
	time_t deadline = time(NULL) + (WS_IO_TIMEOUT_MS / 1000);
	size_t off = 0;
	while(off < len)
	{
		int r = mbedtls_ssl_write(&c->ssl, buf + off, len - off);
		if(r == MBEDTLS_ERR_SSL_WANT_READ || r == MBEDTLS_ERR_SSL_WANT_WRITE)
		{
			if(ws_deadline_passed(deadline))
				return WS_ERR_IO;
			continue;
		}
		if(r <= 0)
			return WS_ERR_IO;
		off += (size_t)r;
	}
	return WS_OK;
}

// Read exactly len bytes, draining the stash first.
static ws_status tls_read_all(ws_client *c, uint8_t *buf, size_t len)
{
	time_t deadline = time(NULL) + (WS_IO_TIMEOUT_MS / 1000);
	size_t off = 0;
	if(c->stash_len)
	{
		size_t take = c->stash_len < len ? c->stash_len : len;
		memcpy(buf, c->stash, take);
		memmove(c->stash, c->stash + take, c->stash_len - take);
		c->stash_len -= take;
		off = take;
	}
	while(off < len)
	{
		int r = mbedtls_ssl_read(&c->ssl, buf + off, len - off);
		if(r == MBEDTLS_ERR_SSL_WANT_READ || r == MBEDTLS_ERR_SSL_WANT_WRITE)
		{
			if(ws_deadline_passed(deadline))
				return WS_ERR_IO;
			continue;
		}
		if(r == 0 || r == MBEDTLS_ERR_SSL_PEER_CLOSE_NOTIFY)
			return WS_ERR_CLOSED;
		if(r < 0)
			return WS_ERR_IO;
		off += (size_t)r;
	}
	return WS_OK;
}

// ---------------------------------------------------------------------------
// Handshake
// ---------------------------------------------------------------------------

static ws_status do_ws_upgrade(ws_client *c, const ws_config *cfg)
{
	// 16 random bytes -> base64 Sec-WebSocket-Key
	uint8_t nonce[16];
	if(mbedtls_ctr_drbg_random(&c->drbg, nonce, sizeof(nonce)) != 0)
		return WS_ERR_TLS;
	char key[32];
	size_t klen = 0;
	if(mbedtls_base64_encode((unsigned char *)key, sizeof(key), &klen, nonce, sizeof(nonce)) != 0)
		return WS_ERR_MEM;

	// Build request
	char req[2048];
	int n = snprintf(req, sizeof(req),
		"GET %s HTTP/1.1\r\n"
		"Host: %s\r\n"
		"Upgrade: websocket\r\n"
		"Connection: Upgrade\r\n"
		"Sec-WebSocket-Version: 13\r\n"
		"Sec-WebSocket-Key: %s\r\n",
		cfg->path, cfg->host, key);
	if(n < 0 || (size_t)n >= sizeof(req))
		return WS_ERR_ARG;
	for(int i = 0; i < cfg->n_headers; i++)
	{
		int m = snprintf(req + n, sizeof(req) - n, "%s\r\n", cfg->headers[i]);
		if(m < 0 || (size_t)(n + m) >= sizeof(req))
			return WS_ERR_ARG;
		n += m;
	}
	if((size_t)n + 3 >= sizeof(req))
		return WS_ERR_ARG;
	memcpy(req + n, "\r\n", 3); // include NUL room; only 2 bytes sent below
	n += 2;

	ws_dbg("wsUpgradeWriting");
	ws_status s = tls_write_all(c, (const uint8_t *)req, (size_t)n);
	if(s != WS_OK)
	{
		ws_dbg("wsUpgradeWriteFailed");
		return s;
	}
	ws_dbg("wsUpgradeReading");

	// Read response headers up to and including the blank line. Anything read
	// past the terminator is stashed for the frame reader.
	time_t deadline = time(NULL) + (WS_IO_TIMEOUT_MS / 1000);
	char resp[4096];
	size_t rlen = 0;
	int terminated = 0;
	while(rlen < sizeof(resp) - 1)
	{
		uint8_t ch;
		int r = mbedtls_ssl_read(&c->ssl, &ch, 1);
		if(r == MBEDTLS_ERR_SSL_WANT_READ || r == MBEDTLS_ERR_SSL_WANT_WRITE)
		{
			if(ws_deadline_passed(deadline))
			{
				ws_dbg("wsUpgradeReadTimedOut");
				return WS_ERR_IO;
			}
			continue;
		}
		if(r <= 0)
		{
			ws_dbg("wsUpgradeReadFailed");
			return WS_ERR_IO;
		}
		resp[rlen++] = (char)ch;
		if(rlen >= 4 && resp[rlen-4] == '\r' && resp[rlen-3] == '\n'
			&& resp[rlen-2] == '\r' && resp[rlen-1] == '\n')
		{
			terminated = 1;
			break;
		}
	}
	if(!terminated)
	{
		ws_dbg("wsUpgradeNotTerminated");
		return WS_ERR_HTTP;
	}
	resp[rlen] = '\0';
	ws_dbg("wsUpgradeResponseReceived");

	// Status line 101 + Sec-WebSocket-Accept validation (base64 value compared
	// case-sensitively — see ws_verify_accept).
	ws_status verify = ws_verify_accept(resp, key);
	ws_dbg(verify == WS_OK ? "wsUpgradeDone" : "wsUpgradeRejected");
	return verify;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

ws_status ws_connect(const ws_config *cfg, ws_client **out)
{
	if(!cfg || !cfg->host || !cfg->port || !cfg->path || !out)
		return WS_ERR_ARG;

	ws_client *c = calloc(1, sizeof(*c));
	if(!c)
		return WS_ERR_MEM;

	mbedtls_net_init(&c->net);
	mbedtls_ssl_init(&c->ssl);
	mbedtls_ssl_config_init(&c->conf);
	mbedtls_ctr_drbg_init(&c->drbg);
	mbedtls_entropy_init(&c->entropy);
	mbedtls_x509_crt_init(&c->cacert);

	ws_status status = WS_ERR_TLS;

	static const char pers[] = "chiaki-tizen-ws";
	if(mbedtls_ctr_drbg_seed(&c->drbg, mbedtls_entropy_func, &c->entropy,
		(const unsigned char *)pers, sizeof(pers) - 1) != 0)
		goto fail;

	// Plain mbedtls_net_connect() (blocking getaddrinfo() + connect(), no
	// timeout) used to be called here directly, which could hang this thread
	// forever -- the exact same class of bug already found and fixed in
	// http_client.c's tcp_connect_timeout. Use the same watchdog-bounded
	// DNS lookup + non-blocking connect()+select() here instead.
	ws_dbg("connecting");
	status = ws_tcp_connect_timeout(cfg->host, cfg->port, &c->net);
	if(status != WS_OK)
	{
		ws_dbg("connectFailed");
		status = WS_ERR_TCP;
		goto fail;
	}
	ws_dbg("connected");

	if(mbedtls_ssl_config_defaults(&c->conf, MBEDTLS_SSL_IS_CLIENT,
		MBEDTLS_SSL_TRANSPORT_STREAM, MBEDTLS_SSL_PRESET_DEFAULT) != 0)
		goto fail;

	if(cfg->verify_peer && cfg->ca_file)
	{
		if(mbedtls_x509_crt_parse_file(&c->cacert, cfg->ca_file) != 0)
			goto fail;
		mbedtls_ssl_conf_ca_chain(&c->conf, &c->cacert, NULL);
		mbedtls_ssl_conf_authmode(&c->conf, MBEDTLS_SSL_VERIFY_REQUIRED);
		c->have_ca = 1;
	}
	else
	{
		// SPIKE ONLY: no cert verification. Production MUST bundle Sony's CA
		// roots and set verify_peer=1 to avoid MITM.
		mbedtls_ssl_conf_authmode(&c->conf, MBEDTLS_SSL_VERIFY_NONE);
	}

	mbedtls_ssl_conf_rng(&c->conf, mbedtls_ctr_drbg_random, &c->drbg);

	if(mbedtls_ssl_setup(&c->ssl, &c->conf) != 0)
		goto fail;
	if(mbedtls_ssl_set_hostname(&c->ssl, cfg->host) != 0) // SNI + cert CN check
		goto fail;
	// See http_client.c's bio_send/bio_recv: mbedtls_net_send/recv misdetect
	// "would block" on a Tizen SOCK_NONBLOCK socket, turning a plain EAGAIN
	// into a hard failure. Use the same errno-based bio here.
	mbedtls_ssl_set_bio(&c->ssl, &c->net.fd, ws_bio_send, ws_bio_recv, NULL);

	ws_dbg("tlsHandshake");
	time_t hs_deadline = time(NULL) + (WS_IO_TIMEOUT_MS / 1000);
	int hs;
	while((hs = mbedtls_ssl_handshake(&c->ssl)) != 0)
	{
		if(hs != MBEDTLS_ERR_SSL_WANT_READ && hs != MBEDTLS_ERR_SSL_WANT_WRITE)
		{
			ws_dbg("tlsHandshakeFailed");
			status = WS_ERR_TLS;
			goto fail;
		}
		if(ws_deadline_passed(hs_deadline))
		{
			ws_dbg("tlsHandshakeTimedOut");
			status = WS_ERR_TLS;
			goto fail;
		}
	}
	ws_dbg("tlsHandshakeDone");

	status = do_ws_upgrade(c, cfg);
	if(status != WS_OK)
		goto fail;

	*out = c;
	return WS_OK;

fail:
	ws_close(c);
	return status;
}

ws_status ws_send(ws_client *c, int opcode, const uint8_t *data, size_t len)
{
	if(!c)
		return WS_ERR_ARG;
	uint8_t mask[4];
	if(mbedtls_ctr_drbg_random(&c->drbg, mask, sizeof(mask)) != 0)
		return WS_ERR_IO;

	uint8_t hdr[14];
	size_t hlen = ws_build_header(hdr, opcode, len, mask);
	ws_status s = tls_write_all(c, hdr, hlen);
	if(s != WS_OK)
		return s;
	if(len)
	{
		uint8_t *tmp = malloc(len);
		if(!tmp)
			return WS_ERR_MEM;
		memcpy(tmp, data, len);
		ws_mask(tmp, len, mask);
		s = tls_write_all(c, tmp, len);
		free(tmp);
	}
	return s;
}

ws_status ws_recv(ws_client *c, uint8_t *buf, size_t buf_size,
	int *opcode, size_t *out_len)
{
	if(!c || !buf || !opcode || !out_len)
		return WS_ERR_ARG;

	for(;;)
	{
		uint8_t h2[2];
		ws_status s = tls_read_all(c, h2, 2);
		if(s != WS_OK)
			return s;
		int op = h2[0] & 0x0f;
		int server_masked = (h2[1] & 0x80) != 0;
		uint64_t plen = h2[1] & 0x7f;
		if(plen == 126)
		{
			uint8_t ext[2];
			if((s = tls_read_all(c, ext, 2)) != WS_OK) return s;
			plen = ((uint64_t)ext[0] << 8) | ext[1];
		}
		else if(plen == 127)
		{
			uint8_t ext[8];
			if((s = tls_read_all(c, ext, 8)) != WS_OK) return s;
			plen = 0;
			for(int i = 0; i < 8; i++)
				plen = (plen << 8) | ext[i];
		}
		uint8_t smask[4] = {0};
		if(server_masked)
		{
			if((s = tls_read_all(c, smask, 4)) != WS_OK) return s;
		}

		// Read payload into a scratch buffer (control frames are small).
		uint8_t *payload = NULL;
		if(plen)
		{
			payload = malloc((size_t)plen);
			if(!payload)
				return WS_ERR_MEM;
			if((s = tls_read_all(c, payload, (size_t)plen)) != WS_OK)
			{
				free(payload);
				return s;
			}
			if(server_masked)
				ws_mask(payload, (size_t)plen, smask);
		}

		if(op == WS_OP_PING)
		{
			ws_send(c, WS_OP_PONG, payload, (size_t)plen);
			free(payload);
			continue; // keep waiting for an application frame
		}
		if(op == WS_OP_PONG)
		{
			free(payload);
			continue;
		}
		if(op == WS_OP_CLOSE)
		{
			free(payload);
			return WS_ERR_CLOSED;
		}

		// Application frame (TEXT/BIN/CONT)
		size_t copy = (size_t)plen < buf_size ? (size_t)plen : buf_size;
		if(payload && copy)
			memcpy(buf, payload, copy);
		free(payload);
		*opcode = op;
		*out_len = copy;
		return WS_OK;
	}
}

void ws_close(ws_client *c)
{
	if(!c)
		return;
	// best-effort close notify
	mbedtls_ssl_close_notify(&c->ssl);
	if(c->have_ca)
		mbedtls_x509_crt_free(&c->cacert);
	mbedtls_ssl_free(&c->ssl);
	mbedtls_ssl_config_free(&c->conf);
	mbedtls_ctr_drbg_free(&c->drbg);
	mbedtls_entropy_free(&c->entropy);
	mbedtls_net_free(&c->net);
	free(c);
}
