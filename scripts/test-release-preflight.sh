#!/usr/bin/env bash
#
# Contract test for scripts/release-preflight.sh. Runs the real script from a
# throwaway app repository and a throwaway site repository (git is real, local
# bare origins), with xcrun / security / gh stubs on PATH and a throwaway HOME:
# nothing here signs, notarizes, touches Apple or GitHub, or the owner's repos.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEST_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/ply-preflight-test.XXXXXX")"
trap 'rm -rf "$TEST_ROOT"' EXIT

pass() { printf '  \033[32m✓\033[0m %s\n' "$*"; }
fail() { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
command -v git >/dev/null || fail "git is required to run this test"
command -v jq >/dev/null || fail "jq is required to run this test"

export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
export GIT_AUTHOR_NAME="Preflight Test" GIT_AUTHOR_EMAIL="preflight@example.invalid"
export GIT_COMMITTER_NAME="Preflight Test" GIT_COMMITTER_EMAIL="preflight@example.invalid"

VERSION="9.8.7"
IDENTITY="Developer ID Application: Test Owner (TEAMID1234)"
GUIDE_REL="src/content/docs/docs/guide.md"
TODAY="$(date +%Y-%m-%d)"

FAKE_BIN="$TEST_ROOT/bin"
mkdir -p "$FAKE_BIN"
# xcrun: $NOTARY_FAIL = agreement | profile makes `notarytool history` fail like Apple does.
cat >"$FAKE_BIN/xcrun" <<'STUB'
#!/usr/bin/env bash
echo "xcrun $*" >>"$CALLS"
if [[ "$1 ${2:-}" == "notarytool history" ]]; then
  case "${NOTARY_FAIL:-}" in
    agreement) echo "Error: HTTP status code: 403. A required agreement is missing or has expired. This request requires an in-effect agreement." >&2; exit 1 ;;
    profile) echo "Error: No Keychain password item found for profile: ply-notary" >&2; exit 1 ;;
  esac
