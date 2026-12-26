#!/usr/bin/env bash
# Self-test of vm-build.sh against a fake prlctl, in a throwaway repo (run by
# ppvp): it says "built" only for its own run and its own commit. No VM is
# touched; build-test.ps1 itself is only read, since it runs in the VM.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
tmp="$(cd "$(mktemp -d)" && pwd -P)"
trap 'rm -rf "$tmp"' EXIT
fail=0
bad() { echo "✗ $*" >&2; fail=1; }

repo="$tmp/repo"
mkdir -p "$repo/scripts/app-tester/windows" "$tmp/bin"
cp "$HERE/vm-build.sh" "$HERE/walk-config.sh" "$repo/scripts/app-tester/"
cp "$HERE/windows/build-test.ps1" "$repo/scripts/app-tester/windows/"
git init -q -b topic "$repo"
git -C "$repo" add -A
git -C "$repo" -c user.name=t -c user.email=t@example.com commit -q -m one
commit="$(git -C "$repo" rev-parse --short=12 HEAD)"

# Answers $ANSWER, with RUN and COMMIT replaced by what it was asked for.
cat >"$tmp/bin/prlctl" <<'STUB'
#!/usr/bin/env bash
# The share has only what is really in Home: a copy through a link out of it fails.
case "$*" in *"copy /y"*)
  from="$*"; from="${from#*Mac\\Home\\}"; from="$HOME/$(printf '%s' "${from%%\"*}" | tr '\\' '/')"
  real="$(cd "$(dirname "$from")" 2>/dev/null && pwd -P)" || exit 1
  case "$real/" in "$HOME"/*) [ ! -f "$from" ] || { cat "$from" >"$ASKED.script"; printf 'copied\r\n'; } ;; esac
  exit 0 ;;
esac
run=; commit=; prev=
for a in "$@"; do
  case "$prev" in -Run) run="$a" ;; -Commit) commit="$a" ;; esac
  prev="$a"
done
echo "$commit" >"$ASKED"
answer="${ANSWER//RUN/$run}"
printf '=== step\r\n%s\r\n' "${answer//COMMIT/$commit}"
STUB
chmod +x "$tmp/bin/prlctl"

export LC_ALL=en_US.UTF-8
build() { # answer, args… → exit code, output in $tmp/out
  local answer="$1"; shift
  ANSWER="$answer" ASKED="$tmp/asked" HOME="$tmp" PLY_WALK_ENV="$tmp/none" PATH="$tmp/bin:$PATH" \
    "$repo/scripts/app-tester/vm-build.sh" "$@" >"$tmp/out" 2>&1
}
build "BUILD_OK RUN COMMIT" || bad "its own answer was refused: $(cat "$tmp/out")"
[ "$(cat "$tmp/asked")" = "$commit" ] || bad "the VM was asked for $(cat "$tmp/asked"), the branch is at $commit"
build "HELPER_OK RUN COMMIT" --helper-only || bad "the helper's own answer was refused: $(cat "$tmp/out")"
for other in "BUILD_OK" "BUILD_OK 0101-000000-1 COMMIT" "BUILD_OK RUN 000000000000" "HELPER_OK RUN COMMIT" "FAILED: checkout (exit 1)" ""; do
  build "$other" && bad "built, on the answer '$other'"
done
build "BUILD_OK RUN COMMIT" --helper-only && bad "a helper build took the app's answer"
# Windows' own words come in its codepage, not in UTF-8.
build "BUSY: another build holds the lock ($(printf 'gi\205 in uso'))" && bad "built while another build ran"
grep -q "another build is running" "$tmp/out" || bad "the other build is not named: $(cat "$tmp/out")"

# A worktree behind a link that leaves Home (~/ply-build), with its own script.
away="$(cd "$(mktemp -d)" && pwd -P)"
trap 'rm -rf "$tmp" "$away"' EXIT
git -C "$repo" worktree add -q -b behind "$away/tree"
ln -s "$away" "$tmp/linked"
echo "# its own" >>"$away/tree/scripts/app-tester/windows/build-test.ps1"
( repo="$tmp/linked/tree"; build "BUILD_OK RUN COMMIT" ) || bad "a worktree behind a link: $(cat "$tmp/out")"
cmp -s "$tmp/asked.script" "$away/tree/scripts/app-tester/windows/build-test.ps1" || bad "the VM got another worktree's script"
ls "$repo"/.git/ply-vm-build-* >/dev/null 2>&1 && bad "the script was left in the repo"

ps1="$HERE/windows/build-test.ps1"
grep -q '\*> "\$logs\\[a-z]*\.log"' "$ps1" && bad "a log is shared between runs"
for t in '"ReadWrite", "None")' '$global:LASTEXITCODE = $null' '$head.StartsWith($Commit)' 'Remove-Old $app' 'BUILD_OK $Run $Commit'; do
  grep -Fq -- "$t" "$ps1" || bad "build-test.ps1 lost: $t"
done

# The names pruned are the ones this run id gives, and no others.
asked="$(sed -n "s/.*-match '\(.*\)' }.*/\1/p" "$ps1")"
run_name() { printf 'tauri-%s.log' "$(date +%m%d-%H%M%S)-$$"; }
printf '%s\n' "$(run_name)" | node -e 'const re = new RegExp(process.argv[1]); const n = require("fs").readFileSync(0, "utf8").trim();
  process.exit(re.test(n) && !["tauri.log", "build.lock", "walk-1226-101010-1.log"].some((x) => re.test(x)) ? 0 : 1)' "$asked" ||
  bad "build-test.ps1 prunes other names than its own: $asked"

[ "$fail" -eq 0 ] && echo "✓ the VM build counts only for its own run and commit, and one runs at a time"
exit "$fail"
