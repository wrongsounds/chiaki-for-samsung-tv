// chiaki-tizen: tiny HTTP server so a phone on the same network can finish
// the PSN sign-in (the TV remote makes typing the long redirect address
// painful). Serves one static page plus two JSON endpoints:
//   GET  /api/status   (header X-Code)  -> {"ok":true,"info":{...}}
//   POST /api/psn      (header X-Code, body = redirect address)
//   GET  /pad          -> on-screen controller page
//   GET  /ws?code=NNNN -> WebSocket with the controller state, one text frame
//                         "buttons,l2,r2,lx,ly,rx,ry" per change/heartbeat.
//                         When the console asks for text the TV sends
//                         {"k":true,"t":"..."} ({"k":false} when done) and the
//                         phone answers "kt<text>" (update), "ka<text>"
//                         (accept) or "kr" (cancel).
// The 4-digit code is shown on the TV; wrong codes are rate limited.
//
// All socket calls happen on one worker thread (the Tizen Sockets Extension
// refuses them on the browser main thread). The listening socket is created
// non-blocking and accept() is tried on a short tick, without relying on
// poll() for it. Accepted sockets may be blocking, so they are only read
// after poll() reports data.

#include "httpd_page.h"
#include "httpd_pad_page.h"

#include <sys/types.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <poll.h>
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <cstring>
#include <cstdlib>
#include <cstdio>
#include <string>
#include <mutex>
#include <atomic>
#include <thread>
#include <chrono>
#include <functional>

