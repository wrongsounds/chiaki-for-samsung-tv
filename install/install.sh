#!/usr/bin/env bash
# Packages, signs and installs Chiaki for Samsung TV on a Samsung TV in Developer Mode.
# Usage: install/install.sh <TV_IP> <SIGNING_PROFILE_NAME>
# Requirements: Tizen Studio with the TV extensions, and a signing profile with a Samsung
# certificate that includes your TV's DUID (see INSTALL.md).
# WARNING: this script has not yet been tested outside its author's machine.
set -euo pipefail

if [ $# -lt 2 ]; then
  echo "Usage: $0 <TV_IP> <SIGNING_PROFILE_NAME>"; exit 1
fi
TV_IP="$1"
PROFILE="$2"
STUDIO="${TIZEN_STUDIO:-$HOME/tizen-studio}"
SDB="$STUDIO/tools/sdb"
TIZEN="$STUDIO/tools/ide/bin/tizen"
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$(dirname "$HERE")/chiaki/mod"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

[ -x "$SDB" ] && [ -x "$TIZEN" ] || { echo "Tizen Studio not found in $STUDIO (set another path with TIZEN_STUDIO=...)"; exit 1; }
[ -f "$APP/config.xml" ] || { echo "Cannot find $APP/config.xml"; exit 1; }

echo "== Connecting to the TV ($TV_IP)"
"$SDB" connect "$TV_IP:26101" || true
TARGET="$("$SDB" devices | awk -v ip="$TV_IP" 'index($1, ip) == 1 && $2 == "device" {print $1; exit}')"
[ -n "$TARGET" ] || { echo "The TV is not listed in 'sdb devices'. Is Developer Mode on, with this computer's IP added (and the TV restarted)?"; exit 1; }

echo "== Packaging and signing"
mkdir -p "$WORK/app" "$WORK/out"
cp -R "$APP/." "$WORK/app/"
find "$WORK/app" \( -name '.DS_Store' -o -name '*.wgt' -o -name 'author-signature.xml' -o -name 'signature*.xml' \) -delete
"$TIZEN" package -t wgt -s "$PROFILE" -o "$WORK/out" -- "$WORK/app"
WGT="$(ls "$WORK"/out/*.wgt 2>/dev/null | head -1)"
[ -n "$WGT" ] || { echo "Packaging failed: no .wgt was produced. Check the profile name ('$PROFILE')."; exit 1; }

echo "== Installing"
"$TIZEN" install -n "$(basename "$WGT")" -s "$TARGET" -- "$(dirname "$WGT")"

echo "== Launching"
ID="$(sed -n 's/.*<tizen:application id="\([^"]*\)".*/\1/p' "$APP/config.xml" | head -1)"
"$TIZEN" run -p "$ID" -s "$TARGET" || true
echo "== Done."
