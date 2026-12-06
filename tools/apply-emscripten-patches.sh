#!/usr/bin/env bash
# Applies to the local copy of Samsung's Emscripten (1.39.4.7) the patches needed to build
# Samsung's system libraries (the -mt variant and a constexpr lambda). Idempotent.
set -euo pipefail
H="$(cd "$(dirname "$0")" && pwd)"
E="$H/toolchain-local/emsdk/emscripten-release-bundle/emsdk/fastcomp/emscripten"
for p in "$H"/emscripten-patches/*.patch; do
  if patch -f -N -p1 -d "$E" --dry-run -s < "$p" >/dev/null 2>&1; then
    patch -f -N -p1 -d "$E" -s < "$p" && echo "applied: $(basename "$p")"
  else
    echo "already applied (or does not fit): $(basename "$p")"
  fi
done
