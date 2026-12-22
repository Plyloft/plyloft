# Connect after 1.182.0

Direct work in the public app checkout, including the local Reopen fix. No
version bump, website work, push or release. Remote is a separate worktree.
Use only synthetic conversations in the test app. The owner handles CLI choices.

1. In a running Codex terminal, retire the old Connect participant on a
   confirmed picker selection or a return to the start screen after a turn.
   Detach the title, any pending rename and restart target. Reject stale replies.
   Only verified, distinct writer evidence can identify a replacement after a
   known session. Keep the prior conversation available in history.
2. Check compatibility against the current Remote desktop experiment separately
   from the older PTY experiment. A title never grants permission to send.
3. Simplify the Connect inspector. White or neutral surfaces, hairlines,
   underlined navigation, one primary action per decision, text for each
   state, reason next to rejection. Preserve dark mode and keyboard access.
4. Focused store, session, Compare, Connect, account and accessibility checks,
   PPVP and synthetic native checks. Owner-led first use in a separate workspace.
   Track Windows and physical device checks separately.

## Local verification and remaining work

Base 7457bab5. No schema change. The SHA-256 of the code patch
(`git diff --binary HEAD -- src src-tauri`) for this checkpoint is
`ec744494f129771bffa3e809dc6b14357521e67916f5029e40e94f7986859002`.

- Technical walk using the signed macOS tester directly, before the second
  inspector revision. Linked a synthetic Codex and Claude pair. Selecting a
  different conversation through Codex's own picker ended the old row and
  removed that terminal from Connect. The CLI still held **both** rollout
  files open for writing. The temporary generic title resolved to the correct
  saved title without sending another message once the old writer closed.
  There is no guarantee of immediate identification. Do not select by title,
  recency or file descriptor number. Reconnection requires an explicit action.
- On a second consecutive picker selection the previous file remained
  writable for about a minute. The correct saved ID and title were observed
  at 66 seconds, without typing a turn. After the owner chose the current
  worktree for a new conversation, both the previous ID and title were gone
  at the idle prompt. A synthetic turn acquired a distinct ID and title.
  Only that conversation and the Claude peer were marked on quit. The
  earlier initial-picker walk is documented separately in CODEX_REOPEN.md.
- Reopened both conversations on the signed inspector revision. Both IDs,
  provider types and titles matched. No previous link survived. Created a
  manual link, opened its details and checked return focus and cancellation
  of a new draft. Approve remained disabled before the synthetic reviewer
  opinion. The detail included revision, manual attribution and delivery
  instructions. Reject focused the optional reason. Confirming it closed
  the request, showed the exact reason in recent exchanges and returned
  the count to zero. No opinion or decision was sent to a CLI. Both exits
  cleaned up five children each with zero orphans and no lingering webview.
  These were two direct technical walks, not a separate reviewer sign-off.
- The independent desktop experiment's tracked patch and this one apply
  cleanly in either direction at the same base. That lab deliberately disables
  Codex and MCP and restricts Claude to one account. Patch compatibility is
  not evidence of working mobile control. In a separate throwaway copy of
  the older PTY experiment, the registration hunk needed manual integration.
  The combined UI subset passed 71 tests. A journal reopen failed with
  WouldBlock in parallel. The serial rerun passed 201 with one ignored.
  Do not import disposable lab launch settings into the shipping build.
- Link browsing and selected link details are separate. A reviewed request
  opens by ID. A new arrival cannot replace the decision being edited.
  Returning to the queue focuses the original row if still available.
  The record of a decision, its delivery and CLI permissions stay separate.
- Local UI subset passed 323 checks across 12 files. A separate tutorial
  engine check covered all 13 base steps. Browser fixtures exercised the
  actual graph and panel with simulated requests at widths 1366, 900, 390
  and 320 px, plus standalone panels at 380 and 300 px. The narrow browser
  fixture only shows the panel. This is not a mobile app test.
  The long content fixture at 320, 750 and 1250 px showed no horizontal
  overflow in six states and returned focus to the same decision row.
  The full UI run passed 4,791 tests across 393 files with one expected failure.
