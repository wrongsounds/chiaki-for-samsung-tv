// chiaki-tizen: bridge between chiaki-ng's core library and the Tizen web
// app's JavaScript. Exposes a small C ABI (ct_*) that JS calls via
// Module.ccall, and pushes events back to JS as JSON through
// window.ChiakiTizen._onEvent().
//
// Threading model:
//   - The module is linked with -s PROXY_TO_PTHREAD, so main() and every
//     ct_* entry point run off the browser main thread (a requirement of
//     the Tizen Sockets Extension).
//   - chiaki spawns its own pthreads for session/ctrl/takion/discovery.
//   - Events cross back to the JS main thread via MAIN_THREAD_EM_ASM
//     (synchronous — see the comment in EmitJson() for why the async
//     variant silently corrupted every event this bridge sends).

#include <chiaki/session.h>
#include <chiaki/discoveryservice.h>
#include <chiaki/regist.h>
#include <chiaki/opusdecoder.h>
#include <chiaki/opusencoder.h>
#include <chiaki/base64.h>
#include <chiaki/sock.h>
#include <chiaki/stoppipe.h>
#include <chiaki/log.h>
#include <chiaki/orientation.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cerrno>
#include <atomic>
#include <cmath>
#include <string>
#include <memory>
#include <functional>
#include <thread>
#include <vector>
#include <chrono>

#include <sys/socket.h>
#include <sys/select.h>
#include <netinet/in.h>
#include <arpa/inet.h>
#include <poll.h>
#include <algorithm>
#include <unistd.h>
#include <mbedtls/base64.h>

#include "emss_player.hh"
#include "holepunch_bridge.h"
// PSN over-the-internet transport (promoted from the verified spikes)
#include "net/ws_client.h"
#include "net/http_client.h"
#include "net/stun.h"
#include "net/punch.h"

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#include <emscripten/threading.h>
#define CT_EXPORT extern "C" EMSCRIPTEN_KEEPALIVE
// TEMPORARY: routes a checkpoint string into the same on-screen HUD trail
// driven by window.__ctReport in index.html. ct_init() runs on a proxied
// pthread worker, where `window`/`__ctReport` don't exist (worker global
// scope is `self`), so this has to cross back to the main thread the same
// way EmitJson() below already does. Remove once the "unreachable" crash
// inside ct_init()'s call chain is diagnosed.
#define CT_CHECKPOINT(msg) MAIN_THREAD_ASYNC_EM_ASM({ \
		if (typeof __ctReport === 'function') \
			__ctReport('ct_init', UTF8ToString($0)); \
	}, msg)
// TEMPORARY: every ct_* entry point except ct_init() is called directly via
// Module.cwrap from JS UI handlers (button presses, etc.), i.e. on the real
// browser main thread — not the pthread worker main()/ct_init() run on.
// Confirmed for real: Samsung's Tizen Sockets Extension explicitly throws
// "Cannot call host binding function from JS" when chiaki_regist_start()
// (reached from ct_regist_start(), called this way) tries to open a socket.
//
// First attempt used emscripten_sync_run_in_main_runtime_thread_(), which
// turned out to be a no-op here: per its own doc comment, "if this thread
// is the main thread, the operation is immediately performed" — and we ARE
// already on the main thread when calling it from ct_regist_start(), so it
// just ran inline, same broken thread as before.
//
// What we actually need is emscripten_async_queue_on_thread_(), which can
// target an arbitrary specific pthread_t (g_worker_thread) rather than "the
// main thread". It's async-only, and that's a hard requirement, not just
// an inconvenience: the browser main thread can never synchronously block
// waiting on a worker (same restriction that made blocking calls dangerous
// everywhere else in this investigation) — it has to stay free to receive
// the worker's response. So every dispatched trampoline must report its
// result back via EmitEvent (safe now that EmitJson is synchronous the
// other direction) instead of returning a value to the caller.
//
// argsPtr must be heap-allocated by the caller (not stack/local) — this
// call returns before the worker ever runs the trampoline, so anything
// stack-scoped at the call site would be long gone by then. The trampoline
// is responsible for freeing it once done.
#define CT_DISPATCH_TO_WORKER(trampoline, argsPtr) \
	emscripten_async_queue_on_thread(g_worker_thread, EM_FUNC_SIG_VI, (trampoline), nullptr, (void *)(argsPtr))
#else
// Native syntax-check build: EM_ASM becomes a no-op.
#define CT_EXPORT extern "C"
#define MAIN_THREAD_ASYNC_EM_ASM(code, ...) do {} while(0)
#define MAIN_THREAD_EM_ASM(code, ...) do {} while(0)
#define CT_CHECKPOINT(msg) do {} while(0)
#define CT_DISPATCH_TO_WORKER(trampoline, argsPtr) (trampoline)((void *)(argsPtr))
#endif

// Phone sign-in server (httpd.cc)
namespace httpd
{
void Start(int port, const std::string &code, const std::function<void(const std::string &)> &on_redirect,
	const std::function<void(const std::string &)> &on_state,
	const std::function<void(const std::string &)> &on_pad,
	const std::function<void(const std::string &)> &on_keyboard);
void SetKeyboard(bool open, const std::string &text);
void SetInfo(const std::string &json);
void Stop();
}

namespace
{

// ---------------------------------------------------------------------------
// Event channel to JS
// ---------------------------------------------------------------------------

void EmitJson(const std::string &json)
{
#ifdef __EMSCRIPTEN__
	// Was MAIN_THREAD_ASYNC_EM_ASM, which queues the JS callback and returns
	// immediately without waiting for the main thread to run it. json.c_str()
	// points into this function's own stack frame (small strings like
	// {"type":"ready"} live inline via SSO), which becomes invalid the
	// instant EmitJson() returns — i.e. before the main thread ever gets to
	// it. By the time UTF8ToString($0) actually runs, it's reading
	// stack memory that's very likely already been overwritten by whatever
	// the caller did next (e.g. the very next CT_CHECKPOINT call). The
	// resulting garbage fails JSON.parse() in _onEvent(), which is caught
	// and silently swallowed — explaining why "ready" (and every other
	// event this function sends: discoveryHosts, registFinished, etc.)
	// could complete on the C++ side but never actually arrive in JS.
	// MAIN_THREAD_EM_ASM blocks this worker until the main thread has
	// actually finished running the callback, keeping json alive throughout.
	MAIN_THREAD_EM_ASM({
		if(typeof window !== 'undefined' && window.ChiakiTizen && window.ChiakiTizen._onEvent)
			window.ChiakiTizen._onEvent(UTF8ToString($0));
	}, json.c_str());
#else
	std::fprintf(stderr, "[event] %s\n", json.c_str());
#endif
}

std::string JsonEscape(const char *s)
{
	std::string out;
	if(!s)
		return out;
	for(const char *p = s; *p; p++)
	{
		switch(*p)
		{
			case '"': out += "\\\""; break;
			case '\\': out += "\\\\"; break;
			case '\n': out += "\\n"; break;
			case '\r': out += "\\r"; break;
			case '\t': out += "\\t"; break;
			default:
				if(static_cast<unsigned char>(*p) < 0x20)
				{
					char buf[8];
					std::snprintf(buf, sizeof(buf), "\\u%04x", *p);
					out += buf;
				}
				else
					out += *p;
		}
	}
	return out;
}

void EmitEvent(const char *type, const std::string &payload_json_fields = "")
{
	std::string json = "{\"type\":\"";
	json += type;
	json += "\"";
	if(!payload_json_fields.empty())
	{
		json += ",";
		json += payload_json_fields;
	}
	json += "}";
	EmitJson(json);
}

// El audio de hápticos del DualSense no se puede reproducir en el mando por
// Bluetooth desde la tele; se resume a una intensidad de vibración (0-255 por
// lado) como hace chiaki-ng con mandos sin altavoz háptico.
static void HapticsFrameCb(uint8_t *buf, size_t buf_size, void *user)
{
	static uint64_t last_emit = 0;
	static unsigned peak_l = 0, peak_r = 0;
	const size_t frame = 2 * sizeof(int16_t);
	size_t n = buf_size / frame;
	if(n == 0)
		return;
	uint64_t suml = 0, sumr = 0;
	for(size_t i = 0; i < n; i++)
	{
		int16_t l, r;
		memcpy(&l, buf + i * frame, sizeof(l));
		memcpy(&r, buf + i * frame + sizeof(l), sizeof(r));
		suml += l < 0 ? -l : l;
		sumr += r < 0 ? -r : r;
	}
	unsigned l8 = (unsigned)((suml / n) / 48);
	unsigned r8 = (unsigned)((sumr / n) / 48);
	if(l8 > 255) l8 = 255;
	if(r8 > 255) r8 = 255;
	if(l8 > peak_l) peak_l = l8;
	if(r8 > peak_r) peak_r = r8;
	uint64_t now = (uint64_t)std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
	if(now - last_emit < 40)
		return;
	last_emit = now;
	char fields[64];
	std::snprintf(fields, sizeof(fields), "\"l\":%u,\"r\":%u", peak_l, peak_r);
	peak_l = peak_r = 0;
	EmitEvent("haptic", fields);
}

// ---------------------------------------------------------------------------
// Global state (a Tizen TV app streams exactly one session at a time)
// ---------------------------------------------------------------------------

struct BridgeState
{
	ChiakiLog log;

	// session
	ChiakiSession session;
	bool session_active = false;
	ChiakiOpusDecoder opus_decoder;
	bool opus_decoder_active = false;
	// Party chat microphone (see ct_mic_init below). Matches chiaki-ng's own
	// desktop GUI: 48 kHz, stereo (mono input is duplicated into both
	// channels), 480-sample (10 ms) frames — gui/src/streamsession.cpp,
	// MICROPHONE_SAMPLES.
	ChiakiOpusEncoder opus_encoder;
	bool opus_encoder_active = false;
	bool mic_connected = false;
	bool mic_muted = true;
	std::unique_ptr<chiaki_tizen::EmssPlayer> player;
	ChiakiControllerState controller_state;

	// discovery
	ChiakiDiscoveryService discovery;
	bool discovery_active = false;

	// registration
	ChiakiRegist regist;
	bool regist_active = false;

	// PSN remote-play transport (over-the-internet)
	ws_client *psn_ws = nullptr;
	std::thread psn_ws_thread;
	std::atomic<bool> psn_ws_running{false};
	int psn_ctrl_fd = -1;
	int psn_data_fd = -1;

