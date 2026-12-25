#!/usr/bin/env bash
#
# Contract test for scripts/release-verify.sh. Runs the real script from a
# throwaway repository, with pretend gh / curl / codesign / spctl / xcrun on
# PATH and a throwaway signing key made here: no network, no Keychain.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEST_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/ply-verify-test.XXXXXX")"
trap 'rm -rf "$TEST_ROOT"' EXIT

pass() { printf '  \033[32m✓\033[0m %s\n' "$*"; }
fail() { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
export GIT_AUTHOR_NAME="Verify Test" GIT_AUTHOR_EMAIL="verify@example.invalid"
export GIT_COMMITTER_NAME="Verify Test" GIT_COMMITTER_EMAIL="verify@example.invalid"

VERSION="9.8.7"
shapes=0
export IDENTITY="Developer ID Application: Test Owner (TEAMID1234)"
MAC=Plyloft.app.tar.gz
DMG="Plyloft_${VERSION}_aarch64.dmg"
EXE="Plyloft_${VERSION}_x64-setup.exe"
BASE="https://github.com/MatteoB-adv/ply-releases/releases/download/v$VERSION"

# --- The pretend tools --------------------------------------------------------------
# gh and curl serve $WEB: release.json, and one file per download.
FAKE_BIN="$TEST_ROOT/bin"; mkdir -p "$FAKE_BIN"
cat >"$FAKE_BIN/gh" <<'STUB'
#!/usr/bin/env bash
echo "gh $*" >>"$CALLS"
[[ "$1 $2" == "release view" ]] || exit 64
[[ -z "${GH_DOWN:-}" ]] || { echo "error connecting to api.github.com" >&2; exit 1; }
[[ -f "$WEB/release.json" ]] || { echo "release not found" >&2; exit 1; }
cat "$WEB/release.json"
STUB
cat >"$FAKE_BIN/curl" <<'STUB'
#!/usr/bin/env bash
echo "curl $*" >>"$CALLS"
out=""; url=""; prev=""
for a in "$@"; do [[ "$prev" == --output ]] && out="$a"; prev="$a"; url="$a"; done
case "$url" in
  */releases/latest/download/latest.json) name=feed.json ;;
  https://www.plyloft.com/changelog/) name=changelog.html ;;
  *) name="${url##*/}" ;;
esac
if [[ -f "$WEB/$name" ]]; then cp "$WEB/$name" "$out"; printf 200; else printf 404; fi
STUB
cat >"$FAKE_BIN/codesign" <<'STUB'
#!/usr/bin/env bash
echo "codesign $*" >>"$CALLS"
if [[ "$1" == --verify ]]; then [[ "${APPLE:-}" != broken ]] || { echo "a sealed resource is missing" >&2; exit 1; }; exit 0; fi
for f in "$@"; do :; done
# A pretend installer says on its first line what it was signed as.
case "$f" in *.dmg) sed -n 1p "$f" >&2; [[ "${APPLE:-}" != foreigndmg ]] || exit 0 ;; esac
if [[ "${APPLE:-}" == adhoc ]]; then echo "Signature=adhoc" >&2; else echo "Authority=$IDENTITY" >&2; fi
STUB
cat >"$FAKE_BIN/lipo" <<'STUB'
#!/usr/bin/env bash
echo "lipo $*" >>"$CALLS"
if [[ "${APPLE:-}" == "intel-${2##*/}" ]]; then echo x86_64; else echo arm64; fi
STUB
cat >"$FAKE_BIN/spctl" <<'STUB'
#!/usr/bin/env bash
echo "spctl $*" >>"$CALLS"
if [[ "${APPLE:-}" == rejected ]]; then echo "rejected" >&2; exit 3; fi
echo "accepted" >&2; echo "source=Notarized Developer ID" >&2
STUB
cat >"$FAKE_BIN/xcrun" <<'STUB'
#!/usr/bin/env bash
echo "xcrun $*" >>"$CALLS"
if [[ "$1" == --find ]]; then [[ "${APPLE:-}" != nostapler ]]; exit $?; fi
case "$3" in
  *.dmg) [[ "${APPLE:-}" != nodmgticket ]] || { echo "$3 does not have a ticket stapled to it."; exit 65; } ;;
  *) case "${APPLE:-}" in
       badticket) echo "The ticket is not valid."; exit 65 ;;
       stapled) ;;
       *) echo "Plyloft.app does not have a ticket stapled to it."; exit 65 ;;
     esac ;;
