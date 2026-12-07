# Notices and attributions

**Chiaki for Samsung TV** is an unofficial community project. It is not affiliated with Sony Interactive Entertainment
or Samsung. "PlayStation", "PS4" and "PS5" are trademarks of Sony; "Samsung" and "Tizen" are trademarks of their owners.

## Third-party software this project builds on
- **chiaki-ng** (https://github.com/streetpea/chiaki-ng) — open implementation of the Remote Play protocol.
  AGPL-3.0 with an OpenSSL exception. Used as is, with the patches in `core-source/patches/`.
- **chiaki** (original, Florian Märkl, "thestr4ng3r") — the basis of chiaki-ng, AGPL-3.0.
- **chiaki-tizen** by trent407 (https://github.com/trent407/chiaki-tizen) — the first port of chiaki to Tizen
  through WebAssembly; this project starts from its code (`core-source/` and the web app). AGPL-3.0.
- **chiaki-tv** by MuratDugan (https://github.com/MuratDugan/chiaki-tv), release 0.1.1, AGPL-3.0 — the engine for 2016 to
  2020 TVs (`chiaki/mod/legacy/`). Modified: own interface, direct local connection with pairing by code, wake-up from rest
  mode, experimental PS4 support, network test, typing from the phone and phone page changes. Modified source in `legacy-source/`; its dependencies are listed in `legacy-source/THIRD-PARTY.md`.
- **Opus**, **mbedTLS**, **nanopb**, **jerasure/gf-complete** — chiaki-ng dependencies, each under its own license.
- **Samsung Emscripten SDK / Tizen TV extensions** — used to build; their files are not redistributed.

## License of this project
AGPL-3.0 (see `LICENSE`). If you distribute a modified version, or offer it over a network, you must also offer
its source code.

## Images
See `chiaki/mod/CREDITS.md`. The app icon's gamepad shape derives from Phosphor Icons (MIT, modified); the splash, background and button symbols are original drawings made for this project; the console photo is CC BY-SA 4.0 (Wikimedia Commons).