	// live stream stats (for the on-screen HUD)
	unsigned stream_w = 0, stream_h = 0, stream_fps = 0;
	bool stream_hdr = false;
	uint64_t stat_bytes = 0, stat_frames = 0;
	// Mediciones finas (por intervalo de ~1 s): huecos entre fotogramas recibidos,
	// fotogramas perdidos/recuperados que informa el receptor de vídeo.
	std::chrono::steady_clock::time_point stat_last_frame;
	bool stat_have_last = false;
	double stat_gap_sum = 0, stat_gap_sq = 0, stat_gap_max = 0;
	uint64_t stat_gap_n = 0, stat_lost = 0, stat_recovered = 0;
	std::chrono::steady_clock::time_point stat_t0;
	bool first_video_reported = false;
	bool first_audio_reported = false;
	std::atomic<uint64_t> video_samples{0};
	std::atomic<uint64_t> audio_frames{0};
	std::atomic<uint64_t> video_append_failures{0};
	std::atomic<uint64_t> frames_lost_total{0};
};

BridgeState *g_state = nullptr;
// UI preference only; no platform calls on the browser thread.
std::atomic<bool> g_ultra_low_latency{true};
// Ask the console to send its text fields to us (typed on the phone).
std::atomic<bool> g_phone_keyboard{false};

// TEMPORARY: the pthread worker main()/ct_init() run on — every ct_* entry
// point that can touch a socket needs to actually execute here, not
// wherever JS happened to call it from (see CT_DISPATCH_TO_WORKER).
// Captured once in main(), which is on this exact thread by construction.
#ifdef __EMSCRIPTEN__
pthread_t g_worker_thread;
#endif

// Generic closure dispatch onto the worker: capture argument copies
// (std::string by value for anything the caller only guarantees for the
// duration of the cwrap call) and run the whole body over there. chiaki-ng
// copies what it keeps (regist strdups info.host, discoveryservice strdups
// send_host, session resolves the host to addrinfos during init), so
// captures only need to outlive the dispatched call itself — which the
// heap-allocated std::function guarantees.
void ClosureTrampoline(void *p)
{
	auto *fn = static_cast<std::function<void()> *>(p);
	(*fn)();
	delete fn;
}

void DispatchToWorker(std::function<void()> fn)
{
	CT_DISPATCH_TO_WORKER(ClosureTrampoline, new std::function<void()>(std::move(fn)));
}

// Contadores de recuperación de red (los lee el evento streamStats).
static std::atomic<unsigned> g_cnt_resend{0}, g_cnt_fec{0}, g_cnt_idr{0};

// Motivo del último fallo de emparejamiento, sacado de los logs de regist.c:
// esa librería no lo expone en ChiakiRegistEvent, solo lo registra como texto.
// RegistStartImpl lo reinicia a "unknown" antes de cada intento; LogCb lo
// actualiza según lo que vea; RegistCb lo lee al terminar con fallo.
static std::atomic<int> g_regist_fail_reason{0};
enum {
	REGIST_FAIL_UNKNOWN = 0,
	REGIST_FAIL_NETWORK = 1,
	REGIST_FAIL_TIMEOUT = 2,
	REGIST_FAIL_PIN = 3,
	REGIST_FAIL_ACCOUNT = 4,
	REGIST_FAIL_IN_USE = 5,
	REGIST_FAIL_VERSION = 6,
};
static const char *RegistFailReasonStr(int reason)
{
	switch(reason)
	{
		case REGIST_FAIL_NETWORK: return "network";
		case REGIST_FAIL_TIMEOUT: return "timeout";
		case REGIST_FAIL_PIN: return "pin";
		case REGIST_FAIL_ACCOUNT: return "account";
		case REGIST_FAIL_IN_USE: return "in_use";
		case REGIST_FAIL_VERSION: return "version";
		default: return "unknown";
	}
}

// Medidas del audio (se leen y reinician en cada streamStats).
static std::atomic<unsigned> g_audio_plc{0};
static std::atomic<long long> g_audio_gap_max_us{0}, g_audio_last_us{0};
static std::atomic<unsigned> g_audio_gaps40{0};
static ChiakiAudioSinkFrame g_orig_audio_frame_cb = nullptr;
static void *g_orig_audio_user = nullptr;
// Cuenta las tramas de audio "reconstruidas" (el receptor entrega tamaño 0 cuando falta
// un paquete y el decodificador Opus lo oculta) y los huecos entre tramas.
static void CountingAudioCb(uint8_t *buf, size_t buf_size, void *user)
{
	(void)user;
	if(buf_size == 0)
		g_audio_plc.fetch_add(1, std::memory_order_relaxed);
	if(g_orig_audio_frame_cb)
		g_orig_audio_frame_cb(buf, buf_size, g_orig_audio_user);
}

void LogCb(ChiakiLogLevel level, const char *msg, void *user)
{
	(void)user;
	if(msg)
	{
		// Motivo del emparejamiento, en orden: lo de más abajo pisa lo de
		// arriba, así que el último log visto (el más concreto, normalmente)
		// es el que queda. Frases literales de regist.c/session.c.
		if(std::strstr(msg, "Regist connect failed") ||
			std::strstr(msg, "Regist failed to getaddrinfo") ||
			std::strstr(msg, "Regist search failed") ||
			std::strstr(msg, "eventually failed to connect"))
			g_regist_fail_reason.store(REGIST_FAIL_NETWORK, std::memory_order_relaxed);
		else if(std::strstr(msg, "Regist timed out"))
			g_regist_fail_reason.store(REGIST_FAIL_TIMEOUT, std::memory_order_relaxed);
		else if(std::strstr(msg, "Regist failed, probably invalid PIN"))
			g_regist_fail_reason.store(REGIST_FAIL_PIN, std::memory_order_relaxed);
		else if(std::strstr(msg, "Invalid PSN ID"))
			g_regist_fail_reason.store(REGIST_FAIL_ACCOUNT, std::memory_order_relaxed);
		else if(std::strstr(msg, "Remote is already in use"))
			g_regist_fail_reason.store(REGIST_FAIL_IN_USE, std::memory_order_relaxed);
		else if(std::strstr(msg, "RP-Version mismatch"))
			g_regist_fail_reason.store(REGIST_FAIL_VERSION, std::memory_order_relaxed);
	}
	if(msg)
	{
		if(std::strstr(msg, "Takion Send Buffer re-sending packet"))
			g_cnt_resend.fetch_add(1, std::memory_order_relaxed);
		else if(std::strstr(msg, "Video FEC failure") || std::strstr(msg, "FEC failed"))
			g_cnt_fec.fetch_add(1, std::memory_order_relaxed);
		else if(std::strstr(msg, "Requested key stream for key pos"))
			g_cnt_idr.fetch_add(1, std::memory_order_relaxed);
	}
	// The Takion reliable-UDP layer can emit these every 100-200ms per
	// packet while the stream is running. On TV the debug HUD is tiny and
	// expensive to repaint, so keep the high-value logs and collapse this
	// expected transport chatter to an occasional heartbeat.
	static std::atomic<unsigned> suppressed_transport_logs{0};
	if(msg && (std::strstr(msg, "Takion Send Buffer re-sending packet") ||
		std::strstr(msg, "Takion dropping data with seq num") ||
		std::strstr(msg, "Detected missing or corrupt frame") ||
		std::strstr(msg, "StreamConnection reporting corrupt frame") ||
		std::strstr(msg, "Missing unit") ||
		std::strstr(msg, "Video FEC failure") ||
		std::strstr(msg, "Failed to complete frame") ||
		std::strstr(msg, "Video receiver could not flush frame") ||
		std::strstr(msg, "Frame Processor received") ||
		std::strstr(msg, "FEC failed") ||
		std::strstr(msg, "Clamping reported packet loss") ||
		std::strstr(msg, "Requested key stream for key pos") ||
		std::strstr(msg, "Already requested a higher key pos") ||
		std::strstr(msg, "Takion Send Buffer overflow") ||
		std::strstr(msg, "CTRL RECEIVED") ||
		std::strstr(msg, "Ctrl received Heartbeat") ||
		std::strstr(msg, "offset 0  1  2  3  4  5  6") ||
		std::strstr(msg, "     0 ") ||
		std::strstr(msg, "0123456789abcdef")))
	{
		unsigned count = suppressed_transport_logs.fetch_add(1, std::memory_order_relaxed) + 1;
		if((count & 0x7f) == 0)
			std::fprintf(stderr, "[chiaki:%c] suppressed %u repeated stream recovery logs\n",
				chiaki_log_level_char(level), count);
		return;
	}
	std::fprintf(stderr, "[chiaki:%c] %s\n", chiaki_log_level_char(level), msg);
}

// ---------------------------------------------------------------------------
// Session callbacks (invoked on chiaki's threads)
// ---------------------------------------------------------------------------

bool VideoSampleCb(uint8_t *buf, size_t buf_size, int32_t frames_lost, bool frame_recovered, void *user)
{
	auto *state = static_cast<BridgeState *>(user);
	if(!state->player)
		return true;

	state->video_samples++;
	if(!state->first_video_reported)
	{
		state->first_video_reported = true;
		char fields[128];
		std::snprintf(fields, sizeof(fields),
			"\"name\":\"firstVideo\",\"bytes\":%zu,\"lost\":%d,\"recovered\":%s",
			buf_size, frames_lost, frame_recovered ? "true" : "false");
		EmitEvent("streamMilestone", fields);
	}

	// Live stats for the HUD: accumulate bytes/frames, emit ~1×/sec.
	state->stat_bytes += buf_size;
	state->stat_frames++;
	auto now = std::chrono::steady_clock::now();
	if(frames_lost > 0)
		state->stat_lost += (uint64_t)frames_lost;
	if(frame_recovered)
		state->stat_recovered++;
	if(state->stat_have_last)
	{
		double gap = std::chrono::duration<double, std::milli>(now - state->stat_last_frame).count();
		state->stat_gap_sum += gap;
		state->stat_gap_sq += gap * gap;
		if(gap > state->stat_gap_max)
			state->stat_gap_max = gap;
		state->stat_gap_n++;
	}
	state->stat_last_frame = now;
	state->stat_have_last = true;
	double elapsed = std::chrono::duration<double>(now - state->stat_t0).count();
	if(elapsed >= 1.0)
	{
		int kbps = (int)((state->stat_bytes * 8.0 / 1000.0) / elapsed + 0.5);
		int fps = (int)(state->stat_frames / elapsed + 0.5);
		double gap_avg = state->stat_gap_n ? state->stat_gap_sum / state->stat_gap_n : 0;
		double gap_var = state->stat_gap_n ? state->stat_gap_sq / state->stat_gap_n - gap_avg * gap_avg : 0;
		double gap_std = gap_var > 0 ? std::sqrt(gap_var) : 0;
		double v_drift = 0, a_drift = 0, av_start = 0;
		state->player->GetAvClocks(&v_drift, &a_drift, &av_start);
		char fields[704];
		std::snprintf(fields, sizeof(fields),
			"\"kbps\":%d,\"fps\":%d,\"width\":%u,\"height\":%u,\"hdr\":%s,"
			"\"gapMax\":%.1f,\"gapStd\":%.1f,\"lost\":%llu,\"recovered\":%llu,"
			"\"resend\":%u,\"fec\":%u,\"idr\":%u,"
			"\"vaSkew\":%.1f,\"aWall\":%.1f,\"avStart\":%.1f,\"aGapMax\":%.1f,\"aGaps40\":%u,\"aPlc\":%u,\"aFail\":%llu",
			kbps, fps, state->stream_w, state->stream_h,
			state->stream_hdr ? "true" : "false",
			state->stat_gap_max, gap_std,
			(unsigned long long)state->stat_lost, (unsigned long long)state->stat_recovered,
			g_cnt_resend.exchange(0, std::memory_order_relaxed),
			g_cnt_fec.exchange(0, std::memory_order_relaxed),
			g_cnt_idr.exchange(0, std::memory_order_relaxed),
			v_drift, a_drift, av_start,
			g_audio_gap_max_us.exchange(0) / 1000.0, g_audio_gaps40.exchange(0), g_audio_plc.exchange(0),
			(unsigned long long)state->player->audio_append_failures());
		EmitEvent("streamStats", fields);
		state->stat_bytes = 0;
		state->stat_frames = 0;
		state->stat_gap_sum = state->stat_gap_sq = state->stat_gap_max = 0;
		state->stat_gap_n = state->stat_lost = state->stat_recovered = 0;
		state->stat_t0 = now;
	}

	// Returning false makes chiaki report frame corruption and request an
	// IDR frame from the console — exactly what we want both before the
	// first key frame and after an append failure.
	bool ok = state->player->PushVideoAccessUnit(buf, buf_size, frames_lost);
	if(!ok)
		state->video_append_failures++;
	if(frames_lost > 0)
		state->frames_lost_total += static_cast<uint64_t>(frames_lost);
	if(!ok || frames_lost || frame_recovered)
	{
		std::fprintf(stderr,
			"[ct_av] video sample issue size=%zu ok=%d lost=%d recovered=%d\n",
			buf_size, ok ? 1 : 0, frames_lost, frame_recovered ? 1 : 0);
		char fields[160];
		std::snprintf(fields, sizeof(fields),
			"\"kind\":\"video\",\"ok\":%s,\"bytes\":%zu,\"lost\":%d,\"recovered\":%s",
			ok ? "true" : "false", buf_size, frames_lost,
			frame_recovered ? "true" : "false");
		EmitEvent("streamIssue", fields);
	}
	return ok;
}

void OpusSettingsCb(uint32_t channels, uint32_t rate, void *user)
{
	auto *state = static_cast<BridgeState *>(user);
	if(!state->player)
		return;
	chiaki_tizen::AudioConfig cfg;
	cfg.channels = channels;
	cfg.sample_rate = rate;
	state->player->SetAudioConfig(cfg);
	char fields[96];
	std::snprintf(fields, sizeof(fields), "\"channels\":%u,\"rate\":%u", channels, rate);
	EmitEvent("audioSettings", fields);
}

