#!/usr/bin/env bash
# chiaki-tizen build script.
#
# Prerequisites (one-time):
#   1. Samsung Emscripten SDK (NOT vanilla emsdk) — the fork with the Tizen
#      Sockets Extension and WASM Player API:
#      https://developer.samsung.com/smarttv/develop/extension-libraries/webassembly.html
#      Activate it so `emcmake`/`emcc` are on PATH:
#         source /path/to/emsdk/emsdk_env.sh
#   2. chiaki-ng checked out next to this repo (or set CHIAKI_NG_ROOT):
#         git clone --recurse-submodules https://github.com/streetpea/chiaki-ng.git
#   3. Optional: Tizen Studio with TV extensions + a Samsung certificate
#      profile (`tizen` CLI on PATH) if you want this script to sign/install.
#
# Usage:
#   ./build.sh wasm      # build the WebAssembly module

set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
CHIAKI_NG_ROOT="${CHIAKI_NG_ROOT:-$HERE/../chiaki-ng}"
BUILD_DIR="$HERE/wasm/build"

apply_patches() {
	for patch in "$HERE"/patches/*.patch; do
		if ! git -C "$CHIAKI_NG_ROOT" apply --check "$patch" 2>/dev/null; then
			if git -C "$CHIAKI_NG_ROOT" apply --reverse --check "$patch" 2>/dev/null; then
				echo "[patch] already applied: $(basename "$patch")"
				continue
			fi
			echo "[patch] does not apply cleanly: $(basename "$patch")" >&2
			echo "        check chiaki-ng version or reset the external checkout" >&2
			exit 1
		fi
		git -C "$CHIAKI_NG_ROOT" apply "$patch"
		echo "[patch] applied: $(basename "$patch")"
	done
}

build_wasm() {
	command -v emcmake >/dev/null || { echo "emcmake not found — source the Samsung emsdk env first" >&2; exit 1; }
	apply_patches
	emcmake cmake -S "$HERE/wasm" -B "$BUILD_DIR" -G Ninja \
		-DCMAKE_BUILD_TYPE=Release \
		-DCHIAKI_NG_ROOT="$CHIAKI_NG_ROOT"
	ninja -C "$BUILD_DIR"
	echo "[wasm] built: $BUILD_DIR/chiaki-tizen.{js,wasm}"
}

case "${1:-wasm}" in
	wasm) build_wasm ;;
	*) echo "usage: $0 [wasm]   (the app is assembled with assemble-shim.sh; see docs/BUILD_CORE.md)"; exit 1 ;;
esac
