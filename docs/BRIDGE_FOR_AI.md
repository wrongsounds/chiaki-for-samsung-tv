# Instructions for an AI assistant: installing the DualSense bridge

Hand this text to your AI assistant (or read it yourself). Goal: get `DsInputBridge` running on a Samsung Tizen TV so
that Chiaki for Samsung TV gets DualSense touchpad, gyroscope and battery data.

**First, tell the user clearly:**
1. It is optional: Chiaki for Samsung TV already works without the bridge.
2. Starting it requires **root on the TV**, which Samsung does not allow. This project does not provide it. If the
   user does not already have a way to run commands as root on THEIR OWN TV, **stop here** and use the app without the bridge.
3. It has only been tested on one TV (UE65AU9075, 2021). It may not work on others. Do not touch a TV that is not the user's.
4. Do nothing irreversible without asking for confirmation (copying files to the TV, killing processes, launching the bridge).

**Steps:**
1. Check that the Chiaki for Samsung TV app is already installed and that `sdb` connects to the TV (`sdb connect IP:26101`).
2. Ask the user how they run commands as root on their TV. That command is `ROOT_CMD`; it receives a single argument
   (the shell command to run on the TV).
3. (Optional) Build: `dualsense-bridge/build.sh` (needs the .NET SDK). Otherwise `dualsense-bridge/prebuilt/` is used.
4. With the user's confirmation: `ROOT_CMD="…" dualsense-bridge/install-bridge.sh <IP> [out]`.
5. Verify: `sdb forward tcp:18196 tcp:8196 && curl http://127.0.0.1:18196/state` must return JSON with
   `touchpadConnected` and `motionConnected` set to `true`, and the gamepad's `battery`.
6. Every time the TV restarts, run step 4 again.

**If it fails:** check `log.txt` in `/home/owner/share/tmp/sdk_tools/ds-bridge/` on the TV; that the gamepad is paired
over Bluetooth with the TV; and that no other process is using port 8196. If gyroscope/touchpad read zero, look at
`hidMode` in `/state`.
