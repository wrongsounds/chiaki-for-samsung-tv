#!/usr/bin/env bash
# Quick project checks. Run: tools/check.sh
set -u
cd "$(dirname "$0")/.."
fail=0

echo "== Shell scripts =="
for f in $(git ls-files '*.sh'); do bash -n "$f" || { echo "BAD: $f"; fail=1; }; done

echo "== JavaScript =="
for f in $(git ls-files 'chiaki/mod/js/*.js' 'core-source/shim/*.js'); do
  node --check "$f" || { echo "BAD: $f"; fail=1; }
done

echo "== Languages =="
node tools/check-langs.js || fail=1

echo "== Version =="
v=$(sed -n 's/.*version="\([0-9.]*\)" viewmodes.*/\1/p' chiaki/mod/config.xml)
if [ -z "$v" ]; then echo "Cannot read version from config.xml"; fail=1
elif ! grep -q "Latest version: $v" README.md; then echo "README does not mention version $v"; fail=1
else echo "OK ($v)"; fi

[ $fail -eq 0 ] && echo "All checks passed." || echo "Some checks FAILED."
exit $fail
