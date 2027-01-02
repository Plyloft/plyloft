# Atelier

Workspace shell for macOS and Windows (Plyloft; ids and paths are still `com.mbadv.ply`/`ply`): Tauri 2, React 19, Vite and TypeScript.
Each project workspace has files, a CodeMirror editor, terminal tiles, Kanban,
agent configurations and prompts. Source lives in `src/` and `src-tauri/`.

## Hard rules

1. **Agents use the user's own subscription through the official CLIs in a PTY.**
   Claude Pro or Max through `claude`, or ChatGPT through `codex`. Ply never uses
   the Anthropic SDK or an API key of its own. Rust `portable-pty` spawns the CLI,
   which inherits authentication from its own login (`~/.claude/`, `~/.codex/`);
   do not replace it with JS node-pty. A second Claude subscription is Claude's
   own login in its own folder (`CLAUDE_CONFIG_DIR`, `ai_accounts.rs`); Plyloft
   never reads the login, only whether one exists.
2. **Inject the cached PATH into every PTY spawn.** GUI apps do not read shell
   startup files. Use `shell_env::init()` and the `pty.rs::spawn` pattern.
   Plyloft's own Setup and Repair install, update and removal steps get the
   system folders appended after their PATH, and its own `gh` children built by
   `github_account::apply_to_gh` or `project_setup::Tools::gh`, and Setup's
   terminal `gh` steps (`setup_run`: the sign-in, adding an account, `gh auth
   setup-git`, the refresh and the clone), the probed working git's folder: on
   Windows appended, through `apply_to_gh` only, when their PATH lacks it, and
   on a Mac whose probe found no Command Line Tools, through any of the three,
   in front when `/usr/bin` would come first; tiles and agents get the cached
   PATH as it is, with none of these additions.
3. **Persist JSON atomically:** tempfile plus rename, never an in-place write.
   This covers workspace/settings/board/agent/prompt/template/snapshot state.
4. **Kill children on app exit.** `ExitRequested` kills AgentRegistry then
   PtyRegistry; new long-running children need equivalent cleanup. The
   automatic Codex update and Repair spawn only through their allowlisted
   runners and are killed at exit.
5. **Window close hides; it does not quit.** Preserve hide + prevent_close,
   `RunEvent::Reopen` re-show on dock click, and Cmd-Q as the actual quit path.
6. **Keep `dragDropEnabled: false` on the main window.** Enabling it breaks
   internal HTML5 drag/drop on macOS. Finder drops use the HTML5 drop handler
   and `fs_save_dropped_file`; see the [runtime invariants](docs/agent-collab/PROJECT_RUNTIME_INVARIANTS.md).
   `onDragDropEvent` (`@tauri-apps/api/webview`) is not an option: with the flag
   off, Tauri 2.11 never installs its handler. Do not re-enable the window flag.

## Read for the affected task

- Current shipped state, deferred work, known issues or a resumed feature:
  relevant sections of [STATUS](docs/STATUS.md).
- Structural changes, IPC or persistence layout: [ARCHITECTURE](docs/ARCHITECTURE.md).
- React/zustand or persisted struct fields: [PATTERNS](docs/PATTERNS.md) before editing.
- PTYs, runs, Kanban or swarms: [runtime invariants](docs/agent-collab/PROJECT_RUNTIME_INVARIANTS.md).
- Codex tiles: [tile design](docs/codex-tiles/DESIGN.md).
- Sign-in, plans, gates, seats or billing: [LAUNCH_API](docs/plans/LAUNCH_API.md)
  (the app ↔ `plyloft-server` contract), [ADR 0008](docs/adr/0008-plyloft-account-and-licence-server.md)
  and [ADR 0010](docs/adr/0010-free-for-one-person-open-source.md) (Free and Team, open source).
- Feature acceptance: [PPVP](docs/PPVP.md), including applicable schema and UI tiers.
- Installation/release: [UPDATING](docs/UPDATING.md), [RELEASING](docs/RELEASING.md),
  and [installer recovery](docs/ux-revamp/P3_0_INSTALLER_RECOVERY.md).
- Non-trivial choices affecting the eventual downloadable product: apply the
  five-point review in [SAAS_READINESS](docs/SAAS_READINESS.md). It is not a build plan.

Persisted app state is in `~/Library/Application Support/com.mbadv.ply/`;
`migrate.rs` handles the pre-rebrand directory. Read the persistence map before
touching live state; an implementation request does not authorize resetting it.

## UI and lifecycle invariants

- Render per-workspace hosts for **all warmed workspaces**. Hide inactive ones
  with `visibility: hidden; pointer-events: none`; do not unmount terminals or
  editors on workspace/tab switches. Unmounting disposes xterm and kills PTYs.
- The Wall mounts no terminal of its own. It shows the ones `TileGrid` already
  holds, one host per warmed workspace, and places them with CSS: a tile never
  changes React parent and is keyed by its tile id alone, never by a Wall
  item's id or `viewKey`. Only a chat open in front sets its terminal's size;
  every other terminal keeps its last one, parked out of the window. A small
  tile shows text, never a small terminal.