esac
STUB
chmod +x "$FAKE_BIN"/*

# --- A throwaway key, and what it signs, in the updater's own form -------------------
cat >"$TEST_ROOT/sign.mjs" <<'JS'
import { createHash, generateKeyPairSync, createPrivateKey, sign, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const [mode, keyFile, file, name, version] = process.argv.slice(2);
const wrap = (lines) => Buffer.from(lines.join("\n") + "\n").toString("base64");
if (!existsSync(keyFile)) {
  const k = generateKeyPairSync("ed25519");
  writeFileSync(keyFile, JSON.stringify({ id: randomBytes(8).toString("hex"),
    pub: k.publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("hex"),
    priv: k.privateKey.export({ format: "der", type: "pkcs8" }).toString("hex") }));
}
const k = JSON.parse(readFileSync(keyFile, "utf8"));
const id = Buffer.from(k.id, "hex");
if (mode === "pub") {
  process.stdout.write(wrap(["untrusted comment: key", Buffer.concat([Buffer.from("Ed"), id, Buffer.from(k.pub, "hex")]).toString("base64")]));
} else {
  const priv = createPrivateKey({ key: Buffer.from(k.priv, "hex"), format: "der", type: "pkcs8" });
  const s = sign(null, createHash("blake2b512").update(readFileSync(file)).digest(), priv);
  const comment = `timestamp:1\tfile:${name}` + (version ? `\tversion:${version}` : "");
  process.stdout.write(wrap(["untrusted comment: sig", Buffer.concat([Buffer.from("ED"), id, s]).toString("base64"),
    "trusted comment: " + comment, sign(null, Buffer.concat([s, Buffer.from(comment)]), priv).toString("base64")]));
}
JS
sign() { node "$TEST_ROOT/sign.mjs" sig "$@"; } # key, file, name, version (optional)
make_dmg() { # file, version
  { echo "Identifier=Plyloft_$2_aarch64"; head -c 5100000 /dev/urandom; } >"$1"
}

# --- A repository and a complete release -------------------------------------------------
APP="$TEST_ROOT/app"
mkdir -p "$APP/scripts/lib" "$APP/src-tauri" "$APP/docs"
cp "$SCRIPT_DIR/release-verify.sh" "$APP/scripts/"
cp "$SCRIPT_DIR/lib/release-checks.sh" "$SCRIPT_DIR/lib/updater-signature.mjs" "$APP/scripts/lib/"
printf '{"version":"%s"}\n' "$VERSION" >"$APP/package.json"
jq -n --arg k "$(node "$TEST_ROOT/sign.mjs" pub "$TEST_ROOT/key")" '{plugins:{updater:{pubkey:$k}}}' >"$APP/src-tauri/tauri.conf.json"
jq -n --arg id "$IDENTITY" '{bundle:{macOS:{signingIdentity:$id}}}' >"$APP/src-tauri/tauri.release.conf.json"
printf '# Status\n\n## v%s — a release\n\n**State.** Released on 2026-01-02 for Mac and Windows.\n' "$VERSION" >"$APP/docs/STATUS.md"
git init -q -b main "$APP"; git -C "$APP" add -A; git -C "$APP" commit -q -m release
git -C "$APP" tag -a "v$VERSION" -m "Plyloft $VERSION"
git init -q --bare "$TEST_ROOT/origin.git"; git -C "$APP" remote add origin "$TEST_ROOT/origin.git"
git -C "$APP" push -q origin main "v$VERSION"

GOOD="$TEST_ROOT/good"; mkdir -p "$GOOD" "$TEST_ROOT/pack/Plyloft.app/Contents/MacOS"
cat >"$TEST_ROOT/pack/Plyloft.app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>$VERSION</string></dict></plist>
PLIST
printf '#!/usr/bin/env bash\ntouch "%s/opened"\n' "$TEST_ROOT" >"$TEST_ROOT/pack/Plyloft.app/Contents/MacOS/atelier"
chmod +x "$TEST_ROOT/pack/Plyloft.app/Contents/MacOS/atelier"
head -c 5100000 /dev/urandom >"$TEST_ROOT/pack/Plyloft.app/Contents/data"
cp "$TEST_ROOT/pack/Plyloft.app/Contents/MacOS/atelier" "$TEST_ROOT/pack/Plyloft.app/Contents/MacOS/ply-mcp"
tar -czf "$GOOD/$MAC" -C "$TEST_ROOT/pack" Plyloft.app
make_dmg "$GOOD/$DMG" "$VERSION"
head -c 5100000 /dev/urandom >"$GOOD/$EXE"
jq -n --arg v "$VERSION" --arg b "$BASE" --arg exe "$EXE" --arg ms "$(sign "$TEST_ROOT/key" "$GOOD/$MAC" "$MAC" "$VERSION")" \
  --arg ws "$(sign "$TEST_ROOT/key" "$GOOD/$EXE" "$EXE" "$VERSION")" '{version:$v, platforms:{
    "darwin-aarch64":{signature:$ms, url:($b + "/Plyloft.app.tar.gz")},
    "windows-x86_64":{signature:$ws, url:($b + "/" + $exe)}}}' >"$GOOD/latest.json"
cp "$GOOD/latest.json" "$GOOD/feed.json"
echo "<h2>$VERSION</h2>" >"$GOOD/changelog.html"

list_assets() { # the release as GitHub lists it, from the files in $WEB
  local f
  for f in "$WEB/$DMG" "$WEB/$MAC" "$WEB/$EXE" "$WEB/latest.json"; do
    [[ ! -f "$f" ]] || jq -n --arg n "${f##*/}" --argjson s "$(wc -c <"$f")" --arg d "sha256:$(shasum -a 256 "$f" | cut -d' ' -f1)" \
      '{name:$n, size:$s, digest:$d}'
  done | jq -s '{isDraft:false, publishedAt:"2026-01-02T10:00:00Z", assets:.}' >"$WEB/release.json"
}
make_web() { # name → WEB, complete
  export WEB="$TEST_ROOT/web-$1"; cp -R "$GOOD" "$WEB"
  export CALLS="$WEB.calls"; : >"$CALLS"
  list_assets
}
edit_json() { # file, jq filter (an edited latest.json is what GitHub lists, and what the apps get)
  jq "$2" "$WEB/$1" >"$WEB/tmp.json" && mv "$WEB/tmp.json" "$WEB/$1"
  if [[ "$1" == latest.json ]]; then cp "$WEB/latest.json" "$WEB/feed.json"; list_assets; fi
}
sign_exe() { # file, name, version → its signature in latest.json
  local s; s="$(sign "$TEST_ROOT/key" "$@")"
  edit_json latest.json ".platforms[\"windows-x86_64\"].signature = \"$s\""
}
verify() { # args…
  RC=0
  mkdir -p "$TEST_ROOT/tmp"
  OUT="$(PATH="$FAKE_BIN:$PATH" TMPDIR="$TEST_ROOT/tmp" /bin/bash "$APP/scripts/release-verify.sh" "$@" 2>&1)" || RC=$?
  [[ -z "$(ls -A "$TEST_ROOT/tmp")" ]] || fail "the temporary folder was left behind"
}
has() { grep -Fq -- "$1" <<<"$OUT" || fail "no \"$1\" in: $OUT"; }
hasnt() { if grep -Fq -- "$1" <<<"$OUT"; then fail "unexpected \"$1\" in: $OUT"; fi; }
expect_no() { # text… → exit 1, a ✗ line with each text
  [[ "$RC" == 1 ]] || fail "exit $RC, expected 1: $OUT"
  local t; for t in "$@"; do grep -F "✗" <<<"$OUT" | grep -Fq -- "$t" || fail "no ✗ line with \"$t\" in: $OUT"; done
}