- The first full run flagged a raw process launch in the new isolated test,
  a timing failure in the shell probe and two invalid CSS dividers. The test
  now uses the platform launcher. Both affected Rust checks, the isolated
  writer test, the divider contract and the UI language checker passed when
  rechecked. No check was disabled or relaxed.
- Final PPVP Tier 1 passed 11/11 with four Rust test threads, including
  the production build and headless browser smoke. The optional health
  check for an existing dev server was skipped. Code in the verification
  copy matched the code patch above. Only this record changed afterwards.

Still open: owner-led first use, native Windows validation, actual mobile
handoff, and how to explain a generic tile name during the writer overlap.
Do not shorten the wait by treating an unverified display name as an ID.

## Canvas direction refinement

Black arrows (light on dark backgrounds) show allowed directions. One
outlined lime trace follows the requester on an outstanding exchange,
alternating for opposing requests. It indicates direction, not delivery.
Idle, paused and draft links have no trace. A static middle arrow also
shows opposing flows with reduced motion. No transport or identity change.

After the PPVP run recorded above, 188 focused Connect and tutorial tests,
the frontend production build, token generation check, design token,
divider and UX checks passed. In a local Chromium demo with synthetic data,
checked the inspector at widths 1366, 900, 390 and 320. Sampled rendered
trace positions on the desktop canvas in both directions, including
opposing requests, and checked dark and reduced-motion modes. Native
WebKit and full PPVP were not repeated for this visual revision.

## Section hierarchy

Separate identity and status on the map. Group connections, sessions,
open exchanges and history into distinct surfaces with shared row dividers.
Keep the new link picker with the connections when browsing existing links.
Separate link rules, notices and destructive actions, and separate a request
from the reviews and the effect of a decision. No change to decision logic.

91 focused Connect tests, frontend build, UX and divider checks passed.
Checked the local synthetic demo at widths 320, 390, 900 and 1366, including
the picker, focus, decision draft and dark theme. Checked long text at 320,
750 and 1250 and measured expanded card detail at 1366 after adjusting line
height. These are browser checks. Native validation and full PPVP still
refer to the earlier milestone.

## Inspector navigation

Use Connect once in the workspace bar. Keep Links and Messages with their
counts at the top of the inspector. Place tool readiness and listening
totals below the current view, leaving pause and setup notices in context.
Updated the guide and added a navigation and status regression test.

190 focused tests passed including tutorial coverage. Frontend build,
UX and divider checks passed. The local browser demo passed at four
widths, plus long text and focus checks at three widths. This revision
has not been validated in native WebKit or through a new full PPVP run.

## Terminal grid

Keep the session name and live state together. Put account, folder and
Connect controls on a second row when present. Mixed exchanges show a short
summary and the oldest wait, with full details in the accessible name and
tooltip. Keep the account menu reachable by keyboard even while all items
are disabled. No changes to account transfer, PTY or persistence logic.

346 focused tests across 19 files passed, including a regression for Escape
with every menu choice disabled. Frontend build, UI language, divider and
release bridge checks passed. Browser checks used the actual grid with
synthetic terminal contents and simulated IPC at 800, 900, 1024, 1366 and
1580 px. Checked hover, cancelling rename, account menu dismissal, expand,
restore and return from Connect. Also checked a stopped session in dark mode
and shared-folder warnings at 800 and 1366 px. Very long names may truncate.
Native WebKit, actual account transfers and full PPVP remain to be checked
on this revision before release.

## Reordering open tiles

In progress in Direct on feature/connect-continuity, based on 7457bab5.
Drag a title to insert a tile at another position. Keep the order local
to the workspace in memory. Apply CSS order so terminal nodes, account
bindings, Connect numbers and Compare pairs stay intact. Preserve Auto
pair grouping and temporary Focus views. Check pointer cancellation,
keyboard navigation, last-tile span, content selection and existing file
drops. Validate in an isolated grid and with shell tiles in the Mac tester.

Local checks confirmed pointer insertion in both directions, cancellation
and stable terminal DOM nodes in Chrome with simulated terminal contents.
The Mac tester opened three shells and quit with no orphaned processes.
The helper refused to drag across a system overlay. The owner then dragged
shell 3 onto shell 1 in WebKit. Order 3, 1, 2 was confirmed with the same
three PIDs and focus on shell 3. Quitting left no children or webviews.
No agent sessions were opened for the drag check.