- Keep the editor container div mounted unconditionally; overlay the empty state.
  Its one-time EditorView effect cannot attach to a conditionally absent ref.
- Tiles name their own PTY id before the spawn (`pty_tile_id`); keep listening
  before spawning.
- Keep `workspaceId` keyed through editor, terminal, agent and Kanban stores.
  Prompts and user templates are intentionally global.
- `codex` is the CLI TUI in a PTY; `codex-chat` uses `codex app-server` through
  CodexSession/codex_app. Never convert one lifecycle into the other.
- Compare (Terminals' relay bar: `compare.rs`, `CompareBar`, `CompareComposer`,
  `compareActions`)
  writes into a Claude or Codex tile only on the member's press, only the
  text `compare_prepare_paste` returned — from the answer as read, or as the
  member edited or selected it in the composer — and never while a guard is
  unknown: not into a question, a menu, a turn in progress or a box holding
  the member's typing. A selection is read from the source tile once, at the
  press that opens the composer, and what goes is what the composer showed.
  Plyloft answers no screen of an AI. The answers it reads from the CLIs' own
  conversation files, the member's edits and selections stay in memory: never
  logged, never persisted. With two pairs, the shortcut and every write act on the
  pair the member is in, and *Include my question* adds only the member's
  own words from the same in-memory read, never logged or persisted. (Owner,
  2027-01-01, 1.193.0:) On the Wall (*Ask another AI*, `wallAsk.ts`), Compare
  may also open a new chat on the person's press and write there, as its first
  message, only the text `compare_prepare_paste` returned, once that chat's box
  is proven empty and ready. Trust, sign-in and any question stay the person's.
  The text waits in memory only.
- The orchestrator (owner, 2027-01-01, 1.193.0). The orchestrator (one per
  project, off by default) may read, only when the person asks it something,
  the last finished answer of the chats of its own project, on the AIs and
  accounts its consent names. A chat whose conversation Plyloft doesn't know is
  left out, its name and state too. Plyloft hands them over through two tools
  of its own, apart from Connect's, as untrusted data, never logs or saves
  them; they remain in the orchestrator's own conversation. Once it is turned
  off, Plyloft only shows that conversation in History and refuses to resume
  it; what the person opens inside Claude Code is theirs. It may propose one
  message for another chat. Plyloft types it only on the person's press,
  exactly as the person saw or edited it, under Compare's guards, and only
  while that chat is in the conversation the message was written for. Plyloft
  opens it with no file, command or web tool, and answers no question of a CLI
  for it. It may also propose one team at a time: a goal and up to five tasks,
  each with the AI and account that would do it. Plyloft only fills the New
  team page with them, as untrusted text the person reads and edits; the team
  starts only on the person's press of *Start team*, with Connect's own
  consent, and the orchestrator never chooses its place, limits, checks,
  planner or reviewer.
- The search in past chats (⌘⇧H; `conversation_search`, `ConversationHits`;
  owner, 2026-12-26) reads the CLIs' own conversation files at search time,
  read only, and copies nothing: no index, no cache file, no log line with the
  words typed or found. Only what the person or the AI wrote is searched, only
  in Plyloft's projects, excerpts are masked (`maskSecrets`), and the results
  are dropped when the search closes. Everything stays on the computer.
- The one exception to "Plyloft answers no screen of an AI" (owner,
  2026-12-25, 1.187.0, `inbox_questions`; on for everyone from 1.193.0, owner,
  2027-01-01, turned off in Settings › AI): it may hand Claude the answer the
  person chose to Claude's own multiple-choice question
  (`AskUserQuestion`), through Claude Code's documented hook, to the exact
  session and question that asked. Never a key pressed or the screen read for
  it, never a default, suggested or completed answer; permissions, plans,
  folder trust and sign-ins stay in the chat; in doubt, and as soon as the
  person looks at that chat, the question goes back to it. With the Wall on,
  its tile takes the answer too, only for one question with one choice, with
  no words of the person's own, and only while the question and every option
  fit there (`wallQuestion.ts`). Seeing a tile isn't looking at the
  chat: the chat open large is (`lookedAt.ts`).
- Connect in Terminals keeps its graph and messages in memory, scoped to a
  workspace; links, tasks, proposals and the record of a run are saved on this
  computer. Keep Compare manual. Connect types into a chat only Plyloft's own
  fixed messages, plus the goal the person wrote, only at a prompt proven
  empty, and only on the person's press or inside a run they started. No text
  of an agent is ever typed. Connect answers no question of a CLI: permissions,
  folder trust, sign-ins, plans and usage limits stay the person's. Reviews
  cannot grant tool permissions. See the [runtime
  invariants](docs/agent-collab/PROJECT_RUNTIME_INVARIANTS.md).
- A run (owner, 2026-12-29, 1.191.0) is one consent of the person with limits
  they see: goal, kinds and number of chats, folders, extra chats, wakes, hours
  and fix rounds. Within it Plyloft may open and link chats, wake them, run the
  project's allowed checks and pass a review's findings back. It never adds a
  permission flag to a chat, raises its own limits, merges, pushes, opens a
  pull request or publishes. It pauses at Stop, at any limit and at quit, and
  goes on only with the person's press.
