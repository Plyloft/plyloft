#!/usr/bin/env bash
#
# Checks shared by scripts/release.sh and scripts/release-preflight.sh, moved here
# verbatim so the preflight runs the very code the release will run. Sourced, never
# executed. Each function reads the variables its caller already set (NOTARY_PROFILE;
# ROOT, VERSION, SOURCE_COMMIT, SITE_REPO, SITE_BRANCH, SITE_GUIDE_REL, SITE_GUIDE).
# Contract: scripts/test-release.sh and scripts/test-release-preflight.sh.

RELEASES_REPO="MatteoB-adv/ply-releases"

# Owner decision for Connect. Tie the exception to the version so that a
# plain invocation and --publish-only cannot accidentally promote this tag.
guided_mac_release() { [[ "$VERSION" == 1.183.0 || "$VERSION" == 1.184.0 ]]; }
# Owner decisions 2026-12-22 and 2026-12-23. Keep the local guide opt-in
# independent so future guided releases still require the site by default.
local_guide_only() { [[ "$GUIDED" == 1 && ( "$VERSION" == 1.183.0 || "$VERSION" == 1.184.0 ) ]]; }
manual_mac_release() { [[ "$VERSION" == 1.182.0 ]] || guided_mac_release; }

# Check both the release GitHub calls latest and its updater manifest. Only
# the owner promotes a complete, tested release after the Windows VM walk.
check_stable_feed() {
  local tag base
  tag="$(gh release view --repo "$RELEASES_REPO" --json tagName --jq .tagName)" || return 1
  [[ "$tag" == v1.181.0 ]] || return 1
  base="https://github.com/$RELEASES_REPO/releases/download/$tag"
  gh release download "$tag" --repo "$RELEASES_REPO" --pattern latest.json --output - |
    jq -es --arg base "$base" '
      length == 1 and (.[0] |
        .version == "1.181.0" and
        (.platforms["darwin-aarch64"] | .url == ($base + "/Plyloft.app.tar.gz") and (.signature | strings | test("[^[:space:]]"))) and
        (.platforms["windows-x86_64"] | .url == ($base + "/Plyloft_1.181.0_x64-setup.exe") and (.signature | strings | test("[^[:space:]]"))))' >/dev/null
}

# Reads HEAD's three version files into head_pkg, head_conf and head_cargo.
head_version_files() {
  head_pkg="$(git show HEAD:package.json 2>/dev/null | jq -r '.version // empty' 2>/dev/null || true)"
  head_conf="$(git show HEAD:src-tauri/tauri.conf.json 2>/dev/null | jq -r '.version // empty' 2>/dev/null || true)"
  head_cargo="$(git show HEAD:src-tauri/Cargo.toml 2>/dev/null |
    awk -F'"' '/^\[/ { pkg = ($0 == "[package]") } pkg && /^version[[:space:]]*=/ { print $2; exit }' || true)"
}

# Asks Apple, with the stored credentials, whether the notary profile works now.
# Prints the lines release.sh always printed; returns 1 when it fails.
check_notary_profile() {
  local notary_check
  if ! notary_check="$(xcrun notarytool history --keychain-profile "$NOTARY_PROFILE" 2>&1)"; then
    echo "✗ notarytool preflight failed for profile '$NOTARY_PROFILE':"
    echo "$notary_check" | sed 's/^/    /'
    if grep -qi "agreement" <<<"$notary_check"; then
      echo "  Apple is gating on an unaccepted/expired legal agreement — credentials are fine."
      echo "  Fix: Account Holder accepts it at developer.apple.com/account → Membership,"
      echo "  wait a few minutes, then re-run."
    else
      echo "  If the profile is missing: xcrun notarytool store-credentials \"$NOTARY_PROFILE\" \\"
      echo "             --apple-id <id> --team-id <team> (run in Terminal.app)"
    fi
    return 1
  fi
  echo "  ✓ notarytool profile '$NOTARY_PROFILE' valid"
}