## New session menu

Direct continuation on the same branch. With multiple Claude profiles,
show a single row for each in a named group. Put the default first with
its shortcut, and mark known signed-out profiles. A choice uses the named
account id for that session, including Main. Leave the global setting,
sign-in flows and active sessions untouched. Keep the one-account path.
When a refresh removes the focused row, focus the menu so Enter cannot
silently start a different account. Preserve the active row on rename.

The updated grid passed the UI suite (393 files, 4,800 tests passed and
one expected failure), the account name contract, the production build,
UX, product name and unused IPC checks, release bridge exclusion and
a browser mount smoke test. The browser fixture covered keyboard access,
short windows, light and dark themes and eight long account names. The
signed Mac tester confirmed the menu, default shortcut and profile choices.
The Windows check remains open.

## Claude weekly usage and native grid follow-up

Direct continuation on feature/connect-continuity, base 7457bab5. Verify the
New menu, drag and exit in the isolated Mac tester, then inspect Claude's
own usage panel in two approved test profiles. Target per-profile weekly
remaining amounts in New. Preserve existing status lines, logins, shortcuts
and account selection. No automatic terminal input, credentials or provider
API requests. Keep only the minimum quota data in memory and make stale,
ambiguous and unavailable cases explicit. Validate with synthetic fixtures
and a real panel when available. No push or release.

### Implementation and evidence

- The member submits the literal `/usage` command. The watcher keeps a
  command offset and waits up to 20 seconds for a complete weekly reading
  on the same running Claude tile and account. It reuses the throttled
  post-parse screen check, so a busy renderer need not go quiet first.
- Only a known signed-in profile can receive a reading. The store holds
  the remaining percentage, observation and reset times in memory, keyed
  by profile. New shows the amount and check time for multiple accounts.
  Missing or ambiguous readings stay blank. A list refresh clears the
  cache. A reading expires at reset or after 15 minutes, whichever is first.
  This is a snapshot. Another device can consume quota in the meantime.
- Claude Code 2.1.353 in the isolated tester exposed two layouts. In a
  wide tile a pace marker sits in the bar. In two columns the heading
  carries the reset date, then the zone, bar and percentage can each
  occupy a separate row. A first filtered inspection omitted the zone
  and bar. The owner screenshot confirmed both amounts were absent.
  Regression fixtures now preserve those rows, including a zero-use
  marker. An unknown time zone, missing reset or partial panel is rejected.
- The corrected watcher returned both expected amounts and renewal times
  on the intact weekly sections from two real profiles. A browser replay
  used the real Terminal, xterm, store and New menu with synthetic PTY
  responses. One case continually redrew the panel and exposed a delay in
  the old debounced read. Both steady and redrawing cases passed after
  moving the read to the existing periodic check.
- While Usage is open, the tile can read Working and the quit guard asks
  for confirmation. This remains a separate status issue. The guard was
  left intact. The tested sessions and sidecars exited with the app.

### Verification checkpoint

The initial weekly build passed all 11 PPVP steps. After the parser and
scan changes, the full repository contract step passed again (393 UI files,
4,802 tests passing and one expected failure), along with TypeScript, the
production build, bridge exclusion, Markdown chunk, mount smoke, UX,
product name and unused IPC checks. The watcher tests passed in five time
zones. No Rust or persistence changes since the full run. Both the dark and
light desktop menu were checked with synthetic accounts. The signed macOS tester passed all four steps of the follow-up
walk with the four-row fix. Both real Claude profiles were open side by side.
The owner's dark-mode screenshot confirmed that New showed each profile's
remaining weekly percentage and observation time, with the default shortcut
still visible. Both panels showed Working until quit confirmation. The tester,
both Claude sessions and both sidecars exited. Windows remains unverified.

### Claude Usage status

Direct follow-up on feature/connect-continuity. Replace the Working timer
with Viewing usage only for a verified weekly panel entered from an idle
Claude prompt. Keep the composer unavailable. Revalidate the live panel
before excluding it from the quit count. Preserve existing prompts for
unknown or interrupted work, background tasks and decisions. Cover Escape,
two tile layouts, stale reads and changes of profile. No PTY protocol,
persistent data or CLI configuration changes.

