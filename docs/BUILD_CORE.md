# How to rebuild the WASM core

Verified from scratch on 2026-12-06 (macOS). The resulting binary was **not** installed or tested on a TV.

## What is used
- Samsung's Emscripten 1.39.4.7 (not redistributed). Place the zip at `tools/toolchain-local/emscripten-1.39.4.7-mac.zip`
  (about 165 MB, kept out of git).
- chiaki-ng, commit `43728af2e639fecb8a7af1cd68c29820a40de973`, plus the patches `core-source/patches/0001..0005`.
- The DualSense bridge uses .NET Core 3.1 (see `dualsense-bridge/`).

## Steps (from the repository root)
1. Unzip the Samsung Emscripten into `tools/toolchain-local/emsdk/`.
2. `git clone --recurse-submodules https://github.com/streetpea/chiaki-ng.git chiaki-ng`, then
   `git checkout 43728af2e639fecb8a7af1cd68c29820a40de973` (and update the submodules).
3. `./tools/apply-emscripten-patches.sh` — two patches to Samsung's Emscripten copy (the `lib_tizen_*` libraries
   need a `-mt` variant, and a `constexpr` lambda in `common.h`). Without them `lib_tizen_emss` fails to build.
4. `source tools/emscripten-env.sh` (uses Apple's Python 3.9 because of `distutils`, and its own cache in
   `toolchain-local/cache`).
5. `CHIAKI_NG_ROOT=$PWD/chiaki-ng ./core-source/build.sh wasm` (applies the chiaki-ng patches 0001..0005).
6. `core-source/assemble-shim.sh <js> <worker> <destination>` prepends the shims (memory with retry + sockets) to the
   compiled `chiaki-tizen.js` and worker, and checks the syntax with `node --check`.

Result of the last check: a full from-scratch build (new cache) succeeded; the worker came out byte-identical; the
`.wasm` differs by only ~1.5 KB from the installed one (different file paths embedded).

## Measurements in `bridge.cc` / `emss_player.cc` (`streamStats` event)
`gapMax`/`gapStd` (gaps between frames, ms), `lost`, `recovered`, `resend`, `fec`, `idr`, and A/V sync:
`vaSkew` (video clock − audio clock, ms), `aWall` (audio clock − wall clock), `avStart` (start offset).
