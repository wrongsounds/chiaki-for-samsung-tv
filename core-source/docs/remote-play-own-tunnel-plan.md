# Remote Play over the internet — an alternative: our own tunnel

Status: **proposal / not started, not chosen over the PSN-signaling plan.** This documents a different
way to let someone play away from home, instead of (or in addition to) the approach in
[remote-play-over-internet-plan.md](remote-play-over-internet-plan.md). It trades Sony's own,
undocumented signaling for infrastructure we would run ourselves, using a public, stable protocol.

## 1. The idea

The PSN-signaling plan makes the TV itself talk to Sony's servers and hole-punch directly to the
console, exactly like the official Remote Play app. That is hard because the protocol is
undocumented and can change without notice (see that plan's "Risks" section).

The alternative: never send the TV anywhere. The TV keeps doing exactly what it already does well —
sit on the same LAN as the console, pair and stream normally, no PSN signaling, no hole-punch. A
second device (a phone, say) that is away from home does not try to reach the console directly
either. Instead it reaches **the TV**, over a tunnel, and the TV forwards the console's raw network
traffic through that tunnel. From the console's point of view, nothing changed: it is still talking
to one device on its own network.

This is the architecture a different open-source project, GameFlex (github.com/zinosaure/gameflex,
not affiliated with this project), uses for its own Remote Play support: the console and the
GameFlex server must be on the same home network ("players can be anywhere" is a property of
*reaching the server*, not of the console connection, which stays local). It solves "reach the
server from outside" once, generically, with its own WireGuard VPN — not with Sony's signaling.

## 2. Why this is lower-risk than the PSN-signaling plan

- **WebRTC is a standard, documented web API**, already built into Tizen's browser engine (Chromium-based
  since the TVs this port targets). Nothing needs to be ported or reimplemented in C — this is the
  exact kind of dependency problem (libcurl, libevent, miniupnpc) that made the PSN-signaling plan
  hard, and it does not exist here.
- **The protocol cannot change under us.** Sony can alter its signaling at any time with no notice;
  WebRTC's wire protocol is a W3C/IETF standard that browsers must keep working.
- **NAT traversal is mature and well-tested** (STUN/TURN/ICE), instead of chiaki's own hole-punch
  implementation, which this port would otherwise have to carry unmodified from chiaki-ng.

## 3. What it would actually require

1. **A relay inside the WASM bridge.** When a session is "shared" to a remote phone, the bridge
   needs to read/write the console's UDP/TCP traffic to a WebRTC data channel instead of only to the
   normal local socket — forwarding bytes, not decoding or re-encoding anything. Comparable in size
   to the holepunch-stub replacement already done for the PSN-signaling plan.
2. **A phone-side build of the engine.** The phone runs the same WASM core, in its own browser, and
   does its own decode/session/render — the TV never re-encodes video, it only forwards the
   console's compressed bitstream. This avoids the TV's weak CPU doing any transcoding.
3. **Pairing / signaling.** WebRTC still needs *something* to exchange an initial offer/answer
   between TV and phone before a direct connection exists. When both are on the same LAN this can be
   done locally (no outside server). When the phone is away from home, the two sides have never seen
   each other's address yet, so **some small rendezvous point is unavoidable** — a tiny signaling
   service (even just relaying a short-lived pairing code, like a six-digit code shown on the TV).
   Unlike Sony's servers, this one would be ours: simple, documented, and not a protocol that can
   change on us.
4. **TURN as a fallback.** Direct WebRTC peer-to-peer fails on some strict NATs/CGNAT (the same
   networks that break Sony's own hole-punch). A TURN relay guarantees connectivity in that case, at
   the cost of relaying the actual video traffic through a server — bandwidth, and therefore real
   running cost, unlike signaling-only traffic.

## 4. What this changes about the project

Every piece of this project runs only on the user's own TV today: nothing is this project's to keep
online, nothing the maintainer runs can be turned off and break things for everyone. A signaling
service (and, worse, a TURN relay) would be the first exception: small, but real infrastructure with
upkeep and, at scale, bandwidth cost. That is a project-shape decision, not just a technical one —
worth deciding deliberately, not as a side effect of picking this approach over the PSN one.

## 5. Recommendation

Do not start either this or the PSN-signaling plan without a specific reason to (a real request, or
the PSN plan hitting a wall worth switching away from). If/when the PSN-signaling plan's on-device
bring-up (see remote-play-integration-status.md §"Remaining") turns out to fail for reasons that look
structural rather than a bug — Sony changing the protocol, or NAT traversal proving unreliable even
after real testing — this is the fallback worth reaching for, specifically because it does not share
that plan's single point of failure (an undocumented, moving protocol). Until then it stays a written
option, not a direction.
