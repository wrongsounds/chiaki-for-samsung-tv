# Contributing

Thanks for helping. The most useful things, in order:

1. **Test report for your TV.** Use the [TV test report](https://github.com/wrongsounds/chiaki-for-samsung-tv/issues/new?template=tv-test-report.yml)
   form, especially for 2022 to 2025 models, which have not been tried yet.
2. **Bug reports.** Use the [bug report](https://github.com/wrongsounds/chiaki-for-samsung-tv/issues/new?template=bug-report.yml)
   form. In the app, Settings → Maintenance has a QR that opens it with your version and model filled in, and
   "View report" shows technical data you can paste.
3. **Translations.** The interface is Spanish and English. The English texts live in `chiaki/mod/js/i18n.js` (an exact
   text dictionary plus a few patterns). New languages are welcome: open an issue first so we agree on the approach.
4. **Questions and ideas** go to [Discussions](https://github.com/wrongsounds/chiaki-for-samsung-tv/discussions).

## Code

- Main engine: `chiaki/mod/` (web app) and `core-source/` (WebAssembly core). See [BUILD_CORE.md](docs/BUILD_CORE.md).
- Older-TV engine: `legacy-source/`.
- Keep changes small and focused, and say how you tested them (TV model and year, console). Changes that cannot be
  tried on a real TV are fine as a proposal, but please say so.
- The project is under the [AGPL-3.0](LICENSE). By contributing you agree your changes use the same license.
