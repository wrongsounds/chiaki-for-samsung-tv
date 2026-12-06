# Chiaki for Samsung TV — Measurements

## Baseline v0.2.43 (2026-12-06) — one real session, one game, TV UE65AU9075, network type not recorded
Measured with `getVideoPlaybackQuality()` + core statistics, one sample per second, 510 s saved.

| Metric | Result |
|---|---|
| Frames received over the network | mean 59.8 · min 56 · max 61 |
| Frames presented by the TV | mean 59.8 · min 54 · max 66 |
| Frames dropped (TV) / corrupted (TV) | 0 / 0 |
| Seconds below 55 fps presented | 1 of 510 |
| Received bitrate | mean ~5.0 Mbps · min 0.7 · max 9.6 |

Reading: stable at 60 fps with no drops. The real bitrate is low because the PS5 sends less when the picture changes little.

## Later versions
From 0.2.46 on the app records richer data per session (network gaps, lost/recovered frames, A/V clock skew, audio gaps and
reconstructed frames, TV player rejections) and keeps the last 10 sessions. A recent run without the optional bridge: 60 fps,
0 dropped, 0 lost, 0 audio reconstructions, A/V skew within about 30 ms.

## What this does NOT cover
- End-to-end latency (it cannot be measured from the app).
- Micro-stutter hidden by per-second averages.
- Only a few sessions on one TV and one network.
