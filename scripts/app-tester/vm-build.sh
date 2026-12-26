#!/usr/bin/env bash
# App tester on Windows (docs/app-tester/DESIGN.md, "Windows"): builds
# "Plyloft Test" and ply-test-winhelper inside the Parallels Windows VM, from
# a branch of this repo fetched through the shared folder (\\Mac\Home).
#
#   scripts/app-tester/vm-build.sh [branch] [--helper-only]
#
# Env: PLY_TEST_VM (default "Windows 11"; or in walk.env). The VM must be running with its
# user signed in (prlctl exec --current-user). Logs in the VM:
# C:\build\ply-test-logs\, named after the run. It succeeds only on this run's
# own answer, for the commit the branch is at; one build at a time in the VM.
# Never a release: debug build, test-bridge feature,
# identifier com.mbadv.ply.test.
set -euo pipefail
# The VM answers in Windows' codepage: read it as bytes.
export LC_ALL=C
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
. "$(dirname "$0")/walk-config.sh"
VM="${PLY_TEST_VM:-Windows 11}"
branch="$(git -C "$ROOT" rev-parse --abbrev-ref HEAD)"
helper_only=""
for arg in "$@"; do
  case "$arg" in
    --helper-only) helper_only="-HelperOnly" ;;
    *) branch="$arg" ;;
  esac
done

to_unc() {
  case "$1" in
    "$HOME"/*) printf '\\\\Mac\\Home\\%s' "$(printf '%s' "${1#"$HOME"/}" | tr '/' '\\')" ;;
    *) echo "✗ $1 is not under \$HOME, so the VM cannot reach it through \\\\Mac\\Home" >&2; return 1 ;;
  esac
}
# The repo that holds the branch (a worktree's common dir), as the VM sees it.
common="$(cd "$ROOT" && cd "$(git rev-parse --git-common-dir)" && pwd -P)"
unc="$(to_unc "${common%/.git}")"
commit="$(git -C "$ROOT" rev-parse --verify -q "refs/heads/$branch^{commit}")" || { echo "✗ no local branch $branch" >&2; exit 1; }
# Short, both: prlctl's command line is.
commit="${commit:0:12}"
run_id="$(date +%m%d-%H%M%S)-$$"

# prlctl exec takes a short command line only: copy the script into the VM
# and run it from there (a local file, so no zone prompt).
run() { prlctl exec "$VM" --current-user "$@" 2>&1 | grep -v '^#< CLIXML\|^<Objs' || true; }
# The share doesn't follow a link out of Home, and a worktree may be behind
# one (~/ply-build): the script goes by the repo's own folder, which the VM reads anyway.
passed="$common/ply-vm-build-$run_id.ps1"
trap 'rm -f "$passed"' EXIT
cp "$ROOT/scripts/app-tester/windows/build-test.ps1" "$passed"
script_unc="$(to_unc "$passed")"
run cmd /c "mkdir C:\ply-test 2>nul & copy /y \"$script_unc\" C:\ply-test\build-test.ps1 >nul && echo copied" | grep -q copied ||
  { echo "✗ could not copy the build script into \"$VM\" (is the VM running, its user signed in, and Home shared?)" >&2; exit 1; }
echo "→ building $branch ($commit) in \"$VM\" from $unc" >&2
out="$(run powershell -NoProfile -ExecutionPolicy Bypass -File 'C:\ply-test\build-test.ps1' -Repo "$unc" -Branch "$branch" -Commit "$commit" -Run "$run_id" $helper_only | tr -d '\r')"
printf '%s\n' "$out"
if printf '%s\n' "$out" | grep -q '^BUSY: '; then
  echo "✗ another build is running in \"$VM\": nothing was built. Run this again when it ends" >&2
  exit 1
fi
# The whole line: an answer of another run, or of another commit, is not ours.
answer="BUILD_OK $run_id $commit"
[ -z "$helper_only" ] || answer="HELPER_OK $run_id $commit"
printf '%s\n' "$out" | grep -Fqx "$answer" ||
  { echo "✗ VM build failed (logs of this run: C:\\build\\ply-test-logs\\*-$run_id.log in the VM)" >&2; exit 1; }
echo "✓ built $commit in the VM" >&2