# 1. Everything out.
make_web good; verify
[[ "$RC" == 0 ]] || fail "a good release failed: $OUT"
hasnt "✗"; hasnt "⚠"
for t in "Tag v$VERSION is on GitHub" "The release is public" "latest.json says $VERSION" "The installed apps are offered $VERSION" \
  "$DMG downloads" "$MAC downloads" "$EXE downloads" "Mac: the signature matches" "Windows: the signature matches" \
  "The app is $VERSION" "Signed with the Developer ID" "accepts it as notarised" "carries no notarisation ticket of its own" \
  "The installer is $VERSION, signed with the Developer ID" "The installer carries its notarisation ticket" "made for Apple Silicon" "changelog shows $VERSION" "✓ $VERSION is out for Mac and Windows."; do has "$t"; done
[[ ! -e "$TEST_ROOT/opened" ]] || fail "the app was run"
grep '^curl' "$CALLS" | grep -v -- '--max-time' && fail "a download without a time limit"
grep '^gh' "$CALLS" | grep -v '^gh release view' && fail "gh did more than read"
verify "v$VERSION"; [[ "$RC" == 0 ]] || fail "a version given as v$VERSION failed"
pass "a complete release: every line yes, exit 0, nothing opened, nothing left behind"

# 2. Windows not out yet: said, and not an error. Half of it is one.
make_web mac; mv "$WEB/$EXE" "$WEB/elsewhere"; list_assets
edit_json latest.json 'del(.platforms["windows-x86_64"])'; verify
[[ "$RC" == 0 ]] || fail "Windows not out yet was an error: $OUT"
hasnt "✗"; has "Windows not out yet"; has "✓ $VERSION is out for Mac."
make_web halfassets; edit_json latest.json 'del(.platforms["windows-x86_64"])'; verify
expect_no "Windows: latest.json has no update for it"
make_web halffeed; mv "$WEB/$EXE" "$WEB/elsewhere"; list_assets; verify
expect_no "$EXE is not in the release"
pass "Windows not out yet is not an error; one half of it without the other is"