The header and quit tests reproduced the regression before the change.
The affected PPVP contracts passed again after the fix (393 UI files,
4,804 passing tests and one expected failure), as did TypeScript, the
production build, bridge exclusion, startup smoke, UX, product name and
IPC checks. The full 11-step gate above predates this frontend-only fix.

A browser exercise with the actual terminal component and simulated PTYs
covered two profiles in parallel. An empty prompt and a dim suggestion
both led to Viewing usage. A background shell and a user draft each kept
quit protection. The panel was never writable and Escape restored the
prompt state. A missing live reading, changed account or new input
invalidates the exception. The separate tile-close guard is unchanged.
The first native run still showed Working and asked before quitting.
An isolated diagnostic build identified two differences from the fixture.
The initial Claude hint could be drawn as plain text, and the all-models
heading could carry an “Up to 2x” badge. The exception for a quoted Try
hint is local to the usage watcher. It still requires a ready prompt,
the literal command and the verified panel. Compare, Connect and rename
retain their original input guards. The badge never changes the quota
calculation.

The corrected signed Mac tester passed all four steps in a direct Codex
walk without diagnostic instrumentation. A single Main terminal showed
Your turn before the command and Viewing usage in the header and sidebar
with the badge present, including after opening and closing New. Quitting
from the menu with Usage open needed no confirmation. The tester and both
child processes exited without lingering webviews. Browser checks also
covered both layouts, background work and Escape. Quota fixtures passed
in five time zones. Windows remains unverified.

## Next integrated block

Base 7457bab, feature/connect-continuity. The owner approved sequential
implementation with optional scoped Sol 6.2 assistance. The coordinator
owns integration, review and verification. Local only. No site, publication,
production workspaces, credentials, permission or CLI configuration changes.

1. Check the actual CLI at launch. An explicitly confirmed trial is scoped to
   one exact newer patch, provider and workspace. No automatic decision or
   wake. Unknown versions, prereleases and other families stay manual.
   Proof worker owns cli_fresh, pty, connect/launch and compatibility.
   UI worker owns Connect Panel, Workspace, IPC types, panel CSS and tests.
   Coordinator owns transport, policy, frontend preflight and guidance.
2. Explain conversation changes and safe reconnection. Keep old routes revoked.
3. Preserve grid layout on verified reopen. Evaluate canvas positioning
   separately from permissions. Never revive messages, grants or active links.
4. Check clarity, spacing and interaction across terminal and Connect views.
5. Exercise the integrated result, including 15 simulated sessions. At most
   two authorized lab cycles, up to two Claude and two Codex per cycle.
   Real load requires a separate decision.
6. Record Windows readiness, remaining VM steps and release preparation.
   Leave both updaters unchanged.

### Integrated checks before the CPU indicator

The stable-patch trial, conversation revocation, verified grid restore and
canvas changes are in the local development tree. Follow-up fixes cover
test compatibility, plain-language guidance and zooming in crowded maps.
110 focused frontend tests and all six affected frontend gates passed.
A browser exercise with 15 simulated terminals at 1440, 1024 and 840 px
covered 90 moves, three returns to the grid and centering at 100% via
double click. The terminal elements stayed mounted. This does not qualify
a new CLI build or replace the live account and Windows checks.

## Next release objective · Machine load management

2026-12-21, feature/connect-continuity, base 7457bab. Owner approved
Direct implementation of a read-only computer CPU indicator after Connect
fixes. The coordinator owns desktop, Connect and verification. Use one
aggregate measurement across projects, including a read-only reading for
Connect agents. Keep process names, arguments, credentials, conversation
content and history out of the result. No new permission, persistence,
Remote protocol, scheduling or priority changes. Check idle and busy
loads, invalid data, sleep gaps, hidden UI and concurrent readers, then
run the integrated gate. Native Windows acceptance awaits the VM.

Deferred for separate review:

- Evaluate a shared queue for managed builds and test suites, extending
  Verify's existing in-process queue. Commands launched freely in a terminal
  need explicit participation. Consider both job count and worker count.
