#!/usr/bin/env bash
# Microseconds to hand one 4 KB packet of PTY output to the terminals, in the
# Mac's WebKit: every terminal converting it (before) and the app's
# `src/lib/ptyDataHub.ts`. About 10 s. (jsdom's own Uint8Array is some hundred
# times slower on a plain array: never time this under vitest.)
#
#   scripts/perf/delivery/run.sh [work dir, default $TMPDIR/ply-delivery]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
OUT="${1:-${TMPDIR:-/tmp}/ply-delivery}"
mkdir -p "$OUT"
cp "$HERE/page.html" "$HERE/page.js" "$OUT/"
node --no-warnings -e '
  const js = require("node:module").stripTypeScriptTypes(require("node:fs").readFileSync(process.argv[1], "utf8"));
  console.log(`(() => {${js.replace(/^export /gm, "")}\nwindow.createPtyDataHub = createPtyDataHub; })();`);
' "$ROOT/src/lib/ptyDataHub.ts" > "$OUT/hub.js"
HOST="$HERE/../hidden-draw/host.swift"
if [ ! -x "$OUT/host" ] || [ "$HOST" -nt "$OUT/host" ]; then swiftc -o "$OUT/host" "$HOST"; fi
"$OUT/host" "$OUT/page.html"