namespace httpd
{

typedef std::function<void(const std::string &)> RedirectCb;
typedef std::function<void(const std::string &)> StateCb; // JSON fields, e.g. "listening":true
typedef std::function<void(const std::string &)> PadCb;   // JSON fields of a "phonePad" event
typedef std::function<void(const std::string &)> KeyboardCb; // "kt<text>", "ka<text>" or "kr"

namespace
{
using Clock = std::chrono::steady_clock;

std::mutex g_mutex;
std::string g_code;
std::string g_info = "{}";
std::atomic<bool> g_running{false};
std::atomic<int> g_generation{0};
int g_failures = 0;
Clock::time_point g_locked_until = Clock::time_point::min();
bool g_keyboard_open = false;
bool g_keyboard_dirty = false; // the phone has not been told yet
std::string g_keyboard_text;
const size_t kMaxFrame = 2048;

bool WouldBlock(int e) { return e == EAGAIN || e == EWOULDBLOCK || e == 6 || e == 11; }

long MsLeft(const Clock::time_point &deadline)
{
	return (long)std::chrono::duration_cast<std::chrono::milliseconds>(deadline - Clock::now()).count();
}

// Read some bytes; false on error/close/timeout.
bool ReadMore(int fd, std::string &buf, const Clock::time_point &deadline)
{
	for(;;)
	{
		long left = MsLeft(deadline);
		if(left <= 0)
			return false;
		struct pollfd p;
		p.fd = fd; p.events = POLLIN; p.revents = 0;
		if(poll(&p, 1, left > 200 ? 200 : (int)left) <= 0)
			continue;
		char tmp[2048];
		ssize_t n = recv(fd, tmp, sizeof(tmp), 0);
		if(n > 0)
		{
			buf.append(tmp, (size_t)n);
			return true;
		}
		if(n == 0 || !WouldBlock(errno))
			return false;
	}
}

bool WriteAll(int fd, const std::string &data)
{
	auto deadline = Clock::now() + std::chrono::seconds(5);
	size_t off = 0;
	while(off < data.size())
	{
		if(MsLeft(deadline) <= 0)
			return false;
		ssize_t n = send(fd, data.data() + off, data.size() - off, 0);
		if(n > 0)
		{
			off += (size_t)n;
			continue;
		}
		if(n < 0 && !WouldBlock(errno))
			return false;
		struct pollfd p;
		p.fd = fd; p.events = POLLOUT; p.revents = 0;
		poll(&p, 1, 200);
	}
	return true;
}

std::string Response(int status, const char *type, const std::string &body)
{
	const char *text = status == 200 ? "OK" : status == 403 ? "Forbidden" : status == 404 ? "Not Found" : status == 413 ? "Payload Too Large" : "Bad Request";
	std::string r = "HTTP/1.1 " + std::to_string(status) + " " + text + "\r\n";
	r += std::string("Content-Type: ") + type + "\r\n";
	r += "Content-Length: " + std::to_string(body.size()) + "\r\n";
	r += "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
	r += body;
	return r;
}

std::string Json(int status, const std::string &body) { return Response(status, "application/json; charset=utf-8", body); }

std::string Lower(std::string s)
{
	for(auto &c : s)
		if(c >= 'A' && c <= 'Z') c = (char)(c + 32);
	return s;
}

// Returns the value of header `name` (lowercase) or "".
std::string Header(const std::string &head, const char *name)
{
	std::string low = Lower(head);
	std::string key = std::string("\r\n") + name + ":";
	size_t p = low.find(key);
	if(p == std::string::npos)
		return "";
	p += key.size();
	size_t e = head.find("\r\n", p);
	if(e == std::string::npos)
		e = head.size();
	std::string v = head.substr(p, e - p);
	size_t a = v.find_first_not_of(" \t");
	size_t b = v.find_last_not_of(" \t");
	return a == std::string::npos ? "" : v.substr(a, b - a + 1);
}

// 0 = ok, 1 = wrong code, 2 = locked
int CheckCode(const std::string &given)
{
	std::lock_guard<std::mutex> lock(g_mutex);
	if(Clock::now() < g_locked_until)
		return 2;
	if(!g_code.empty() && given.size() == g_code.size() && given == g_code)
	{
		g_failures = 0;
		return 0;
	}
	if(++g_failures >= 8)
	{
		g_failures = 0;
		g_locked_until = Clock::now() + std::chrono::seconds(60);
		return 2;
	}
	return 1;
}

// SHA-1 + base64, only for the WebSocket handshake.
std::string WsAccept(const std::string &key)
{
	std::string msg = key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
	uint32_t h[5] = {0x67452301u, 0xEFCDAB89u, 0x98BADCFEu, 0x10325476u, 0xC3D2E1F0u};
	uint64_t bits = (uint64_t)msg.size() * 8;
	msg.push_back((char)0x80);
	while(msg.size() % 64 != 56)
		msg.push_back(0);
	for(int i = 7; i >= 0; i--)
		msg.push_back((char)((bits >> (i * 8)) & 0xff));
	auto rol = [](uint32_t v, int n) { return (v << n) | (v >> (32 - n)); };
	for(size_t off = 0; off < msg.size(); off += 64)
	{
		uint32_t w[80];
		for(int i = 0; i < 16; i++)
		{
			const unsigned char *p = (const unsigned char *)msg.data() + off + i * 4;
			w[i] = ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) | ((uint32_t)p[2] << 8) | p[3];
		}
		for(int i = 16; i < 80; i++)
			w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
		uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4];
		for(int i = 0; i < 80; i++)
		{
			uint32_t f, k;
			if(i < 20) { f = (b & c) | (~b & d); k = 0x5A827999u; }
			else if(i < 40) { f = b ^ c ^ d; k = 0x6ED9EBA1u; }
			else if(i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8F1BBCDCu; }
			else { f = b ^ c ^ d; k = 0xCA62C1D6u; }
			uint32_t t = rol(a, 5) + f + e + k + w[i];
			e = d; d = c; c = rol(b, 30); b = a; a = t;
		}
		h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e;
	}
	unsigned char dg[21] = {0};
	for(int i = 0; i < 20; i++)
		dg[i] = (unsigned char)(h[i / 4] >> (24 - (i % 4) * 8));
	static const char *t64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
	std::string out;
	for(int i = 0; i < 21; i += 3)
	{
		uint32_t v = ((uint32_t)dg[i] << 16) | ((uint32_t)dg[i + 1] << 8) | dg[i + 2];
		for(int j = 0; j < 4; j++)
			out.push_back(t64[(v >> (18 - 6 * j)) & 63]);
	}
	out[out.size() - 1] = '='; // 20 bytes -> 27 chars + one pad
	return out;
}