# The user guide's site copy (D26, docs/RELEASING.md "The user guide on the site").
# Stops with exit 1 when the copy is missing or differs: run it in a subshell
# to read the answer.
check_site_guide() {
  local guide_file site_file out code ahead
  guide_file="$(mktemp "${TMPDIR:-/tmp}/ply-guide.XXXXXX")"
  if ! git show "$SOURCE_COMMIT:docs/onboarding/USER_GUIDE.md" >"$guide_file" 2>/dev/null; then
    rm -f -- "$guide_file"
    echo "  ▸ Skipped the user guide's site copy: HEAD has no docs/onboarding/USER_GUIDE.md"
    return 0
  fi
  if [[ ! -d "$SITE_REPO/src/content/docs" ]]; then
    rm -f -- "$guide_file"
    echo "  ▸ Skipped the user guide's site copy: no site repository at $SITE_REPO (set PLY_SITE_REPO to the site's folder)"
    return 0
  fi
  if [[ ! -f "$ROOT/scripts/site-guide.mjs" ]]; then
    rm -f -- "$guide_file"
    echo "✗ scripts/site-guide.mjs is missing: the user guide's site copy can't be checked."
    echo "  Nothing was built or pushed."
    exit 1
  fi
  # The committed copy on the site's branch, not the checkout's file: a
  # checkout on another branch, or with the copy written but not committed,
  # is not what the site publishes. No copy there: site_file stays absent.
  site_file="$(mktemp -d "${TMPDIR:-/tmp}/ply-site-guide.XXXXXX")/guide.md"
  if ! git -C "$SITE_REPO" show "refs/heads/$SITE_BRANCH:$SITE_GUIDE_REL" >"$site_file" 2>/dev/null; then
    rm -f -- "$site_file"
  fi
  code=0
  out="$(node "$ROOT/scripts/site-guide.mjs" --check --guide "$guide_file" --out "$site_file" 2>&1)" || code=$?
  rm -rf -- "$(dirname "$site_file")"
  if [[ "$code" == 3 ]]; then
    rm -f -- "$guide_file"
    echo "✗ HEAD's user guide can't be made into the site's page (D26):"
    echo "$out" | sed 's/^/    /'
    echo "  Fix docs/onboarding/USER_GUIDE.md (it must start with a '# ' title), commit and push it, then run this again."
    echo "  Nothing was built or pushed."
    exit 1
  fi
  if [[ "$code" != 0 ]]; then
    echo "✗ The site has no copy of this commit's user guide on its $SITE_BRANCH branch (D26, docs/RELEASING.md \"The user guide on the site\"):"
    echo "$out" | sed "s|$site_file|$SITE_REPO ($SITE_BRANCH):$SITE_GUIDE_REL|; s/^/    /"
    if [[ -f "$SITE_GUIDE" ]] &&
      node "$ROOT/scripts/site-guide.mjs" --check --guide "$guide_file" --out "$SITE_GUIDE" >/dev/null 2>&1; then
      echo "    The checkout's file is this guide's copy, but it isn't committed on $SITE_BRANCH."
    fi
    rm -f -- "$guide_file"
    echo "  Write the copy from this commit's guide, commit it on the site's $SITE_BRANCH and publish the site, then run this again:"
    echo "    git -C \"$ROOT\" show HEAD:docs/onboarding/USER_GUIDE.md > /tmp/USER_GUIDE.md"
    echo "    node \"$ROOT/scripts/site-guide.mjs\" --write --guide /tmp/USER_GUIDE.md --out \"$SITE_GUIDE\""
    echo "    git -C \"$SITE_REPO\" add $SITE_GUIDE_REL && git -C \"$SITE_REPO\" commit -m \"User guide for $VERSION\""
    echo "  Nothing was built or pushed."
    exit 1
  fi
  rm -f -- "$guide_file"
  echo "  ✓ The site's copy of the user guide matches HEAD's ($SITE_GUIDE_REL on $SITE_BRANCH)"
  # Not fatal: the release can't see what plyloft.com serves, only whether
  # the site's branch is ahead of what this machine last saw on its remote.
  if ahead="$(git -C "$SITE_REPO" rev-list --count "refs/remotes/origin/$SITE_BRANCH..refs/heads/$SITE_BRANCH" 2>/dev/null)" &&
    [[ "$ahead" != 0 ]]; then
    echo "  ⚠ The site's $SITE_BRANCH has $ahead commit(s) not on origin/$SITE_BRANCH: publish the site, or the online guide is older than this release."
  fi
}

