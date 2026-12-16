#!/bin/sh
set -eu
case "${1:---fresh}" in
  --fresh) seeded=false ;;
  --repeatable) seeded=true ;;
  *) echo 'Usage: run.sh [--fresh|--repeatable]' >&2; exit 2 ;;
esac
test "$(uname -s)" = Darwin || { echo 'The WebKit runner requires macOS. The Node test is portable.' >&2; exit 2; }
tool=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
root=$(CDPATH= cd -- "$tool/../.." && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/little-updraft-pilot.XXXXXX")
trap 'rm -rf "$scratch"' EXIT HUP INT TERM
/usr/bin/clang -fobjc-arc -Wno-deprecated-declarations -framework AppKit -framework WebKit -framework JavaScriptCore "$tool/webkit.m" -o "$scratch/play"
cp "$root/tests/fixtures/flight-pilot.js" "$scratch/pre.js"
printf '\nwindow.insaneRegression = %s;\n' "$seeded" >> "$scratch/pre.js"
cp "$tool/flight.js" "$scratch/"
cd "$scratch"
LITTLE_UPDRAFT_TEST_ROOT="$root" ./play pre.js flight.js - 900 | python3 -c '
import json,sys
data=json.load(sys.stdin)
r=data.get("result")
if not r or "error" in r or data.get("errors"):
    raise SystemExit(json.dumps(data))
print(json.dumps(r))
if type(r.get("score")) is not int or r["score"] < 5:
    print("Smoke check failed: expected at least five cleared gates.", file=sys.stderr)
    raise SystemExit(1)
'