fi
exit 0
STUB
printf '#!/usr/bin/env bash\necho "  1) ABCDEF \\"%s\\""\n' "$IDENTITY" >"$FAKE_BIN/security"
printf '#!/usr/bin/env bash\nexit 0\n' >"$FAKE_BIN/gh"
chmod +x "$FAKE_BIN"/*

# A fake highlights module: the real one's shape for what the preflight reads.
write_highlights() { # date
  cat >"$APP/src/lib/releaseHighlights.ts" <<TS
export const RELEASE_HIGHLIGHTS = [
  {
    version: "$VERSION",
    date: "$1",
    title: "The test release",
    points: [{ text: "First point." }, { text: "Second point." }],
  },
];
export function highlightsFor(version: string) {
  return RELEASE_HIGHLIGHTS.find((r) => r.version === version) ?? null;
}
TS
}

# make_env name → APP, SITE, HOME_DIR; everything passes.
make_env() {
  local name="$1"
  APP="$TEST_ROOT/$name/app"; SITE="$TEST_ROOT/$name/site"; HOME_DIR="$TEST_ROOT/$name/home"
  mkdir -p "$APP/scripts/lib" "$APP/docs/onboarding" "$APP/src/lib" "$APP/src-tauri" "$APP/node_modules" \
    "$SITE/src/content/docs/docs" "$SITE/src/data" "$HOME_DIR/.tauri"
  cp "$SCRIPT_DIR/release-preflight.sh" "$SCRIPT_DIR/site-guide.mjs" "$APP/scripts/"
  cp "$SCRIPT_DIR/lib/release-checks.sh" "$APP/scripts/lib/"
  printf '#!/usr/bin/env bash\necho "  ✓ Sign-in configuration filled in (stub)"\n' >"$APP/scripts/check-account-config.sh"
  chmod +x "$APP/scripts/check-account-config.sh"
  printf '{"version":"%s"}\n' "$VERSION" >"$APP/package.json"
  printf '{"productName":"Plyloft","version":"%s"}\n' "$VERSION" >"$APP/src-tauri/tauri.conf.json"
  printf '[package]\nname = "atelier"\nversion = "%s"\n' "$VERSION" >"$APP/src-tauri/Cargo.toml"
  jq -n --arg id "$IDENTITY" '{bundle:{macOS:{signingIdentity:$id}}}' >"$APP/src-tauri/tauri.release.conf.json"
  printf '{"packages":{"":{},"node_modules/left-pad":{"version":"1.3.0"},"node_modules/fsevents":{"version":"2.0.0","optional":true}}}\n' >"$APP/package-lock.json"
  printf '{"packages":{"node_modules/left-pad":{"version":"1.3.0"}}}\n' >"$APP/node_modules/.package-lock.json"
  printf '# Guide\n\nHello.\n' >"$APP/docs/onboarding/USER_GUIDE.md"
  write_highlights "$TODAY"
  printf 'node_modules/\n' >"$APP/.gitignore"
  printf '{"name":"site"}\n' >"$SITE/package.json"
  printf 'old\n' >"$SITE/src/data/releases.ts"
  node "$APP/scripts/site-guide.mjs" --write --guide "$APP/docs/onboarding/USER_GUIDE.md" --out "$SITE/$GUIDE_REL" >/dev/null
  echo key >"$HOME_DIR/.tauri/ply.key"
  for r in "$APP" "$SITE"; do
    git init -q -b main "$r"; git -C "$r" add -A; git -C "$r" commit -q -m "initial"
    git init -q --bare -b main "$r.git"; git -C "$r" remote add origin "$r.git"; git -C "$r" push -q origin main
  done
  CALLS="$TEST_ROOT/$name/calls.log"; : >"$CALLS"; export CALLS
}
run_pre() {
  RC=0
  OUT="$(cd "$APP" && PATH="$FAKE_BIN:$PATH" HOME="$HOME_DIR" PLY_SITE_REPO="$SITE" ./scripts/release-preflight.sh 2>&1)" || RC=$?
}
has() { grep -Fq -- "$1" <<<"$OUT" || fail "no \"$1\" in: $OUT"; }
hasnt() { grep -Fq -- "$1" <<<"$OUT" && fail "unexpected \"$1\" in: $OUT" || true; }
expect_fail() { # what, text…  → exit 1, a ✗, and the texts
  local what="$1"; shift
  [[ "$RC" == 1 ]] || fail "$what: exit $RC: $OUT"
  has "✗"
  local t; for t in "$@"; do has "$t"; done
  hasnt "RELEASE_NOTES=\"\$(cat"
}
# ./scripts/release.sh as the closing line: only on a pass.
NOTES_LINE='RELEASE_NOTES="$(cat '

# 1. Everything good: exit 0, every check ✓, the one-line command, a notes file.
make_env good; run_pre
[[ "$RC" == 0 ]] || fail "a clean setup failed: $OUT"
hasnt "✗"
for t in "On main" "Equal to origin/main" "Clean working tree" "Version files agree: $VERSION" "node_modules matches package-lock.json" \
  "No stale changelog draft" "main equal to origin/main" "The site's copy of the user guide matches HEAD's" \
  "dated today" "identity present" "Updater private key present" "notarytool profile 'ply-notary' valid"; do has "$t"; done
notes="$HOME_DIR/.plyloft-release-notes-$VERSION.txt"
[[ -f "$notes" ]] && grep -Fq "Plyloft $VERSION: The test release" "$notes" && grep -Fq -- "- Second point." "$notes" || fail "notes draft missing or wrong: $(cat "$notes" 2>/dev/null)"
last="$(grep -F "$NOTES_LINE" <<<"$OUT")"
[[ "$last" == "RELEASE_NOTES=\"\$(cat $notes)\" ./scripts/release.sh" ]] || fail "the release line is not the one-line file form: $last"
[[ "$(grep -c '^RELEASE_NOTES=' <<<"$OUT")" == 1 ]] || fail "more than one release line"
pass "a clean setup: all ✓, a notes draft from the highlights, the release line in one piece"

# 2. An edited notes file is kept; a path with a quote still gives one safe line.
printf 'My own words, with "quotes" and $dollars and a\nsecond line.\n' >"$notes"
run_pre; [[ "$RC" == 0 ]] || fail "$OUT"
grep -Fq 'My own words, with "quotes" and $dollars and a' "$notes" || fail "the edited notes were overwritten"
has "already there: kept as it is"
pass "an edited notes file is kept; its words never reach the command line"

# 2b. A notes path with an apostrophe or a space still gives one line that /bin/bash
#     (3.2 on macOS) runs: evaluated with release.sh swapped for a printer, it
#     yields the file's words.
for odd in "it's here" "with space" "q\"uote"; do
  make_env "odd-${odd// /_}"; export PLY_RELEASE_NOTES_FILE="$HOME_DIR/$odd.txt"
  run_pre; [[ "$RC" == 0 ]] || fail "$odd: $OUT"
  line="$(grep '^RELEASE_NOTES=' <<<"$OUT")"
  [[ "$(grep -c '^RELEASE_NOTES=' <<<"$OUT")" == 1 ]] || fail "$odd: not exactly one release line"
  got="$(cd "$TEST_ROOT" && /bin/bash -c "${line/.\/scripts\/release.sh/printenv RELEASE_NOTES}" 2>&1)" || fail "$odd: the line does not run: $got"
  [[ "$got" == "$(<"$PLY_RELEASE_NOTES_FILE")" ]] || fail "$odd: the line gave '$got'"
  unset PLY_RELEASE_NOTES_FILE
done
pass "a notes path with an apostrophe, a space or a double quote: the printed line runs under /bin/bash and yields the notes"

# 3. The stale changelog draft: named, with both commands, never discarded.
make_env draft; echo "draft" >>"$SITE/src/data/releases.ts"; run_pre
expect_fail "stale draft" "src/data/releases.ts has uncommitted changes" "cp \"$SITE/src/data/releases.ts\"" "git -C \"$SITE\" checkout -- src/data/releases.ts"
grep -q draft "$SITE/src/data/releases.ts" || fail "the preflight discarded the draft itself"
pass "a stale releases.ts draft: ✗ naming the file and the two commands, left in place, no release line"

# 3b. The draft exactly as release.sh wrote it: put aside with its copy, whatever
#     the draft script says today. Any touch by a person keeps it, and stops.
draft_env() { # name → a released 9.8.6, tagged, whose draft is in the site
  make_env "$1"
  cp "$SCRIPT_DIR/site-changelog.mjs" "$APP/scripts/"
  printf '# Status\n\n## v9.8.6 — it'"'"'s a release: more\n\n**State.** In preparation, not released.\n\n**What.**\n- **A thing.** It works.\n' >"$APP/docs/STATUS.md"
  git -C "$APP" add -A; git -C "$APP" commit -q -m "9.8.6"; git -C "$APP" tag -a v9.8.6 -m "Plyloft 9.8.6"
  cp "$APP/docs/STATUS.md" "$TEST_ROOT/$1/status.md"
  # The app moves on: a later script and a later STATUS.
  printf '\nconsole.log("a later version");\n' >>"$APP/scripts/site-changelog.mjs"
  printf '# Status\n\n## v%s — next\n\n**State.** In preparation, not released.\n\n' "$VERSION" | cat - <(sed 1,2d "$TEST_ROOT/$1/status.md") >"$APP/docs/STATUS.md"
  git -C "$APP" commit -q -am "$VERSION"; git -C "$APP" push -q origin main v9.8.6
  printf "export const RELEASES: Release[] = [\n];\n\nexport const SINCE = { count: 7, from: 'x' };\n" >"$SITE/src/data/releases.ts"
  git -C "$SITE" commit -q -am releases; git -C "$SITE" push -q origin main
  node "$SCRIPT_DIR/site-changelog.mjs" --status "$TEST_ROOT/$1/status.md" --releases "$SITE/src/data/releases.ts" \
    --version 9.8.6 --date "$TODAY" >/dev/null
  grep -Fq "v: '9.8.6'" "$SITE/src/data/releases.ts" || fail "the fixture has no draft"
}
kept_draft() { # what
  expect_fail "$1" "somebody may have edited it" "checkout -- src/data/releases.ts"
  [[ "$(cat "$SITE/src/data/releases.ts")" == "$before" ]] || fail "$1: the file was touched"
  ls "$HOME_DIR"/.plyloft-changelog-draft-* >/dev/null 2>&1 && fail "$1: a copy was made" || true
}
draft_env autodraft; before="$(cat "$SITE/src/data/releases.ts")"; run_pre
[[ "$RC" == 0 ]] || fail "the untouched draft stopped the preflight: $OUT"
has "Put aside the automatic changelog draft of 9.8.6"
copy="$(sed -n 's/^ *▸ Its copy: //p' <<<"$OUT")"
[[ "$copy" == "$HOME_DIR/.plyloft-changelog-draft-9.8.6-$(date +%Y)"* && "$(cat "$copy")" == "$before" ]] || fail "no good copy at '$copy'"
[[ -z "$(git -C "$SITE" status --porcelain)" && "$(git -C "$SITE" rev-list --count HEAD)" == 2 ]] || fail "the site is not back as committed"
has "still says that 9.8.6 is not released, and its tag is out"
hasnt "$VERSION is not released"
run_pre; [[ "$RC" == 0 ]] || fail "$OUT"; has "No stale changelog draft"
draft_env worddraft; sed -i '' 's/A thing/My thing/' "$SITE/src/data/releases.ts"; grep -Fq "My thing" "$SITE/src/data/releases.ts" || fail "the fixture was not edited"; before="$(cat "$SITE/src/data/releases.ts")"; run_pre; kept_draft "an edited word"
draft_env datedraft; sed -i '' "s/$TODAY/2020-01-02/" "$SITE/src/data/releases.ts"; before="$(cat "$SITE/src/data/releases.ts")"; run_pre; kept_draft "an edited date"
# Released just before midnight: the draft carries the day after the tag's. No other day.
day_after() { node -e 'const d = new Date(process.argv[1] + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + Number(process.argv[2])); console.log(d.toISOString().slice(0, 10))' "$TODAY" "$1"; }
draft_env midnight; sed -i '' "s/$TODAY/$(day_after 1)/" "$SITE/src/data/releases.ts"; run_pre
[[ "$RC" == 0 ]] || fail "a draft of the day after the tag stopped the preflight: $OUT"; has "Put aside the automatic changelog draft of 9.8.6"
for n in 2 -1; do
  draft_env "day$n"; sed -i '' "s/$TODAY/$(day_after "$n")/" "$SITE/src/data/releases.ts"; before="$(cat "$SITE/src/data/releases.ts")"; run_pre; kept_draft "a date $n days from the tag"
done
draft_env midnightword; sed -i '' "s/$TODAY/$(day_after 1)/; s/A thing/My thing/" "$SITE/src/data/releases.ts"; before="$(cat "$SITE/src/data/releases.ts")"; run_pre; kept_draft "the day after with an edited word"
# Somebody saves the file at the very moment it is moved: their words go back.
no_leftovers() { # what
  ls "$HOME_DIR"/.plyloft-changelog-draft-* >/dev/null 2>&1 && fail "$1: a copy was left" || true
}
draft_env saving
cat >"$FAKE_BIN/mv" <<'STUB'
#!/usr/bin/env bash
for a in "$@"; do case "$a" in */src/data/releases.ts) [[ -e "$SAVED" ]] || { echo "// my words" >>"$a"; touch "$SAVED"; } ;; esac; done
exec /bin/mv "$@"
STUB
chmod +x "$FAKE_BIN/mv"; export SAVED="$TEST_ROOT/saved"
run_pre; rm "$FAKE_BIN/mv"
expect_fail "saved while moving" "somebody may have edited it"
tail -1 "$SITE/src/data/releases.ts" | grep -Fxq "// my words" || fail "the words saved meanwhile were lost"
no_leftovers "saved while moving"
# git at work in the site: said, nothing moved, no copy.
draft_env gitbusy; before="$(cat "$SITE/src/data/releases.ts")"; touch "$SITE/.git/index.lock"; run_pre
expect_fail "git busy" "git is busy in the site"; hasnt "somebody may have edited it"
[[ "$(cat "$SITE/src/data/releases.ts")" == "$before" ]] || fail "git busy: the file was touched"
no_leftovers "git busy"
# git refuses to put the committed file back: the draft returns to its place.
draft_env gitrefuses; before="$(cat "$SITE/src/data/releases.ts")"
printf '#!/usr/bin/env bash\ncase " $* " in *" checkout-index "*) exit 1 ;; esac\nexec "%s" "$@"\n' "$(command -v git)" >"$FAKE_BIN/git"; chmod +x "$FAKE_BIN/git"
run_pre; rm "$FAKE_BIN/git"; expect_fail "git refuses" "git is busy in the site"
[[ "$(cat "$SITE/src/data/releases.ts")" == "$before" ]] || fail "git refuses: the draft is not back"
no_leftovers "git refuses"
# Ctrl-C while the draft is being judged leaves no temporary folder.
draft_env interrupted; mkdir "$TEST_ROOT/itmp"
printf '#!/usr/bin/env bash\ncase "$1" in */ply-site-draft.*) touch "%s"; exec sleep 5 ;; esac\nexec "%s" "$@"\n' "$TEST_ROOT/judging" "$(command -v node)" >"$FAKE_BIN/node"; chmod +x "$FAKE_BIN/node"
(cd "$APP" && PATH="$FAKE_BIN:$PATH" HOME="$HOME_DIR" PLY_SITE_REPO="$SITE" TMPDIR="$TEST_ROOT/itmp" \
  exec perl -e 'setpgrp(0, 0); $SIG{INT} = "DEFAULT"; exec @ARGV' ./scripts/release-preflight.sh) >/dev/null 2>&1 &