# What is installed against package-lock.json. `npm ci` writes
# node_modules/.package-lock.json, npm's own record of what it installed:
# comparing the two takes milliseconds and needs no network; `npm ls` takes
# seconds and fails on harmless things (optional platform packages), `npm ci
# --dry-run` still resolves. Optional packages, links and bundled ones are
# skipped, the rest must be at the lockfile's version, with nothing extra. The
# Tauri packages are read from their own folders too: a record can stay behind
# what is there. Prints what is wrong; fails when something is.
installed_modules_problems() {
  node -e '
    const fs = require("node:fs");
    const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
    if (!fs.existsSync("node_modules/.package-lock.json")) {
      console.log("node_modules is missing or is not installed"); process.exit(1);
    }
    const lock = read("package-lock.json").packages || {};
    const have = read("node_modules/.package-lock.json").packages || {};
    const problems = [];
    for (const [key, p] of Object.entries(lock)) {
      if (key === "" || p.link || p.optional || p.inBundle || p.os || p.cpu) continue;
      let version = have[key] && have[key].version;
      if (version && /^node_modules\/@tauri-apps\/[^/]+$/.test(key)) {
        try { version = read(key + "/package.json").version; } catch { version = undefined; }
      }
      if (!version) problems.push("missing: " + key + "@" + p.version);
      else if (version !== p.version) problems.push(key + ": installed " + version + ", lockfile " + p.version);
    }
    for (const key of Object.keys(have)) {
      if (!lock[key] && !have[key].link) problems.push("not in the lockfile: " + key);
    }
    if (problems.length) { console.log(problems.slice(0, 6).join("\n") + (problems.length > 6 ? "\n… and " + (problems.length - 6) + " more" : "")); process.exit(1); }
  '
}

# `tauri build` refuses, minutes in, an @tauri-apps package whose major.minor
# is not its Rust crate's. With node_modules as the lockfile says, that is the
# two lockfiles disagreeing: another commit's work, not `npm ci`'s.
TAURI_PAIRS_FIX="npm ci can't fix this: package-lock.json and src-tauri/Cargo.lock disagree. Align them in a commit, push it, then run this again."
tauri_pairs_problems() {
  [[ -f src-tauri/Cargo.lock ]] || return 0
  node -e '
    const fs = require("node:fs");
    const crates = new Map();
    for (const m of fs.readFileSync("src-tauri/Cargo.lock", "utf8").matchAll(/^name = "(tauri|tauri-plugin-[^"]+)"\r?\nversion = "([^"]+)"/gm)) crates.set(m[1], m[2]);
    const minor = (v) => v.split(".").slice(0, 2).join(".");
    const problems = [];
    for (const [key, p] of Object.entries(JSON.parse(fs.readFileSync("package-lock.json", "utf8")).packages || {})) {
      const name = (key.match(/^node_modules\/@tauri-apps\/(api|plugin-.+)$/) || [])[1];
      const crate = name === "api" ? "tauri" : name && "tauri-" + name;
      const rust = crate && crates.get(crate);
      if (rust && minor(rust) !== minor(p.version)) problems.push("@tauri-apps/" + name + " " + p.version + " (npm), " + crate + " " + rust + " (Rust)");
    }
    if (problems.length) { console.log(problems.join("\n")); process.exit(1); }
  '
}

# release.sh's own stop, before anything is built.
check_installed_modules() {
  local out
  if ! out="$(installed_modules_problems 2>&1)"; then
    echo "✗ node_modules does not match package-lock.json:"
    echo "$out" | sed 's/^/    /'
    echo "  Fix, then run this again:"
    echo "    npm ci"
    echo "  Nothing was built or pushed."
    return 1
  fi
  if ! out="$(tauri_pairs_problems 2>&1)"; then
    echo "✗ The Tauri packages do not go together, and the build would stop on them:"
    echo "$out" | sed 's/^/    /'
    echo "  $TAURI_PAIRS_FIX"
    echo "  Nothing was built or pushed."
    return 1
  fi
  echo "  ✓ node_modules matches package-lock.json, and the Tauri packages go together"
}

# Keeps a copy of the site's changed releases.ts, then puts the committed one
# back. Printed for a person, never run here. A name of its own each time: an
# earlier copy is never written over. No `#` in what these scripts tell to
# run: an interactive zsh doesn't take it for a comment.
site_draft_commands() {
  echo "cp \"$SITE_REPO/src/data/releases.ts\" \"\$HOME/Desktop/releases-$(date +%Y%m%d-%H%M%S).ts\""
  echo "git -C \"$SITE_REPO\" checkout -- src/data/releases.ts"
}

