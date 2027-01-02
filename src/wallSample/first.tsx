// Dev only, see first.html. Everything drawn is the app's; only Tauri is played.
import { createRoot } from "react-dom/client";
import "../App.css";
import "../components/shell.css";
import { AddProjectSheetHost } from "../components/AddProjectSheet";
import { NewWorkspaceShell } from "../components/NewWorkspaceShell";
import { SetupOverlay } from "../components/SetupOverlay";
import { KeepVersionsHost } from "../components/wallPage/WallVersions";
import type { DoctorReport, ShellEnvInfo } from "../ipc";
import { useAddProject } from "../store/addProjectStore";
import { useDoctor } from "../store/doctorStore";
import { useKanban } from "../store/kanbanStore";
import { keepVersions } from "../store/keepVersions";
import { useNotifyAsk } from "../store/notifyAsk";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { setupAlone, useSetup } from "../store/setupStore";
import { showTile } from "../store/tileActions";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { useWallBox } from "../store/wallBox";
import { useWorkspaces } from "../store/workspaceStore";
import { installTauriStub } from "../test/tauri";

const query = new URLSearchParams(location.search);
const at = query.get("at") ?? "first";
const theme = (query.get("theme") ?? "light") as "light" | "dark";
document.documentElement.dataset.theme = theme;
document.documentElement.dataset.platform = query.get("platform") ?? "mac";

const TRUST = [" \x1b[1mAccessing workspace:\x1b[0m", "", " /Users/someone/notes", "", " Quick safety check: Is this a project you created or one you trust?", "", " \x1b[34m❯ 1. Yes, I trust this folder\x1b[0m", "   2. No, exit", "", " \x1b[2mEnter to confirm · Esc to cancel\x1b[0m"];
const tool = (id: string, name: string, found: boolean) => ({ id, name, found, versionOk: found, version: found ? "2.50.0" : null, auth: { signedIn: found } });
const noGit = at === "git";
const report = {
  gitWorks: !noGit, gitIdentity: { name: at === "keep" ? "Ada" : null, email: at === "keep" ? "ada@example.com" : null }, aiReady: true, allRequiredOk: !noGit,
  tools: [tool("git", "Git", !noGit), tool("claude", "Claude Code", true), tool("codex", "Codex", false), tool("gh", "GitHub CLI", false)],
} as unknown as DoctorReport;
const look = { path: "/Users/someone/notes", name: "notes", outcome: "not-a-repo", branches: [], largeFiles: [], secrets: [{ path: ".env", bytes: 210 }], ignoreLines: [], unnameable: [], toSave: { files: 24, bytes: 180_000, complete: true, huge: false, topLevel: [] } };
const stub = installTauriStub({
  pty_spawn: (a: Record<string, unknown>) => {
    const data = [...new TextEncoder().encode(TRUST.join("\r\n"))];
    setTimeout(() => stub.emit("pty://data", { id: a.id, data, offset: data.length }), 50);
    return a.id;
  },
  pty_shell_alone: false,
  terminal_paused: {},
  copy_list: () => [],
  drain_status: { draining: false, startedAt: null },
  ship_pending_count: 0,
  ship_pending_cards: null,
  ship_unverified_count: 0,
  folder_versions: () => (at === "finish" ? "kept" : "none"),
  folder_open_new_look: ({ name }: Record<string, unknown>) => `~/Projects/${String(name).toLowerCase().replace(/ /g, "-")}`,
  folder_versions_look: () => look,
  project_ignore_plan: () => ["node_modules/", ".env"],
  project_config_list: () => (at === "finish" ? [["w", {}]] : []),
  doctor_check: () => report,
  doctor_report: () => report,
  terminal_sessions_history_all: { sessions: [], skipped: 0, more: false },
  activity_feed: { rows: [], more: false },
  wall_box_load: () => null,
});

const empty = at === "first" || at === "empty" || at === "git" || at === "github";
const ws = { id: "w", name: "notes", cwd: "/Users/someone/notes", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null };
const list = empty ? [] : [ws];
const env = { claudePath: "/c", codexPath: null } as ShellEnvInfo;
useSettings.setState({ settings: { ...DEFAULT_SETTINGS, appearance: { ...DEFAULT_SETTINGS.appearance, theme }, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
useWorkspaces.setState({ workspaces: list, activeId: empty ? null : "w", loaded: true } as never);
useDoctor.setState({ env, report } as never);
useKanban.setState({ byWorkspace: { w: { cards: [], loaded: true } } } as never);
useUi.setState({ centerMode: { w: "wall" } });

function Setup() {
  return useSetup((s) => s.open) && <SetupOverlay />;
}

createRoot(document.getElementById("root")!).render(
  <>
    <NewWorkspaceShell env={env} warmed={new Set(list.map((w) => w.id))} workspaces={list} activeId={empty ? null : "w"} />
    <AddProjectSheetHost />
    <KeepVersionsHost />
    <Setup />
  </>,
);

const press = (words: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === words)?.click();
setTimeout(() => {
  if (at === "empty") press("Start an empty one");
  if (at === "add") useAddProject.getState().openAddProject();
  if (at === "keep") void keepVersions("w", "copy").catch(() => {});
  if (at === "git") void setupAlone("git");
  if (at === "github") void setupAlone("github");
  if (at === "notify") useNotifyAsk.setState({ due: true });
  if (at === "trust") {
    const tile = useTiles.getState().addClaudeTile("w", ws.cwd);
    if (!tile) return;
    useWallBox.setState((s) => ({ byWorkspace: { ...s.byWorkspace, w: { ...s.byWorkspace.w, unsent: [{ id: "u", tileId: tile.id, who: "Claude", text: "Put the search back", files: [], why: "trust", back: false }] } } }));
    showTile("w", tile.id);
  }
}, 400);
