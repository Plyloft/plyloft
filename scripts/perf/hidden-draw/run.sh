#!/usr/bin/env bash
# Whether hidden workspaces' terminals draw, in the Mac's WebKit, with the
# app's own xterm and the app's own CSS for the hosts. About 30 s, plus one
# Swift compile the first time. Needs a logged-in, unlocked Mac; a small
# window opens behind the others and never takes the keyboard.
#
#   scripts/perf/hidden-draw/run.sh [work dir, default $TMPDIR/ply-hidden-draw]
# PLY_PERF_PLAIN_XTERM=1 leaves out src/lib/hiddenDraw.ts (xterm as it is).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
OUT="${1:-${TMPDIR:-/tmp}/ply-hidden-draw}"
mkdir -p "$OUT"
cp "$HERE/page.html" "$HERE/page.js" "$OUT/"
cp "$ROOT/node_modules/@xterm/xterm/lib/xterm.js" "$ROOT/node_modules/@xterm/xterm/css/xterm.css" \
   "$ROOT/node_modules/@xterm/addon-fit/lib/addon-fit.js" "$OUT/"
# The app's rules, not a copy of them: every rule whose selector is the hosts'.
awk '/^\.tile-grid-(stack|host)[^{]*\{/ {on=1} on {print} on && /^\}/ {on=0}' "$ROOT/src/App.css" > "$OUT/hosts.css"
grep -q 'tile-grid-host.hidden' "$OUT/hosts.css" || { echo "App.css: .tile-grid-host.hidden not found" >&2; exit 1; }
# The app's own module, as a plain script (absent before it existed).
HELPER="$ROOT/src/lib/hiddenDraw.ts"
: > "$OUT/hiddenDraw.js"
if [ -f "$HELPER" ] && [ -z "${PLY_PERF_PLAIN_XTERM:-}" ]; then
  node --no-warnings -e '
    const js = require("node:module").stripTypeScriptTypes(require("node:fs").readFileSync(process.argv[1], "utf8"));
    console.log(`(() => {${js.replace(/^export /gm, "")}\nwindow.HiddenDraw = { holdHiddenDraws, drawShown }; })();`);
  ' "$HELPER" > "$OUT/hiddenDraw.js"
fi
if [ ! -x "$OUT/host" ] || [ "$HERE/host.swift" -nt "$OUT/host" ]; then swiftc -o "$OUT/host" "$HERE/host.swift"; fi
"$OUT/host" "$OUT/page.html"