	void OpusFrameCb(int16_t *buf, size_t samples_count, void *user)
	{
	auto *state = static_cast<BridgeState *>(user);
	if(!state->player)
		return;
	unsigned channels = state->opus_decoder.audio_header.channels;
	if(channels == 0)
		channels = 2;
	state->audio_frames++;
	{
		long long now_us = std::chrono::duration_cast<std::chrono::microseconds>(
			std::chrono::steady_clock::now().time_since_epoch()).count();
		long long last = g_audio_last_us.exchange(now_us);
		if(last > 0)
		{
			long long gap = now_us - last;
			if(gap > g_audio_gap_max_us.load())
				g_audio_gap_max_us.store(gap);
			if(gap > 40000)
				g_audio_gaps40.fetch_add(1, std::memory_order_relaxed);
		}
	}
	if(!state->first_audio_reported)
	{
		state->first_audio_reported = true;
		char fields[128];
		std::snprintf(fields, sizeof(fields),
			"\"name\":\"firstAudio\",\"samples\":%zu,\"channels\":%u",
			samples_count, channels);
		EmitEvent("streamMilestone", fields);
	}
	// opus_decode() returns samples per channel; the PCM buffer itself is
	// interleaved, and EmssPlayer expects this per-channel sample count.
		state->player->PushAudioPcm(buf, samples_count);
	}

	std::string RegisteredHostFields(ChiakiRegisteredHost *host)
	{
		char rp_key_b64[CHIAKI_RPCRYPT_KEY_SIZE * 2 + 8] = {0};
		char regist_key_b64[sizeof(host->rp_regist_key) * 2 + 8] = {0};
		chiaki_base64_encode(host->rp_key, sizeof(host->rp_key),
			rp_key_b64, sizeof(rp_key_b64));
		chiaki_base64_encode(reinterpret_cast<uint8_t *>(host->rp_regist_key),
			sizeof(host->rp_regist_key), regist_key_b64, sizeof(regist_key_b64));

		std::string fields = "\"success\":true";
		fields += ",\"serverNickname\":\"";
		fields += JsonEscape(host->server_nickname);
		fields += "\",\"rpKeyB64\":\"";
		fields += rp_key_b64;
		fields += "\",\"registKeyB64\":\"";
		fields += regist_key_b64;
		fields += "\",\"target\":";
		fields += std::to_string(static_cast<int>(host->target));
		return fields;
	}

	void SessionEventCb(ChiakiEvent *event, void *user)
	{
	auto *state = static_cast<BridgeState *>(user);
	switch(event->type)
	{
		case CHIAKI_EVENT_CONNECTED:
			EmitEvent("connected");
			break;
		case CHIAKI_EVENT_LOGIN_PIN_REQUEST:
		{
			std::string fields = "\"incorrect\":";
			fields += event->login_pin_request.pin_incorrect ? "true" : "false";
			EmitEvent("loginPinRequest", fields);
			break;
		}
		case CHIAKI_EVENT_RUMBLE:
		{
			char fields[64];
			std::snprintf(fields, sizeof(fields), "\"left\":%u,\"right\":%u",
				event->rumble.left, event->rumble.right);
			EmitEvent("rumble", fields);
			break;
		}
		case CHIAKI_EVENT_TRIGGER_EFFECTS:
		{
			// La consola manda, ya codificados, los mismos bytes de "modo + parámetros"
			// que el propio DualSense espera en su HID report de salida (tipo+10 bytes
			// por gatillo); aquí solo se pasan a hex para cruzar a JS, sin interpretarlos.
			static const char *hexd = "0123456789abcdef";
			char left_hex[23], right_hex[23];
			auto encode11 = [&](char *out, uint8_t type, const uint8_t *params)
			{
				out[0] = hexd[(type >> 4) & 0xF];
				out[1] = hexd[type & 0xF];
				for(int i = 0; i < 10; i++)
				{
					out[2 + i * 2] = hexd[(params[i] >> 4) & 0xF];
					out[3 + i * 2] = hexd[params[i] & 0xF];
				}
				out[22] = '\0';
			};
			encode11(left_hex, event->trigger_effects.type_left, event->trigger_effects.left);
			encode11(right_hex, event->trigger_effects.type_right, event->trigger_effects.right);
			std::string fields = "\"left\":\"";
			fields += left_hex;
			fields += "\",\"right\":\"";
			fields += right_hex;
			fields += "\"";
			EmitEvent("triggerEffects", fields);
			break;
		}
		case CHIAKI_EVENT_LED_COLOR:
		{
			char fields[48];
			std::snprintf(fields, sizeof(fields), "\"r\":%u,\"g\":%u,\"b\":%u",
				event->led_state[0], event->led_state[1], event->led_state[2]);
			EmitEvent("ledColor", fields);
			break;
		}
		case CHIAKI_EVENT_KEYBOARD_OPEN:
			httpd::SetKeyboard(true, event->keyboard.text_str ? event->keyboard.text_str : "");
			EmitEvent("keyboard", "\"open\":true");
			break;
		case CHIAKI_EVENT_KEYBOARD_REMOTE_CLOSE:
			httpd::SetKeyboard(false, "");
			EmitEvent("keyboard", "\"open\":false");
			break;
		case CHIAKI_EVENT_PLAYER_INDEX:
		{
			char fields[32];
			std::snprintf(fields, sizeof(fields), "\"index\":%u", event->player_index);
			EmitEvent("playerIndex", fields);
			break;
		}
			case CHIAKI_EVENT_QUIT:
		{
			httpd::SetKeyboard(false, "");
			if(state)
			{
				char summary[224];
				std::snprintf(summary, sizeof(summary),
					"\"videoSamples\":%llu,\"audioFrames\":%llu,"
					"\"videoAppendFailures\":%llu,\"framesLostTotal\":%llu",
					static_cast<unsigned long long>(state->video_samples.load()),
					static_cast<unsigned long long>(state->audio_frames.load()),
					static_cast<unsigned long long>(state->video_append_failures.load()),
					static_cast<unsigned long long>(state->frames_lost_total.load()));
				EmitEvent("streamSummary", summary);
			}
			std::string fields = "\"reason\":\"";
			fields += JsonEscape(chiaki_quit_reason_string(event->quit.reason));
			fields += "\",\"isError\":";
			fields += chiaki_quit_reason_is_error(event->quit.reason) ? "true" : "false";
				EmitEvent("quit", fields);
				break;
			}
			case CHIAKI_EVENT_REGIST:
			{
				std::string fields = RegisteredHostFields(&event->host);
				EmitEvent("autoRegistFinished", fields);
				break;
			}
			case CHIAKI_EVENT_NICKNAME_RECEIVED:
		{
			std::string fields = "\"nickname\":\"";
			fields += JsonEscape(event->server_nickname);
			fields += "\"";
			EmitEvent("nickname", fields);
			break;
		}
		default:
			break;
	}
}

// ---------------------------------------------------------------------------
// Discovery callback
// ---------------------------------------------------------------------------

void DiscoveryCb(ChiakiDiscoveryHost *hosts, size_t hosts_count, void *user)
{
	(void)user;
	if(g_state)
		CHIAKI_LOGI(&g_state->log, "discovery callback: %zu host(s) reported", hosts_count);
	std::string json = "{\"type\":\"discoveryHosts\",\"hosts\":[";
	for(size_t i = 0; i < hosts_count; i++)
	{
		const ChiakiDiscoveryHost &h = hosts[i];
		if(i)
			json += ",";
		json += "{";
		json += "\"state\":\"";
		json += (h.state == CHIAKI_DISCOVERY_HOST_STATE_READY) ? "ready"
			: (h.state == CHIAKI_DISCOVERY_HOST_STATE_STANDBY) ? "standby" : "unknown";
		json += "\"";
		auto add = [&json](const char *key, const char *val) {
			json += ",\"";
			json += key;
			json += "\":\"";
			json += JsonEscape(val ? val : "");
			json += "\"";
		};
		add("hostAddr", h.host_addr);
		add("hostName", h.host_name);
		add("hostType", h.host_type);
		add("hostId", h.host_id);
		add("runningApp", h.running_app_name);
		json += "}";
	}
	json += "]}";
	EmitJson(json);
}

std::string SocketProbeJson()
{
	int fd = socket(AF_INET, SOCK_DGRAM, 0);
	if(fd < 0)
	{
		int e = errno;
		char buf[160];
		std::snprintf(buf, sizeof(buf),
			"\"ok\":false,\"stage\":\"socket\",\"fd\":-1,\"errno\":%d", e);
		return std::string("{") + buf + "}";
	}

	int rcvbuf = 256 * 1024;
	int set_rcvbuf = setsockopt(fd, SOL_SOCKET, SO_RCVBUF, &rcvbuf, sizeof(rcvbuf));
	int set_rcvbuf_errno = set_rcvbuf == 0 ? 0 : errno;
	int effective_rcvbuf = 0;
	socklen_t effective_rcvbuf_len = sizeof(effective_rcvbuf);
	if(getsockopt(fd, SOL_SOCKET, SO_RCVBUF, &effective_rcvbuf, &effective_rcvbuf_len) != 0)
		effective_rcvbuf = -1;

	sockaddr_in addr{};
	addr.sin_family = AF_INET;
	addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
	addr.sin_port = 0;
	if(bind(fd, reinterpret_cast<sockaddr *>(&addr), sizeof(addr)) != 0)
	{
		int e = errno;
		close(fd);
		char buf[256];
		std::snprintf(buf, sizeof(buf),
			"\"ok\":false,\"stage\":\"bind\",\"fd\":%d,\"errno\":%d,"
			"\"setRcvbuf\":%d,\"setRcvbufErrno\":%d,\"effectiveRcvbuf\":%d",
			fd, e, set_rcvbuf, set_rcvbuf_errno, effective_rcvbuf);
		return std::string("{") + buf + "}";
	}

	sockaddr_in bound{};
	socklen_t bound_len = sizeof(bound);
	if(getsockname(fd, reinterpret_cast<sockaddr *>(&bound), &bound_len) != 0)
	{
		int e = errno;
		close(fd);
		char buf[256];
		std::snprintf(buf, sizeof(buf),
			"\"ok\":false,\"stage\":\"getsockname\",\"fd\":%d,\"errno\":%d,"
			"\"setRcvbuf\":%d,\"setRcvbufErrno\":%d,\"effectiveRcvbuf\":%d",
			fd, e, set_rcvbuf, set_rcvbuf_errno, effective_rcvbuf);
		return std::string("{") + buf + "}";
	}

	const uint8_t ping = 0x42;
	ssize_t sent = sendto(fd, &ping, sizeof(ping), 0,
		reinterpret_cast<sockaddr *>(&bound), sizeof(bound));
	int send_errno = sent == static_cast<ssize_t>(sizeof(ping)) ? 0 : errno;

	uint8_t got = 0;
	ssize_t recvd = -1;
	int recv_errno = 0;
	for(int i = 0; i < 20; i++)
	{
		fd_set readable;
		FD_ZERO(&readable);
		FD_SET(fd, &readable);
		timeval timeout{0, 5000};
		int ready = select(fd + 1, &readable, nullptr, nullptr, &timeout);
		if(ready == 0) continue;
		if(ready < 0) { recv_errno = errno; break; }
		recvd = recvfrom(fd, &got, sizeof(got), 0, nullptr, nullptr);
		if(recvd > 0)
		{
			recv_errno = 0;
			break;
		}
		recv_errno = errno;
		std::this_thread::sleep_for(std::chrono::milliseconds(5));
	}
	close(fd);

	bool ok = sent == static_cast<ssize_t>(sizeof(ping)) && recvd == 1 && got == ping;
	char buf[384];
	std::snprintf(buf, sizeof(buf),
		"\"ok\":%s,\"stage\":\"%s\",\"fd\":%d,\"port\":%u,"
		"\"setRcvbuf\":%d,\"setRcvbufErrno\":%d,\"effectiveRcvbuf\":%d,"
		"\"sent\":%zd,\"sendErrno\":%d,\"received\":%zd,\"recvErrno\":%d",
		ok ? "true" : "false", ok ? "ok" : "send-recv", fd,
		static_cast<unsigned>(ntohs(bound.sin_port)),
		set_rcvbuf, set_rcvbuf_errno, effective_rcvbuf,
		sent, send_errno, recvd, recv_errno);
	return std::string("{") + buf + "}";
}

void CompatProbeImpl()
{
	auto ver = samsung::wasm::EmssVersionInfo::Create();
	samsung::html::HTMLMediaElement media_element("stream-video");
	samsung::wasm::ElementaryMediaStreamSource source(
		samsung::wasm::ElementaryMediaStreamSource::LatencyMode::kLow,
		samsung::wasm::ElementaryMediaStreamSource::RenderingMode::kMediaElement);
	samsung::wasm::ElementaryAudioTrackConfig audio_track_config{
		"audio/webm; codecs=\"pcm\"",
		{},
		samsung::wasm::SampleFormat::kS16,
		samsung::wasm::ChannelLayout::kStereo,
		48000,
	};
	auto audio_validation = samsung::wasm::ElementaryMediaTrack::ValidateAudioConfig(audio_track_config);
	std::string fields;
	fields.reserve(640);
	fields += "\"emss\":";
	fields += ver.has_emss ? "true" : "false";
	fields += ",\"legacyEmss\":";
	fields += ver.has_legacy_emss ? "true" : "false";
	fields += ",\"ultraLow\":";
	fields += ver.has_ultra_low_latency ? "true" : "false";
	fields += ",\"lowLatencyVideoTexture\":";
	fields += ver.has_low_latency_video_texture ? "true" : "false";
	fields += ",\"decodingMode\":";
	fields += ver.has_decoding_mode ? "true" : "false";
	fields += ",\"configValidation\":";
	fields += ver.has_config_validation ? "true" : "false";
	fields += ",\"mediaElementValid\":";
	fields += media_element.IsValid() ? "true" : "false";
	fields += ",\"sourceValid\":";
	fields += source.IsValid() ? "true" : "false";
	char audio_buf[96];
	std::snprintf(audio_buf, sizeof(audio_buf),
		",\"audioValidationOk\":%s,\"audioValidationOp\":%d",
		audio_validation ? "true" : "false",
		static_cast<int>(audio_validation.operation_result));
	fields += audio_buf;
	fields += ",\"socket\":";
	fields += SocketProbeJson();
	EmitEvent("compatProbe", fields);
}

// ---------------------------------------------------------------------------
// Registration callback
// ---------------------------------------------------------------------------

void RegistCb(ChiakiRegistEvent *event, void *user)
{
	// TEMPORARY: chiaki-ng runs this from its own internal regist thread, not
	// from ct_regist_start()'s caller — confirms whether that thread ever
	// gets anywhere at all. Remove once diagnosed.
	CT_CHECKPOINT("RegistCb fired");
	auto *state = static_cast<BridgeState *>(user);
	switch(event->type)
	{
			case CHIAKI_REGIST_EVENT_TYPE_FINISHED_SUCCESS:
			{
				CT_CHECKPOINT("RegistCb success");
				ChiakiRegisteredHost *host = event->registered_host;
				EmitEvent("registFinished", RegisteredHostFields(host));
				break;
			}
		case CHIAKI_REGIST_EVENT_TYPE_FINISHED_FAILED:
		{
			CT_CHECKPOINT("RegistCb failed");
			std::string fields = "\"success\":false,\"error\":\"";
			fields += RegistFailReasonStr(g_regist_fail_reason.load(std::memory_order_relaxed));
			fields += "\"";
			EmitEvent("registFinished", fields);
			break;
		}
		case CHIAKI_REGIST_EVENT_TYPE_FINISHED_CANCELED:
			CT_CHECKPOINT("RegistCb canceled");
			EmitEvent("registFinished", "\"success\":false,\"canceled\":true");
			break;
		default:
			break;
	}
	if(state->regist_active &&
		event->type != CHIAKI_REGIST_EVENT_TYPE_FINISHED_SUCCESS)
	{
		// keep object alive until ct_regist_stop() / next start
	}
}

} // namespace

