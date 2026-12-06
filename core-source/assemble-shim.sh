#!/usr/bin/env bash
# Joins the shims (memory + sockets) with the freshly compiled JS and checks the syntax.
# Usage: core-source/assemble-shim.sh <compiled chiaki-tizen.js> <compiled worker> <destination folder>
set -euo pipefail
H="$(cd "$(dirname "$0")" && pwd)"
cat "$H/shim/shim-memory-main.js" "$H/shim/shim-sockets-main.js" "$1" > "$3/chiaki-tizen.js"
cat "$H/shim/shim-sockets-worker.js" "$2" > "$3/chiaki-tizen.worker.js"
node --check "$3/chiaki-tizen.js" && node --check "$3/chiaki-tizen.worker.js" && echo "shim assembled in $3"