# 3. No release, a draft, no tag, GitHub not answering.
make_web norelease; mv "$WEB/release.json" "$WEB/none"; verify; expect_no "There is no release v$VERSION" "$VERSION is not out"
make_web draft; edit_json release.json '.isDraft = true'; verify; expect_no "still a draft"
make_web down; GH_DOWN=1 verify; expect_no "Could not read the release" "could not be checked"; hasnt "is not out"
make_web notag; git -C "$TEST_ROOT/origin.git" tag -d "v$VERSION" >/dev/null; verify
expect_no "Tag v$VERSION is not on GitHub"; git -C "$APP" push -q origin "v$VERSION"
pass "no release, a draft, no tag: no. GitHub not answering is said as that"

# 4. latest.json: another version, no signature, another address, an older feed.
make_web otherversion; edit_json latest.json '.version = "9.8.6"'; verify; expect_no "latest.json says 9.8.6, not $VERSION"
make_web nosig; edit_json latest.json '.platforms["windows-x86_64"].signature = " "'; verify; expect_no "Windows: the update's signature is empty"
make_web otherurl; edit_json latest.json '.platforms["darwin-aarch64"].url = "https://example.com/x"'; verify; expect_no "Mac: the update points elsewhere"
make_web oldfeed; edit_json feed.json '.version = "9.8.6"'; verify; expect_no "still offered 9.8.6"; has "Try again in a few minutes"
make_web stalefeed; edit_json feed.json 'del(.platforms["windows-x86_64"])'; verify; expect_no "still get an earlier latest.json"; has "Try again in a few minutes"
make_web stalemanifest; jq 'del(.platforms["windows-x86_64"])' "$GOOD/latest.json" >"$WEB/latest.json"; verify
expect_no "latest.json isn't the one GitHub lists"; has "Try again in a few minutes"
for shape in '.platforms = "none"' '.platforms = ["x"]' '.platforms["darwin-aarch64"] = "x"' '.platforms["darwin-aarch64"].url = 3' '.version = null' '[.]'; do
  make_web "shape-$((++shapes))"; edit_json latest.json "$shape"; verify; expect_no "latest.json isn't in the expected form"; hasnt "jq:"
done
make_web newfeed; edit_json feed.json '.version = "9.10.0"'; verify; [[ "$RC" == 0 ]] || fail "a later release was an error: $OUT"; has "offered 9.10.0, a later version"
pass "latest.json: version, signatures, addresses and what the installed apps are offered"

# 5. Downloads: missing, cut short, too small.
make_web altered; make_dmg "$WEB/$DMG" "$VERSION"; verify; expect_no "$DMG isn't the file GitHub lists"
make_web nodigest; edit_json release.json 'del(.assets[].digest)'; verify; [[ "$RC" == 0 ]] || fail "no digest was an error: $OUT"
make_web missing; mv "$WEB/$DMG" "$WEB/elsewhere"; verify; expect_no "$DMG doesn't download (answer 404)"
make_web cut; head -c 1000 "$GOOD/$DMG" >"$WEB/$DMG"; verify; expect_no "$DMG: 1000 bytes arrived"
make_web small; head -c 1000 "$GOOD/$DMG" >"$WEB/$DMG"; list_assets; verify; expect_no "$DMG is too small"
pass "a download that is missing, cut short or too small: no"

