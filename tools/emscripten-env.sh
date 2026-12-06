# Usage: source tools/emscripten-env.sh   (from the repository root)
H="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
E="$H/toolchain-local/emsdk/emscripten-release-bundle/emsdk"
export EM_CONFIG="$H/toolchain-local/emscripten-config.py"
export PATH="$H/toolchain-local/shim:$E/fastcomp/emscripten:$E/fastcomp/bin:$E/node/12.9.1_64bit/bin:$PATH"
export EM_CACHE="$H/toolchain-local/cache"
