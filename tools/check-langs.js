// Checks that every extra language has the same texts as the others.
global.window = {};
require("../chiaki/mod/js/i18n-langs.js");
const langs = window.I18N_LANGS;
const names = Object.keys(langs);
const keys = (l) => Object.keys(langs[l].t || {});
const base = names[0];
let bad = 0;
for (const l of names) {
  const miss = keys(base).filter((k) => !(k in langs[l].t));
  const extra = keys(l).filter((k) => !(k in langs[base].t));
  const rn = (langs[l].r || []).length, rb = (langs[base].r || []).length;
  if (miss.length || extra.length || rn !== rb) {
    bad++;
    console.log(`${l}: missing ${miss.length}, extra ${extra.length}, r ${rn} vs ${rb}`);
    miss.slice(0, 5).forEach((k) => console.log("  missing: " + k.slice(0, 70)));
  }
}
console.log(bad ? "Language check FAILED" : `OK (${names.join(", ")})`);
process.exit(bad ? 1 : 0);
