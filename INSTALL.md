# Installing Chiaki for Samsung TV on a Samsung TV

> This guide summarises Samsung's usual procedure for installing your own apps. **It has not yet been tested from
> scratch on another TV or another computer**: if a step fails, open an issue with the exact message.

## The easy way: Apps2Samsung
[Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung) is a separate installer for Windows, macOS, Linux, Android and iPhone, and Chiaki for Samsung TV is in
its catalog. It finds your TV, signs the app for it and installs it: no Tizen Studio and no files to download by hand.

1. [Turn on Developer Mode](#1-turn-on-developer-mode-on-the-tv), with the IP address of the computer or phone you will use.
2. [Download Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung/releases), open it and pick your TV.
3. Pick **Chiaki for Samsung TV** and press **Install**.
4. The first time, sign in with your Samsung account when it asks.

Then go to [Pair the console](#4-pair-the-console). The rest of this page is the manual way, with Tizen Studio.

## What you need
- A Samsung TV from 2016 or newer, on the same network as your computer and your console. Very few older models (2016 to 2020)
  have been tried: see [Tested TVs](README.md#tested-tvs).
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

## 4. Pair the console
On the PS5: **Settings → System → Remote Play → Link Device**. On a PS4: **Settings → Remote Play Connection Settings →
Add Device**. It shows an 8-digit PIN that you enter in the app.
The console must be on, with Remote Play enabled.

On a **2016 to 2020 TV**, first sign in to PSN (Settings → PSN session, from your phone). Then **Add console → Pair with
code** to connect directly at home. With the 0.5.0 beta, a PS4 can skip the sign-in: **Add console → Pair a PS4 without
PSN**.

## Common problems
- **The TV doesn't show up:** check that Developer Mode is on and that the saved IP is this computer's.
- **Signature error:** the certificate does not include the TV's DUID, or differs from the one used for an already
  installed version; uninstall the app from the TV and install again.
- **`sdb devices` shows the TV as `offline` or `unauthorized`:** restart the TV after setting Developer Mode, and make sure the IP
  in the Developer Mode window is this computer's current IP.
- **Video doesn't start:** open Settings → Maintenance → **View report** and describe it in an issue, with your TV model.