// ===========================================================================
// Exported C ABI — called from JavaScript
// ===========================================================================

CT_EXPORT int ct_init()
{
	CT_CHECKPOINT("begin");
	if(g_state)
	{
		CT_CHECKPOINT("already initialized");
		return 0;
	}
	CT_CHECKPOINT("new BridgeState begin");
	g_state = new BridgeState();
	CT_CHECKPOINT("new BridgeState done");
	CT_CHECKPOINT("chiaki_log_init begin");
	chiaki_log_init(&g_state->log, CHIAKI_LOG_ALL & ~CHIAKI_LOG_VERBOSE, LogCb, nullptr);
	CT_CHECKPOINT("chiaki_log_init done");
	CT_CHECKPOINT("controller_state_set_idle begin");
	chiaki_controller_state_set_idle(&g_state->controller_state);
	CT_CHECKPOINT("controller_state_set_idle done");
	CT_CHECKPOINT("chiaki_lib_init begin");
	ChiakiErrorCode err = chiaki_lib_init();
	CT_CHECKPOINT("chiaki_lib_init done");
	if(err != CHIAKI_ERR_SUCCESS)
	{
		CHIAKI_LOGE(&g_state->log, "chiaki_lib_init failed: %s", chiaki_error_string(err));
		CT_CHECKPOINT("chiaki_lib_init failed");
		return -1;
	}
	CT_CHECKPOINT("EmitEvent ready begin");
	EmitEvent("ready");
	CT_CHECKPOINT("EmitEvent ready done");
	return 0;
}

CT_EXPORT void ct_set_phone_keyboard(int on)
{
	g_phone_keyboard.store(on != 0);
}

CT_EXPORT void ct_set_playback_mode(int compatibility_mode)
{
	g_ultra_low_latency.store(compatibility_mode == 0);
}

CT_EXPORT int ct_compat_probe()
{
	DispatchToWorker([]() {
		CompatProbeImpl();
	});
	return 0;
}

// --- Discovery -------------------------------------------------------------

// Dispatched to the worker like every socket-touching entry point (the
// discovery socket is created on the calling thread inside
// chiaki_discovery_service_init). Return value is just "queued".
// broadcast_addr: subnet-directed broadcast (e.g. "192.168.1.255") or global.
// hosts_csv: comma-separated known console IPs to ALSO ping directly (unicast),
// so the online/offline status works even where UDP broadcast is filtered or
// unsupported by the TV's socket extension.
CT_EXPORT int ct_discovery_start(const char *broadcast_addr, const char *hosts_csv)
{
	std::string addr = broadcast_addr ? broadcast_addr : "";
	std::string hosts = hosts_csv ? hosts_csv : "";
	DispatchToWorker([addr, hosts]() {
		if(!g_state || g_state->discovery_active)
			return;

		std::string bcast = addr.empty() ? "255.255.255.255" : addr;

		// send_addr MUST be a real sockaddr with the family set — the service
		// reads sa_family from it at init and resolves send_host into it. (This
		// was previously left zeroed, which broke discovery entirely.)
		struct sockaddr_in send_sin;
		memset(&send_sin, 0, sizeof(send_sin));
		send_sin.sin_family = AF_INET;
		send_sin.sin_addr.s_addr = inet_addr(bcast.c_str());

		// Per-host unicast targets from the saved console list.
		std::vector<struct sockaddr_storage> targets;
		size_t p = 0;
		while(p < hosts.size())
		{
			size_t comma = hosts.find(',', p);
			std::string ip = hosts.substr(p, comma == std::string::npos ? std::string::npos : comma - p);
			while(!ip.empty() && (ip.front() == ' ' || ip.front() == '\t')) ip.erase(ip.begin());
			while(!ip.empty() && (ip.back() == ' ' || ip.back() == '\t')) ip.pop_back();
			if(!ip.empty())
			{
				in_addr_t a = inet_addr(ip.c_str());
				if(a != INADDR_NONE)
				{
					struct sockaddr_in si;
					memset(&si, 0, sizeof(si));
					si.sin_family = AF_INET;
					si.sin_addr.s_addr = a;
					struct sockaddr_storage ss;
					memset(&ss, 0, sizeof(ss));
					memcpy(&ss, &si, sizeof(si));
					targets.push_back(ss);
				}
			}
			if(comma == std::string::npos) break;
			p = comma + 1;
		}

		ChiakiDiscoveryServiceOptions options = {};
		options.hosts_max = 32;
		options.host_drop_pings = 3;
		options.ping_ms = 500;
		options.ping_initial_ms = 100;
		options.cb = DiscoveryCb;
		options.cb_user = g_state;
		options.send_addr = reinterpret_cast<struct sockaddr_storage *>(&send_sin);
		options.send_addr_size = sizeof(send_sin);
		options.send_host = const_cast<char *>(bcast.c_str());
		if(!targets.empty())
		{
			options.broadcast_addrs = targets.data();
			options.broadcast_num = targets.size();
		}

		ChiakiErrorCode err = chiaki_discovery_service_init(&g_state->discovery, &options, &g_state->log);
		if(err != CHIAKI_ERR_SUCCESS)
		{
			CHIAKI_LOGE(&g_state->log, "discovery init failed: %s", chiaki_error_string(err));
			return;
		}
		g_state->discovery_active = true;
		CHIAKI_LOGI(&g_state->log,
			"discovery started; broadcast %s + %zu unicast target(s) (ports %d/%d)",
			bcast.c_str(), targets.size(), CHIAKI_DISCOVERY_PORT_PS4, CHIAKI_DISCOVERY_PORT_PS5);
	});
	return 0;
}

CT_EXPORT void ct_discovery_stop()
{
	// chiaki_discovery_service_fini joins the service thread — blocking,
	// which is illegal on the browser main thread; must run on the worker.
	DispatchToWorker([]() {
		if(!g_state || !g_state->discovery_active)
			return;
		chiaki_discovery_service_fini(&g_state->discovery);
		g_state->discovery_active = false;
	});
}

// --- Network test -----------------------------------------------------------
// Optional check from the settings screen, 50 probes: how many fail and how much
// the time varies. A discovery query first tells whether the console is on. If it
// is, the probes are plain connections to the Remote Play port, which its system
// answers at a steady pace. In rest mode that port is closed, so the discovery
// queries are used, and as their answers come at an uneven pace (tens of ms
// apart on a good network) only the lost ones mean something then.
static bool ProbeConnect(ChiakiStopPipe *stop_pipe, struct sockaddr_in addr)
{
	const int sock = socket(AF_INET, SOCK_STREAM, 0);
	if(sock < 0)
		return false;
	addr.sin_port = htons(9295);
	const bool ok = chiaki_socket_set_nonblock(sock, true) == CHIAKI_ERR_SUCCESS
		&& chiaki_stop_pipe_connect(stop_pipe, sock, (struct sockaddr *)&addr, sizeof(addr), 500) == CHIAKI_ERR_SUCCESS;
	close(sock);
	return ok;
}

static std::atomic<int> g_net_test{0};

static void RunNetTest(std::string host, bool ps5, int generation)
{
	using Clock = std::chrono::steady_clock;
	struct sockaddr_in addr;
	memset(&addr, 0, sizeof(addr));
	addr.sin_family = AF_INET;
	addr.sin_port = htons(ps5 ? CHIAKI_DISCOVERY_PORT_PS5 : CHIAKI_DISCOVERY_PORT_PS4);
	addr.sin_addr.s_addr = inet_addr(host.c_str());

	ChiakiDiscovery discovery;
	if(addr.sin_addr.s_addr == INADDR_NONE || !g_state
		|| chiaki_discovery_init(&discovery, &g_state->log, AF_INET) != CHIAKI_ERR_SUCCESS)
	{
		EmitEvent("netTest", "\"done\":true,\"sent\":0,\"replies\":0,\"spread\":0,\"standby\":false");
		return;
	}
	ChiakiDiscoveryPacket packet;
	memset(&packet, 0, sizeof(packet));
	packet.cmd = CHIAKI_DISCOVERY_CMD_SRCH;
	packet.protocol_version = (char *)(ps5 ? CHIAKI_DISCOVERY_PROTOCOL_VERSION_PS5 : CHIAKI_DISCOVERY_PROTOCOL_VERSION_PS4);

	ChiakiStopPipe stop_pipe;
	const bool have_pipe = chiaki_stop_pipe_init(&stop_pipe) == CHIAKI_ERR_SUCCESS;

	const int total = 50;
	std::vector<double> times;
	bool standby = false;
	bool connecting = false; // the console is on: time connections instead
	int sent = 0;
	char buf[1024];
	while(sent < total && g_net_test.load() == generation)
	{
		if(connecting)
		{
			const auto begin = Clock::now();
			const bool ok = ProbeConnect(&stop_pipe, addr);
			sent++;
			if(ok)
				times.push_back(std::chrono::duration<double, std::milli>(Clock::now() - begin).count());
			std::this_thread::sleep_until(begin + std::chrono::milliseconds(200));
			if(sent % 5 == 0 && sent < total)
				EmitEvent("netTest", "\"done\":false,\"percent\":" + std::to_string(sent * 100 / total));
			continue;
		}
		while(recv(discovery.socket, buf, sizeof(buf), 0) > 0) {} // late answers
		const auto start = Clock::now();
		chiaki_discovery_send(&discovery, &packet, (struct sockaddr *)&addr, sizeof(addr));
		sent++;
		for(;;)
		{
			const double ms = std::chrono::duration<double, std::milli>(Clock::now() - start).count();
			if(ms >= 500.0)
				break;
			struct pollfd p;
			p.fd = discovery.socket; p.events = POLLIN; p.revents = 0;
			if(poll(&p, 1, 20) <= 0)
				continue;
			const ssize_t n = recv(discovery.socket, buf, sizeof(buf) - 1, 0);
			if(n < 12 || memcmp(buf, "HTTP/1.1 ", 9) != 0)
				continue;
			times.push_back(std::chrono::duration<double, std::milli>(Clock::now() - start).count());
			standby = memcmp(buf + 9, "620", 3) == 0;
			break;
		}
		if(have_pipe && !times.empty() && !standby)
		{
			connecting = true;
			times.clear();
			sent = 0;
			continue;
		}
		std::this_thread::sleep_until(start + std::chrono::milliseconds(200));
		// Nothing at all after two seconds: no point in going on.
		if(sent == 10 && times.empty())
			break;
		if(sent % 5 == 0 && sent < total)
			EmitEvent("netTest", "\"done\":false,\"percent\":" + std::to_string(sent * 100 / total));
	}
	if(have_pipe)
		chiaki_stop_pipe_fini(&stop_pipe);
	chiaki_discovery_fini(&discovery);
	if(g_net_test.load() != generation)
		return;

	std::sort(times.begin(), times.end());
	const int spread = times.empty() ? 0
		: static_cast<int>(times[(times.size() - 1) * 9 / 10] - times[(times.size() - 1) / 10] + 0.5);
	EmitEvent("netTest", "\"done\":true,\"sent\":" + std::to_string(sent)
		+ ",\"replies\":" + std::to_string(times.size()) + ",\"spread\":" + std::to_string(spread)
		+ ",\"standby\":" + (standby ? "true" : "false"));
}

