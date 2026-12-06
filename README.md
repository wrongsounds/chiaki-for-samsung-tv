<p align="center"><img src="docs/images/banner.png" alt="Chiaki for Samsung TV" width="100%"></p>

# Chiaki for Samsung TV

**PlayStation Remote Play on Samsung (Tizen) TVs, with a Spanish and English interface.** Unofficial community project
based on [chiaki-ng](https://github.com/streetpea/chiaki-ng) and [chiaki-tizen](https://github.com/trent407/chiaki-tizen).

> ⚠️ **Status: experimental.** So far it has only been tested on **one** TV (Samsung UE65AU9075, 2021) with **one** PS5
> on a local network. I don't know whether it works on your model. If you try it, please report the result in the
> issues (TV model, year, outcome).

## Screenshots
<p align="center">
  <img src="docs/images/home.png" alt="Console list" width="49%">
  <img src="docs/images/settings.png" alt="Settings" width="49%">
</p>

## What it does
- PS5/PS4 remote play over your local network, up to 1080p at 60 fps, with audio.
- A TV- and gamepad-friendly interface: console list, PIN pairing, wake-up from rest mode.
- Quality settings with presets and a **separate profile per console**.
- Gamepad connected to the TV over Bluetooth (Samsung Gamepad API): buttons, sticks, triggers and adjustable rumble.
- Automatic reconnection after a drop or a short suspend, and a quick menu during play.
- Diagnostic report and network/video/audio statistics for recent sessions.
- Interface in English and Spanish (follows the TV language, switchable in Settings).

## What it does NOT do (yet)
- It is not an official product and is not endorsed by Sony or Samsung.
- Remote Play over the Internet (away from home): there is experimental code, **not reliable**.
- DualSense touchpad, gyroscope, adaptive triggers, battery level and a "clean" PS button need an auxiliary service
  running with administrator (root) rights on the TV (`dualsense-bridge/`). **It is optional**, and this project
  does not include any way to obtain that access. Without it, the gamepad's PS button opens Samsung's own menu.

## Install
You need a Samsung TV with Tizen 5.5 or newer (2020 onwards, unconfirmed) in **Developer Mode**, Tizen Studio and a
Samsung certificate. Step-by-step guide: **[INSTALL.md](INSTALL.md)**.

## Build the core
Only needed if you want to modify the WebAssembly core: see [docs/BUILD_CORE.md](docs/BUILD_CORE.md).
The app (`chiaki/mod/`) already ships a compiled core; its source code is in `core-source/`.

## DualSense touchpad and gyroscope (optional)
They need a helper that runs on the TV with administrator rights (not provided). See
[dualsense-bridge/README.md](dualsense-bridge/README.md) and [docs/BRIDGE_FOR_AI.md](docs/BRIDGE_FOR_AI.md)
(instructions you can hand to an AI assistant).

## Known issues (to be investigated)
- **DualSense touchpad and gyroscope may stop reporting after reconnecting the gamepad over Bluetooth with a nearly
  empty battery.** The TV's kernel fails to read the gamepad's calibration data and reports the motion data as zero.
  Since 0.2.55 the bridge detects this and reads gyroscope and touchpad directly from the gamepad's Bluetooth report
  (`hidMode`), and the app warns if the gyroscope still looks dead.
- **Occasional audio crackle** during play. Infrequent and mild; a connection issue (Bluetooth/Wi‑Fi) is suspected.
  To be reviewed with the audio measurements added in version 0.2.51.

## Reporting problems
In the app: Settings → "Send report". Paste the report into an issue and say which TV you have.
The report may contain network addresses from your home: **review it before posting**.

## License and credits
AGPL-3.0 (see [LICENSE](LICENSE)). Attributions and trademark notices are in [NOTICE.md](NOTICE.md).

## Support
If this project is useful to you, you can support it on Ko-fi. It's entirely optional.

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/wrongsounds)
