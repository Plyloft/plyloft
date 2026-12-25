#!/usr/bin/env bash
#
# After a release: is it really out? One yes or no per line, for Mac and Windows.
#
# Usage: ./scripts/release-verify.sh [version]     (default: package.json's)
#
# Read only: it reads GitHub and the site, and downloads the public files into a
# new temporary folder that it deletes. The app is unpacked there to look at its
# signature; it is never opened or installed. It needs no key and no password.
#
# ✓ yes · ✗ no · ⚠ look at it, the release is fine · ▸ not checked, or not out yet.
# Exit 0: no ✗ ("Windows not out yet" is not an error). Exit 1: at least one ✗.
# Every step has a time limit. The contract is scripts/test-release-verify.sh.

set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"
# shellcheck source=scripts/lib/release-checks.sh
source "$ROOT/scripts/lib/release-checks.sh"

for tool in gh jq curl node perl; do
  command -v "$tool" >/dev/null 2>&1 || { echo "✗ $tool not found: this check needs it." >&2; exit 2; }
done
VERSION="${1:-$(jq -r .version package.json)}"
VERSION="${VERSION#v}"
if (( $# > 1 )) || ! [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Usage: ./scripts/release-verify.sh [X.Y.Z]" >&2
  exit 2
fi
TAG="v$VERSION"
CONF="$ROOT/src-tauri/tauri.conf.json"
CHANGELOG_URL="https://www.plyloft.com/changelog/"
DOWNLOADS="https://github.com/$RELEASES_REPO/releases/download/$TAG"
FEED="https://github.com/$RELEASES_REPO/releases/latest/download/latest.json"
MAC_UPDATE="Plyloft.app.tar.gz"
MAC_INSTALLER="Plyloft_${VERSION}_aarch64.dmg"
WINDOWS_INSTALLER="Plyloft_${VERSION}_x64-setup.exe"
MIN_BYTES=5000000 # each of the three is around 20 MB

FAILS=0
yes() { echo "  ✓ $*"; }
no() { echo "  ✗ $*"; FAILS=$((FAILS + 1)); }
warn() { echo "  ⚠ $*"; }
note() { echo "  ▸ $*"; }
indent() { sed 's/^/      /'; }

TMP="${TMPDIR:-/tmp}"
WORK="$(mktemp -d "${TMP%/}/ply-verify.XXXXXX")"
trap 'rm -rf -- "${WORK:?}"' EXIT

# Downloads to a file; prints the HTTP answer ("000" when there was none).
fetch() { # url, file, seconds
  curl -q --proto '=https' --silent --location --retry 1 --connect-timeout 15 \
    --max-time "$3" --output "$2" --write-out '%{http_code}' "$1" 2>/dev/null || true
}
newer() { # a, b → is a after b?
  node -e 'const [a, b] = process.argv.slice(1).map((v) => v.split(".").map(Number));
    const i = a.findIndex((n, k) => n !== b[k]); process.exit(i >= 0 && a[i] > b[i] ? 0 : 1)' "$1" "$2"
}

echo "── Plyloft $VERSION: is it out?"

# --- The tag and the release -------------------------------------------------------
echo "── Tag and release"
if refs="$(GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND='ssh -o BatchMode=yes -o ConnectTimeout=15' \
  bounded 45 git ls-remote --tags origin "refs/tags/$TAG" 2>"$WORK/err")"; then
  if [[ -n "$refs" ]]; then yes "Tag $TAG is on GitHub"; else no "Tag $TAG is not on GitHub"; fi
else
  no "Could not read the tags on GitHub:"
  indent <"$WORK/err"
fi
RELEASE="$WORK/release.json"
if bounded 45 gh release view "$TAG" --repo "$RELEASES_REPO" \
  --json isDraft,publishedAt,assets >"$RELEASE" 2>"$WORK/err"; then
  if [[ "$(jq -r .isDraft "$RELEASE")" == false ]]; then
    yes "The release is public"
  else
    no "The release is still a draft: nobody can download it"
  fi
elif grep -qi "not found" "$WORK/err"; then
  no "There is no release $TAG on $RELEASES_REPO"
  echo
  echo "✗ $VERSION is not out."
  exit 1
else
  no "Could not read the release from GitHub:"
  indent <"$WORK/err"
  echo
  echo "✗ $VERSION could not be checked."
  exit 1
fi
asset() { jq -r --arg n "$1" --arg f "$2" '[.assets[] | select(.name == $n) | .[$f]][0] // empty' "$RELEASE"; } # name, field
# Is the file the one GitHub lists? Yes too when GitHub gives no checksum.
listed_file() { # name, file
  local digest
  digest="$(asset "$1" digest)"
  [[ "$digest" != sha256:* || "$digest" == "sha256:$(shasum -a 256 <"$2" | cut -d' ' -f1)" ]]
}
AGAIN="Try again in a few minutes: GitHub can serve an earlier copy for a while."

# --- What the installed apps read ----------------------------------------------------
echo "── Updates (latest.json)"
MANIFEST="$WORK/latest.json"
code="$(fetch "$DOWNLOADS/latest.json" "$MANIFEST" 60)"
if [[ "$code" != 200 ]] || ! jq -e 'true' "$MANIFEST" >/dev/null 2>&1; then
  no "The release has no readable latest.json (answer $code)"
  echo '{}' >"$MANIFEST"
elif ! jq -e 'type == "object" and (.version | type == "string") and (.platforms | type == "object") and
  ([.platforms[] | type == "object" and (.url | type == "string") and (.signature | type == "string")] | all)' \
  "$MANIFEST" >/dev/null 2>&1; then
  no "latest.json isn't in the expected form (a version, and an address and a signature per platform)"
  echo '{}' >"$MANIFEST"
elif ! listed_file latest.json "$MANIFEST"; then
  no "latest.json isn't the one GitHub lists for this release. $AGAIN"
elif [[ "$(jq -r .version "$MANIFEST")" == "$VERSION" ]]; then
  yes "latest.json says $VERSION"
else
  no "latest.json says $(jq -r .version "$MANIFEST"), not $VERSION"
fi
code="$(fetch "$FEED" "$WORK/feed.json" 60)"
feed="$(jq -r '.version // empty' "$WORK/feed.json" 2>/dev/null || true)"
if [[ "$code" != 200 ]] || ! [[ "$feed" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  no "Could not read what the installed apps are offered (answer $code)"
elif [[ "$feed" == "$VERSION" ]] && ! cmp -s "$WORK/feed.json" "$MANIFEST"; then
  no "The installed apps still get an earlier latest.json of $VERSION. $AGAIN"
elif [[ "$feed" == "$VERSION" ]]; then
  yes "The installed apps are offered $VERSION"
elif newer "$feed" "$VERSION"; then
  note "The installed apps are offered $feed, a later version"
else
  no "The installed apps are still offered $feed. $AGAIN"
fi

# Windows comes later, from its own workflow: neither half there is "not yet",
# one half without the other is an error.
WINDOWS=1
if [[ -z "$(asset "$WINDOWS_INSTALLER" size)" ]] &&
  ! jq -e '.platforms["windows-x86_64"]' "$MANIFEST" >/dev/null 2>&1; then
  WINDOWS=0
fi
check_platform() { # name, key in latest.json, file
  local url
  url="$(jq -r --arg k "$2" '.platforms[$k].url // empty' "$MANIFEST")"
  if [[ -z "$url" ]]; then no "$1: latest.json has no update for it"; return 0; fi
  if [[ "$url" == "$DOWNLOADS/$3" ]]; then yes "$1: the update points to this release"; else no "$1: the update points elsewhere: $url"; fi
  if jq -e --arg k "$2" '.platforms[$k].signature | strings | test("[^[:space:]]")' "$MANIFEST" >/dev/null; then
    yes "$1: the update has a signature"
  else
    no "$1: the update's signature is empty"
  fi
}
check_platform Mac darwin-aarch64 "$MAC_UPDATE"
if (( WINDOWS )); then check_platform Windows windows-x86_64 "$WINDOWS_INSTALLER"; else note "Windows not out yet"; fi

# --- The files -------------------------------------------------------------------------
# A file takes its own name in the temporary folder only when it arrived whole.
echo "── Downloads"
check_download() { # file
  local listed code size
  listed="$(asset "$1" size)"
  if [[ -z "$listed" ]]; then no "$1 is not in the release"; return 0; fi
  code="$(fetch "$DOWNLOADS/$1" "$WORK/$1.part" 300)"
  if [[ "$code" != 200 || ! -f "$WORK/$1.part" ]]; then no "$1 doesn't download (answer $code)"; return 0; fi
  size="$(wc -c <"$WORK/$1.part" | tr -d ' ')"
  if [[ "$size" != "$listed" ]]; then no "$1: $size bytes arrived, GitHub lists $listed"; return 0; fi
  if ! listed_file "$1" "$WORK/$1.part"; then no "$1 isn't the file GitHub lists (another checksum). $AGAIN"; return 0; fi
  mv "$WORK/$1.part" "$WORK/$1"
  if (( size < MIN_BYTES )); then
    no "$1 is too small to be real: $size bytes"
  else
    yes "$1 downloads ($((size / 1000000)) MB)"
  fi
}
check_download "$MAC_INSTALLER"
check_download "$MAC_UPDATE"
if (( WINDOWS )); then check_download "$WINDOWS_INSTALLER"; else note "Windows not out yet"; fi

# --- The update signature, as the app checks it -------------------------------------------
echo "── Update signature against the app's public key"
check_signature() { # name, key in latest.json, file
  local why code=0
  if [[ ! -f "$WORK/$3" ]]; then note "$1: not checked, the file didn't download"; return 0; fi
  jq -r --arg k "$2" '.platforms[$k].signature // empty' "$MANIFEST" >"$WORK/signature"
  if ! grep -q '[^[:space:]]' "$WORK/signature"; then note "$1: not checked, latest.json has no signature"; return 0; fi
  why="$(bounded 60 node "$ROOT/scripts/lib/updater-signature.mjs" "$CONF" "$WORK/signature" "$WORK/$3" "$3" "$VERSION" 2>/dev/null)" || code=$?
  case "$code" in
    0) yes "$1: the signature matches" ;;
    3) note "$1: not checked: $why" ;;
    *) no "$1: the signature doesn't match: ${why:-the check stopped ($code)}" ;;
  esac
}
check_signature Mac darwin-aarch64 "$MAC_UPDATE"
if (( WINDOWS )); then check_signature Windows windows-x86_64 "$WINDOWS_INSTALLER"; else note "Windows not out yet"; fi

# --- The Mac app inside the update ----------------------------------------------------------
echo "── The Mac app and its installer (looked at in a temporary folder, not opened)"
IDENTITY="$(jq -r '.bundle.macOS.signingIdentity // empty' "$ROOT/src-tauri/tauri.release.conf.json")"
by_developer_id() { # codesign's answer
  [[ "$IDENTITY" == "Developer ID Application: "* ]] && grep -Fxq "Authority=$IDENTITY" <<<"$1"
}
check_mac_app() {
  local app="$WORK/app/Plyloft.app" out found program
  if [[ ! -f "$WORK/$MAC_UPDATE" ]]; then note "Not checked: the file didn't download"; return 0; fi
  if ! command -v codesign >/dev/null 2>&1; then note "Not checked: it needs a Mac"; return 0; fi
  mkdir "$WORK/app"
  if ! bounded 60 tar -xzf "$WORK/$MAC_UPDATE" -C "$WORK/app" 2>/dev/null || [[ ! -d "$app" ]]; then
    no "The update doesn't unpack into Plyloft.app"
    return 0
  fi
  found="$(plutil -extract CFBundleShortVersionString raw -o - "$app/Contents/Info.plist" 2>/dev/null || true)"
  if [[ "$found" == "$VERSION" ]]; then yes "The app is $VERSION"; else no "The app is '${found:-unknown}', not $VERSION"; fi

  if ! out="$(bounded 90 codesign --verify --deep --strict "$app" 2>&1)"; then
    no "The app's signature is broken:"
    indent <<<"$out"
  elif out="$(bounded 30 codesign -dv --verbose=4 "$app" 2>&1)" &&
    by_developer_id "$out"; then
    yes "Signed with the Developer ID"
  else
    no "Not signed with the Developer ID of this project"
  fi
  for program in atelier ply-mcp; do
    if ! xcrun --find lipo >/dev/null 2>&1; then
      note "$program: processor not checked, this Mac has no lipo (xcode-select --install)"
    elif out="$(bounded 30 lipo -archs "$app/Contents/MacOS/$program" 2>/dev/null)" && grep -Fwq arm64 <<<"$out"; then
      yes "$program is made for Apple Silicon"
    else
      no "$program isn't made for Apple Silicon (${out:-not readable})"
    fi
  done
  if out="$(bounded 90 spctl --assess --type execute --verbose=2 "$app" 2>&1)" &&
    grep -Fq "source=Notarized Developer ID" <<<"$out"; then
    yes "macOS accepts it as notarised"
  else
    no "macOS doesn't accept it as notarised:"
    indent <<<"$out"
  fi
  # From 1.187.0 release.sh packs the update again with Apple's ticket in it.
  # Before, only the installer had one and a Mac asked Apple online instead.
  if ! xcrun --find stapler >/dev/null 2>&1; then
    note "Notarisation ticket: not checked, this Mac has no stapler (xcode-select --install)"
  elif out="$(bounded 90 xcrun stapler validate "$app" 2>&1)"; then
    yes "It carries its notarisation ticket"
  elif grep -Fq "does not have a ticket stapled" <<<"$out" && newer 1.187.0 "$VERSION"; then
    note "It carries no notarisation ticket of its own: macOS asks Apple online (expected before 1.187.0, only the installer carries it)"
  elif grep -Fq "does not have a ticket stapled" <<<"$out"; then
    no "It carries no notarisation ticket of its own: a Mac that updates has to ask Apple online"
  else
    no "Its notarisation ticket isn't valid:"
    indent <<<"$out"
  fi
}
check_mac_app
check_mac_installer() {
  local file="$WORK/$MAC_INSTALLER" out name found
  if [[ ! -f "$file" ]]; then note "Installer: not checked, the file didn't download"; return 0; fi
  if ! command -v codesign >/dev/null 2>&1; then note "Installer: not checked, it needs a Mac"; return 0; fi
  # Its signature carries the name it was made with: an older one renamed is seen.
  name="${MAC_INSTALLER%.dmg}"
  if ! out="$(bounded 60 codesign --verify --strict "$file" 2>&1)"; then
    no "The installer's signature is broken:"
    indent <<<"$out"
  else
    out="$(bounded 30 codesign -dv --verbose=4 "$file" 2>&1)" || true
    found="$(sed -n 's/^Identifier=//p' <<<"$out")"
    if [[ "$found" != "$name" ]]; then
      no "The installer is ${found:-unknown}, not $name"
    elif ! by_developer_id "$out"; then
      no "The installer isn't signed with the Developer ID of this project"
    else
      yes "The installer is $VERSION, signed with the Developer ID"
    fi
  fi
  if ! xcrun --find stapler >/dev/null 2>&1; then note "Installer: ticket not checked, no stapler here"; return 0; fi
  if out="$(bounded 90 xcrun stapler validate "$file" 2>&1)"; then
    yes "The installer carries its notarisation ticket"
  else
    no "The installer doesn't carry a valid notarisation ticket:"
    indent <<<"$out"
  fi
}
check_mac_installer

# --- Words that follow a release (never an error) ---------------------------------------------
echo "── Afterwards"
code="$(fetch "$CHANGELOG_URL" "$WORK/changelog.html" 45)"
if [[ "$code" != 200 ]]; then
  warn "The public changelog could not be read (answer $code)"
elif grep -Eq "(^|[^0-9.])${VERSION//./\\.}([^0-9]|\$)" "$WORK/changelog.html"; then
  yes "The public changelog shows $VERSION"
else
  warn "The public changelog doesn't show $VERSION yet"
fi
if [[ -f docs/STATUS.md ]]; then
  line="$(status_not_released <docs/STATUS.md | awk -v v="$VERSION" '$2 == v { print $1 }')"
  if [[ -n "$line" ]]; then
    platforms="Mac and Windows"
    (( WINDOWS )) || platforms="Mac"
    warn "docs/STATUS.md:$line still says that $VERSION is not released. Change it to:"
    echo "      **State.** Released on $(jq -r '.publishedAt[0:10]' "$RELEASE") for $platforms."
  else
    yes "docs/STATUS.md doesn't call $VERSION unreleased"
  fi
fi

echo
if (( FAILS )); then
  echo "✗ $VERSION: $FAILS problem(s) above."
  exit 1
fi
if (( WINDOWS )); then
  echo "✓ $VERSION is out for Mac and Windows."
else
  echo "✓ $VERSION is out for Mac. Windows not out yet: run this again after release-windows."
fi