// host empty: cancel the test in progress.
CT_EXPORT void ct_net_test(const char *host, int ps5)
{
	std::string h = host ? host : "";
	const int generation = ++g_net_test;
	if(h.empty())
		return;
	DispatchToWorker([h, ps5, generation]() {
		std::thread(RunNetTest, h, ps5 != 0, generation).detach();
	});
}

// --- Wakeup ----------------------------------------------------------------

CT_EXPORT int ct_wakeup(const char *host, const char *regist_key_b64, int ps5)
{
	std::string h = host ? host : "";
	std::string key_b64 = regist_key_b64 ? regist_key_b64 : "";
	DispatchToWorker([h, key_b64, ps5]() {
		if(!g_state)
			return;

		// The user credential is the regist key interpreted as a hex string.
		uint8_t regist_key[CHIAKI_SESSION_AUTH_SIZE] = {0};
		size_t key_size = sizeof(regist_key);
		if(chiaki_base64_decode(key_b64.c_str(), key_b64.size(), regist_key, &key_size) != CHIAKI_ERR_SUCCESS)
		{
			CHIAKI_LOGE(&g_state->log, "wakeup: bad regist key");
			return;
		}
		char key_str[CHIAKI_SESSION_AUTH_SIZE + 1] = {0};
		memcpy(key_str, regist_key, CHIAKI_SESSION_AUTH_SIZE);
		uint64_t credential = strtoull(key_str, nullptr, 16);

		ChiakiErrorCode err = chiaki_discovery_wakeup(&g_state->log, nullptr, h.c_str(), credential, ps5 != 0);
		if(err != CHIAKI_ERR_SUCCESS)
			CHIAKI_LOGE(&g_state->log, "wakeup failed: %s", chiaki_error_string(err));
	});
	return 0;
}

// --- Registration (pairing) -------------------------------------------------

namespace
{

// Every exit path emits "registFinished" on failure — since ct_regist_start()
// below now dispatches asynchronously and can't return a synchronous result
// (see CT_DISPATCH_TO_WORKER), this is the only way JS finds out an attempt
// never actually started. Success/failure of the pairing exchange itself
// still arrives later via RegistCb -> "registFinished" same as before.
void RegistStartImpl(const char *host, int ps5, const char *psn_account_id_b64, uint32_t pin)
{
	CT_CHECKPOINT("regist_start begin");
	if(!g_state || g_state->regist_active)
	{
		CT_CHECKPOINT("regist_start bad state");
		EmitEvent("registFinished", "\"success\":false,\"error\":\"internal error (bad state)\"");
		return;
	}

	ChiakiRegistInfo info = {};
	info.target = ps5 ? CHIAKI_TARGET_PS5_1 : CHIAKI_TARGET_PS4_10;
	info.host = host;
	info.broadcast = false;
	info.psn_online_id = nullptr;
	info.pin = pin;
	info.console_pin = 0;
	info.holepunch_info = nullptr;
	info.rudp = nullptr;

	size_t account_id_size = sizeof(info.psn_account_id);
	CT_CHECKPOINT("regist_start base64 decode begin");
	if(chiaki_base64_decode(psn_account_id_b64, strlen(psn_account_id_b64),
		info.psn_account_id, &account_id_size) != CHIAKI_ERR_SUCCESS
		|| account_id_size != CHIAKI_PSN_ACCOUNT_ID_SIZE)
	{
		CT_CHECKPOINT("regist_start bad PSN account id");
		EmitEvent("registFinished", "\"success\":false,\"error\":\"bad PSN account id\"");
		return;
	}
	CT_CHECKPOINT("regist_start base64 decode done");

	g_regist_fail_reason.store(REGIST_FAIL_UNKNOWN, std::memory_order_relaxed);
	CT_CHECKPOINT("chiaki_regist_start begin");
	ChiakiErrorCode err = chiaki_regist_start(&g_state->regist, &g_state->log, &info, RegistCb, g_state);
	CT_CHECKPOINT("chiaki_regist_start done");
	if(err != CHIAKI_ERR_SUCCESS)
	{
		CT_CHECKPOINT("chiaki_regist_start failed");
		EmitEvent("registFinished", "\"success\":false,\"error\":\"could not start pairing\"");
		return;
	}
	g_state->regist_active = true;
	CT_CHECKPOINT("regist_start dispatched");
}

} // namespace

CT_EXPORT int ct_regist_start(const char *host, int ps5, const char *psn_account_id_b64, uint32_t pin)
{
	// std::string copies in the capture — the caller's pointers (from
	// Module.cwrap's string marshaling) are only valid for the duration of
	// this call, long gone by the time the closure runs on the worker.
	std::string h = host ? host : "";
	std::string account = psn_account_id_b64 ? psn_account_id_b64 : "";
	DispatchToWorker([h, ps5, account, pin]() {
		RegistStartImpl(h.c_str(), ps5, account.c_str(), pin);
	});
	return 0; // queued — actual outcome always arrives via "registFinished"
}

CT_EXPORT void ct_regist_stop()
{
	// chiaki_regist_stop/fini join the regist thread — blocking, illegal on
	// the browser main thread; must run on the worker.
	DispatchToWorker([]() {
		if(!g_state || !g_state->regist_active)
			return;
		chiaki_regist_stop(&g_state->regist);
		chiaki_regist_fini(&g_state->regist);
		g_state->regist_active = false;
	});
}

// --- Streaming session -------------------------------------------------------

namespace
{

// Dispatched to the worker: chiaki_session_init resolves the host via
// getaddrinfo (needs working host bindings) and chiaki_session_start spawns
// the session thread. Like RegistStartImpl, every failure path must emit an
// event ("quit") — the async ct_session_start below can't return a result,
// so app.js learns of start failures the same way it learns of runtime
// disconnects.
	void SessionStartImpl(const char *host, int ps5,
		const char *regist_key_b64, const char *morning_b64,
		int resolution_preset, int fps_preset, int hdr,
	int bitrate_kbps, int codec_value,
	ChiakiHolepunchSession holepunch)
{
	// HEVC is PS5-only; never request it for a PS4 even if stale settings ask.
	ChiakiCodec requested_codec = CHIAKI_CODEC_H264;
	if(ps5 != 0)
	{
		if(codec_value == CHIAKI_CODEC_H265_HDR || hdr != 0)
			requested_codec = CHIAKI_CODEC_H265_HDR;
		else if(codec_value == CHIAKI_CODEC_H265)
			requested_codec = CHIAKI_CODEC_H265;
	}
	bool want_hevc = requested_codec == CHIAKI_CODEC_H265
		|| requested_codec == CHIAKI_CODEC_H265_HDR;
	bool want_hdr = requested_codec == CHIAKI_CODEC_H265_HDR;
	if(!g_state || g_state->session_active)
	{
		EmitEvent("quit", "\"reason\":\"internal error (bad state)\",\"isError\":true");
		return;
	}

	ChiakiConnectInfo connect_info = {};
	connect_info.ps5 = ps5 != 0;
	connect_info.host = host;
	// The EMSS player's codec is fixed up-front from the *requested* profile, so
	// a silent server-side downgrade (HEVC -> H.264) would feed the wrong codec
	// into an already-configured decoder. Allow downgrade only on the plain
	// H.264 path, where there is nothing lower to fall back to anyway.
	connect_info.video_profile_auto_downgrade = !want_hevc;
	// Remote (over-internet) play: the holepunch session carries the punched
	// CTRL/DATA sockets + console address. NULL on the local-network path, in
	// which case chiaki connects to `host` directly (unchanged behavior).
	connect_info.holepunch_session = holepunch;
	connect_info.enable_keyboard = g_phone_keyboard.load();
	// Sin esto la PS5 nunca manda hápticos avanzados ni gatillos adaptativos
	// (CTRL_MESSAGE_TYPE_ENABLE_DUALSENSE_FEATURES en ctrl.c): solo PS5 tiene
	// DualSense, así que no tiene sentido en el camino a una PS4.
	connect_info.enable_dualsense = connect_info.ps5;
	connect_info.rudp_sock = nullptr;
	connect_info.packet_loss_max = 0.05;
	connect_info.enable_idr_on_fec_failure = true;

	size_t key_size = sizeof(connect_info.regist_key);
	if(chiaki_base64_decode(regist_key_b64, strlen(regist_key_b64),
		reinterpret_cast<uint8_t *>(connect_info.regist_key), &key_size) != CHIAKI_ERR_SUCCESS)
	{
		EmitEvent("quit", "\"reason\":\"bad regist key\",\"isError\":true");
		return;
	}
	size_t morning_size = sizeof(connect_info.morning);
	if(chiaki_base64_decode(morning_b64, strlen(morning_b64),
		connect_info.morning, &morning_size) != CHIAKI_ERR_SUCCESS
		|| morning_size != sizeof(connect_info.morning))
	{
		EmitEvent("quit", "\"reason\":\"bad rp key\",\"isError\":true");
		return;
	}

	chiaki_connect_video_profile_preset(&connect_info.video_profile,
		static_cast<ChiakiVideoResolutionPreset>(resolution_preset),
		static_cast<ChiakiVideoFPSPreset>(fps_preset));

	if(bitrate_kbps > 0)
		connect_info.video_profile.bitrate = static_cast<unsigned int>(bitrate_kbps);
	connect_info.video_profile.codec = requested_codec;

	chiaki_tizen::VideoConfig video_cfg;
	video_cfg.width = connect_info.video_profile.width;
	video_cfg.height = connect_info.video_profile.height;
	video_cfg.fps = static_cast<unsigned>(fps_preset);
	video_cfg.h265 = want_hevc;
	video_cfg.hdr = want_hdr;

	// Seed HUD stats for this session.
	g_state->stream_w = video_cfg.width;
	g_state->stream_h = video_cfg.height;
	g_state->stream_fps = video_cfg.fps;
	g_state->stream_hdr = video_cfg.hdr;
	g_state->stat_bytes = 0;
	g_state->stat_frames = 0;
	g_state->stat_t0 = std::chrono::steady_clock::now();
	g_state->first_video_reported = false;
	g_state->first_audio_reported = false;
	g_state->video_samples = 0;
	g_state->audio_frames = 0;
	g_state->video_append_failures = 0;
	g_state->frames_lost_total = 0;

	g_state->player.reset(new chiaki_tizen::EmssPlayer("stream-video", g_ultra_low_latency.load()));
	if(!g_state->player->Start(video_cfg, chiaki_tizen::AudioConfig{}))
	{
		g_state->player.reset();
		EmitEvent("quit", "\"reason\":\"video player failed to start\",\"isError\":true");
		return;
	}

	ChiakiErrorCode err = chiaki_session_init(&g_state->session, &connect_info, &g_state->log);
	if(err != CHIAKI_ERR_SUCCESS)
	{
		CHIAKI_LOGE(&g_state->log, "session init failed: %s", chiaki_error_string(err));
		g_state->player.reset();
		EmitEvent("quit", "\"reason\":\"session init failed\",\"isError\":true");
		return;
	}

	chiaki_opus_decoder_init(&g_state->opus_decoder, &g_state->log);
	g_state->opus_decoder_active = true;
	chiaki_opus_decoder_set_cb(&g_state->opus_decoder, OpusSettingsCb, OpusFrameCb, g_state);
	ChiakiAudioSink audio_sink;
	chiaki_opus_decoder_get_sink(&g_state->opus_decoder, &audio_sink);
	g_orig_audio_frame_cb = audio_sink.frame_cb;
	g_orig_audio_user = audio_sink.user;
	audio_sink.frame_cb = CountingAudioCb;
	g_audio_last_us = 0;
	chiaki_session_set_audio_sink(&g_state->session, &audio_sink);
	if(connect_info.ps5)
	{
		ChiakiAudioSink haptics_sink;
		haptics_sink.user = g_state;
		haptics_sink.frame_cb = HapticsFrameCb;
		haptics_sink.header_cb = nullptr;
		chiaki_session_set_haptics_sink(&g_state->session, &haptics_sink);
	}

	chiaki_session_set_video_sample_cb(&g_state->session, VideoSampleCb, g_state);
	chiaki_session_set_event_cb(&g_state->session, SessionEventCb, g_state);

	err = chiaki_session_start(&g_state->session);
	if(err != CHIAKI_ERR_SUCCESS)
	{
		CHIAKI_LOGE(&g_state->log, "session start failed: %s", chiaki_error_string(err));
		chiaki_opus_decoder_fini(&g_state->opus_decoder);
		g_state->opus_decoder_active = false;
		chiaki_session_fini(&g_state->session);
		g_state->player.reset();
		EmitEvent("quit", "\"reason\":\"session start failed\",\"isError\":true");
		return;
	}

		g_state->session_active = true;
	}

