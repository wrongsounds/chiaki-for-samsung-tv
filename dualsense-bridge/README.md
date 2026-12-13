# DsInputBridge: DualSense touchpad, gyroscope and battery (optional)

Chiaki for Samsung TV works without this. The bridge only adds, with a DualSense connected over Bluetooth:
**touchpad, gyroscope, battery level, PS button**, and the **adaptive triggers / light bar** commands sent by the console.

It can also turn the TV's own **Game Mode** on while you play and off when the stream ends (the same setting as in the TV
menu, through the firmware library `libavoc.so`; nothing happens if the library is missing). The app asks for it with a
heartbeat, so it switches off by itself if the app closes. It can be turned off in Settings → General → TV Game Mode.
On the one TV it was tried on (Samsung UE65AU9075) the difference in input delay is clearly noticeable.

It is a small program (.NET Core 3.1) that runs **on the TV** and serves that data at `127.0.0.1:8196`; the app reads it.

## Honest requirements

- **It needs administrator (root) rights on the TV to start.** Samsung does not offer this. This project does
  **not** include a way to get it. That is up to you, at your own risk and only on your own TV.
  Some people get that access with a third-party project, [samsung-tv-root](https://github.com/chris-ritsen/samsung-tv-root)
  (public domain, not affiliated with this project or with Samsung), which modifies the TV and only covers some
  models: check its [compatibility record](https://github.com/chris-ritsen/samsung-tv-root/blob/main/docs/user/COMPATIBILITY.md)
  before trying it. It is each person's own responsibility; we neither recommend nor discourage it.
- Tested on **a single TV** (Samsung UE65AU9075, 2021) with one DualSense over Bluetooth.
- Copying the files does NOT need root (Developer Mode and `sdb` are enough). Starting it does.
- The bridge stops when the TV restarts; it has to be launched again.

## Build (optional; a ready-made build is in `prebuilt/`)

```bash
./build.sh        # needs the .NET SDK; puts the DLL in out/
```

## Install

```bash
# Only copy the files (no root needed) and see what is left to run as root:
./install-bridge.sh 192.168.1.50

# Copy and start, if you already have a command that runs a shell command as root on your TV:
ROOT_CMD="my-root-command" ./install-bridge.sh 192.168.1.50            # uses prebuilt/
ROOT_CMD="my-root-command" ./install-bridge.sh 192.168.1.50 out        # uses your own build
```

`ROOT_CMD` is a command to which the script passes **a single argument**: the shell command to run as root on the TV.
The prebuilt DLL's hash is in `prebuilt/SHA256.txt`; if you would rather not trust it, build it yourself.

## Check it works

In a session, the app's menu shows "DualSense touchpad: Receiving touch". From your computer:
`sdb forward tcp:18196 tcp:8196 && curl http://127.0.0.1:18196/state`

## If gyroscope or touchpad read zero

Some TV kernels cannot read the gamepad's calibration data and report those values as zero. The bridge detects this
and switches to reading the data straight from the gamepad's Bluetooth report (`"hidMode": true` in `/state`).

AGPL-3.0 code, like the rest of the project.