struct PadSocket
{
	int fd = -1;
	std::string buf;
	Clock::time_point last;
};

void ClosePad(PadSocket &pad, const PadCb &on_pad)
{
	if(pad.fd < 0)
		return;
	close(pad.fd);
	pad.fd = -1;
	pad.buf.clear();
	on_pad("\"connected\":false");
}

void ForwardPadText(const std::string &text, const PadCb &on_pad)
{
	long v[7];
	const char *p = text.c_str();
	for(int i = 0; i < 7; i++)
	{
		char *end = nullptr;
		v[i] = std::strtol(p, &end, 10);
		if(end == p || (i < 6 && *end != ','))
			return;
		p = end + 1;
	}
	char out[160];
	std::snprintf(out, sizeof(out), "\"s\":[%ld,%ld,%ld,%ld,%ld,%ld,%ld]", v[0], v[1], v[2], v[3], v[4], v[5], v[6]);
	on_pad(out);
}

std::string JsonString(const std::string &s)
{
	std::string out = "\"";
	for(char c : s)
	{
		if(c == '"' || c == '\\')
		{
			out.push_back('\\');
			out.push_back(c);
		}
		else if((unsigned char)c < 0x20)
			out.push_back(' ');
		else
			out.push_back(c);
	}
	out.push_back('"');
	return out;
}

// Tells the phone to show or hide its text box, if that changed.
void FlushKeyboard(PadSocket &pad, const PadCb &on_pad)
{
	std::string msg;
	{
		std::lock_guard<std::mutex> lock(g_mutex);
		if(!g_keyboard_dirty)
			return;
		g_keyboard_dirty = false;
		msg = g_keyboard_open ? "{\"k\":true,\"t\":" + JsonString(g_keyboard_text) + "}" : std::string("{\"k\":false}");
	}
	std::string frame(1, (char)0x81);
	if(msg.size() <= 125)
		frame.push_back((char)msg.size());
	else
	{
		frame.push_back((char)126);
		frame.push_back((char)((msg.size() >> 8) & 0xff));
		frame.push_back((char)(msg.size() & 0xff));
	}
	if(!WriteAll(pad.fd, frame + msg))
		ClosePad(pad, on_pad);
}

// Reads what is available and handles complete frames. Client frames are
// always masked and short; anything else closes the socket.
void ServicePad(PadSocket &pad, const PadCb &on_pad, const KeyboardCb &on_keyboard)
{
	char tmp[512];
	ssize_t n = recv(pad.fd, tmp, sizeof(tmp), 0);
	if(n == 0 || (n < 0 && !WouldBlock(errno)))
	{
		ClosePad(pad, on_pad);
		return;
	}
	if(n < 0)
		return;
	pad.buf.append(tmp, (size_t)n);
	pad.last = Clock::now();
	while(pad.buf.size() >= 2)
	{
		unsigned char b0 = (unsigned char)pad.buf[0], b1 = (unsigned char)pad.buf[1];
		size_t len = b1 & 0x7f;
		size_t mask = 2; // where the masking key starts
		if(len == 126)
		{
			if(pad.buf.size() < 4)
				return;
			len = ((size_t)(unsigned char)pad.buf[2] << 8) | (unsigned char)pad.buf[3];
			mask = 4;
		}
		if(!(b1 & 0x80) || (b1 & 0x7f) == 127 || len > kMaxFrame || (b0 & 0x0f) == 8)
		{
			ClosePad(pad, on_pad);
			return;
		}
		if(pad.buf.size() < mask + 4 + len)
			return;
		std::string data = pad.buf.substr(mask + 4, len);
		for(size_t i = 0; i < len; i++)
			data[i] = (char)(data[i] ^ pad.buf[mask + (i % 4)]);
		pad.buf.erase(0, mask + 4 + len);
		if((b0 & 0x0f) != 1)
			continue;
		if(!data.empty() && data[0] == 'k')
		{
			if(on_keyboard)
				on_keyboard(data);
		}
		else
			ForwardPadText(data, on_pad);
	}
}