- *Create and start* (owner, 2026-12-29) starts the cards the person read and
  ticked, in their order, a few at a time, and presses *Finish and check* once
  for each at a clean end of turn. Shipping stays the person's.
- Tauri plugin permissions are opt-in through `src-tauri/capabilities/default.json`.
- Rust changes in `tauri dev` trigger rebuilds and reset running window/pane state.

## Verification and shipping

- Run `./scripts/ppvp.sh` after every feature before declaring it done. It must
  pass; the normal no-dev-server result is 11/11. Preserve additional PPVP tiers.
  In a plan of several cards, the full gate, the builds and the Tier 4 walks
  run once per block of cards (and early for a heavy phase later cards build
  on), each card keeping its focused checks and the ones a hard rule ties to
  it (Max-auth tile and exit/orphan for a PTY change, the migration test for a
  persisted field): [PPVP](docs/PPVP.md), *Plans of several cards*.
- Documentation-only and copy-only edits use focused inspection. Changes to
  executable behavior or configuration receive applicable focused checks;
  calling an edit "small" does not waive a required feature gate.
- After checks pass, rerun only those invalidated by later edits, failures or
  unresolved concerns. Fix failures caused by this task; report unrelated ones
  without silently expanding the repair scope.
- Changes touching PTYs, agents or persisted state retain PPVP. PTY changes also
  require Max-auth tile verification and an exit/orphan check. New persisted
  fields require a backward-compatible schema-migration test. Each new feature
  requires the applicable PPVP Tier 4 walkthrough; document why any UI checks
  are inapplicable rather than claiming unperformed verification.
- Adding, renaming or moving a navigated destination (mode, sidebar entry,
  Library or Settings page, card section) or a `data-ply-tour` anchor updates
  its tutorial step and `since` (or its `NOT_A_TOUR_STEP` reason) and the
  step's `<!-- tour:… -->` marker and copy in `docs/onboarding/USER_GUIDE.md`;
  `tutorialCoverage.test.tsx` and `tutorialEngine.test.ts` enforce it. A
  changed guide needs its site copy before `release.sh` releases ([RELEASING](docs/RELEASING.md)).
  For the manual 1.183.0 Mac download only (owner, 2026-12-22), generate
  and verify that copy locally. Defer the site until before OTA promotion.
- Shipping uses per-card `Ship now` or `Ship batch`. `install-local.sh` is a rare
  recovery/bootstrap tool, only synchronously from an **external interactive
  terminal**. Never run it from a Ply tile, detached job or Ply-owned entry.

```bash
npm run tauri dev
./scripts/ppvp.sh
# Backend tests, from src-tauri/:
cargo test --workspace --lib
```

## Product boundaries

- Tauri is intentional: do not suggest Electron. The layout is Plyloft's own
  and placed with CSS: do not add dockview or another docking or window
  library. The Wall (`behavior.wall`, off by default) may enlarge, move and
  put side by side a project's chats within the UI invariants above.
- Mac releases are signed with Developer ID and notarized by `scripts/release.sh`;
  Windows code signing is not set up yet. Persisting terminal processes across
  launches remains out of scope.
  Claude history is managed by Claude Code; processes cannot be resurrected.
- A Plyloft account is a GitHub sign-in (identity only, no scopes), and the
  licence server `plyloft-server` (Railway, Stripe) signs the plan as a `PLY2`
  entitlement that the app verifies offline. It never carries AI access: Ply
  still never uses an AI API key (Hard rule 1).
  From 1.178.0 (owner, 2026-11-26, [ADR 0010](docs/adr/0010-free-for-one-person-open-source.md))
  the plans are Free and Team: Free is everything one person does, with no
  card limit; Pro is retired (a `pro` entitlement still parses and reads as
  Free). The account is optional for one person and needed only for Team, and
  a Team plan or seat is active on one computer at a time (*Use Team on this
  computer*).
- From 1.178.0 the app's source is public under the MIT licence (copyright
  MB Adv), in a new repository `plyloft/plyloft` with a fresh history. This
  repository stays private as the archive, and `plyloft-server` stays
  private. After launch, development and releases move to the public
  repository.
- No general git push/branch UI. Plyloft writes to GitHub only as listed in
  [GITHUB_WRITES](docs/GITHUB_WRITES.md): the complete list, with the force of
  a rule here. **Read it before touching anything that pushes, opens, edits,
  merges or closes a pull request, writes an issue, tags, or calls `gh`.** Each
  entry is scoped as written; no push is ever forced, `--admin` is never used,
  and no other kind of write is added without the owner's decision recorded
  there. Its entries: Ship as a pull request, Release, Shared config (with Stop
  sharing), GitHub Issues board, Team library, New project, Pull request review
  fix, My library, and Copies, areas and claims.
- No MCP server configuration UI; Claude CLI manages its own MCP configuration.
