# Contributing

Thanks for helping. The most useful things, in order:

1. **Test report for your TV.** Add a comment to the [compatibility list](https://github.com/wrongsounds/chiaki-for-samsung-tv/discussions/6),
   especially for 2023 and 2025 models, which have not been tried yet (see the [tested TVs table](README.md#tested-tvs)).
2. **Bug reports.** Use the [bug report](https://github.com/wrongsounds/chiaki-for-samsung-tv/issues/new?template=bug-report.yml)
   form. In the app, Settings → Maintenance has a QR that opens it with your version and model filled in, and
   "View report" shows technical data you can paste.
3. **Translations.** The interface is available in Spanish, English, French, German, Portuguese and Russian. The source texts
   are Spanish. `chiaki/mod/js/i18n.js` holds the English dictionary and `chiaki/mod/js/i18n-langs.js` the French,
   German, Portuguese and Russian ones, keyed by the Spanish text; the older-TV engine has its own tables in
   `chiaki/mod/legacy/app.js` (Spanish, English) and `chiaki/mod/legacy/langs.js`. The French, German, Portuguese and Russian
   texts have not been reviewed by native speakers, so corrections are very welcome, and so are new languages
   (open an issue first so we agree on the approach). Anything missing in a language shows in English.
4. **Questions and ideas** go to [Discussions](https://github.com/wrongsounds/chiaki-for-samsung-tv/discussions).

## Code

- Main engine: `chiaki/mod/` (web app) and `core-source/` (WebAssembly core). See [BUILD_CORE.md](docs/BUILD_CORE.md).
- Older-TV engine: `legacy-source/`.
- Keep changes small and focused, and say how you tested them (TV model and year, console). Changes that cannot be
  tried on a real TV are fine as a proposal, but please say so.
- The project is under the [AGPL-3.0](LICENSE). By contributing you agree your changes use the same license.