pid=$!
for _ in $(seq 1 200); do [[ -e "$TEST_ROOT/judging" ]] && break; sleep 0.1; done
[[ -e "$TEST_ROOT/judging" ]] || fail "the draft was never judged"
[[ -n "$(ls -d "$TEST_ROOT"/itmp/ply-site-draft.* 2>/dev/null)" ]] || fail "no temporary folder to clean"
kill -INT -- "-$pid"; wait "$pid" 2>/dev/null || true; sleep 0.3; rm "$FAKE_BIN/node"
[[ -z "$(ls -d "$TEST_ROOT"/itmp/ply-site-draft.* 2>/dev/null)" ]] || fail "Ctrl-C left a temporary folder"
[[ -s "$SITE/src/data/releases.ts" ]] || fail "Ctrl-C took the draft"
# GitHub not answering about the tags: only the reminder is skipped.
draft_env slowtags
printf '#!/usr/bin/env bash\ncase " $* " in *" ls-remote --tags "*) exec sleep 20 ;; esac\nexec "%s" "$@"\n' "$(command -v git)" >"$FAKE_BIN/git"; chmod +x "$FAKE_BIN/git"
started=$SECONDS; PLY_RELEASE_READ_SECONDS=1 run_pre; rm "$FAKE_BIN/git"
[[ "$RC" == 0 ]] && (( SECONDS - started < 15 )) || fail "a silent GitHub held the preflight ($((SECONDS - started)) s): $OUT"
hasnt "its tag is out"
pass "a draft saved while it moves, git busy or refusing, Ctrl-C, a silent GitHub: nothing lost, nothing left behind"
draft_env stageddraft; git -C "$SITE" add -A; before="$(cat "$SITE/src/data/releases.ts")"; run_pre; kept_draft "a staged draft"
draft_env untagged; git -C "$APP" tag -d v9.8.6 >/dev/null; before="$(cat "$SITE/src/data/releases.ts")"; run_pre; kept_draft "a draft of an unknown version"
pass "the untouched draft is put aside with its copy; an edited, staged or unknown one stays and stops; STATUS.md's stale state is a reminder"

