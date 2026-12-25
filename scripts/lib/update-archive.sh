# The Mac update (Plyloft.app.tar.gz + .sig), sourced by release.sh. Tests:
# scripts/test-release.sh.
#
# Tauri packs and signs the update while it builds, before Apple has seen the
# app. So release.sh makes both again once the app carries its notarisation
# ticket: a Mac that updates needn't ask Apple online whether it may open it.

# Attaches Apple's ticket to a file. Apple can hand it out a little after it
# accepted the build: asked for again for up to 5 minutes, before a release
# that took a build and a notarisation is given up.
staple_ticket() { # what it is, its path
  local pause="${PLY_RELEASE_TICKET_PAUSE_SECONDS:-20}" most="${PLY_RELEASE_TICKET_WAIT_SECONDS:-300}"
  local until=$(( SECONDS + most )) try out
  for (( try = 1; try <= 16; try++ )); do
    if out="$(xcrun stapler staple "$2" 2>&1)"; then
      echo "  ✓ The ticket is attached to $1"
      return 0
    fi
    (( try < 16 && SECONDS + pause <= until )) || break
    if (( try == 1 )); then
      echo "  ▸ Waiting for Apple's ticket for $1: it can come a little after the approval. Asking again every ${pause}s, for up to $(( most / 60 )) minutes…"
      echo "    What stapler said:"
      sed 's/^/    /' <<<"$out"
    fi
    sleep "$pause"
  done
  echo "✗ Stopped: $1 could not be given its notarisation ticket: $2"
  sed 's/^/    /' <<<"$out"
  echo "  Nothing was published. Apple's servers can be slow with it: run the release again."
  return 1
}

# The update beside its own signature, as the installed apps will check it.
update_signature_matches() { # archive, signature
  node "$ROOT/scripts/lib/updater-signature.mjs" "$ROOT/src-tauri/tauri.conf.json" "$2" "$1" "${TARBALL##*/}" "$VERSION"
}

# Packs $APP, with its ticket, and signs it with the updater key. Both files
# are made and checked aside, then take the place of the build's own: whatever
# fails, nothing half made is left where a release is published from.
repack_update() { # updater key, its password
  local aside packed out
  aside="$(mktemp -d "$BUNDLE_DIR/macos/.update.XXXXXX")" || return 1
  packed="$aside/${TARBALL##*/}"
  # The updater unpacks a plain archive: no Mac metadata as extra files.
  if ! COPYFILE_DISABLE=1 tar --no-xattrs -czf "$packed" -C "${APP%/*}" "${APP##*/}"; then
    out="the archive could not be written"
  elif ! out="$(TAURI_SIGNING_PRIVATE_KEY="$1" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$2" \
    npm run tauri signer sign -- --app-version "$VERSION" "$packed" 2>&1)"; then
    out="the updater key didn't sign it: $out"
  elif ! out="$(update_signature_matches "$packed" "$packed.sig" 2>&1)"; then
    out="its signature isn't one the installed apps accept: $out"
  elif mv -f "$packed" "$TARBALL" && mv -f "$packed.sig" "$SIG"; then
    rm -rf -- "${aside:?}"
    return 0
  else
    out="it could not take the place of the build's own"
  fi
  rm -rf -- "${aside:?}"
  echo "✗ The update could not be packed again with its notarisation ticket:"
  sed 's/^/    /' <<<"$out"
  return 1
}