void HandleClient(int fd, const RedirectCb &on_redirect, PadSocket &pad, const PadCb &on_pad, bool &keep_open)
{
	// Phone browsers open spare connections that stay silent; keep the wait
	// short while a controller is connected so its input is not delayed.
	auto deadline = Clock::now() + std::chrono::milliseconds(pad.fd >= 0 ? 600 : 1500);
	std::string buf;
	size_t head_end = std::string::npos;
	while((head_end = buf.find("\r\n\r\n")) == std::string::npos)
	{
		if(buf.size() > 16384 || !ReadMore(fd, buf, deadline))
			return;
	}
	std::string head = buf.substr(0, head_end + 2); // keeps the final CRLF of the last header
	size_t line_end = head.find("\r\n");
	std::string line = head.substr(0, line_end);
	size_t sp1 = line.find(' '), sp2 = line.find(' ', sp1 + 1);
	if(sp1 == std::string::npos || sp2 == std::string::npos)
	{
		WriteAll(fd, Json(400, "{\"ok\":false}"));
		return;
	}
	std::string method = line.substr(0, sp1);
	std::string path = line.substr(sp1 + 1, sp2 - sp1 - 1);
	std::string query;
	size_t q = path.find('?');
	if(q != std::string::npos)
	{
		query = path.substr(q + 1);
		path = path.substr(0, q);
	}

	size_t content_len = 0;
	std::string cl = Header(head, "content-length");
	if(!cl.empty())
		content_len = (size_t)std::strtoul(cl.c_str(), nullptr, 10);
	if(content_len > 8192)
	{
		WriteAll(fd, Json(413, "{\"ok\":false}"));
		return;
	}
	std::string body = buf.substr(head_end + 4);
	while(body.size() < content_len)
	{
		if(!ReadMore(fd, body, deadline))
			return;
	}
	body.resize(content_len);

	if(method == "GET" && (path == "/" || path == "/index.html"))
	{
		WriteAll(fd, Response(200, "text/html; charset=utf-8", kPhonePage));
		return;
	}
	if(method == "GET" && path == "/pad")
	{
		WriteAll(fd, Response(200, "text/html; charset=utf-8", kPadPage));
		return;
	}
	if(method == "GET" && path == "/ws")
	{
		std::string key = Header(head, "sec-websocket-key");
		std::string given = query.compare(0, 5, "code=") == 0 ? query.substr(5) : "";
		if(key.empty() || CheckCode(given) != 0)
		{
			WriteAll(fd, Json(403, "{\"ok\":false}"));
			return;
		}
		if(!WriteAll(fd, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
			"Sec-WebSocket-Accept: " + WsAccept(key) + "\r\n\r\n"))
			return;
		ClosePad(pad, on_pad); // the newest phone wins
		pad.fd = fd;
		pad.last = Clock::now();
		keep_open = true;
		on_pad("\"connected\":true");
		{
			std::lock_guard<std::mutex> lock(g_mutex);
			g_keyboard_dirty = g_keyboard_open; // a text box may already be waiting
		}
		return;
	}
	if(path == "/api/status" || path == "/api/psn")
	{
		int c = CheckCode(Header(head, "x-code"));
		if(c != 0)
		{
			WriteAll(fd, Json(403, c == 2 ? "{\"ok\":false,\"error\":\"locked\"}" : "{\"ok\":false,\"error\":\"code\"}"));
			return;
		}
		if(method == "GET" && path == "/api/status")
		{
			std::string info;
			{
				std::lock_guard<std::mutex> lock(g_mutex);
				info = g_info;
			}
			WriteAll(fd, Json(200, "{\"ok\":true,\"info\":" + info + "}"));
			return;
		}
		if(method == "POST" && path == "/api/psn")
		{
			if(body.empty())
			{
				WriteAll(fd, Json(400, "{\"ok\":false,\"error\":\"empty\"}"));
				return;
			}
			WriteAll(fd, Json(200, "{\"ok\":true}"));
			if(on_redirect)
				on_redirect(body);
			return;
		}
	}
	WriteAll(fd, Json(404, "{\"ok\":false}"));
}

