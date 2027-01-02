<p align="center"><img src="docs/images/banner.png" alt="Chiaki for Samsung TV" width="100%"></p>

# Chiaki for Samsung TV

<p align="center">
  <a href="https://github.com/wrongsounds/chiaki-for-samsung-tv/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/wrongsounds/chiaki-for-samsung-tv"></a>
  <a href="https://github.com/wrongsounds/chiaki-for-samsung-tv/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/wrongsounds/chiaki-for-samsung-tv/total"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/github/license/wrongsounds/chiaki-for-samsung-tv"></a>
</p>

**Play your PS5 or PS4 on a Samsung TV, with no console cable and no extra box.** An unofficial community project based on [chiaki-ng](https://github.com/streetpea/chiaki-ng) and [chiaki-tizen](https://github.com/trent407/chiaki-tizen).

<p align="center"><a href="#install"><b>Install</b></a> · <a href="https://wrongsounds.pages.dev/chiaki/play-ps5-on-samsung-tv/"><b>Step-by-step guide</b></a> (<a href="https://wrongsounds.pages.dev/chiaki/jugar-ps5-en-tele-samsung/">español</a>) · <a href="https://github.com/wrongsounds/chiaki-for-samsung-tv/releases/latest"><b>Download</b></a> · <a href="https://wrongsounds.pages.dev/chiaki/en/"><b>Website</b></a></p>

<p align="center">
  <img src="docs/images/demo.gif" alt="Navigating the console list and switching Settings tabs with L1 and R1" width="70%">
</p>

## Highlights
- **Samsung TVs from 2016 onwards.** The app checks what your TV can do and picks the right engine. 2025 models have not been tried yet.
- **Install without Tizen Studio**, from a computer or a phone, through Apps2Samsung.
- **A PS5-style interface** for the remote or a gamepad, with a separate quality profile for each console.
- **DualSense support.** Play with buttons, sticks, triggers and rumble (rumble on TVs from 2021). Touchpad, gyroscope, battery level and adaptive triggers too, with an [optional helper](dualsense-bridge/README.md) (requires root).
- **Up to 1080p at 60 fps**, with H.265 and HDR on a PS5 and TVs from 2021 ([limits](docs/USER_GUIDE.md#picture-quality-what-to-expect)).
- **Sign in to PSN from your phone** with a QR code, and your consoles appear by themselves.
- **Six languages:** English, Spanish, French, German, Portuguese and Russian. French, German and Portuguese are machine-assisted: corrections are welcome.

## Install
You need a Samsung TV from 2016 or newer in **Developer Mode**, and Remote Play enabled on the console.

1. Turn on Developer Mode on the TV, with the IP address of the computer or phone you will use.
2. Open [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung/releases) (Windows, macOS, Linux, Android or iPhone) and pick your TV.
3. Pick **Chiaki for Samsung TV** and press **Install**.

The first install asks you to sign in with a Samsung account, to sign the app for your TV. Prefer Tizen Studio and your own certificate? See [INSTALL.md](INSTALL.md).

## Latest version: 0.6.2
The app now finds your console on home networks with an unusual address range (TVs from 2021 onwards), and the Russian translation has been reviewed by a native speaker. [All release notes](docs/release-notes/).

## Screenshots
<p align="center">
  <img src="docs/images/home.png" alt="Console list" width="49%">
  <img src="docs/images/settings.png" alt="Settings" width="49%">
</p>
<p align="center">
  <img src="docs/images/menu.png" alt="In-game menu" width="49%">
  <img src="docs/images/psn.png" alt="PSN session page" width="49%">
</p>

## Before you install
| | TVs from 2021 | TVs from 2016 to 2020 |
|---|---|---|
| Picture | Up to 1080p 60 fps, H.265 and HDR with a PS5 | 720p 60 fps or 1080p 30 fps, H.264 only |
| Gamepad | Buttons, sticks, triggers and rumble | No rumble |
| PS4 | Supported (up to 720p on a standard or Slim) | Experimental |

- **DualSense extras require root.** Samsung does not offer it, this project does not provide it, and the [helper](dualsense-bridge/README.md) has only been tried on one TV.
- **Away from home is not reliable.** Remote Play over the Internet is experimental.
- It is not an official product and is not endorsed by Sony or Samsung.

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

## Help and feedback
- Common questions: [FAQ](docs/FAQ.md) and [user guide](docs/USER_GUIDE.md).
- Questions and ideas: [Discussions](https://github.com/wrongsounds/chiaki-for-samsung-tv/discussions).
- Bugs: in the app, Settings → Maintenance, then open an [issue](https://github.com/wrongsounds/chiaki-for-samsung-tv/issues/new/choose). Check the report before posting: it may contain addresses from your home network.

## Privacy
Paired consoles, the PSN session and settings stay on your TV. The app talks to your console and, if you sign in to PSN, to Sony's servers. It contacts GitHub only to check for a newer version when you open the About tab. No usage statistics. See [SECURITY.md](SECURITY.md).

## Development
The app is in `chiaki/mod/` and ships a compiled core, whose source is in `core-source/`. The engine for older TVs is built from `legacy-source/` on [chiaki-tv](https://github.com/MuratDugan/chiaki-tv) by MuratDugan. See [how to build the core](docs/BUILD_CORE.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

## License and credits
AGPL-3.0 ([LICENSE](LICENSE)). The Remote Play protocol comes from chiaki-ng, and [chiaki-tizen](https://github.com/trent407/chiaki-tizen) by trent407 first showed it could run on a Samsung TV. Full attributions and trademark notices are in [NOTICE.md](NOTICE.md).

## Support
If this project is useful to you, you can support it on Ko-fi or GitHub Sponsors. It's entirely optional.

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/wrongsounds) [![GitHub Sponsors](https://img.shields.io/badge/GitHub-Sponsors-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/wrongsounds)
