#!/bin/bash
# Makes pretend-tile.exe for a rehearsal on Windows, on the Mac:
#   scripts/rehearsal/windows-tiles.sh <node.exe for Windows> <out.exe>
# The node.exe has to be the version of the node in PATH here (nodejs.org,
# checked against its SHASUMS256.txt). Needs node_modules (esbuild).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
node_exe="$1"; out="$2"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
"$here/../../node_modules/.bin/esbuild" "$here/pretend-program.mjs" --bundle --platform=node --format=cjs --outfile="$work/tile.cjs" --log-level=warning
printf '{"main":"%s","output":"%s","disableExperimentalSEAWarning":true}' "$work/tile.cjs" "$work/tile.blob" > "$work/sea.json"
node --experimental-sea-config "$work/sea.json"
cp "$node_exe" "$work/tile.exe"
npx --yes postject@1.0.0-alpha.6 "$work/tile.exe" NODE_SEA_BLOB "$work/tile.blob" --sentinel-fuse NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2
mv "$work/tile.exe" "$out"