- Test cancellation, crashed launchers, surviving child processes and PID
  reuse before releasing a slot. Keep interactive terminals at normal
  priority. Evaluate lower priority only for deferrable background jobs.
- Compare the same workloads before and after, measuring completion time,
  CPU use, interactive latency and timeouts. Include simultaneous Connect
  and Remote activity and verify Windows separately on the VM.

## Local integration check · 21 December 2026

The CPU meter samples aggregate counter differences in the existing watchdog.
The sidebar and the Connect peers tool read the same latest value, or no
value when unavailable. No terminal process is inspected for this feature.
At high load the Mac sampler averaged 99.75% across 12 one-second intervals,
compared with 99.82% for top. Median sampling time was 9 microseconds in
this short measurement. Idle and intermittent loads were simulated. Browser
checks covered narrow sidebars at 200, 240 and 320 px, both themes, zero,
full and missing readings. A direct signed tester walk passed four checks
including workspace changes, sidebar visibility and clean exit.

### Launch and recovery

- On the first native cycle both supported Codex launches reverted to
  manual copy. The process image on macOS could still be the parent just
  after spawning the PTY. This also reproduced using only the version flag.
  Recheck only that transient parent, with at most seven waits totalling
  95 ms. Do not retry an unknown process, another executable or an incorrect
  file stamp. Keep the listener inactive until proof succeeds. Verify the
  workspace and any exact-version trial again before starting the listener.
- Two new Claude conversations with separate accounts retained their titles
  and custom order at quit. The second signed tester build reopened both
  conversations on the expected accounts in that order. Connect was off
  after restart. With Connect enabled, both new Codex 0.179.0 terminals now
  offered setup. The optional Recap prompt was left to the user on both.
  This proved launch and setup availability only. No live exchange, trial
  consent, delegation, wake or profile transfer was exercised in this cycle.
  The two exits cleaned up ten and twelve children with no surviving children
  or lingering webview. Both approved real-session cycles have been used.
- The Recap menu draws a composer beneath its choices. Its controls could
  previously pass the dictation and turn-idle guards. Reconstructed narrow
  and wide layouts now block automatic input and Compare while that footer
  is immediately above the composer. This optional menu is not an approval
  request. This guard postdates the second signed walk.

### Before release

1. With fresh consent, exercise the final guard in the signed Mac tester.
   The member dismisses any provider menus. Confirm the composer is usable
   again and verify a live exchange, then check revocation and exit. A trial
   of a newer Claude patch requires separate confirmation. Keep it manual
   otherwise. Repeat a profile transfer only with the member present.
2. The older Remote experiment at 180b778 still overlaps terminal input
   tracking and PTY registration. Preserve both input observations and
   both lifecycle hooks when integrating. The session registry merged
   textually in the comparison. Verify identity changes, interruption and
   competing replies on the integrated code before any mobile claims.
3. Use the Windows VM for build, launch, manual Connect fallback, grid
   reorder, Reopen, account selection and exit. Compare the CPU reading
   under load and at rest, including resume and unavailable counters.
   Check for lingering children. Leave installer and update channels alone.
4. First use on the installed Mac app and any real 15-agent load test
   remain separate owner decisions. No native Windows or mobile acceptance
   is implied by these checks.

### Automated result · 22 December 2026

The final local PPVP run on macOS passed all 11 checks in one execution.
This included the production frontend build, the browser smoke check and
394 UI files with 4,816 passes and one expected failure. The optional
existing development server check was skipped. The code diff for this run
(`git diff --binary HEAD -- src src-tauri`) has SHA-256
`b6b45b1e4dbaeba99df90b6f0af8e0e42ed07f9dea9331abb4f4841c2ddd4ede`.

The additional Connect run passed 61 checks with the real local sidecar
test enabled. Terminal registry tests passed for legacy quit files,
malformed grid hints, duplicate rows and unchanged identity rules.
The new optional quit marker stores layout ranks for identified rows.
An earlier backend run failed the Verify process-group cancellation
assertion once. That test passed on five isolated reruns and in the final
suite. No remaining fixture process was observed. The cause was not
established. Verify and its tests were left unchanged.