# 4. The site behind or ahead of origin/main.
make_env sitebehind; git clone -q "$SITE.git" "$TEST_ROOT/o1"; git -C "$TEST_ROOT/o1" commit -q --allow-empty -m n; git -C "$TEST_ROOT/o1" push -q origin main
run_pre; expect_fail "site behind" "1 commit(s) behind origin/main" "pull --ff-only"
make_env siteahead; git -C "$SITE" commit -q --allow-empty -m local; run_pre
expect_fail "site ahead" "1 commit(s) not on origin/main" "release-site-step.sh"
pass "the site's main behind or ahead of origin/main: ✗ with its fix"

# 5. The guide: HEAD's guide moved on, the site's copy did not.
make_env guide; printf '# Guide\n\nChanged.\n' >"$APP/docs/onboarding/USER_GUIDE.md"; git -C "$APP" commit -q -am g; git -C "$APP" push -q origin main
run_pre; expect_fail "guide changed" "user guide check would stop" "has no copy of this commit's user guide"
pass "a guide changed since the site's copy: ✗ from release.sh's own check"

# 6. Apple: the 403 agreement answer and a missing profile.
make_env agree; NOTARY_FAIL=agreement; export NOTARY_FAIL; run_pre
expect_fail "agreement 403" "Apple does not accept the notary profile" "HTTP status code: 403" "unaccepted/expired legal agreement" "developer.apple.com/account"
NOTARY_FAIL=profile; run_pre
expect_fail "missing profile" "No Keychain password item" "xcrun notarytool store-credentials"
unset NOTARY_FAIL
pass "Apple's 403 agreement answer and a missing profile: ✗ with the fix text"