# release.sh's own stop: the site's checkout as its origin has it, with no
# changelog draft of a person's in it. Both stopped a release late, one after
# the other, so both are said at once. The draft release.sh itself left, when
# nobody edited it, is put aside as the preflight does (put_aside_site_draft:
# its copy is kept) and stops nothing. Fetches, and changes no other file.
check_site_checkout() {
  local out draft behind ahead on aside=0
  if ! git -C "$SITE_REPO" rev-parse --git-dir >/dev/null 2>&1; then
    return 0
  fi
  if ! git -C "$SITE_REPO" remote get-url origin >/dev/null 2>&1; then
    echo "  ▸ Skipped the site's checkout: $SITE_REPO has no origin"
    return 0
  fi
  if ! out="$(GIT_TERMINAL_PROMPT=0 git -C "$SITE_REPO" fetch --quiet --no-tags origin \
    "+refs/heads/$SITE_BRANCH:refs/remotes/origin/$SITE_BRANCH" 2>&1)"; then
    echo "✗ Could not fetch the site's $SITE_BRANCH:"
    echo "$out" | sed 's/^/    /'
    echo "  Nothing was built or pushed."
    return 1
  fi
  draft="$(git -C "$SITE_REPO" status --porcelain -- src/data/releases.ts)"
  if [[ -n "$draft" ]]; then
    put_aside_site_draft "$SITE_REPO" src/data/releases.ts || aside=$?
    if [[ "$aside" == 0 ]]; then
      echo "  ▸ Put aside the automatic changelog draft of $DRAFT_VERSION, which nobody had edited: $DRAFT_COPY"
      draft=""
    elif [[ "$aside" == 2 ]]; then
      echo "✗ The automatic changelog draft of $DRAFT_VERSION could not be put aside: git is busy in the site. The draft is still in its place."
      echo "  Wait for the other git command to end, then run this again. If none is running, a stopped one left $SITE_REPO/.git/index.lock behind."
      echo "  Nothing was built or pushed."
      return 1
    fi
  fi
  ahead="$(git -C "$SITE_REPO" rev-list --count "refs/remotes/origin/$SITE_BRANCH..refs/heads/$SITE_BRANCH" 2>/dev/null || echo "?")"
  behind="$(git -C "$SITE_REPO" rev-list --count "refs/heads/$SITE_BRANCH..refs/remotes/origin/$SITE_BRANCH" 2>/dev/null || echo "?")"
  if [[ -z "$draft" && "$behind" == 0 ]]; then
    echo "  ✓ The site's $SITE_BRANCH has everything on origin/$SITE_BRANCH, and no changelog draft is left in it"
    return 0
  fi
  if [[ -n "$draft" ]]; then
    echo "✗ $SITE_REPO/src/data/releases.ts has changes that are not committed, and they are not just the automatic draft: somebody may have edited it."
    echo "  If you still need them, commit them in the site."
  fi
  if [[ "$behind" != 0 && "$ahead" != 0 ]]; then
    echo "✗ The site's $SITE_BRANCH in $SITE_REPO has diverged from origin/$SITE_BRANCH ($ahead ahead, $behind behind). Look at it by hand."
  elif [[ "$behind" != 0 ]]; then
    echo "✗ The site's $SITE_BRANCH in $SITE_REPO is $behind commit(s) behind origin/$SITE_BRANCH."
  fi
  echo "  Run these one at a time, then run this again:"
  if [[ -n "$draft" ]]; then site_draft_commands | sed 's/^/    /'; fi
  if [[ "$behind" != 0 && "$ahead" != 0 ]]; then
    echo "    git -C \"$SITE_REPO\" log --oneline --graph --all -10"
  elif [[ "$behind" != 0 ]]; then
    on="$(git -C "$SITE_REPO" rev-parse --abbrev-ref HEAD)"
    [[ "$on" == "$SITE_BRANCH" ]] || echo "    git -C \"$SITE_REPO\" checkout $SITE_BRANCH"
    echo "    git -C \"$SITE_REPO\" pull --ff-only"
  fi
  echo "  Nothing was built or pushed."
  return 1
}

# macOS has no `timeout`: the alarm outlives the exec and ends the command.
bounded() { # seconds, command…
  perl -e 'alarm shift; exec @ARGV or exit 127' "$@"
}

