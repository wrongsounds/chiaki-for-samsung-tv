// chiaki-tizen: minimal mbedTLS HTTP/1.1 client, same TCP+TLS stack as
// ws_client.c (see that file's header comment for why this has to live
// outside the browser/Tizen WebView: Sony's REST API rejects requests whose
// headers were shaped by the browser, same as the push WebSocket did).
//
// One-shot request/response only: connects, sends one HTTP/1.1 request,
// reads the full response, closes. No keep-alive, no redirects, no chunked
// transfer-encoding beyond what is needed to read Sony's JSON responses.

#ifndef CHIAKI_TIZEN_HTTP_CLIENT_H
#define CHIAKI_TIZEN_HTTP_CLIENT_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
	HTTP_OK = 0,
	HTTP_ERR_ARG = -1,
	HTTP_ERR_TCP = -2,
	HTTP_ERR_TLS = -3,
	HTTP_ERR_IO = -4,
	HTTP_ERR_MEM = -5,
	HTTP_ERR_PROTO = -6, // malformed status line / headers
} http_status;

typedef struct {
	const char *host;            // "web.np.playstation.com"
	const char *port;            // "443"
	const char *method;          // "GET" / "POST"
	const char *path;            // "/api/sessionManager/v1/remotePlaySessions"
	const char *const *headers;  // extra request header lines, "Name: Value", no CRLF
	int n_headers;
	const char *body;            // may be NULL
	size_t body_len;
	int verify_peer;             // 1 = require a valid server cert (needs ca_file)
	const char *ca_file;         // PEM CA bundle path, or NULL
	int debug_req_id;            // DIAGNOSTIC: tag for http_debug_hook, 0 = none. Remove once the reqId:2 hang is diagnosed.
} http_config;

typedef struct {
	int status_code;
	char *body;      // malloc'd (always NUL-terminated); caller frees via http_response_free
	size_t body_len; // length excluding the NUL
} http_response;

// Blocking: connects, does the TLS handshake, sends the request, reads the
// whole response, closes. On any non-HTTP_OK return, *out is untouched.
http_status https_request(const http_config *cfg, http_response *out);

void http_response_free(http_response *out);

const char *http_strerror(http_status s);

// DIAGNOSTIC: optional hook https_request() calls at each major stage
// (dnsResolving, dnsResolved, connecting, connected, tlsHandshake,
// tlsHandshakeDone, writing, written, reading, readDone) when
// cfg->debug_req_id != 0, so JS can pinpoint exactly where a stuck call
// gets stuck instead of only seeing the overall waitFor timeout. Remove
// once the reqId:2 hang is diagnosed.
typedef void (*http_debug_hook_fn)(int req_id, const char *stage);
void http_set_debug_hook(http_debug_hook_fn fn);

#ifdef __cplusplus
}
#endif

#endif
