<p align="center"><img src="docs/images/banner.png" alt="Chiaki for Samsung TV" width="100%"></p>

# Chiaki for Samsung TV

**Project page:** https://wrongsounds.pages.dev/chiaki/en/ · [Español](https://wrongsounds.pages.dev/chiaki/es/)

> ## 🎮 Now on Apps2Samsung
> Install it in a few clicks, from a computer or a phone, **without Tizen Studio**: open
> [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung/releases), pick your TV, then **Chiaki for Samsung TV**.
> [Steps](#install)

**PlayStation Remote Play on Samsung (Tizen) TVs, with a Spanish and English interface.** Unofficial community project
based on [chiaki-ng](https://github.com/streetpea/chiaki-ng) and [chiaki-tizen](https://github.com/trent407/chiaki-tizen).

> ℹ️ **Tried on only a few TVs.** It works on my two (a 2021 and a 2018 model, see [Tested TVs](#tested-tvs)) with a
> PS5 on a local network, and one user connects to their PS4 on a 2020 TV. I have no PS4, so PS4 support is still
> experimental. If you try it on another TV, please report the model, year and outcome in the issues.

## 0.5.2 beta
A pre-release to try: a compatible video mode and putting the console to rest (newer TVs), gamepad combos for PS and
the touchpad click (older TVs), connecting by itself on start, an experimental option to try 1080p on a PS4 (older TVs),
pairing a PS4 without a PSN sign-in on older TVs, typing on your phone when the console asks for
text, an optional network test and a clearer weak-connection notice. Little of it has been tried on real hardware so
far; one user reports that the PS4 pairing works.
Download it from [Releases](https://github.com/wrongsounds/chiaki-for-samsung-tv/releases), or turn on **Show beta
versions** in Apps2Samsung; the stable version is still 0.4.1.

## New in 0.4.1
**2020 TVs now work with the app**: they could not load it before, and now start the older-TV engine. [Older TVs](#older-tvs-2016-to-2020) also get console status with a **Wake** button, automatic
reconnection, separate settings per console and **experimental PS4 support**. QR codes are
now made by the TV itself, on every model, instead of by an online service.

## Older TVs (2016 to 2020)
The same app now also runs on older Samsung TVs. It checks what the TV can do and starts the matching engine, so there is
nothing to choose. On these TVs it is built on [chiaki-tv](https://github.com/MuratDugan/chiaki-tv) by MuratDugan, adapted to
this project: the same look, and a **direct connection at home** instead of going through PSN every time.

- Sign in to PSN once (from your phone). Your PS5 appears by itself; a PS4 (experimental) is added with
  **Add console → Pair a PS4**. In the 0.5.0 beta a PS4 can also be paired without signing in.
- Pair it once with the console's 8-digit code to connect directly, which takes a couple of seconds on the tested TV.
  Without pairing, or if the console is not found at home, it connects through PSN (slower).

The older engine has limits: 720p at 60 fps or 1080p at 30 fps, H.264 only, no rumble, and no DualSense touchpad or
gyroscope. A standard or Slim PS4 only reaches 720p ([what to expect](docs/USER_GUIDE.md#picture-quality-what-to-expect)).

## Screenshots
<p align="center">
  <img src="docs/images/demo.gif" alt="Navigating the console list and settings with the remote" width="70%">
</p>
<p align="center">
  <img src="docs/images/home.png" alt="Console list" width="49%">
  <img src="docs/images/settings.png" alt="Settings" width="49%">
</p>

## What it does
- PS5/PS4 remote play over your local network, up to 1080p at 60 fps, with audio (a standard or Slim PS4 reaches
  720p; on 2016 to 2020 TVs see the limits above).
- A TV- and gamepad-friendly interface: console list, PIN pairing, wake-up from rest mode.
- Quality settings with presets and a **separate profile per console**.
- Gamepad connected to the TV over Bluetooth (Samsung Gamepad API): buttons, sticks, triggers and adjustable rumble.
- Automatic reconnection after a drop or a short suspend.
- A menu during play with connection details: **L1 + R1 + L3 + R3** on the gamepad, or the yellow button on the remote.
- Your phone as a controller, and PSN sign-in from your phone with a QR code.
- Diagnostic report and network/video/audio statistics for recent sessions.
- Interface in English and Spanish (follows the TV language, switchable in Settings).

## What's new compared to chiaki-tizen
This project starts from [chiaki-tizen](https://github.com/trent407/chiaki-tizen) by trent407, which already proved that
PlayStation Remote Play can run on a Samsung TV, and from the protocol code of [chiaki-ng](https://github.com/streetpea/chiaki-ng).
Here is who did what, in plain terms.

**Taken from chiaki-ng (unchanged apart from a few small patches so it compiles for Tizen)**
- The Remote Play protocol itself: discovery, pairing, the streaming session, error correction (FEC) and audio decoding.

**Already in chiaki-tizen (the starting point)**
- Local-network streaming of PS5/PS4 to a Samsung TV, with hardware video decoding, audio, a console list, PIN pairing and a debug overlay.

**New in this project**
- **A new look, made for the TV:** a PS5-style interface, driven by the remote or a gamepad, in English and Spanish.
- **Quality profiles:** ready-made presets, plus a separate profile for each console.
- **Reconnection and quick menu:** the stream recovers by itself after a drop or a short suspend, and there is a menu during play.
- **Audio and video stay in sync:** a drift between sound and picture was found and fixed.
- **Gamepad improvements:** adjustable rumble strength, the PS button only for the PS5 (it opens the TV's own menu), and the gamepad icon opens the TV menu to pair a controller.
- **DualSense extras (optional helper):** touchpad, gyroscope and battery level, with a fallback for when the TV's system reports the gyroscope as dead, and a warning in the app if it still does.
- **Diagnostics:** detailed network, video and audio measurements, and a report with your last 10 sessions you can paste into an issue.
- **More robust start-up:** the app retries when the TV runs low on memory instead of failing.
- **Easier to build and install:** the WebAssembly core can be rebuilt from this repository (with the compiler patches documented), and there is an install script and guide.

> This list compares against the chiaki-tizen code this project started from. chiaki-tizen may have gained some of these since.

## What it does NOT do
- It is not an official product and is not endorsed by Sony or Samsung.
- Remote Play over the Internet (away from home): there is experimental code, **not reliable**.
- DualSense touchpad, gyroscope, adaptive triggers, battery level and a "clean" PS button need an auxiliary service
  running with administrator (root) rights on the TV (`dualsense-bridge/`). **It is optional**, and this project
  does not include any way to obtain that access. Without it, the gamepad's PS button opens Samsung's own menu.

## Install
You need a Samsung TV from 2016 or newer in **Developer Mode**.

**Easiest way: [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung)** (Windows, macOS, Linux, Android or iPhone). The app is in its catalog, so there is
nothing to download by hand and no Tizen Studio:

1. Turn on Developer Mode on the TV, with the IP address of the computer or phone you will use.
2. Open Apps2Samsung and pick your TV.
3. Pick **Chiaki for Samsung TV** and press **Install**.

The first install asks you to sign in with a Samsung account, to sign the app for your TV.

Prefer Tizen Studio and your own certificate, or want more detail? See **[INSTALL.md](INSTALL.md)**.

## Build the core
Only needed if you want to modify the WebAssembly core: see [docs/BUILD_CORE.md](docs/BUILD_CORE.md).
The app (`chiaki/mod/`) already ships a compiled core; its source code is in `core-source/`. The engine for older TVs
(`chiaki/mod/legacy/`) is built from `legacy-source/`.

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

## Tested TVs
| TV | Year | Console | Result |
|----|------|---------|--------|
| Samsung UE65AU9075 | 2021 | PS5 | Works (reference TV) |
| Samsung UE32N4300 (Tizen 4.0) | 2018 | PS5 | Works with the older-TV engine |
| Samsung UA43T5300 (Tizen 5.5) | 2020 | PS4 | Pairs and connects with 0.5.0 beta (user report) |
| Samsung UE65RU8005 (Tizen 5.0) | 2019 | PS5 | Works with the older-TV engine, about 10 seconds to settle, then stable (user report) |

Models from 2021 onwards use the main engine; 2016 to 2020 use the older-TV one. Only the TVs above have been tried.

Tried it on another TV? [Open a test report](../../issues/new?template=tv-test-report.yml) and it will be added here.

## Other devices
This app is for Samsung TVs. For anything else, these are separate community projects. They are not affiliated with this
one and have not been tested here.

| Device | Option |
|---|---|
| LG webOS TV | [chiaki-lg](https://github.com/TacticalBill/chiaki-lg) and forks (need the Homebrew Channel) |
| Android TV, Google TV | Sony's official [PS Remote Play](https://www.playstation.com/en-us/support/games/remote-play-android-tv/) app (Android TV OS 12 or later) |
| Fire TV | [akichi](https://vargasvini.github.io/akichi/) |
| Apple TV | Third-party apps such as [Asobi](https://www.pocket-lint.com/ps5-game-streaming-apple-tv/) |
| PC, Mac, Linux, Steam Deck, Switch, Android | [chiaki-ng](https://github.com/chiaki-ng/chiaki-ng) |

## Reporting problems
Common questions are answered in the [FAQ](docs/FAQ.md); for questions and ideas, use [Discussions](https://github.com/wrongsounds/chiaki-for-samsung-tv/discussions). In the app: Settings → Maintenance → **View report**. Attach a photo of it to an issue and say which TV you have.
The report may contain network addresses from your home: **review it before posting**.

## License and credits
AGPL-3.0 (see [LICENSE](LICENSE)). Attributions and trademark notices are in [NOTICE.md](NOTICE.md).

## Support
If this project is useful to you, you can support it on Ko-fi. It's entirely optional.

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/wrongsounds)