# The changelog draft release.sh left uncommitted in the site's releases.ts.
# It is the automatic one only when the file is, byte for byte, what the released
# version's own script wrote: that tag's site-changelog.mjs, run again on that
# tag's STATUS.md, on the site's committed file, for the day of the tag or the
# next one (a release across midnight). Anything else (an edited word, a staged
# change, no such tag) is a person's.
# Prints "version checksum" of the automatic draft; fails for anything else.
# A subshell, so its temporary folder goes away on Ctrl-C too.
automatic_site_draft() ( # site, file in it, a version to leave alone (optional)
  site="$1" rel="$2" except="${3:-}" file="$1/$2" tmp=""
  trap '[[ -z "$tmp" ]] || rm -rf -- "${tmp:?}"' EXIT
  trap 'exit 130' INT TERM HUP
  [[ -f "$file" && ! -L "$file" ]] || exit 1
  [[ "$(git -C "$site" status --porcelain -- "$rel")" == " M "* ]] || exit 1
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/ply-site-draft.XXXXXX")" || exit 1
  cp "$file" "$tmp/found.ts" || exit 1
  version="$(sed -nE "s/^[[:space:]]*v: '([0-9]+\.[0-9]+\.[0-9]+)',.*/\1/p" "$tmp/found.ts" | sed -n 1p)"
  [[ -n "$version" && "$version" != "$except" ]] || exit 1
  day="$(git for-each-ref --format='%(taggerdate:short)' "refs/tags/v$version")"
  [[ -n "$day" ]] || exit 1
  written="$(sed -nE "s/^[[:space:]]*v: '[^']*', date: '([0-9]{4}-[0-9]{2}-[0-9]{2})',.*/\1/p" "$tmp/found.ts" | sed -n 1p)"
  node -e 'const [day, written] = process.argv.slice(1);
    const next = new Date(day + "T12:00:00Z"); next.setUTCDate(next.getUTCDate() + 1);
    process.exit(written === day || written === next.toISOString().slice(0, 10) ? 0 : 1)' "$day" "$written" || exit 1
  git show "v$version:scripts/site-changelog.mjs" >"$tmp/site-changelog.mjs" 2>/dev/null &&
    git show "v$version:docs/STATUS.md" >"$tmp/STATUS.md" 2>/dev/null &&
    git -C "$site" show "HEAD:$rel" >"$tmp/draft.ts" 2>/dev/null &&
    node "$tmp/site-changelog.mjs" --status "$tmp/STATUS.md" --releases "$tmp/draft.ts" \
      --version "$version" --date "$written" >/dev/null 2>&1 &&
    cmp -s "$tmp/draft.ts" "$tmp/found.ts" || exit 1
  echo "$version $(shasum -a 256 <"$tmp/found.ts" | cut -d' ' -f1)"
)

# Moves the file out and compares it there, so what somebody saves meanwhile is
# never overwritten: it goes back, or both files stay. Prints the copy's path.
# Ctrl-C waits for these few steps. Exit 0: moved; 1: not that draft; 2: git is busy.
move_site_draft() ( # site, file in it, version, checksum
  trap '' INT TERM HUP
  file="$1/$2"
  cd "$1" || exit 1
  [[ ! -e "$(git rev-parse --git-path index.lock)" ]] || exit 2
  copy="$(mktemp "$HOME/.plyloft-changelog-draft-$3-$(date +%Y%m%d-%H%M%S).XXXXXX")" || exit 1
  if ! mv -f "$file" "$copy"; then
    [[ ! -e "$file" ]] || rm -f -- "$copy"
    exit 1
  fi
  why=1
  if [[ "$(shasum -a 256 <"$copy" | cut -d' ' -f1)" == "$4" ]]; then
    # checkout-index, unlike checkout, never writes over a file that is there.
    if git checkout-index -q -- "$2" 2>/dev/null && [[ -z "$(git status --porcelain -- "$2")" ]]; then
      echo "$copy"
      exit 0
    fi
    why=2
  fi
  if [[ ! -e "$file" ]]; then mv -n "$copy" "$file"; else why=1; fi
  exit "$why"
)

# Puts the automatic draft aside. Sets DRAFT_VERSION and DRAFT_COPY.
# Returns 0: put aside; 1: a person's, left as it is; 2: git is busy, left as it is.
# Arguments: the site repository, the file in it, a version to leave alone (optional).
put_aside_site_draft() {
  local found code=0
  DRAFT_VERSION=""
  DRAFT_COPY=""
  found="$(automatic_site_draft "$@")" || return 1
  DRAFT_VERSION="${found% *}"
  DRAFT_COPY="$(move_site_draft "$1" "$2" "$DRAFT_VERSION" "${found#* }")" || code=$?
  return "$code"
}

# STATUS.md (on stdin) → "line version" for each version entry whose State
# still says it is not released.
status_not_released() {
  awk '/^## / { version = "" }
    /^## v[0-9]+\.[0-9]+\.[0-9]+/ { version = substr($2, 2) }
    version != "" && /^\*\*State\.\*\*.*[Nn]ot released/ { print NR, version; version = "" }'
}
