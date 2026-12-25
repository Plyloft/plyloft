#!/usr/bin/env bash
# What a real `rm -rf` of 20,000 files costs the file watcher, end to end:
# the real debouncer and file events, optimized, with the file-id cache taken
# from watcher.rs at two commits. CPU seconds of the watching side only.
# About two minutes. Not the app: its own handler (exclusions, the event to
# the page) is left out.
#
#   scripts/perf/watcher-delete/run.sh [before rev, default 482ca99] [after rev, default HEAD]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
OUT="${PLY_PERF_OUT:-${TMPDIR:-/tmp}/ply-watcher-delete}"
mkdir -p "$OUT/src"
cp "$HERE/main.rs" "$OUT/src/main.rs"
cp "$ROOT/src-tauri/Cargo.lock" "$OUT/Cargo.lock"
# Everything of watcher.rs up to the events it sends: the names and the cache.
cache_at() {
  git -C "$ROOT" show "$1:src-tauri/src/watcher.rs" |
    awk '/^#\[derive\(Serialize/ {exit} !/^use (parking_lot|serde|tauri)/ {print}' > "$OUT/src/$2.rs"
  sed -i '' -e 's/^use notify::/use notify_debouncer_full::notify::/' "$OUT/src/$2.rs"
  grep -q 'impl FileIdCache for WorkspaceFileIds' "$OUT/src/$2.rs"
}
cache_at "${1:-482ca99}" before
cache_at "${2:-HEAD}" after
version() { awk -v n="$1" '$0=="name = \""n"\"" {getline; gsub(/[^0-9.]/,""); print; exit}' "$ROOT/src-tauri/Cargo.lock"; }
cat > "$OUT/Cargo.toml" <<TOML
[package]
name = "ply-watcher-delete"
version = "0.0.0"
edition = "2021"
[workspace]
[dependencies]
notify-debouncer-full = "=$(version notify-debouncer-full)"
walkdir = "2"
tempfile = "3"
libc = "0.2"
TOML
cd "$OUT"
CARGO_TARGET_DIR="$OUT/target" cargo run --release --offline --quiet
