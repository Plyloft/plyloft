// Dev only, see open.html. Everything drawn is the app's; only Tauri is played.
import { createRoot } from "react-dom/client";
import "../App.css";
import "../components/shell.css";
import { SettingsOverlay } from "../components/SettingsOverlay";
import { NewWorkspaceShell } from "../components/NewWorkspaceShell";
import type { ShellEnvInfo } from "../ipc";
import { useConnectView } from "../store/connectView";
import { useCopies } from "../store/copiesStore";
import { useKanban } from "../store/kanbanStore";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { requestCloseTile, showTile } from "../store/tileActions";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { openChatBeside } from "../store/wallBeside";
import { openWallCopies } from "../store/wallCopies";
import { useWorkspaces } from "../store/workspaceStore";
import { setTeamAllowed } from "../test/planGates";
import { installTauriStub } from "../test/tauri";

const query = new URLSearchParams(location.search);
document.documentElement.dataset.theme = query.get("theme") ?? "light";
document.documentElement.dataset.platform = query.get("platform") ?? "mac";

const NAMES = ["Sign-in page", "Search in notes", "Broken links", "Help page", "Prices test", "News page", "Welcome email", "Dark mode", "Photos in the notes", "Menu on small screens", "Print a note", "Terminal"];
const SAYS = ["\x1b[1m❯ Let people search inside their notes, not only in the titles\x1b[0m", "", "⏺ I’m adding the search to the list of notes. It looks in the title", "  first, then in the text.", "", "\x1b[2m  ⎿  Read src/notes/list.ts (112 lines)\x1b[0m", "", "✳ Searching… (12s)", ""];

