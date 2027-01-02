# Frequently asked questions

## Which TVs work?
Samsung TVs from 2016 onwards. Models from 2021 (Tizen 6.0) use the main engine; older ones use a second engine with some
limits. See the [tested TVs](../README.md#tested-tvs) table for what has been tried.

## What is different on a 2016 to 2020 TV?
720p at 60 fps or 1080p at 30 fps, no rumble and no DualSense extras. PS4 support is experimental. 2020 TVs need
version 0.4.1 or newer. You sign in to PSN first (except for a PS4, see below); pairing with the 8-digit code
(**Add console**) is then what makes connecting fast.

## Which languages does the app speak?
Spanish, English, French, German, Portuguese and Russian, on both engines. The app picks the TV language the first time;
you can change it in Settings → **Video**. The French, German, Portuguese and Russian texts have not been reviewed by
native speakers, so corrections are welcome.

## Can I move around the menus with the gamepad?
Yes. The D-pad moves, ✕ chooses and ○ goes back. **L1 / R1** switch tabs in Settings and move between **Add console** and
**Settings** on the home screen. During play, **L1 + R1 + L3 + R3** opens the in-game menu.

## Why do I only get 720p?
A standard or Slim PS4 streams up to 720p; only the PS4 Pro and the PS5 reach 1080p. On a 2016 to 2020 TV, choose 720p
with a standard PS4 to keep 60 fps. See [what to expect](USER_GUIDE.md#picture-quality-what-to-expect).
If you think your PS4 can send more, there is an experimental option for 2016 to 2020 TVs (**Settings → Advanced →
Try 1080p on PS4**). It is not confirmed to work, and 1080p on those TVs stays at 30 fps.

## Can I get H.265 or HDR on a 2020 TV?
Not for now. The screen supports them, but the browser inside 2020 TVs is too old to load the main engine, so the app
uses the older one, which only does H.264.

## Can I pair without signing in to PSN?
On TVs from 2021, yes: **Add console** also lets you type your Account ID (base64) by hand. On 2016 to 2020 TVs it works for a PS4 only: **Add console → Pair a PS4 without PSN**. The Account ID is the base64 form
(12 characters ending in `=`), and the PS4 needs system software 7.00 or newer.

## Connecting takes a long time on my older TV
The console is not paired for the direct connection. Press **Add console → Pair with code**.

## Is there a ready-made package I can install?
Yes, through [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung): pick **Chiaki for Samsung TV** and press **Install**. Samsung
requires every app to be signed for your own TV; Apps2Samsung does that for you after a Samsung sign-in. If you would
rather use Tizen Studio and your own certificate, see [INSTALL.md](../INSTALL.md).

## The installer cannot find my TV
- Developer Mode must be on (Apps, type 12345) and the IP in that window must be your computer's current IP.
- Restart the TV after changing it.
- TV, computer and console must be on the same network.
- `sdb devices` should list the TV as `device`. If it says `offline` or `unauthorized`, restart the TV.

## Signature or certificate error
The certificate must include your TV's DUID. If an older version signed with a different certificate is already on the
TV, uninstall it from the TV first, then install again.

## The console does not appear in the list
- Remote Play must be enabled on the console: Settings → System → Remote Play.
- The console must be on or in Rest Mode with "Stay connected to the internet" and "Enable turning on from network".
- On TVs from 2021 onwards, update to 0.6.2 or later: earlier versions could miss the console on networks larger than usual (for example /22).
- Add the console manually with the **+** button and its IP address if automatic discovery does not find it.

## How do I pair?
On the PS5: Settings → System → Remote Play → Link Device. It shows an 8-digit PIN; enter it in the app. On a PS4:
Settings → Remote Play Connection Settings → Add Device.

## The picture is blurry or stutters
The network matters most: connect the TV by cable or use 5 GHz Wi‑Fi close to the router. Then, in Settings → Video,
you can run the **network test**, which suggests a quality.

For a sharper picture, pick 1080p and, with a PS5 on a TV from 2021 or newer, the H.265 codec. Raise the bitrate step by
step; if stutter or broken blocks appear, go back one step. On a PS4 other than the Pro the limit is 720p.

If it stutters, do the opposite: lower the resolution or bitrate, or pick the **Fast** preset. Each console can have its
own profile.

## The PSN session stopped working
If playing over the internet or pairing through PSN starts failing, the saved session may have expired. In
Settings → PSN session press **Sign out** and sign in again with the QR code. On TVs from 2021 or newer your paired consoles
are kept; on 2016 to 2020 TVs they are removed and you have to pair them again.

## The picture is black or frozen on a newer TV
From version 0.5.2 a compatible video mode is used automatically on TVs from 2025. If the picture is still black or
frozen, set **Settings → Advanced → Compatible video mode** to **On** (or **Off**) and connect again. It has not been
confirmed on such a TV yet, so please report whether it helps.

## How do I reduce the delay?
Turn off the TV's picture effects (motion smoothing, Contrast Enhancer, noise reduction), use Game Mode if it is
offered, and connect by cable or 5 GHz Wi-Fi. If you use the optional DualSense bridge, the app turns the TV's Game Mode on for you while you play
(Settings → General → TV Game Mode).

## My stick moves by itself, or I want ✕ and ○ swapped
On TVs from 2021, Settings → **Controller** has a **Stick dead zone** (try Low, then Medium) and a **Button layout** (✕ and ○ swapped, or L1/R1 and L2/R2 swapped). The menus keep the normal buttons, so you can always get out of a game.

## The DualSense battery drains fast when I am not playing
A DualSense that stays connected to the TV with its light bar on uses roughly 10% of its battery per hour, even idle, and the TV does not put it to sleep while an app is open. When you stop playing, leave the app and turn the gamepad off (hold the PS button for about 10 seconds), or disconnect it in the TV's Bluetooth settings. With the optional DualSense helper, the app also turns the light bar off and resets the adaptive triggers when a stream ends.

## The game opens the map when I touch the touchpad
Some games react to a touch without a click, also with other Remote Play apps. With the DualSense helper,
set **Settings → Controller → Controller touchpad → Click only** (version 0.5.2 or newer).

## What does the PS button on the gamepad do?
Without the optional DualSense helper, it usually opens Samsung's own menu. Press **L1 + R1 + Options** to send PS to
the console, and **Create + Options** to click the touchpad (on 2016 to 2020 TVs, from version 0.5.2). With the helper
installed, PS is a normal button during play. See [dualsense-bridge/README.md](../dualsense-bridge/README.md).

## Do I need the DualSense helper? (No)
| | App alone (normal) | With the DualSense helper (advanced) |
|---|---|---|
| Play, controller, rumble, 1080p | ✅ | ✅ |
| Touchpad, gyroscope, battery level | ❌ | ✅ |
| Light bar and adaptive triggers | ❌ | ✅ |
| TV Game Mode | Only on 2022+ TVs, with the experimental package | ✅ |
| What it needs | Nothing else | Administrator access on the TV |

The app works fully for playing without the helper. The helper needs administrator (root) access on the TV, which
Samsung does not offer and this project does not include a way to get. It has only been tried on one TV. If you do not
already know what that means, you do not need it.

Some people get that access with a third-party project, [samsung-tv-root](https://github.com/chris-ritsen/samsung-tv-root)
(public domain, not affiliated with this project or with Samsung), which modifies the TV and only covers some models:
check its [compatibility record](https://github.com/chris-ritsen/samsung-tv-root/blob/main/docs/user/COMPATIBILITY.md)
before trying it. It is each person's own responsibility; we neither recommend nor discourage it.

See [dualsense-bridge/README.md](dualsense-bridge/README.md) for what the helper needs and how to install it, and
[docs/BRIDGE_FOR_AI.md](docs/BRIDGE_FOR_AI.md) for a step-by-step guide an AI assistant can follow.

**In practice:** samsung-tv-root is a command-line tool, not a one-click app, so most people get it and the helper
installed with the help of an AI assistant (for example Claude), by handing it [docs/BRIDGE_FOR_AI.md](docs/BRIDGE_FOR_AI.md)
and saying which TV they have. Confirm each step before it runs.

## Can I use it away from home?
Not reliably. Over-the-Internet Remote Play is experimental.

## I hear occasional crackle in the audio
Known and under investigation. It is infrequent and mild; Bluetooth or Wi‑Fi interference is suspected.

## How do I know if there is a newer version?
Open Settings → **About** (version 0.5.3 or newer). If a newer stable version exists, a note says so; if not, nothing is shown. The check happens only when you open that tab. The app cannot install updates by itself: update it with Apps2Samsung or install the new package as usual.

## The DualSense touchpad and gyroscope stopped after reconnecting
With a nearly empty battery, the TV can report the motion data as zero after the gamepad reconnects. Charge the gamepad and reconnect it. The optional helper detects this and reads the gamepad directly, and the app warns you if the gyroscope still looks dead.

## What about other TVs and devices?
This app is for Samsung TVs. These are separate community or official projects, not affiliated with this one and not tested here.

| Device | Option |
|---|---|
| LG webOS TV | [chiaki-lg](https://github.com/TacticalBill/chiaki-lg) and forks (need the Homebrew Channel) |
| Android TV, Google TV | Sony's official [PS Remote Play](https://www.playstation.com/en-us/support/games/remote-play-android-tv/) app (Android TV OS 12 or later) |
| Fire TV | [akichi](https://vargasvini.github.io/akichi/) |
| Apple TV | Third-party apps such as [Asobi](https://www.pocket-lint.com/ps5-game-streaming-apple-tv/) |
| PC, Mac, Linux, Steam Deck, Switch, Android | [chiaki-ng](https://github.com/chiaki-ng/chiaki-ng) |

## Where can I ask a question or share an idea?
In [Discussions](https://github.com/wrongsounds/chiaki-for-samsung-tv/discussions). Use issues for bugs and TV test reports.

## How do I report a problem?
In the app: Settings → Maintenance. Scan the QR with your phone to open the problem form with the app version and TV model already filled in, and use **View report** (**Show report** on older TVs) to see the data to paste. Open an
[issue](https://github.com/wrongsounds/chiaki-for-samsung-tv/issues/new/choose), attach a photo of it and say which TV
you have. The report may contain network addresses from your home: review it before posting.