void ServerThread(int port, int generation, RedirectCb on_redirect, StateCb on_state, PadCb on_pad, KeyboardCb on_keyboard)
{
#ifdef SOCK_NONBLOCK
	int srv = socket(AF_INET, SOCK_STREAM | SOCK_NONBLOCK, 0);
#else
	int srv = socket(AF_INET, SOCK_STREAM, 0);
	if(srv >= 0) // native test builds (the TV has no fcntl)
		fcntl(srv, F_SETFL, O_NONBLOCK);
#endif
	if(srv < 0)
	{
		on_state("\"listening\":false,\"error\":\"socket\"");
		return;
	}
	int one = 1;
	setsockopt(srv, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
	struct sockaddr_in addr;
	std::memset(&addr, 0, sizeof(addr));
	addr.sin_family = AF_INET;
	addr.sin_addr.s_addr = htonl(INADDR_ANY);
	addr.sin_port = htons((uint16_t)port);
	// After a Stop() the previous thread may still hold the port for a moment.
	int bound = bind(srv, (struct sockaddr *)&addr, sizeof(addr));
	for(int i = 0; bound < 0 && i < 10 && g_generation.load() == generation; i++)
	{
		std::this_thread::sleep_for(std::chrono::milliseconds(200));
		bound = bind(srv, (struct sockaddr *)&addr, sizeof(addr));
	}
	if(bound < 0)
	{
		on_state("\"listening\":false,\"error\":\"bind\"");
		close(srv);
		return;
	}
	if(listen(srv, 4) < 0)
	{
		on_state("\"listening\":false,\"error\":\"listen\"");
		close(srv);
		return;
	}
	on_state("\"listening\":true");
	PadSocket pad;
	while(g_running.load() && g_generation.load() == generation)
	{
		if(pad.fd >= 0)
		{
			struct pollfd p;
			p.fd = pad.fd; p.events = POLLIN; p.revents = 0;
			if(poll(&p, 1, 20) > 0)
				ServicePad(pad, on_pad, on_keyboard);
			if(pad.fd >= 0)
				FlushKeyboard(pad, on_pad);
			if(pad.fd >= 0 && Clock::now() - pad.last > std::chrono::seconds(4))
				ClosePad(pad, on_pad); // the page sends a heartbeat several times a second
		}
		else
			std::this_thread::sleep_for(std::chrono::milliseconds(50));
		int cfd = accept(srv, nullptr, nullptr);
		if(cfd < 0)
			continue;
		bool keep_open = false;
		HandleClient(cfd, on_redirect, pad, on_pad, keep_open);
		if(!keep_open)
			close(cfd);
	}
	ClosePad(pad, on_pad);
	close(srv);
	on_state("\"listening\":false,\"error\":\"stopped\"");
}

} // namespace

void Start(int port, const std::string &code, const RedirectCb &on_redirect, const StateCb &on_state, const PadCb &on_pad, const KeyboardCb &on_keyboard)
{
	{
		std::lock_guard<std::mutex> lock(g_mutex);
		g_code = code;
		g_failures = 0;
		g_locked_until = Clock::time_point::min();
	}
	if(g_running.load())
		return; // already listening: only the code changed
	g_running = true;
	int gen = ++g_generation;
	std::thread(ServerThread, port, gen, on_redirect, on_state, on_pad, on_keyboard).detach();
}

void SetKeyboard(bool open, const std::string &text)
{
	std::lock_guard<std::mutex> lock(g_mutex);
	if(!open && !g_keyboard_open)
		return;
	g_keyboard_open = open;
	g_keyboard_text = open ? text.substr(0, kMaxFrame / 2) : std::string();
	g_keyboard_dirty = true;
}

void SetInfo(const std::string &json)
{
	std::lock_guard<std::mutex> lock(g_mutex);
	g_info = json.empty() ? "{}" : json;
}

void Stop()
{
	g_running = false;
	++g_generation;
}

} // namespace httpd