# 7. The highlights' date: only a ⚠, naming file and line.
make_env date; write_highlights "2020-01-02"; git -C "$APP" commit -q -am h; git -C "$APP" push -q origin main; run_pre
[[ "$RC" == 0 ]] || fail "a date mismatch failed the preflight: $OUT"
has "⚠ $VERSION's highlights are dated 2020-01-02, today is $TODAY (src/lib/releaseHighlights.ts:4)"
has "RELEASE_NOTES="
pass "a highlights date that is not today: a ⚠ naming the file and line, the preflight still passes"

# 8. The app repo: dirty, not on main, behind, versions disagree, node_modules stale.
make_env dirty; echo x >"$APP/untracked.txt"; run_pre; expect_fail "dirty" "Uncommitted changes"
make_env topic; git -C "$APP" checkout -q -b topic; run_pre; expect_fail "branch" "On 'topic', not main"
make_env behind; git clone -q "$APP.git" "$TEST_ROOT/o2"; git -C "$TEST_ROOT/o2" commit -q --allow-empty -m n; git -C "$TEST_ROOT/o2" push -q origin main
run_pre; expect_fail "behind" "Behind origin/main" "git pull --ff-only"
make_env versions; sed -i '' 's/"version":"'"$VERSION"'"/"version":"9.8.8"/' "$APP/src-tauri/tauri.conf.json"; git -C "$APP" commit -q -am v; git -C "$APP" push -q origin main
run_pre; expect_fail "versions" "Version files disagree" "tauri.conf.json: 9.8.8"
make_env nm; printf '{"packages":{"node_modules/left-pad":{"version":"1.2.0"},"node_modules/extra":{"version":"1.0.0"}}}\n' >"$APP/node_modules/.package-lock.json"
run_pre; expect_fail "node_modules" "node_modules does not match package-lock.json" "left-pad: installed 1.2.0, lockfile 1.3.0" "not in the lockfile: node_modules/extra" "Fix: npm ci"
make_env nonm; rm "$APP/node_modules/.package-lock.json"; run_pre; expect_fail "no node_modules" "Fix: npm ci"
make_env tauri; printf '{"packages":{"node_modules/@tauri-apps/api":{"version":"2.11.0"}}}\n' | tee "$APP/package-lock.json" >"$APP/node_modules/.package-lock.json"
mkdir -p "$APP/node_modules/@tauri-apps/api"; echo '{"version":"2.11.0"}' >"$APP/node_modules/@tauri-apps/api/package.json"
printf '[[package]]\nname = "tauri"\nversion = "2.12.7"\n' >"$APP/src-tauri/Cargo.lock"; run_pre
expect_fail "tauri apart" "@tauri-apps/api 2.11.0 (npm), tauri 2.12.7 (Rust)" "npm ci can't fix this"
echo '{"version":"2.10.0"}' >"$APP/node_modules/@tauri-apps/api/package.json"; run_pre
expect_fail "tauri folder stale" "node_modules/@tauri-apps/api: installed 2.10.0, lockfile 2.11.0" "Fix: npm ci"
pass "app dirty / off main / behind, version files apart, node_modules stale or absent: each a ✗ with one fix"