	bool DecodeB64Exact(const char *src, uint8_t *dst, size_t expected)
	{
		size_t size = expected;
		return src && chiaki_base64_decode(src, strlen(src), dst, &size) == CHIAKI_ERR_SUCCESS
			&& size == expected;
	}

	void AutoRegistStartRemoteImpl(int ps5,
		const char *psn_account_id_b64,
		const char *data1_b64, const char *data2_b64, const char *custom_data1_b64,
		int ctrl_fd, int data_fd, const char *ps_ip, int ps_ctrl_port, const char *local_ip)
	{
		if(!g_state || g_state->session_active)
		{
			EmitEvent("autoRegistFinished", "\"success\":false,\"error\":\"internal error (bad state)\"");
			return;
		}

		ChiakiHolepunchRegistInfo rinfo;
		memset(&rinfo, 0, sizeof(rinfo));
		if(!DecodeB64Exact(data1_b64, rinfo.data1, sizeof(rinfo.data1))
			|| !DecodeB64Exact(data2_b64, rinfo.data2, sizeof(rinfo.data2))
			|| !DecodeB64Exact(custom_data1_b64, rinfo.custom_data1, sizeof(rinfo.custom_data1)))
		{
			EmitEvent("autoRegistFinished", "\"success\":false,\"error\":\"bad remote registration data\"");
			return;
		}
		if(local_ip && *local_ip)
		{
			strncpy(rinfo.regist_local_ip, local_ip, sizeof(rinfo.regist_local_ip) - 1);
			rinfo.regist_local_ip[sizeof(rinfo.regist_local_ip) - 1] = '\0';
		}

		if(g_state->psn_ctrl_fd == ctrl_fd)
			g_state->psn_ctrl_fd = -1;
		if(g_state->psn_data_fd == data_fd)
			g_state->psn_data_fd = -1;

		ChiakiHolepunchSession hp = ct_holepunch_bridge_new(
			ctrl_fd, data_fd, ps_ip ? ps_ip : "", (uint16_t)ps_ctrl_port, &rinfo);
		if(!hp)
		{
			EmitEvent("autoRegistFinished", "\"success\":false,\"error\":\"holepunch bridge alloc failed\"");
			return;
		}

		ChiakiConnectInfo connect_info = {};
		connect_info.ps5 = ps5 != 0;
		connect_info.host = ps_ip;
		connect_info.auto_regist = true;
		connect_info.holepunch_session = hp;
		connect_info.enable_keyboard = false;
		connect_info.enable_dualsense = connect_info.ps5;
		connect_info.rudp_sock = nullptr;
		connect_info.packet_loss_max = 0.05;
		connect_info.enable_idr_on_fec_failure = true;
		connect_info.video_profile_auto_downgrade = true;
		chiaki_connect_video_profile_preset(&connect_info.video_profile,
			CHIAKI_VIDEO_RESOLUTION_PRESET_720p, CHIAKI_VIDEO_FPS_PRESET_30);
		connect_info.video_profile.codec = CHIAKI_CODEC_H264;

		if(!DecodeB64Exact(psn_account_id_b64, connect_info.psn_account_id,
			sizeof(connect_info.psn_account_id)))
		{
			chiaki_holepunch_session_fini(hp);
			EmitEvent("autoRegistFinished", "\"success\":false,\"error\":\"bad PSN account id\"");
			return;
		}

		ChiakiErrorCode err = chiaki_session_init(&g_state->session, &connect_info, &g_state->log);
		if(err != CHIAKI_ERR_SUCCESS)
		{
			chiaki_holepunch_session_fini(hp);
			EmitEvent("autoRegistFinished", "\"success\":false,\"error\":\"session init failed\"");
			return;
		}
		chiaki_session_set_event_cb(&g_state->session, SessionEventCb, g_state);
		err = chiaki_session_start(&g_state->session);
		if(err != CHIAKI_ERR_SUCCESS)
		{
			chiaki_session_fini(&g_state->session);
			EmitEvent("autoRegistFinished", "\"success\":false,\"error\":\"session start failed\"");
			return;
		}
		g_state->session_active = true;
	}

	} // namespace

CT_EXPORT int ct_session_start(const char *host, int ps5,
	const char *regist_key_b64, const char *morning_b64,
	int resolution_preset, int fps_preset, int hdr,
	int bitrate_kbps, int codec_value)
{
	std::string h = host ? host : "";
	std::string key_b64 = regist_key_b64 ? regist_key_b64 : "";
	std::string morning = morning_b64 ? morning_b64 : "";
	DispatchToWorker([h, ps5, key_b64, morning, resolution_preset, fps_preset, hdr,
		bitrate_kbps, codec_value]() {
		SessionStartImpl(h.c_str(), ps5, key_b64.c_str(), morning.c_str(),
			resolution_preset, fps_preset, hdr, bitrate_kbps, codec_value,
			/*holepunch=*/nullptr);
	});
	return 0; // queued — failures arrive via the "quit" event
}

// Remote (over-the-internet) session start. The JS signaling layer + WASM
// transport have, by this point, punched a CTRL and a DATA socket to the
// console and learned its address; their fds are passed here. We wrap them in
// the holepunch adapter (holepunch_bridge.c) and run the same session path as
// local play — chiaki drives the adapter for the control/data sockets.
//
// NOTE: the transport that produces ctrl_fd/data_fd (STUN + candidate check
// over the Tizen Sockets Extension, driven by the JS signaling state machine)
// is the next integration step; until it exists nothing calls this. The
// regist-info fields are zeroed here — an already-paired console (we hold its
// regist_key/morning) does not need the remote-registration data1/data2.
CT_EXPORT int ct_session_start_remote(int ps5,
	const char *regist_key_b64, const char *morning_b64,
	int resolution_preset, int fps_preset, int hdr,
	int bitrate_kbps, int codec_value,
	int ctrl_fd, int data_fd, const char *ps_ip, int ps_ctrl_port)
{
	std::string key_b64 = regist_key_b64 ? regist_key_b64 : "";
	std::string morning = morning_b64 ? morning_b64 : "";
	std::string ip = ps_ip ? ps_ip : "";
	DispatchToWorker([ps5, key_b64, morning, resolution_preset, fps_preset, hdr,
		bitrate_kbps, codec_value, ctrl_fd, data_fd, ip, ps_ctrl_port]() {
		ChiakiHolepunchRegistInfo rinfo;
		memset(&rinfo, 0, sizeof(rinfo));
		if(g_state)
		{
			if(g_state->psn_ctrl_fd == ctrl_fd)
				g_state->psn_ctrl_fd = -1;
			if(g_state->psn_data_fd == data_fd)
				g_state->psn_data_fd = -1;
		}
		ChiakiHolepunchSession hp = ct_holepunch_bridge_new(
			ctrl_fd, data_fd, ip.c_str(), (uint16_t)ps_ctrl_port, &rinfo);
		if(!hp)
		{
			EmitEvent("quit", "\"reason\":\"holepunch bridge alloc failed\",\"isError\":true");
			return;
		}
		// On success chiaki owns the holepunch session and finis it via
		// chiaki_session_fini; on an early failure inside SessionStartImpl the
		// adapter is cleaned up there in a follow-up (TODO: wire fini on the
		// pre-session_init error paths).
		SessionStartImpl(ip.c_str(), ps5, key_b64.c_str(), morning.c_str(),
			resolution_preset, fps_preset, hdr, bitrate_kbps, codec_value, hp);
	});
	return 0;
}

CT_EXPORT int ct_auto_regist_start_remote(int ps5,
	const char *psn_account_id_b64,
	const char *data1_b64, const char *data2_b64, const char *custom_data1_b64,
	int ctrl_fd, int data_fd, const char *ps_ip, int ps_ctrl_port, const char *local_ip)
{
	std::string account = psn_account_id_b64 ? psn_account_id_b64 : "";
	std::string data1 = data1_b64 ? data1_b64 : "";
	std::string data2 = data2_b64 ? data2_b64 : "";
	std::string custom = custom_data1_b64 ? custom_data1_b64 : "";
	std::string ip = ps_ip ? ps_ip : "";
	std::string local = local_ip ? local_ip : "";
	DispatchToWorker([ps5, account, data1, data2, custom, ctrl_fd, data_fd, ip, ps_ctrl_port, local]() {
		AutoRegistStartRemoteImpl(ps5, account.c_str(), data1.c_str(), data2.c_str(),
			custom.c_str(), ctrl_fd, data_fd, ip.c_str(), ps_ctrl_port, local.c_str());
	});
	return 0;
}

// ===========================================================================
// PSN remote-play transport surface (the WASM half of the signaling).
// The JS state machine (app/js/psn-signaling.js) owns OAuth + the REST calls
// and drives these for the parts JS can't do: the authenticated push
// WebSocket, STUN, and the UDP hole-punch. All run on the worker thread.
// ===========================================================================

static std::string b64(const uint8_t *data, size_t len)
{
	if(!len)
		return std::string();
	size_t olen = 0;
	std::string out(((len + 2) / 3) * 4 + 1, '\0');
	if(mbedtls_base64_encode(reinterpret_cast<unsigned char *>(&out[0]), out.size(),
		&olen, data, len) != 0)
		return std::string();
	out.resize(olen);
	return out;
}

static void PsnCloseFd(int &fd)
{
	if(fd >= 0)
	{
		close(fd);
		fd = -1;
	}
}

static void PsnUdpReset()
{
	if(!g_state)
		return;
	PsnCloseFd(g_state->psn_ctrl_fd);
	PsnCloseFd(g_state->psn_data_fd);
}

static int PsnUdpFdForPortType(int port_type)
{
	if(!g_state)
		return -1;
	return port_type == 0 ? g_state->psn_ctrl_fd : g_state->psn_data_fd;
}

// DIAGNOSTIC: see ws_client.h's ws_set_debug_hook. Remove once the
// "timeout waiting for psnWsOpen" hang is diagnosed.
static void PsnWsDebugHook(const char *stage)
{
	EmitEvent("psnWsDebug", std::string("\"stage\":\"") + JsonEscape(stage) + "\"");
}

