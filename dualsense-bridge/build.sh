#!/usr/bin/env bash
# Builds the bridge (DsInputBridge) for the TV (.NET Core 3.1, linux-arm).
# Needs the .NET SDK (`dotnet`) on your computer. Output: dualsense-bridge/out/
set -euo pipefail
cd "$(dirname "$0")"
command -v dotnet >/dev/null || { echo "'dotnet' not found (.NET SDK). Install it from https://dotnet.microsoft.com/download"; exit 1; }
dotnet build -c Release -o out
echo "Done: out/DsInputBridge.dll"
