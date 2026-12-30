#!/usr/bin/env bash
# The short check for work in progress: only what a change touches, so it fits
# the 10 minutes a check gets after a Connect task or a card. It never replaces
# ./scripts/ppvp.sh, which runs once per block of cards (docs/PPVP.md).
#
# Usage: ./scripts/check-changed.sh [base]      (base defaults to origin/main)
# It compares the working copy, uncommitted and new files included, with the
# commit it started from. Every step runs; the exit code is 1 if one failed.

set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

BASE="$(git merge-base "${1:-origin/main}" HEAD)" || {
  echo "can't find where this work started from (${1:-origin/main})" >&2
  exit 2
}
[[ -d node_modules ]] || { echo "node_modules is missing: run npm ci first" >&2; exit 2; }

ui=() rust=() tauri_other=0
while IFS= read -r -d '' file; do
  case "$file" in
    src/*.ts | src/*.tsx) [[ -f "$file" ]] && ui+=("$file") ;;
    src-tauri/*.rs) rust+=("$file") ;;
    src-tauri/*) tauri_other=1 ;;
  esac
done < <(git diff -z --name-only "$BASE" && git ls-files -z --others --exclude-standard)

failed=()
step() {
  local name="$1" from=$SECONDS
  shift
  echo "── $name"
  if "$@"; then
    echo "   pass, $((SECONDS - from)) s"
  else
    echo "   FAIL, $((SECONDS - from)) s"
    failed+=("$name")
  fi
}

# src-tauri/src/a/b.rs -> a::b, a/mod.rs -> a, b_tests.rs -> b: the names
# cargo test filters by. A crate's own lib.rs has no module name.
rust_tests() {
  local file name filters=()
  for file in "${rust[@]}"; do
    [[ "$file" == src-tauri/src/* ]] || continue
    name="${file#src-tauri/src/}"
    name="${name%.rs}"
    name="${name%/mod}"
    name="${name%/tests}"
    name="${name%_tests}"
    [[ "$name" == lib || "$name" == main ]] || filters+=("${name//\//::}")
  done
  if ((${#filters[@]} == 0)); then
    echo "   no module to filter by: compiled only"
    return 0
  fi
  local out ran
  out="$(cd src-tauri && cargo test --lib --quiet -- "${filters[@]}" 2>&1)" || {
    tail -60 <<<"$out"
    return 1
  }
  ran="$(sed -n 's/^test result: ok\. \([0-9]*\) passed.*/\1/p' <<<"$out" | awk '{ n += $1 } END { print n + 0 }')"
  echo "   $ran Rust tests ran for: ${filters[*]}"
  ((ran > 0)) || echo "   WARNING: no Rust test names these modules"
}

# src/lib/*.test.ts are plain Node scripts that vitest never sees. All of them
# run: together they are quicker than working out which ones a change touches.
lib_contracts() {
  local tests=(src/lib/*.test.ts)
  [[ -f "${tests[0]}" ]] || { echo "   no src/lib/*.test.ts found"; return 1; }
  printf '%s\0' "${tests[@]}" | xargs -0 -n 1 -P 4 bash -c '
    out="$(node --experimental-strip-types "$0" 2>&1)" && exit 0
    printf "FAILED: %s\n%s\n" "$0" "$(tail -20 <<<"$out")"
    exit 1' || return 1
  echo "   ${#tests[@]} files"
}

echo "Changed since ${BASE:0:9}: ${#ui[@]} window files, ${#rust[@]} Rust files"
step "types" npx tsc --noEmit
step "UX language" node scripts/ux-check.mjs
step "product name" node scripts/product-name-check.mjs
step "logic tests (src/lib)" lib_contracts
if ((${#ui[@]})); then
  step "window tests of the changed files" npx vitest related --run --passWithNoTests --maxWorkers=2 "${ui[@]}"
fi
if ((${#rust[@]} || tauri_other)); then
  step "Rust compiles" bash -c "./scripts/build-sidecar.sh >/dev/null && cd src-tauri && cargo check --workspace --all-targets --quiet"
  ((${#rust[@]})) && step "Rust tests of the changed modules" rust_tests
fi

if ((${#failed[@]})); then
  echo "FAILED: ${failed[*]}"
  exit 1
fi
echo "All good. The full gate (./scripts/ppvp.sh) still runs once per block."
