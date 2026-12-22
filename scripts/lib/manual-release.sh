# Shared by the guided preflight and the owner's Mac command.
check_release_origin() {
  local url direction
  for direction in fetch push; do
    if [[ "$direction" == push ]]; then
      url="$(git remote get-url --push --all origin)" || return 1
    else
      url="$(git remote get-url --all origin)" || return 1
    fi
    case "$(printf '%s' "$url" | tr '[:upper:]' '[:lower:]')" in
      https://github.com/plyloft/plyloft|https://github.com/plyloft/plyloft.git|git@github.com:plyloft/plyloft.git|ssh://git@github.com/plyloft/plyloft.git) ;;
      *) return 1 ;;
    esac
  done
}

check_release_versions() {
  git show HEAD:src/components/CodexSession.tsx |
    awk -F'"' -v version="$VERSION" '/clientInfo:.*version:/ { count++; if ($(NF-1) != version) exit 1 } END { if (count != 1) exit 1 }' || return 1
  git show HEAD:package-lock.json |
    jq -e --arg v "$VERSION" '.version == $v and .packages[""].version == $v' >/dev/null || return 1
  git show HEAD:src-tauri/Cargo.lock | awk -v version="$VERSION" '
    /^\[\[package\]\]/ { app=0 }
    /^name = "atelier"$/ { app=1 }
    app && /^version = / { if ($3 == "\"" version "\"") found++; app=0 }
    END { exit (found != 1) }'
}

# Recheck dynamic facts at the boundaries of a potentially long build.
check_release_source() {
  local dirty remote
  check_release_origin && [[ "$(git symbolic-ref --short HEAD)" == main ]] &&
    [[ "$(git rev-parse HEAD)" == "$SOURCE_COMMIT" ]] &&
    dirty="$(git status --porcelain)" && [[ -z "$dirty" ]] &&
    remote="$(git ls-remote --exit-code origin refs/heads/main)" &&
    [[ "$remote" == "$SOURCE_COMMIT"$'\t'refs/heads/main ]] || {
      echo "✗ The checkout or origin/main changed. Stop and review the release commit."
      return 1
    }
}

# Always generate a local guide from the exact source to hand to the site owner.
prepare_release_guide() (
  set -e
  local tmp
  tmp="$(mktemp -d "$HOME/.plyloft-guide.XXXXXX")" || exit 1
  trap 'rm -rf -- "$tmp"' EXIT
  git show "$SOURCE_COMMIT:docs/onboarding/USER_GUIDE.md" >"$tmp/source.md" || exit 1
  node scripts/site-guide.mjs --write --guide "$tmp/source.md" --out "$tmp/guide.md" || exit 1
  node scripts/site-guide.mjs --check --guide "$tmp/source.md" --out "$tmp/guide.md" || exit 1
  local guide="$HOME/.plyloft-guide-$VERSION-$SOURCE_COMMIT.md"
  if [[ -e "$guide" ]]; then
    cmp -s "$tmp/guide.md" "$guide" || exit 1
  else
    mv "$tmp/guide.md" "$guide" || exit 1
  fi
  echo "  ✓ Verified guide saved at $guide"
)

confirm_mac_release() {
  local answer
  RELEASE_NOTES="$(cat "$NOTES_FILE")"
  if ! grep -q '[^[:space:]]' <<<"$RELEASE_NOTES"; then
    echo "✗ Empty release notes. Edit $NOTES_FILE."
    exit 1
  fi
  echo "── $TAG · $SOURCE_COMMIT · Apple Silicon"
  echo "  Public Mac download and source tag. Both updaters stay on 1.181.0."
  echo "  No Windows build or site publication."
  echo "── Release notes"
  printf '%s\n' "$RELEASE_NOTES" | sed 's/^/  /'
  printf 'Type %s to proceed, or press Return to cancel: ' "$TAG"
  if ! read -r answer || [[ "$answer" != "$TAG" ]]; then
    echo "Cancelled before signing or publishing."
    exit 1
  fi
  check_release_source
}

# A local receipt detects stale or mixed build outputs before an upload retry.
release_receipt() {
  printf '%s\n' "$TAG" "$SOURCE_COMMIT" "$TARGET" "mac-only"
  shasum -a 256 "$DMG" "$TARBALL" "$SIG"
}

check_release_receipt() {
  if [[ ! -f "$RECEIPT" ]] || ! release_receipt | cmp -s - "$RECEIPT"; then
    echo "✗ Missing or changed artifacts for this commit. Run ./scripts/release.sh --mac-only."
    exit 1
  fi
}

verify_public_assets() (
  local tmp file url
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/ply-download.XXXXXX")" || exit 1
  trap 'rm -rf -- "$tmp"' EXIT
  for file in "$DMG" "$TARBALL" "$LATEST_JSON"; do
    url="https://github.com/$RELEASES_REPO/releases/download/$TAG/${file##*/}"
    curl -q --proto '=https' --fail --silent --show-error --location --retry 2 \
      --connect-timeout 15 --max-time 240 --output "$tmp/download" "$url" &&
      cmp -s "$tmp/download" "$file" || {
        echo "✗ Public download missing or different at $url"
        exit 1
      }
    echo "  ✓ Verified public download of ${file##*/}"
  done
)