// Runs on its own worker thread for the lifetime of the push channel.
static void PsnWsListen(std::string token, std::string fqdn)
{
	ws_set_debug_hook(PsnWsDebugHook);
	std::string auth = "Authorization: Bearer " + token;
	const char *headers[] = {
		auth.c_str(),
		"Sec-WebSocket-Protocol: np-pushpacket",
		"User-Agent: WebSocket++/0.8.2",
		"X-PSN-APP-TYPE: REMOTE_PLAY",
		"X-PSN-APP-VER: RemotePlay/1.0",
		"X-PSN-KEEP-ALIVE-STATUS-TYPE: 3",
		"X-PSN-OS-VER: Windows/10.0",
		"X-PSN-PROTOCOL-VERSION: 2.1",
		"X-PSN-RECONNECTION: false",
	};
	ws_config cfg;
	memset(&cfg, 0, sizeof(cfg));
	cfg.host = fqdn.c_str();
	cfg.port = "443";
	cfg.path = "/np/pushNotification";
	cfg.headers = headers;
	cfg.n_headers = (int)(sizeof(headers) / sizeof(headers[0]));
	cfg.verify_peer = 0; // TODO: bundle Sony CA roots and verify
	cfg.timeout_ms = 0;

	ws_client *c = nullptr;
	ws_status s = ws_connect(&cfg, &c);
	if(s != WS_OK)
	{
		EmitEvent("psnWsClosed", std::string("\"reason\":\"") + ws_strerror(s) + "\"");
		return;
	}
	if(g_state)
		g_state->psn_ws = c;
	EmitEvent("psnWsOpen");

	std::vector<uint8_t> buf(65536);
	int opcode = 0;
	size_t n = 0;
	while(g_state && g_state->psn_ws_running.load())
	{
		ws_status r = ws_recv(c, buf.data(), buf.size(), &opcode, &n);
		if(r == WS_ERR_CLOSED)
			break;
		if(r != WS_OK)
			continue;
		if(opcode == WS_OP_TEXT || opcode == WS_OP_BIN)
			EmitEvent("psnNotification", "\"data\":\"" + b64(buf.data(), n) + "\"");
	}
	ws_close(c);
	if(g_state)
		g_state->psn_ws = nullptr;
	EmitEvent("psnWsClosed", "\"reason\":\"ended\"");
}

// Open the authenticated push WebSocket (JS cannot set the required headers).
CT_EXPORT int ct_psn_ws_open(const char *token, const char *fqdn)
{
	std::string t = token ? token : "";
	std::string f = fqdn ? fqdn : "";
	DispatchToWorker([t, f]() {
		if(!g_state || g_state->psn_ws_running.load())
			return;
		g_state->psn_ws_running = true;
		g_state->psn_ws_thread = std::thread(PsnWsListen, t, f);
	});
	return 0;
}

CT_EXPORT void ct_psn_ws_close()
{
	DispatchToWorker([]() {
		if(!g_state)
			return;
		g_state->psn_ws_running = false;
		if(g_state->psn_ws_thread.joinable())
			g_state->psn_ws_thread.detach(); // ws_recv unblocks and the thread exits
	});
}

// Plain HTTP/1.1 request/response over the same mbedTLS stack as the push
// WebSocket above, for the same reason: Sony's sessionManager REST API
// rejects the request when it is shaped by the browser's own fetch() (the
// Origin/Sec-Fetch-* headers a WebView adds cannot be removed or spoofed
// from JS). One-shot, runs on its own thread so it never blocks the shared
// worker queue; result comes back as a "psnHttpResponse" event keyed by
// req_id so JS can match it to the call that started it.
static void PsnHttpRun(int req_id, std::string method, std::string host,
	std::string path, std::string headers_joined, std::string body)
{
	// DIAGNOSTIC: confirms the spawned thread actually started executing,
	// to tell apart "thread never starts" (pthread pool exhausted on Tizen)
	// from "thread starts but hangs inside https_request()". Remove once
	// the reqId:2 hang is diagnosed.
	EmitEvent("psnHttpDebug", "\"reqId\":" + std::to_string(req_id) + ",\"stage\":\"threadStarted\"");
	std::vector<std::string> header_lines;
	size_t pos = 0;
	while(pos < headers_joined.size())
	{
		size_t nl = headers_joined.find('\n', pos);
		if(nl == std::string::npos)
			nl = headers_joined.size();
		if(nl > pos)
			header_lines.push_back(headers_joined.substr(pos, nl - pos));
		pos = nl + 1;
	}
	std::vector<const char *> headers;
	for(auto &h : header_lines)
		headers.push_back(h.c_str());

	http_config cfg;
	memset(&cfg, 0, sizeof(cfg));
	cfg.host = host.c_str();
	cfg.port = "443";
	cfg.method = method.c_str();
	cfg.path = path.c_str();
	cfg.headers = headers.data();
	cfg.n_headers = (int)headers.size();
	cfg.body = body.empty() ? nullptr : body.c_str();
	cfg.body_len = body.size();
	cfg.verify_peer = 0; // TODO: bundle Sony CA roots and verify
	cfg.debug_req_id = req_id;

	http_response resp;
	memset(&resp, 0, sizeof(resp));
	http_status s = https_request(&cfg, &resp);
	std::string fields = "\"reqId\":" + std::to_string(req_id);
	if(s != HTTP_OK)
	{
		fields += ",\"error\":\"" + JsonEscape(http_strerror(s)) + "\"";
		EmitEvent("psnHttpResponse", fields);
		return;
	}
	fields += ",\"status\":" + std::to_string(resp.status_code);
	fields += ",\"body\":\"" + b64(reinterpret_cast<const uint8_t *>(resp.body), resp.body_len) + "\"";
	http_response_free(&resp);
	EmitEvent("psnHttpResponse", fields);
}

// DIAGNOSTIC: fires for every stage https_request() passes through
// (dnsResolving/connecting/tlsHandshake/writing/reading/etc, see
// http_client.h) when debug_req_id != 0, so JS can see exactly where a
// stuck call gets stuck. Remove once the reqId:2 hang is diagnosed.
static void PsnHttpDebugHook(int req_id, const char *stage)
{
	EmitEvent("psnHttpDebug", "\"reqId\":" + std::to_string(req_id) + ",\"stage\":\"" + JsonEscape(stage) + "\"");
}

CT_EXPORT int ct_psn_http_request(int req_id, const char *method, const char *host,
	const char *path, const char *headers_joined, const char *body)
{
	std::string m = method ? method : "GET";
	std::string h = host ? host : "";
	std::string p = path ? path : "/";
	std::string hdrs = headers_joined ? headers_joined : "";
	std::string b = body ? body : "";
	http_set_debug_hook(PsnHttpDebugHook);
	// DIAGNOSTIC: confirms the JS->C call itself arrived and a thread object
	// was constructed, before we know whether it ever gets to run. Remove
	// once the reqId:2 hang is diagnosed.
	EmitEvent("psnHttpDebug", "\"reqId\":" + std::to_string(req_id) + ",\"stage\":\"spawning\",\"host\":\"" + JsonEscape(h.c_str()) + "\"");
	std::thread(PsnHttpRun, req_id, m, h, p, hdrs, b).detach();
	return 0;
}

// Phone sign-in: start the local web server (port, 4-digit code), update the
// info the phone page shows (JSON object), and stop it.
CT_EXPORT int ct_httpd_start(int port, const char *code)
{
	std::string c = code ? code : "";
	DispatchToWorker([port, c]() {
		httpd::Start(port, c,
			[](const std::string &url) { EmitEvent("psnRedirect", "\"url\":\"" + JsonEscape(url.c_str()) + "\""); },
			[](const std::string &fields) { EmitEvent("httpdState", fields); },
			[](const std::string &fields) { EmitEvent("phonePad", fields); },
			[](const std::string &message) {
				DispatchToWorker([message]() {
					if(!g_state || !g_state->session_active || message.size() < 2)
						return;
					const char what = message[1];
					if(what == 't' || what == 'a')
						chiaki_session_keyboard_set_text(&g_state->session, message.c_str() + 2);
					if(what == 'a')
						chiaki_session_keyboard_accept(&g_state->session);
					else if(what == 'r')
						chiaki_session_keyboard_reject(&g_state->session);
					if(what == 'a' || what == 'r')
					{
						httpd::SetKeyboard(false, "");
						EmitEvent("keyboard", "\"open\":false");
					}
				});
			});
	});
	return 0;
}

CT_EXPORT void ct_httpd_info(const char *json)
{
	httpd::SetInfo(json ? json : "{}");
}

CT_EXPORT void ct_httpd_stop()
{
	httpd::Stop();
}

// Discover our public IP:port mappings (candidates) via STUN, retaining the
// exact sockets so the later hole-punch uses the same NAT mappings.
CT_EXPORT int ct_psn_stun_gather(const char *host, const char *port)
{
	std::string h = host ? host : "";
	std::string p = (port && *port) ? port : "3478";
	DispatchToWorker([h, p]() {
		PsnUdpReset();
		if(!g_state)
		{
			EmitEvent("psnStun", "\"error\":\"bridge not initialized\"");
			return;
		}

		int ctrl_fd = socket(AF_INET, SOCK_DGRAM, 0);
		int data_fd = socket(AF_INET, SOCK_DGRAM, 0);
		if(ctrl_fd < 0 || data_fd < 0)
		{
			if(ctrl_fd >= 0)
				close(ctrl_fd);
			if(data_fd >= 0)
				close(data_fd);
			EmitEvent("psnStun", "\"error\":\"socket failed\"");
			return;
		}

		char ctrl_ip[64] = {0}, data_ip[64] = {0};
		uint16_t ctrl_pub = 0, ctrl_local = 0, data_pub = 0, data_local = 0;
		stun_status ctrl = stun_query_fd(ctrl_fd, h.c_str(), p.c_str(), 4000,
			ctrl_ip, sizeof(ctrl_ip), &ctrl_pub, &ctrl_local);
		stun_status data = stun_query_fd(data_fd, h.c_str(), p.c_str(), 4000,
			data_ip, sizeof(data_ip), &data_pub, &data_local);
		if(ctrl != STUN_OK || data != STUN_OK)
		{
			close(ctrl_fd);
			close(data_fd);
			std::string err = "\"error\":\"";
			err += ctrl != STUN_OK ? stun_strerror(ctrl) : stun_strerror(data);
			err += "\"";
			EmitEvent("psnStun", err);
			return;
		}

		g_state->psn_ctrl_fd = ctrl_fd;
		g_state->psn_data_fd = data_fd;
		char fields[512];
		std::snprintf(fields, sizeof(fields),
			"\"ip\":\"%s\",\"port\":%u,\"localPort\":%u,"
			"\"candidates\":["
			"{\"ip\":\"%s\",\"port\":%u,\"localPort\":%u,\"portType\":0},"
			"{\"ip\":\"%s\",\"port\":%u,\"localPort\":%u,\"portType\":1}]",
			ctrl_ip, ctrl_pub, ctrl_local,
			ctrl_ip, ctrl_pub, ctrl_local,
			data_ip, data_pub, data_local);
		EmitEvent("psnStun", fields);
	});
	return 0;
}