/** `&copies`: Copies in the place of the tiles; `&copies=0`: with none. */
const copies = query.get("copies") === "1" ? ["Dark mode", "Try the new calendar", "Welcome email"].map((name, i) => ({ id: `copy-${i}`, workspaceId: "w", name, branch: `plyloft/copy-${i}`, path: `/c/${i}`, baseBranch: "main", baseSource: "origin", createdAt: Date.now() - (i + 1) * 3_600_000, state: i === 2 ? "trashed" : "active", changed: { count: i ? 0 : 3, files: [], unreadable: false }, terminals: 0, present: true, restorable: i === 2, saved: i ? 0 : 1, unsaved: i ? 0 : 3, open: "claude" })) : [];
const told: string[] = [];
const setup = { schemaVersion: 1, name: "Notes app", board: "local", integrationBranch: "main", versionFiles: [{ path: "package.json", kind: "json" }], installScript: null, verifyPipeline: [{ kind: "script", path: "npm test" }], setupCommand: "npm ci", ...(query.has("missing") && { worktreeSetup: "npm ci" }) };
const project = { schemaVersion: 2, targetBranch: "main", versionFiles: setup.versionFiles, installScript: null, verifyPipeline: setup.verifyPipeline, createdAt: 0, updatedAt: 0 };
const team = { teamRepo: "someone/our-team", teamName: "Our team", ownerLogin: "someone", isOwner: true, login: "someone", membership: "member", members: [{ login: "someone", owner: true }, { login: "ada", owner: false }], membershipReason: null, membershipStale: false, ignoredRepos: [], cloneRoot: "/Users/someone/code", cloneRootIsDefault: true, hasClone: true, workspaces: [{ repo: "someone/notes", name: "Notes app", registered: true, cloned: true, localPath: "/Users/someone/notes", conflict: null }], skills: [], refusedSkills: [], canWriteLibrary: true, writeLibraryReason: null, libraryDivergence: null, libraryInterruption: null, error: null };
/** What Settings reads. */
const settingsReads = {
  settings_get: () => useSettings.getState().settings,
  settings_set: (a: Record<string, unknown>) => a.settings,
  workspace_definition_get: { cache: { definition: setup, branch: "main", author: "Ada", changedAt: null, pending: {} }, effective: setup, defaultBranch: "main", queue: { createDefinition: false, fields: {}, createPullRequest: null, lastError: null }, readOnly: false },
  project_config_get: project,
  project_review_get: { selfCheck: true, reviewChecklist: [] },
  worktree_settings_get: {},
  workspace_definition_branches: { branches: ["main", "staging"], defaultBranch: "main", error: null, hasOrigin: true },
  project_config_detect: { config: project, hasClaudeMd: false, notes: [] },
  areas_get: { shared: true, readOnly: false, defined: [], areas: [], workspaceBranch: "main", check: { errors: [], warnings: [] }, problem: null, held: false, releaseKind: null },
  areas_releases: [],
  deploy_map_get: { repo: "someone/notes", railway: { state: "noCli", project: null, services: [], message: null, readAt: null }, workflows: [] },
  workspace_ship_offers_pr: true,
  dictation_status: { whisperCli: "/opt/homebrew/bin/whisper-cli", models: [] },
  dependency_doctor: { tools: [], teamSkills: null, projectSkills: null, microphone: null, whisperModel: null, dictationShell: null, sharedDefinition: null, probeError: null, allRequiredOk: true, aiReady: true, gitIdentity: null },
  build_cache_status: null,
  team_status: team,
  team_refresh: team,
  team_member_states: { members: [], problems: [] },
  team_create_defaults: { login: "someone", workspaces: [] },
  worktree_list: query.has("copies") ? [{ dirName: "c", worktreePath: "/x", branchName: "plyloft/c" }] : [],
  worktree_kept_list: [],
  /** `&missing=1`: nothing the fields name is found; `&missing=0`: all of it. */
  ...(query.has("missing") && {
    setting_check: ({ kind, value }: Record<string, unknown>) => {
      const word = String(value).split(" ")[0];
      const found = query.get("missing") === "0";
      return { kind, value, windows: false, level: found ? "ok" : "warn", resolved: null, saveAs: value, fix: null, broken: false, findings: found ? [] : [kind === "folder" ? { kind: "diskAbsent", disk: "/Volumes/Team projects" } : { kind: kind === "tileShell" ? "notFoundHere" : "commandNotFound", word }] };
    },
    program_folders_check: () => {
      const all = ["claude", "codex", "git", "gh"];
      const found = query.get("missing") === "0" ? all : ["git"];
      return { entries: [], found: found.map((name) => ({ name })), missing: all.filter((t) => !found.includes(t)), basicsMissing: [], systemFoldersMissing: [], problems: [], saveAs: "/opt/tools/bin", useFolders: null, expanded: null, pathVariableFirst: false, withShell: null, needsConfirmation: false, shellHasThem: false, windows: false };
    },
    worktree_settings_get: { worktreeSetup: "npm ci", approvedSetup: "npm ci" },
    project_try_command_get: { command: "npm run dev", approved: true, shared: false, readOnly: false, hasConfig: true, detection: { kind: "none" } },
  }),
};
const stub = installTauriStub({
  ...settingsReads,
  pty_spawn: (a: Record<string, unknown>) => {
    const line = "─".repeat(Number(a.cols));
    const box = ["", "⏺ The search now looks in the title first.", "", line, "❯ ", line, "  ? for shortcuts\x1b[2A\x1b[3G"];
    const asks = ["⏺ Bash(npm test)", "", line, " Bash command", "", "   npm test", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No, and tell Claude what to do differently (esc)", "", " Esc to cancel · Tab to amend"];
    const data = [...new TextEncoder().encode((query.get("asks") === String(told.length) ? asks : query.has("ai") ? box : SAYS).join("\r\n"))];
    setTimeout(() => stub.emit("pty://data", { id: a.id, data, offset: data.length }), 50);
    told.push(`spawn ${a.cols}x${a.rows}`);
    return a.id;
  },
  pty_resize: (a: Record<string, unknown>) => void told.push(`resize ${a.cols}x${a.rows}`),
  pty_kill: () => void told.push("kill"),
  pty_shell_alone: false,
  /** `&ai`: Claude chats, with something said. */
  wall_chat_read: { conversation: "c", whole: true, earlier: 0, items: [
    { kind: "user", id: "u", text: "Let people search inside their notes", pastedImages: 0, pictures: [], files: [], queued: false },
    { kind: "assistant", id: "s", text: "The search now looks in the **title** first, then in the text. The tests pass.", done: true, isError: false },
  ] },
  wall_chat_since: [],
  wall_chat_mark: null,
  session_skill_drift: [],
  chat_changes: { base: "a", count: 3, files: [], undated: [], before: [], since: 1, whole: true },
  terminal_paused: {},
  copy_list: () => copies,
  drain_status: { draining: false, startedAt: null },
  ship_pending_count: 0,
  ship_pending_cards: null,
  ship_unverified_count: 0,
});
(window as { told?: string[] }).told = told;

const count = Number(query.get("chats") ?? 6);
const ws = { id: "w", name: "Notes app", cwd: "/Users/someone/notes", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null };
useSettings.setState({ settings: { ...DEFAULT_SETTINGS, appearance: { ...DEFAULT_SETTINGS.appearance, theme: (query.get("theme") ?? "light") as "light" | "dark" }, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
useWorkspaces.setState({ workspaces: [ws], activeId: "w" });
useKanban.setState({ byWorkspace: { w: { cards: [{ id: "c", workspaceId: "w", title: "Export to PDF", columnId: "in_progress", createdAt: 1, updatedAt: 1, worktreePath: "/x", builder: { vendor: "claude", startedAt: 5, sessionLost: false, snapshots: [] } }], loaded: true } } } as never);
useUi.setState({ centerMode: { w: "wall" } });
for (const name of NAMES.slice(0, count)) {
  const tile = query.has("ai") ? useTiles.getState().addClaudeTile("w", ws.cwd) : useTiles.getState().addShellTile("w", ws.cwd);
  useTiles.getState().renameTile("w", tile.id, name);
}
useCopies.setState({ byWorkspace: {} });
if (query.has("copies")) openWallCopies("w");
if (query.has("missing")) {
  useSettings.setState((s) => ({ settings: { ...s.settings, shell: { pathOverride: "/opt/tools/bin", tileShell: "nu" }, team: { ...s.settings.team, cloneRoot: "/Volumes/Team projects/code" } } }) as never);
}
/** `&settings=ai`, `&settings=general&row=…`: Settings open on that link. */
if (query.has("team-of")) {
  useSettings.setState((s) => ({ settings: { ...s.settings, team: { ...s.settings.team, teamRepo: team.teamRepo } } }) as never);
  setTeamAllowed(true);
}
if (query.has("settings")) useUi.getState().openSettingsSection(query.get("settings")!, { workspaceId: "w", row: query.get("row") ?? undefined });

createRoot(document.getElementById("root")!).render(
  <>
  <NewWorkspaceShell env={{ claudePath: "/c", codexPath: null } as ShellEnvInfo} warmed={new Set(["w"])} workspaces={[ws]} activeId="w" />
  <SettingsOverlay />
  </>,
);

const chats = () => useTiles.getState().byWorkspace.w!.tiles;
setTimeout(() => {
  if (query.has("ai")) {
    const ago = Date.now() - 24 * 60_000;
    useTiles.setState((all) => ({ byWorkspace: { w: { ...all.byWorkspace.w!, tiles: chats().map((t) => ({ ...t, startedAt: ago - 60_000, submittedAt: ago - 60_000, sessionTurnStartedAt: ago - 60_000, sessionIdleSince: ago })) } } }));
  }
  if (query.has("team")) {
    const slot = (i: number, part: string) => ({ slot: `s${i}`, provider: "Claude", part, role: null, byLead: false, copyId: null, place: "project", state: "on", why: null, pty: chats()[i].ptyId, chat: `c${i}` });
    useConnectView.getState().publish("w", { paused: false, run: { id: "r", state: "on", goal: "Calendar with weeks that start on Sunday", startedAt: 1, after: [], look: [], ready: false, slots: [slot(1, "lead"), slot(2, "worker"), slot(3, "reviewer")] } as never });
  }
  if (query.has("more")) setTimeout(() => document.querySelector<HTMLElement>("[data-chat-more]")?.click(), 400);
  if (query.has("ended")) setTimeout(() => {
    const over = chats()[Number(query.get("ended"))];
    useTiles.getState().markExited(over.id, 0);
    useTiles.setState((all) => ({ byWorkspace: { w: { ...all.byWorkspace.w!, tiles: chats().map((t) => (t.id === over.id ? { ...t, cliSessionId: "0a0a0a0a-0000-4000-8000-000000000001" } : t)) } } }));
  }, 700);
  if (query.has("terminal")) setTimeout(() => document.querySelector<HTMLElement>('.wall-chat-bar [role="tab"][aria-selected="false"]')?.click(), 600);
  if (query.has("open")) showTile("w", chats()[Number(query.get("open"))].id);
  for (let i = 1; i < Number(query.get("beside") ?? 0); i += 1) setTimeout(() => openChatBeside("w", chats()[Number(query.get("open")) + i].id), 150 * i);
  if (query.has("ask")) requestCloseTile(chats()[Number(query.get("open") ?? 0)].id);
}, 500);
