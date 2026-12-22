# Codex conversations in shared folders

Status: locally validated, pending owner acceptance · 2026-12-21 · Plyloft · fix/codex-reopen from v1.182.0 (7457bab)

## Scope

Direct, one owner. Reproduce two Claude sessions and multiple Codex terminals
in one workspace. Identify the conversation a fresh Codex terminal resumes
without relying on unique names, order or recent activity. Preserve header names
and reopen each verified conversation once. Offer a choice when the match is
uncertain. Never grant a Connect link, send input or alter CLI credentials
during recovery. Keep existing Claude account and manual Resume checks.

## Implementation

- On macOS, check the direct native Codex process for one writable rollout
  in the expected sessions directory. Verify the file identity, CLI metadata,
  project folder and conversation ID. Reject a competing live claim.
- Restore saved pencil names by conversation ID. An old unidentified row
  cannot suppress the verified thread's own name.
- Use the existing quit marker for used, unmatched Codex terminals. Reopen
  known conversations first. Let the member pick the rest individually with
  no default selection. No new fields, migration or automatic terminal input.

## Validation

- Local code fingerprint via `git diff --binary HEAD -- src src-tauri`
  (including the new writer module marked intent-to-add), SHA-256
  `46355ddf8dc73f9c117a9440ebeac6794504b45226bc5be8cf304a2718eb71bc`.
- Reproduced dropped quit rows and a masked Codex title in regression tests.
  All 60 session tests passed after the fixes. UI suite passed in 393 files
  with 4,786 passes and one intentional failure in the test harness.
- Technical walk on macOS, synthetic data only. Selected an existing Codex
  conversation inside a fresh terminal beside another Codex. Its original
  ID and title returned before a new turn. Reopen restored all four IDs
  with both Claude accounts intact. A third Codex retired its link on
  selection and stayed outside Connect. Both exits had zero orphans.
- After narrowing name suppression to the identified Codex thread, rebuilt
  the signed test app. Reopened five unique conversations, then verified
  a quit with four known IDs and one unconfirmed picker. The next launch
  opened four and left Resume disabled until selection. Cancel kept the
  choice available. Selecting the fifth restored exactly the expected set.
  Both exits again had zero orphans.
- Rechecked the final backend with cargo check across the workspace and
  all targets, 163 focused tests and a separate real three-sidecar Connect
  exchange and disconnect test. No credential, provider or schema changes.
- PPVP in the verification copy passed 11/11 including production build
  and browser smoke. The optional dev-server probe was skipped (no server).
  The full run started before the final Rust-only refinement to name
  suppression, lookup of live claims and test isolation. The all-target check,
  focused tests and second native walk above cover that final revision.
  The UI source was identical throughout. Both technical walks used the
  project tester directly, without a separate reviewer.

## Limits

This first block covered initial identification on native macOS Codex terminals.
See [Connect continuity](CONNECT_CONTINUITY.md) for subsequent switches. Other launchers
keep the existing conservative identification path. An earlier quit that
saved no marker cannot be reconstructed by title. The manual path remains
**New → Resume…**. Windows VM validation and publication are separate.
