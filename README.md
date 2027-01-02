<p align="center"><img src="docs/images/banner.png" alt="Chiaki for Samsung TV" width="100%"></p>

# Chiaki for Samsung TV

<p align="center">
  <a href="https://github.com/wrongsounds/chiaki-for-samsung-tv/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/wrongsounds/chiaki-for-samsung-tv"></a>
  <a href="https://github.com/wrongsounds/chiaki-for-samsung-tv/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/wrongsounds/chiaki-for-samsung-tv/total"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/github/license/wrongsounds/chiaki-for-samsung-tv"></a>
</p>

**Project page:** https://wrongsounds.pages.dev/chiaki/en/ · [Español](https://wrongsounds.pages.dev/chiaki/es/)

**New here?** Read the [guide: play your PS5 or PS4 on a Samsung TV](https://wrongsounds.pages.dev/chiaki/play-ps5-on-samsung-tv/) ([en español](https://wrongsounds.pages.dev/chiaki/jugar-ps5-en-tele-samsung/)). **Does it work on your TV?** Add your model to the [compatibility thread](https://github.com/wrongsounds/chiaki-for-samsung-tv/discussions/6).

> ## 🎮 Now on Apps2Samsung
> Install it in a few clicks, from a computer or a phone, **without Tizen Studio**: open
> [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung/releases), pick your TV, then **Chiaki for Samsung TV**.
> [Steps](#install)

**PlayStation Remote Play on Samsung (Tizen) TVs, with a Spanish, English, French, German, Portuguese and Russian interface.** Unofficial community project
based on [chiaki-ng](https://github.com/streetpea/chiaki-ng) and [chiaki-tizen](https://github.com/trent407/chiaki-tizen).

<p align="center">
  <img src="docs/images/demo.gif" alt="Navigating the console list and switching Settings tabs with L1 and R1" width="70%">
</p>

## Highlights
- **Remote Play on Samsung TVs from 2016 to today.** One app: it checks what your TV can do and starts the right engine by itself.
- **Install in a few clicks, without Tizen Studio**, from a computer or a phone, through Apps2Samsung.
- **Six languages:** Spanish, English, French, German, Portuguese and Russian.
- **A PS5-style interface** made for the remote and the gamepad, with a **separate quality profile for each console**.
- **Sign in to PSN from your phone** with a QR code, and your consoles appear by themselves.
- **DualSense touchpad, gyroscope and battery, and TV Game Mode,** with an optional helper (newer TVs).

## Latest version: 0.6.2
**New in 0.6.2:** the app now finds your console on home networks with an unusual address range (subnets other than /24) and asks your saved consoles directly (TVs from 2021 onwards). The Russian translation has also been reviewed by a native speaker.

**What's new since 0.5.8**
- **Frozen-picture fix built into the core**, and more accurate packet-loss figures.
- **TV Game Mode while you play** (with the optional helper): a clearly lower delay, switched on and off by the app. An experimental package for 2022+ TVs that asks for Game Mode without the helper is attached to the release.
- **Settings in clearer tabs** (General, Controller, Video) with a **controller test** screen, an optional **automatic quality**, reconnection on/off, on-screen stats and a menu shortcut of your choice.
- **Six languages** (Russian is new), on both engines.
- **New in-game menu** that covers less of the game, with **Exit and enter Rest Mode** that now works cleanly.
- **L1 / R1 switch tabs** in Settings and on the home screen, like on a PlayStation. Plus a **numeric keypad for the console PIN** operated with the gamepad.
- **PSN page** with the state of your session and your saved consoles.
- **Technical report** now opens full screen and scrolls with the D-pad.

Get it from [Releases](https://github.com/wrongsounds/chiaki-for-samsung-tv/releases) or through Apps2Samsung. The full list of each version is in [docs/release-notes](docs/release-notes/).

## Newer TVs (2021 and later)
They use the main engine: up to 1080p at 60 fps, H.265 and HDR with a PS5, rumble, and the DualSense touchpad and
gyroscope with the optional helper. Five TVs from this range have been tried so far (2021, 2022, 2023 and 2024); nothing
from 2025 yet. On 2025 models a compatible video mode is used automatically; it is not confirmed on a real TV.
If you have one, a [test report](../../discussions/6) helps a lot.

## Older TVs (2016 to 2020)
The same app now also runs on older Samsung TVs. It checks what the TV can do and starts the matching engine, so there is
nothing to choose. On these TVs it is built on [chiaki-tv](https://github.com/MuratDugan/chiaki-tv) by MuratDugan, adapted to
this project: the same look, and a **direct connection at home** instead of going through PSN every time.

- Sign in to PSN once (from your phone). Your PS5 appears by itself; a PS4 (experimental) is added with
  **Add console → Pair a PS4**. A PS4 can also be paired without signing in.
- Pair it once with the console's 8-digit code to connect directly, which takes a couple of seconds on the tested TV.
  Without pairing, or if the console is not found at home, it connects through PSN (slower).

Limits: 720p at 60 fps or 1080p at 30 fps, H.264 only, no rumble, no DualSense touchpad or gyroscope. A standard or Slim
PS4 only reaches 720p ([what to expect](docs/USER_GUIDE.md#picture-quality-what-to-expect)).

## Screenshots
<p align="center">
  <img src="docs/images/home.png" alt="Console list" width="49%">
  <img src="docs/images/settings.png" alt="Settings" width="49%">
</p>
<p align="center">
  <img src="docs/images/menu.png" alt="In-game menu" width="49%">
  <img src="docs/images/psn.png" alt="PSN session page" width="49%">
</p>
<p align="center">
  <img src="docs/images/welcome.png" alt="Welcome on first launch" width="32%">
  <img src="docs/images/about.png" alt="About tab" width="32%">
  <img src="docs/images/maintenance.png" alt="Maintenance tab with the problem-report QR" width="32%">
</p>

## What it does
- PS5/PS4 remote play over your local network, up to 1080p at 60 fps, with audio (limits on older TVs and the PS4:
  see [what to expect](docs/USER_GUIDE.md#picture-quality-what-to-expect)).
- A TV- and gamepad-friendly interface: console list, PIN pairing, wake-up from Rest Mode.
- Quality settings with presets and a **separate profile per console**.
- Gamepad connected to the TV over Bluetooth (Samsung Gamepad API): buttons, sticks, triggers and adjustable rumble.
- Automatic reconnection after a drop or a short suspend.
- A menu during play with connection details: **L1 + R1 + L3 + R3** on the gamepad, or the yellow button on the remote.
- Your phone as a controller, and PSN sign-in from your phone with a QR code.
- Diagnostic report and network/video/audio statistics for recent sessions.
- Interface in Spanish, English, French, German, Portuguese and Russian (follows the TV language, switchable in Settings). The French, German, Portuguese and Russian texts are machine-assisted and not yet checked by native speakers: corrections are welcome.

## What's new compared to chiaki-tizen
This project starts from [chiaki-tizen](https://github.com/trent407/chiaki-tizen) by trent407, which already proved that
PlayStation Remote Play can run on a Samsung TV, and from the protocol code of [chiaki-ng](https://github.com/streetpea/chiaki-ng).
Here is who did what, in plain terms.

**Taken from chiaki-ng (unchanged apart from a few small patches so it compiles for Tizen)**
- The Remote Play protocol itself: discovery, pairing, the streaming session, error correction (FEC) and audio decoding.

**Already in chiaki-tizen (the starting point)**
- Local-network streaming of PS5/PS4 to a Samsung TV, with hardware video decoding, audio, a console list, PIN pairing and a debug overlay.

**New in this project**
- **A new look, made for the TV:** a PS5-style interface, driven by the remote or a gamepad (L1 / R1 switch tabs), in six languages.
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
- DualSense touchpad, gyroscope, adaptive triggers and battery level only work with an optional helper that needs administrator
  rights on the TV, which this project does not provide (see [DualSense](#dualsense-touchpad-and-gyroscope-optional)).

## Privacy
Everything stays on your TV: paired consoles, the PSN session and settings. The app talks to your console over your
network and, if you use PSN sign-in, to Sony's servers. It contacts GitHub only to check for a newer version, when you
open the About tab, and sends no usage statistics. See [SECURITY.md](SECURITY.md).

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

## DualSense touchpad, gyroscope and TV Game Mode (optional)
They need a helper that runs on the TV with administrator rights (not provided), and it is optional: without it the
gamepad's PS button opens Samsung's own menu. See [dualsense-bridge/README.md](dualsense-bridge/README.md) and [docs/BRIDGE_FOR_AI.md](docs/BRIDGE_FOR_AI.md)
(instructions you can hand to an AI assistant).

## Known issues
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
| Samsung UA43T5300 (Tizen 5.5) | 2020 | PS4 | Pairs and connects with 0.5.0 (user report) |
| Samsung UE65RU8005 (Tizen 5.0) | 2019 | PS5 | Works with the older-TV engine, about 10 seconds to settle, then stable (user report) |
| Samsung QN55LS03BAFXZC, The Frame (Tizen 6.5) | 2022 | PS5 | Streams with the main engine once the console PIN is entered on the PS5; the PIN window fix is in 0.5.9 and later (user report) |
| Samsung QE55S90DAEXXU | 2024 | PS5 | Works with the main engine (user report) |
| Samsung QE55Q60BAUXCE (Q60B) | 2022 | PS5 | Works with the main engine, 1080p at 60 fps over 5 GHz Wi-Fi with 0.6.0 (user report) |
| Samsung QN90C | 2023 | PS5 | Works with the main engine over Wi-Fi (user report) |
| Samsung QE75Q7FNA (Tizen 4.0) | 2018 | - | Works with the older-TV engine, no issues; console test pending (user report) |

Models from 2021 onwards use the main engine; 2016 to 2020 use the older-TV one.

Tried it on another TV? [Add a comment](../../discussions/6) and it will be added here.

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
If this project is useful to you, you can support it on Ko-fi or GitHub Sponsors. It's entirely optional.

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/wrongsounds) [![GitHub Sponsors](https://img.shields.io/badge/GitHub-Sponsors-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/wrongsounds)
