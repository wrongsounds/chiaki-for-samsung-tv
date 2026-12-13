# User guide

## Status icons on the main screen

Four small icons sit at the top right of the home screen. Two are always shown, two only appear when you are signed in to PSN.

| Icon | Meaning |
| --- | --- |
| Controller | A gamepad is connected to the TV. Press it to pair another one or to use your phone as a controller. |
| Wi-Fi | At least one console was found on your local network. Off means none was found. |
| Person | You have an active PSN session. Hover to see which account. Only shown when signed in. |
| Globe | Result of the NAT check, which tells whether your router allows playing over the internet. Only shown when signed in. The colour shows the result: checking, good, moderate or blocked. |

## First launch

The first time the app opens (and only then; updating never shows it) a short welcome walks you through three steps: choose the language, get your console ready, and pick a picture quality. At the end you can go straight to **Add console**. Everything it sets can be changed later in Settings.

## Settings

Open **Settings** from the home screen. It has six tabs (five on older TVs, which have no Controller tab); with a gamepad, **L1 / R1** switch between them (and between **Add console** and **Settings** on the home screen):

- **General**: language, **Connect on start**, **Reconnect if it drops** (yes or no), **On-screen stats** (a discreet line with fps and Mbps while playing) and the **In-game menu shortcut** (L1 + R1 + L3 + R3, only L3 + R3, or only the yellow button of the TV remote), and, if you installed the optional DualSense bridge, **TV Game Mode** (on by default: it turns on the TV's own Game Mode while you play and off when you leave). Older TVs only have language and Connect on start.
- **Controller**: a main box with the controller in use (PS5, PS4, Xbox or generic icon), a **Bluetooth** button that opens the TV's Bluetooth settings, **Phone as controller** and **Test the controller** (shows buttons, sticks and triggers live; hold ○ or press Back to leave). Below: rumble strength, touchpad mode, **Stick dead zone** (Off, Low, Medium or High: ignores small stick movements, useful if the controller drifts) and **Button layout** (normal, ✕ and ○ swapped, or L1/R1 and L2/R2 swapped). The layout only changes what is sent to the console from the TV's gamepad: menus, the in-game menu shortcut and the phone pad keep the normal buttons. These two settings are for 2021 and newer TVs.
- **Video**: quality (presets, resolution, frame rate, bitrate, codec), the optional network test and **Auto quality**. Settings can apply to all consoles or to one console.
- **PSN session**:
  - Signed out: a QR code and a 4-digit code are shown. Scan the QR with your phone, type the code, sign in at Sony and paste the address you are given. The TV saves the session automatically. If you have no phone at hand, open "No phone handy?" to paste the address with the TV keyboard.
  - Signed in: shows the active account, the state of the session, the consoles saved on your account and a **Sign out** button.
  - The session is used to fill in your account when adding a console, and for playing over the internet (experimental).
- **Maintenance**: **View report** opens the system information full screen (scroll with the D-pad, ○ or OK to close) to help diagnose problems (nothing is sent anywhere). Next to it, a QR code opens the GitHub problem form on your phone with the app version and TV model already filled in. **Delete all data** removes paired consoles, the PSN session and settings.
- **About** (version 0.5.3 or newer): the app version, license and credits, a QR code that opens a small page to give the project a star, tell us your TV or buy a coffee, and a notice when a newer stable version exists. The notice is checked only when you open this tab, by asking GitHub for the latest release; nothing else is sent, and nothing is shown if you are up to date or offline. Updating is still done with Apps2Samsung or by installing the new package yourself.

## Picture quality: what to expect

The most you can get depends on the console and on the TV:

| | PS5 | PS4 Pro | PS4 and PS4 Slim |
| --- | --- | --- | --- |
| TV from 2021 | up to 1080p at 60 fps | up to 1080p | up to 720p |
| TV from 2016 to 2020 | 720p at 60 fps, or 1080p at 30 fps | 720p at 60 fps, or 1080p at 30 fps | 720p |

- **PS4 or PS4 Slim:** choose **720p**. Choosing 1080p does not improve the picture, and on a 2016 to 2020 TV it also
  lowers the stream to 30 fps.
- **Frame rate** is also limited by the game: a game that runs at 30 fps stays at 30.
- **Bitrate** is a maximum. The console decides how much of it to use.
  The **Balanced** preset sets 10 Mbit/s; you can raise it afterwards. On a 2016 to 2020 TV with a PS4 or PS4 Slim,
  choosing 1080p also puts the bitrate back to 10, so choose 720p if you want more.
- **H.265 and HDR** are for a PS5 on a TV from 2021. Older TVs and the PS4 use H.264.
- If you gave a console its own settings, change them there: they replace the general ones.
- **Try 1080p on PS4** (older TVs, under Advanced) stops the app dropping to 720p and 10 Mbit/s by itself.
  It is experimental: if the console will not connect, turn it off.

## Adding a console

Press **Add console**. Consoles found on your network are listed so you can pick one. If you are signed in to PSN, your account is used automatically and you only need to enter the 8-digit code from the console (Settings > System > Remote Play > Link Device). If you are not signed in, you can either sign in from your phone or type your Account ID (base64) by hand.

## Using your phone as a controller

Press the controller icon on the home screen. Scan the QR code with a phone on the same Wi-Fi, type the 4-digit code and hold the phone sideways.

## Black or frozen picture (2021 or newer TVs)

**Settings → Advanced → Compatible video mode** (version 0.5.2 or newer) is **Automatic** by default: it is used on TVs
from 2025 (Tizen 9 or newer). If the picture is black or frozen, set it to **On** and connect again. It adds a little
delay, so **Off** is there if your TV works well without it.

## Less delay

In the TV's own picture settings, turn off the effects that process the image (names vary: Picture Clarity or motion
smoothing, Contrast Enhancer, noise reduction) and use **Game Mode** if your TV offers it for apps. A cable or 5 GHz
Wi-Fi close to the router helps too.