# 9. Signing material missing: ✗ each.
make_env nokey; rm "$HOME_DIR/.tauri/ply.key"; run_pre; expect_fail "no key" "Updater private key not found"
pass "a missing updater key: ✗"

# The owner command stays the same, including when rerunning preflight.
VERSION=1.182.0
make_env manual
run_pre
expect_fail "no stable feed" "Could not verify the stable 1.181.0 feed"
cat >"$FAKE_BIN/gh" <<'STUB'
#!/usr/bin/env bash
case "$1 $2" in
  "auth status") exit 0 ;;
  "release view") echo v1.181.0 ;;
  "release download")
    b=https://github.com/MatteoB-adv/ply-releases/releases/download/v1.181.0
    jq -n --arg b "$b" '{version:"1.181.0",platforms:{
      "darwin-aarch64":{url:($b+"/Plyloft.app.tar.gz"),signature:"mac"},
      "windows-x86_64":{url:($b+"/Plyloft_1.181.0_x64-setup.exe"),signature:"win"}}}' ;;
  *) exit 64 ;;
esac
STUB
run_pre
[[ "$RC" == 0 ]] || fail "manual preflight failed: $OUT"
has "Manual Mac download only. Mac and Windows updates stay on 1.181.0."
has "$NOTES_LINE"
pass "1.182.0 preflight requires both stable platforms and reports the manual install"

echo "release-preflight contract: all checks passed"
