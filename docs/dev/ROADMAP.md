# Chiaki for Samsung TV — Feature comparison and ideas

Sources actually read: Chiaki for Samsung TV's code, chiaki-ng v1.10.0's public release notes, and the brightcraft/moonlight-tizen wiki.
Legend: IMPL = implemented · PART = partial · ABS = absent · N/A = not possible on Tizen · ? = to investigate.
Feasibility: HIGH / MEDIUM / LOW / NOT FEASIBLE.

| Feature | Chiaki for Samsung TV | chiaki-ng (notes 1.10) | Moonlight Tizen (wiki) | Feasibility on Tizen |
|---|---|---|---|---|
| Adaptive queue depth | ABS (the decode queue belongs to the TV) | Yes, v1.10 | — | LOW |
| Frame pacing | PART (synthetic pts, no arrival time) | Mentioned in a Flathub listing | Yes | MEDIUM |
| FEC | IMPL (jerasure in the core; IDR on failure) | Yes | — | HIGH (done) |
| Direct frame mapping | N/A (no copies under our control) | Yes (own renderer) | — | NOT FEASIBLE |
| Dynamic bitrate | ABS (only at connection) | "congestion control" cited; unconfirmed | — | ? (check the protocol) |
| Keyframe recovery | IMPL | Yes | — | HIGH |
| HDR | PART (HEVC Main10, optional, not validated end to end) | ? | Yes | MEDIUM |
| HEVC | IMPL | Yes | Yes (and AV1) | HIGH (done) |
| Audio clock sync | IMPL since 0.2.49 | ? | Yes | done |
| Automatic Game Mode | PART: already uses EMSS `kUltraLow`; Samsung's `use.game.mode` metadata only works on 2022+ TVs | N/A | Yes | LOW for 2021 TVs |
| Performance overlay / statistics | IMPL (HUD, report, history) | Yes | Yes | done |
| Microphone | ABS | Reworked in 1.10 | — | ? |
| Quality profiles | IMPL (presets + per console) | ? | Settings | done |
| Smart reconnection | IMPL | ? | — | done |
| PS5 wake-up | IMPL | Yes | Wake-on-LAN | done |
| DualSense | PART (touchpad, motion, triggers, light bar, battery with the optional bridge; simplified rumble) | Yes (haptics) | Gamepads and rumble | MEDIUM |
| Several gamepads | ? | ? | Up to 4 | ? |

## Not verified
- chiaki-ng's real code (how it implements the adaptive queue, frame pacing or FEC): only release notes were read.
- Other Tizen Moonlight/Chiaki forks: no usable pages found; anything said about them is unverified.
- Any real effect on latency or stability needs measurements; nothing here is a proven improvement by itself.
