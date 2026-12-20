# Security

Only the latest stable version receives fixes.

## Reporting a vulnerability

Please do **not** report security problems in a public issue. Use
[**Report a vulnerability**](https://github.com/wrongsounds/chiaki-for-samsung-tv/security/advisories/new) in the
Security tab: only you and the maintainer can see the report. Say which part it affects (the app, the installer, the
DualSense helper or the project page) and how to reproduce it.

## What the app handles

- Paired consoles, the PSN session and settings are stored on the TV only.
- The app talks to your console over your local network and, if you use PSN sign-in, to Sony's servers.
- It contacts GitHub only to check for a newer version, when you open the About tab. It sends no usage statistics.
- The optional DualSense helper needs administrator access to the TV, which Samsung does not provide; this project does
  not give it. Use it only on a TV that is yours.