// Hole-punch to the console's candidates. candidates_csv is "ip:port,ip:port".
// The signaling values come from psn-signaling.js: hashed_local is our random
// per-session 20-byte id (base64); hashed_console + sids are parsed from the
// console's answer message.
CT_EXPORT int ct_psn_punch(const char *candidates_csv, int port_type /*0=ctrl,1=data*/,
	const char *hashed_local_b64, const char *hashed_console_b64,
	int sid_local, int sid_console)
{
	std::string csv = candidates_csv ? candidates_csv : "";
	std::string hl_b64 = hashed_local_b64 ? hashed_local_b64 : "";
	std::string hc_b64 = hashed_console_b64 ? hashed_console_b64 : "";
	DispatchToWorker([csv, port_type, hl_b64, hc_b64, sid_local, sid_console]() {
		// parse "ip:port,ip:port,..."
		std::vector<std::string> ips;
		std::vector<uint16_t> ports;
		size_t i = 0;
		while(i < csv.size())
		{
			size_t comma = csv.find(',', i);
			std::string tok = csv.substr(i, comma == std::string::npos ? std::string::npos : comma - i);
			size_t colon = tok.rfind(':');
			if(colon != std::string::npos)
			{
				ips.push_back(tok.substr(0, colon));
				ports.push_back((uint16_t)atoi(tok.c_str() + colon + 1));
			}
			if(comma == std::string::npos)
				break;
			i = comma + 1;
		}
		if(ips.empty())
		{
			EmitEvent("psnPunch", "\"error\":\"no candidates\"");
			return;
		}
		std::vector<punch_candidate> cands(ips.size());
		for(size_t k = 0; k < ips.size(); k++)
		{
			cands[k].ip = ips[k].c_str();
			cands[k].port = ports[k];
		}

		int fd = PsnUdpFdForPortType(port_type);
		if(fd < 0)
		{
			EmitEvent("psnPunch", "\"error\":\"missing retained UDP socket\"");
			return;
		}

		punch_ids ids;
		memset(&ids, 0, sizeof(ids));
		ids.sid_local = (uint16_t)sid_local;
		ids.sid_console = (uint16_t)sid_console;
		size_t hl = sizeof(ids.hashed_id_local);
		chiaki_base64_decode(hl_b64.c_str(), hl_b64.size(), ids.hashed_id_local, &hl);
		size_t hc = sizeof(ids.hashed_id_console);
		chiaki_base64_decode(hc_b64.c_str(), hc_b64.size(), ids.hashed_id_console, &hc);
		int selected = -1;
		punch_status s = punch_run(fd, cands.data(), cands.size(),
			&ids, 500, 20, &selected);
		if(s == PUNCH_OK)
		{
			if(port_type == 0)
				g_state->psn_ctrl_fd = fd;
			else
				g_state->psn_data_fd = fd;
			char fields[128];
			std::snprintf(fields, sizeof(fields),
				"\"fd\":%d,\"selected\":%d,\"portType\":%d", fd, selected, port_type);
			EmitEvent("psnPunch", fields);
		}
		else
		{
			if(g_state)
			{
				if(port_type == 0)
					PsnCloseFd(g_state->psn_ctrl_fd);
				else
					PsnCloseFd(g_state->psn_data_fd);
			}
			EmitEvent("psnPunch", std::string("\"error\":\"") + punch_strerror(s) + "\"");
		}
	});
	return 0;
}

// Runs on the worker only: chiaki_session_join blocks until the session thread
// exits, which is illegal on the browser main thread. rest_console also asks the
// console to enter rest mode first.
static void StopSessionOnWorker(bool rest_console)
{
	if(!g_state || !g_state->session_active)
		return;
	if(rest_console)
	{
		ChiakiErrorCode e = chiaki_session_goto_bed(&g_state->session);
		CHIAKI_LOGI(&g_state->log, "sleep: goto_bed -> %s", chiaki_error_string(e));
		if(e == CHIAKI_ERR_SUCCESS)
			usleep(400 * 1000); // let the command reach the console before closing
	}
	CHIAKI_LOGI(&g_state->log, "stop: session_stop");
	chiaki_session_stop(&g_state->session);
	CHIAKI_LOGI(&g_state->log, "stop: session_join");
	chiaki_session_join(&g_state->session);
	CHIAKI_LOGI(&g_state->log, "stop: joined");
	if(g_state->opus_decoder_active)
	{
		chiaki_opus_decoder_fini(&g_state->opus_decoder);
		g_state->opus_decoder_active = false;
	}
	if(g_state->opus_encoder_active)
	{
		chiaki_opus_encoder_fini(&g_state->opus_encoder);
		g_state->opus_encoder_active = false;
		g_state->mic_connected = false;
		g_state->mic_muted = true;
	}
	chiaki_session_fini(&g_state->session);
	if(g_state->player)
	{
		g_state->player->Stop();
		g_state->player.reset();
	}
	g_state->session_active = false;
	CHIAKI_LOGI(&g_state->log, "stop: done");
}

CT_EXPORT void ct_session_stop()
{
	DispatchToWorker([]() { StopSessionOnWorker(false); });
}

CT_EXPORT void ct_session_sleep()
{
	// The console shuts the connection down while it goes to rest, and closing
	// the session can then take long or never return. Do it on its own thread so
	// the worker stays free for "wake" and "connect" (starting a new session
	// still waits until this one is gone).
	DispatchToWorker([]() { std::thread([]() { StopSessionOnWorker(true); }).detach(); });
}

CT_EXPORT void ct_session_set_login_pin(const char *pin)
{
	std::string p = pin ? pin : "";
	DispatchToWorker([p]() {
		if(!g_state || !g_state->session_active)
			return;
		chiaki_session_set_login_pin(&g_state->session,
			reinterpret_cast<const uint8_t *>(p.c_str()), p.size());
	});
}

// --- Controller input --------------------------------------------------------

CT_EXPORT void ct_controller_state(uint32_t buttons,
	int l2, int r2, int left_x, int left_y, int right_x, int right_y)
{
	if(!g_state || !g_state->session_active)
		return;
	ChiakiControllerState &s = g_state->controller_state;
	s.buttons = buttons;
	s.l2_state = static_cast<uint8_t>(l2);
	s.r2_state = static_cast<uint8_t>(r2);
	s.left_x = static_cast<int16_t>(left_x);
	s.left_y = static_cast<int16_t>(left_y);
	s.right_x = static_cast<int16_t>(right_x);
	s.right_y = static_cast<int16_t>(right_y);
	chiaki_session_set_controller_state(&g_state->session, &s);
}

// --- Party chat microphone ---------------------------------------------------
//
// Mirrors chiaki-ng's own desktop GUI (gui/src/streamsession.cpp): a fixed
// 48 kHz/stereo/480-sample format chosen by the app itself, not negotiated
// with the console. JS captures the browser's microphone (getUserMedia +
// AudioWorklet), duplicates mono into both channels if needed, and calls
// ct_mic_frame once per 480-sample chunk.

CT_EXPORT void ct_mic_init()
{
	DispatchToWorker([]() {
		if(!g_state || !g_state->session_active || g_state->opus_encoder_active)
			return;
		chiaki_opus_encoder_init(&g_state->opus_encoder, &g_state->log);
		ChiakiAudioHeader header;
		chiaki_audio_header_set(&header, /* channels */ 2, /* bits */ 16, /* rate */ 48000, /* frame_size */ 480);
		chiaki_opus_encoder_header(&header, &g_state->opus_encoder, &g_state->session);
		if(!g_state->opus_encoder.opus_encoder)
		{
			EmitEvent("micState", "\"active\":false");
			return;
		}
		g_state->opus_encoder_active = true;
		chiaki_session_connect_microphone(&g_state->session);
		g_state->mic_connected = true;
		g_state->mic_muted = true; // starts muted; ct_mic_toggle(false) unmutes
		chiaki_session_toggle_microphone(&g_state->session, true);
		EmitEvent("micState", "\"active\":true");
	});
}

// pcm: interleaved stereo int16 samples, 480 frames (960 samples, 1920 bytes).
CT_EXPORT void ct_mic_frame(uintptr_t pcm_ptr, int num_samples)
{
	if(!g_state || !g_state->opus_encoder_active || num_samples != 960)
		return;
	int16_t *pcm = reinterpret_cast<int16_t *>(pcm_ptr);
	std::vector<int16_t> copy(pcm, pcm + num_samples);
	DispatchToWorker([copy = std::move(copy)]() mutable {
		if(!g_state || !g_state->opus_encoder_active)
			return;
		chiaki_opus_encoder_frame(copy.data(), &g_state->opus_encoder);
	});
}

CT_EXPORT void ct_mic_toggle(int muted)
{
	DispatchToWorker([muted]() {
		if(!g_state || !g_state->mic_connected)
			return;
		g_state->mic_muted = muted != 0;
		chiaki_session_toggle_microphone(&g_state->session, g_state->mic_muted);
		EmitEvent("micState", g_state->mic_muted ? "\"muted\":true" : "\"muted\":false");
	});
}

// --- Native DualSense touchpad + motion (read from the TV's OS, bypassing
// the browser sandbox; see dualsense-bridge/) -----------------------------
//
// touches[i].id: tracking id from the kernel, -1 = finger up. x,y: already
// in the controller's native touchpad resolution (matches PS_TOUCHPAD_MAXX/Y
// used by chiaki-ng's own desktop build; no rescaling needed — see chiaki-ng
// setsu/src/setsu.c, which reads the very same evdev device this way).
// chiaki_controller_state_start_touch/stop_touch/set_touch_pos below are
// existing chiaki-ng functions (lib/src/controller.c), already linked into
// this module; only this wrapper and its JS caller are new.
//
// Mapping from kernel tracking ids (can be any increasing int, e.g. DS
// cycles 0..127) to chiaki's own touch ids (0/1, allocated by chiaki) is
// kept here, local to the bridge, since app.js only knows the kernel ids.
namespace {
	int8_t g_touch_chiaki_id[2] = { -1, -1 }; // indexed by native slot 0/1

	ChiakiOrientationTracker g_orientation_tracker;
	ChiakiAccelNewZero g_accel_zero;
	bool g_orientation_tracker_init_done = false;
}

CT_EXPORT void ct_controller_touch_state(
	int slot0_tracking_id, int slot0_x, int slot0_y,
	int slot1_tracking_id, int slot1_x, int slot1_y)
{
	if(!g_state || !g_state->session_active)
		return;
	ChiakiControllerState &s = g_state->controller_state;
	int tracking_ids[2] = { slot0_tracking_id, slot1_tracking_id };
	int xs[2] = { slot0_x, slot1_x };
	int ys[2] = { slot0_y, slot1_y };
	for(int slot = 0; slot < 2; slot++)
	{
		bool down = tracking_ids[slot] >= 0;
		if(down && g_touch_chiaki_id[slot] < 0)
		{
			g_touch_chiaki_id[slot] = chiaki_controller_state_start_touch(
				&s, (uint16_t)xs[slot], (uint16_t)ys[slot]);
		}
		else if(!down && g_touch_chiaki_id[slot] >= 0)
		{
			chiaki_controller_state_stop_touch(&s, (uint8_t)g_touch_chiaki_id[slot]);
			g_touch_chiaki_id[slot] = -1;
		}
		else if(down && g_touch_chiaki_id[slot] >= 0)
		{
			chiaki_controller_state_set_touch_pos(
				&s, (uint8_t)g_touch_chiaki_id[slot], (uint16_t)xs[slot], (uint16_t)ys[slot]);
		}
	}
	chiaki_session_set_controller_state(&g_state->session, &s);
}

// gyro_* in rad/s, accel_* in g (both already scaled by the bridge against
// the kernel axis resolution, the same convention chiaki-ng's own setsu
// backend uses for a DualSense/DualShock paired directly over Bluetooth —
// see setsu/src/setsu.c). timestamp_us: free-running microsecond clock from
// the bridge (any monotonic clock works; the tracker only uses deltas).
// The orientation quaternion (orient_x/y/z/w) is not set directly — chiaki's
// own ChiakiOrientationTracker (Madgwick AHRS, orientation.c) integrates it
// from gyro+accel here exactly as every other chiaki-ng frontend does
// (see gui/src/controllermanager.cpp HandleSensorEvent for the reference
// sequence this mirrors).
CT_EXPORT void ct_controller_motion_state(
	float gyro_x, float gyro_y, float gyro_z,
	float accel_x, float accel_y, float accel_z,
	uint32_t timestamp_us)
{
	if(!g_state || !g_state->session_active)
		return;
	if(!g_orientation_tracker_init_done)
	{
		chiaki_orientation_tracker_init(&g_orientation_tracker);
		chiaki_accel_new_zero_set_inactive(&g_accel_zero, true);
		g_orientation_tracker_init_done = true;
	}
	ChiakiControllerState &s = g_state->controller_state;
	s.gyro_x = gyro_x;
	s.gyro_y = gyro_y;
	s.gyro_z = gyro_z;
	s.accel_x = accel_x;
	s.accel_y = accel_y;
	s.accel_z = accel_z;
	chiaki_orientation_tracker_update(&g_orientation_tracker,
		gyro_x, gyro_y, gyro_z, accel_x, accel_y, accel_z,
		&g_accel_zero, true, timestamp_us);
	chiaki_orientation_tracker_apply_to_controller_state(&g_orientation_tracker, &s);
	chiaki_session_set_controller_state(&g_state->session, &s);
}

// --- Entry point --------------------------------------------------------------

int main()
{
	CT_CHECKPOINT("main begin");
#ifdef __EMSCRIPTEN__
	g_worker_thread = pthread_self();
	EM_ASM(noExitRuntime = true);
#endif
	CT_CHECKPOINT("main: noExitRuntime set");
	ct_init();
	CT_CHECKPOINT("main: ct_init returned");
	return 0;
}