## Connect on start

**Settings → General → Connect on start** makes the app connect by itself when there is only one
console. It waits a few seconds first: press any key to stop it. It is off unless you turn it on.

## During play

A notice appears for a few seconds when the picture starts. Press **L1 + R1 + L3 + R3** on the gamepad (or the yellow
button on the TV remote) to open the menu with connection details. Move with the d-pad, choose with ✕, close with ○.

The same menu can disconnect and put the console in Rest Mode (on 2021 or newer TVs, from version 0.5.2:
**Exit and enter Rest Mode**).

A gamepad paired with the TV may not send the PS button or the touchpad click to the app. Use these instead:

| Press together | Does |
|----------------|------|
| **L1 + R1 + Options** | PS button |
| **Create (Share) + Options** | Touchpad click |

On 2016 to 2020 TVs these need version 0.5.2 or newer; the red button on the TV remote is also the PS button there.

**Games that react to a mere touch** (for example, opening the map when a thumb rests on the pad): with the DualSense helper, set
**Settings → Controller → Controller touchpad → Click only** (version 0.5.2 or newer). Fingers are then sent only while the pad is
pressed, so swipes without a click are not sent.

## Older TVs (2016 to 2020)

1. Open **Settings → PSN session**, scan the QR code with your phone and sign in. Your PS5 appears on the home screen.
2. Press **Add console → Pair with code** and type the 8 digits from the PS5 (Settings > System > Remote Play > Link Device).
   The console card then says "Direct connection at home".

For a PS4 (experimental) press **Add console → Pair a PS4**; it only works on your home network. You can
also pair a PS4 without signing in (**Pair a PS4 without PSN**), typing its Account ID with the TV keyboard.

Without step 2 a PS5 connects through PSN, which is much slower. The stream menu (L1 + R1 + L3 + R3) shows speed and delay.

## More options

- **Typing on your phone:** if the phone is connected as a controller before the game starts, the text fields of the
  console can be filled in from it.
- **Network test:** Settings → Video. It suggests a quality for your network.
- **Weak connection:** a short notice appears during play and says what to try.
