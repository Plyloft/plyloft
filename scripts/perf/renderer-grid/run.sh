#!/usr/bin/env bash
# How often a tile's grid under the DOM renderer differs from the one under
# WebGL, in the Mac's WebKit with the real addons: by the fit addon alone and
# by the app's src/lib/gpuGrid.ts (0 expected). A few seconds.
#
#   scripts/perf/renderer-grid/run.sh [work dir, default $TMPDIR/ply-renderer-grid]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
OUT="${1:-${TMPDIR:-/tmp}/ply-renderer-grid}"
mkdir -p "$OUT"
cp "$HERE/page.html" "$HERE/page.js" "$OUT/"
X="$ROOT/node_modules/@xterm"
cp "$X/xterm/lib/xterm.js" "$X/xterm/css/xterm.css" "$X/addon-fit/lib/addon-fit.js" "$X/addon-webgl/lib/addon-webgl.js" "$OUT/"
node --no-warnings -e '
  const js = require("node:module").stripTypeScriptTypes(require("node:fs").readFileSync(process.argv[1], "utf8"));
  console.log(`(() => {${js.replace(/^export /gm, "")}\nwindow.GpuGrid = { gridFor }; })();`);
' "$ROOT/src/lib/gpuGrid.ts" > "$OUT/gpuGrid.js"
HOST="$HERE/../hidden-draw/host.swift"
if [ ! -x "$OUT/host" ] || [ "$HOST" -nt "$OUT/host" ]; then swiftc -o "$OUT/host" "$HOST"; fi
"$OUT/host" "$OUT/page.html"
