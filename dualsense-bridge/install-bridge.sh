#!/usr/bin/env bash
# Copies the bridge to the TV and starts it.
# Usage:  ROOT_CMD="<command that runs a shell command as root on the TV>" ./install-bridge.sh <TV_IP> [folder-with-the-DLL]
#
# - Copying the files does NOT need root (Developer Mode and `sdb` are enough).
# - STARTING it does need root, and this project does not include how to get it.
#   If you already have a way to run commands as root on your own TV, pass it in ROOT_CMD:
#   the script calls it like this:   $ROOT_CMD '<command>'
#   Without ROOT_CMD the script only copies the files and tells you which command is still to be run.
set -euo pipefail
IP="${1:?Usage: ROOT_CMD=... $0 <TV_IP> [folder-with-the-DLL]}"
SRC="${2:-$(cd "$(dirname "$0")" && pwd)/prebuilt}"
SDB="${SDB:-sdb}"
DEST=/home/owner/share/tmp/sdk_tools/ds-bridge
[ -f "$SRC/DsInputBridge.dll" ] || { echo "Cannot find $SRC/DsInputBridge.dll (did you build with build.sh? then use: $0 $IP out)"; exit 1; }

"$SDB" start-server >/dev/null 2>&1 || true
"$SDB" connect "$IP:26101" >/dev/null
for f in DsInputBridge.dll DsInputBridge.deps.json DsInputBridge.runtimeconfig.json; do
  "$SDB" push "$SRC/$f" "$DEST/$f"
done
echo "Files copied to the TV ($DEST)."

LAUNCH="cd $DEST && (nohup /usr/bin/dotnet DsInputBridge.dll >log.txt 2>&1 </dev/null &); sleep 2; echo lanzado"
STOP='for p in $(ps | grep "[D]sInputBridge" | sed "s/^ *\([0-9]*\).*/\1/"); do kill -9 $p; done; sleep 1'
if [ -z "${ROOT_CMD:-}" ]; then
  echo
  echo "Still to be run AS ROOT on the TV (not done):"
  echo "  $STOP"
  echo "  $LAUNCH"
  exit 0
fi
$ROOT_CMD "$STOP" >/dev/null 2>&1 || true
$ROOT_CMD "$LAUNCH" >/dev/null 2>&1 || true
"$SDB" forward tcp:18196 tcp:8196 >/dev/null
sleep 1
if curl -s -m 5 http://127.0.0.1:18196/health | grep -q '"ok":true'; then
  echo "Done: the bridge is responding. It stops when the TV restarts; run this script again then."
else
  echo "The bridge is not responding yet. Check $DEST/log.txt on the TV or run the script again."
  exit 1
fi