# 6. The update signature: another file, another key, and no way to check.
make_web swapped; head -c 5100000 /dev/urandom >"$WEB/$EXE"; list_assets; verify
expect_no "Windows: the signature doesn't match: the file isn't the one that was signed"; has "Mac: the signature matches"
make_web otherkey; jq --arg s "$(sign "$TEST_ROOT/key2" "$GOOD/$MAC" "$MAC" "$VERSION")" '.platforms["darwin-aarch64"].signature = $s' "$GOOD/latest.json" >"$WEB/latest.json"; edit_json latest.json .; verify
expect_no "Mac: the signature doesn't match: it was signed with another key"
make_web nokey; cp "$APP/src-tauri/tauri.conf.json" "$TEST_ROOT/conf"; echo '{}' >"$APP/src-tauri/tauri.conf.json"; verify
cp "$TEST_ROOT/conf" "$APP/src-tauri/tauri.conf.json"
[[ "$RC" == 0 ]] || fail "a check that can't be made was an error: $OUT"; has "▸ Mac: not checked"
pass "the update signature: a changed file or another key is no; unable to check says so"

# 6b. Properly signed files of another version, under this one's names.
make_web otherexe; sign_exe "$WEB/$EXE" Plyloft_9.8.6_x64-setup.exe 9.8.6; verify
expect_no "Windows: the signature doesn't match: it was signed as Plyloft_9.8.6_x64-setup.exe"
make_web otherexeversion; sign_exe "$WEB/$EXE" "$EXE" 9.8.6; verify; expect_no "Windows: the signature doesn't match: it was signed for version 9.8.6"
make_web noversion; sign_exe "$WEB/$EXE" "$EXE"; verify; [[ "$RC" == 0 ]] || fail "an old signature without the version was refused: $OUT"
make_web otherdmg; make_dmg "$WEB/$DMG" 9.8.6; list_assets; verify; expect_no "The installer is Plyloft_9.8.6_aarch64, not Plyloft_${VERSION}_aarch64"
pass "a signed installer of another version, for Windows or Mac: no"

# 7. Apple's side.
for c in "foreigndmg|The installer isn't signed with the Developer ID" "intel-atelier|atelier isn't made for Apple Silicon" "intel-ply-mcp|ply-mcp isn't made for Apple Silicon" "broken|signature is broken" "adhoc|Not signed with the Developer ID" "rejected|doesn't accept it as notarised" \
  "badticket|ticket isn't valid" "nodmgticket|The installer doesn't carry a valid"; do
  make_web "apple-${c%%|*}"; APPLE="${c%%|*}" verify; expect_no "${c#*|}"
done
make_web nostapler; APPLE=nostapler verify; [[ "$RC" == 0 ]] || fail "no stapler was an error: $OUT"; has "ticket: not checked"
make_web stapled; APPLE=stapled verify; [[ "$RC" == 0 ]] || fail "$OUT"; has "It carries its notarisation ticket"
pass "a broken, foreign or refused signature: no; without stapler it says not checked"

# 8. The changelog and STATUS.md: warnings only.
make_web words; echo "<h2>1$VERSION</h2> ${VERSION}1" >"$WEB/changelog.html"
sed -i '' 's/^\*\*State.*/**State.** In preparation, not released./' "$APP/docs/STATUS.md"; verify
[[ "$RC" == 0 ]] || fail "a warning was an error: $OUT"
has "⚠ The public changelog doesn't show $VERSION yet"; has "⚠ docs/STATUS.md:5 still says"
has "**State.** Released on 2026-01-02 for Mac and Windows."
pass "a changelog or a STATUS.md that is behind: a warning, with the line to write"

# 9. Arguments.
for bad in 1.2 "1.2.3;x" --help; do verify "$bad"; [[ "$RC" == 2 ]] || fail "'$bad' was accepted"; done
verify 1.2.3 4.5.6; [[ "$RC" == 2 ]] || fail "two versions were accepted"
pass "anything but one version is refused"

echo "release-verify contract: all checks passed"
