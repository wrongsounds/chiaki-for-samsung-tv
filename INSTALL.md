# Installing Chiaki for Samsung TV on a Samsung TV

> This guide summarises Samsung's usual procedure for installing your own apps. **It has not yet been tested from
> scratch on another TV or another computer**: if a step fails, open an issue with the exact message.

## What you need
- A Samsung TV from 2016 or newer, on the same network as your computer and your console. Older models (2016 to 2019) have only
  been tested on one 2018 TV, with a package signed using an Apps2Samsung certificate.
- A computer with [Tizen Studio](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/installing-tv-sdk.html) and the **TV Extensions** package.
- A (free) Samsung account to create the developer certificate.

## 1. Turn on Developer Mode on the TV
1. Open **Apps** in the TV menu.
2. With the remote, type **12345** (a "Developer mode" window appears).
3. Switch it on and enter the **IP address of your computer**. Restart the TV.

## 2. Create the certificate
1. In Tizen Studio open **Certificate Manager** and create a **Samsung** certificate for TV with your Samsung account.
2. Add your **TV's DUID** (Tizen Studio shows it in Device Manager once the TV is connected).
3. Note the **profile name** you created.

## 3. Install
With the TV on and in Developer Mode:

```bash
install/install.sh <TV_IP> <PROFILE_NAME>
```

On **Windows**, use the PowerShell script instead (untested so far, please report problems):

```powershell
powershell -ExecutionPolicy Bypass -File install\install.ps1 -TvIp <TV_IP> -Profile <PROFILE_NAME>
```

You don't need Git: the [latest release](https://github.com/wrongsounds/chiaki-for-samsung-tv/releases/latest) has a ready-to-use
`chiaki-for-samsung-tv-installer` zip with the app and both scripts. Unzip it and run the script from there.

The script connects to the TV, packages and signs the app, installs it and launches it.
The Bash script runs on macOS and Linux (and Git Bash / WSL on Windows).
To do it by hand instead: open the `chiaki/mod/` folder as a project in Tizen Studio, "Build Signed Package" and "Run on TV".

### Without creating a certificate (Apps2Samsung)
[Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung) is a separate desktop app that reads your TV's DUID, signs
a package for it and installs it, so you don't need Tizen Studio or a Samsung certificate. Download
`ChiakiForSamsungTV-<version>.wgt` from the [latest release](https://github.com/wrongsounds/chiaki-for-samsung-tv/releases/latest),
open Apps2Samsung, add your TV by its IP address and use **Install a file**. This route has installed a package of this app
on a TV in testing, but it has not been checked with the released package yet: please report how it goes.

## 4. Pair the console
On the PS5: **Settings → System → Remote Play → Link Device**. It shows an 8-digit PIN that you enter in the app.
The console must be on or in rest mode, with Remote Play enabled.

On a **2016 to 2019 TV**, first sign in to PSN (Settings → PSN session, from your phone). Then **Add console → Pair with
code** to connect directly at home.

## Common problems
- **The TV doesn't show up:** check that Developer Mode is on and that the saved IP is this computer's.
- **Signature error:** the certificate does not include the TV's DUID, or differs from the one used for an already
  installed version; uninstall the app from the TV and install again.
- **`sdb devices` shows the TV as `offline` or `unauthorized`:** restart the TV after setting Developer Mode, and make sure the IP
  in the Developer Mode window is this computer's current IP.
- **Video doesn't start:** open Settings → "Send report" and describe it in an issue, with your TV model.
