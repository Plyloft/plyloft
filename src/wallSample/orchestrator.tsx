// Dev only, see orchestrator.html. Everything drawn is the app's; only Tauri is played.
import { createRoot } from "react-dom/client";
import "../App.css";
import "../components/shell.css";
import { NewWorkspaceShell } from "../components/NewWorkspaceShell";
import { OrchestratorChats } from "../components/wallPage/Orchestrator";
import { OrchestratorPast } from "../components/wallPage/OrchestratorPast";
import type { ShellEnvInfo } from "../ipc";
import type { OrchestratorView } from "../lib/orchestrator";
import { registerTileScreen, type TileScreenNow } from "../lib/tileScreen";
import { useClaudeAccounts } from "../store/claudeAccountsStore";
import { useDoctor } from "../store/doctorStore";
import { useKanban } from "../store/kanbanStore";
import { askOrchestrator, showSheet } from "../store/orchestrator";
import { registerQuestionReader } from "../store/questionReaders";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { showTile } from "../store/tileActions";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces } from "../store/workspaceStore";
import type { ProposedTeam } from "../lib/newTeam";
import { installTauriStub } from "../test/tauri";

const query = new URLSearchParams(location.search);
const now = query.get("now") ?? "offer";
const theme = (query.get("theme") ?? "light") as "light" | "dark";
document.documentElement.dataset.theme = theme;
document.documentElement.dataset.platform = query.get("platform") ?? "mac";

const ACCOUNTS = now === "one" ? [{ id: null, name: "Personal", isCurrent: true, signedIn: "yes" }] : [{ id: null, name: "Personal", isCurrent: false, signedIn: "yes" }, { id: "work", name: "Work", isCurrent: true, signedIn: "yes" }];
const off = now === "past" || now === "offer" || now === "sheet" || now === "one" || now === "details";
const reads = [{ provider: "claude" as const, account: "work" }, { provider: "claude" as const, account: "main" }, ...(now === "notRead" ? [] : [{ provider: "codex" as const }])];
const TEAM: ProposedTeam = { id: "t", goal: "A better calendar\nThe week starts on the right day, a month can be printed and public holidays show.", tasks: [
  { text: "Start the week on the right day\nIn the month and in the week view, from the setting.", provider: null, account: null },
  { text: "Print a month\nOne page, with each day’s notes cut to two lines.", provider: "Codex", account: null },
  { text: "Show public holidays\nTheir names under the day’s number, for the chosen country.", provider: "Claude", account: "main" },
] };
let view: OrchestratorView = {
  noThanks: false, leftOut: now === "chats" ? ["pty-3"] : [], consent: off ? null : { account: "work", reads }, conversation: off ? null : "c0", pty: off || now === "off" ? null : "pty-0",
  proposal: now === "message" ? { id: "m", pty: "pty-2", conversation: "c-pty-2", text: "The week now starts on Sunday in the settings (setting: weekStart). Please use that setting in the calendar instead of a fixed Monday." } : null,
  team: now === "team" ? TEAM : null,
};
const ANSWER = "**Sign-in page** waits for you: it asks if people should stay signed in after they close the browser.\n\n**Dark mode** finished. It says the settings page now has a dark mode, and that its tests pass.\n\n**Weekly calendar** finished too. It says every week begins on Monday; Dark mode says the setting now begins on Sunday, so the two don’t agree yet.\n\n**Reminders** is working.";
const user = (id: string, text: string) => ({ kind: "user", id, text, pastedImages: 0, files: [], queued: false });
const items = [
  user("u", "What happened?"), { kind: "tool", id: "t", name: "mcp__plyloft__news", detail: "", outcome: "done" }, { kind: "assistant", id: "a", text: ANSWER, done: true, isError: false },
  ...(now === "team" ? [user("u2", "Make a team for this: the calendar should start the week on the right day, print a month and show holidays. Codex does the printing."), { kind: "tool", id: "t2", name: "mcp__plyloft__propose_team", detail: "", outcome: "done" }, { kind: "assistant", id: "a2", text: "I split it into three tasks that can go on at the same time, and gave the printing to Codex. I can’t see your code, so read the tasks before you start.", done: true, isError: false }] : []),
  ...(now === "message" ? [user("u2", "Tell Weekly calendar about the Sunday setting"), { kind: "tool", id: "t2", name: "mcp__plyloft__propose_message", detail: "", outcome: "done" }, { kind: "assistant", id: "a2", text: "I wrote a message for Weekly calendar. It’s below for you to read and send.", done: true, isError: false }] : []),
];
const asked = now === "limit" ? 20 : now === "near" ? 15 : 6;
const SAYS: Record<string, string> = { "pty-0": "I read your four chats.", "pty-1": "The settings page now has a dark mode. Its tests pass.", "pty-2": "Every week in the calendar now begins on Monday." };
const stub = installTauriStub({
  pty_spawn: (a: Record<string, unknown>) => a.id,
  pty_resize: null,
  pty_shell_alone: false,
  terminal_paused: {},
  copy_list: [],
  drain_status: { draining: false, startedAt: null },
  ship_pending_count: 0,
  ship_pending_cards: null,
  ship_unverified_count: 0,
  wall_read: { cards: [], copies: [] },
  wall_order_load: {},
  release_scopes: [],
  ai_accounts_list: { claude: ACCOUNTS },
  compare_tile_answer: ({ ptyId }: { ptyId: string }) => ({ vendor: "claude", conversation: "known", turn: "done", cut: false, finishedAtMs: Date.now(), answer: SAYS[ptyId] }),
  orchestrator_load: () => view,
  orchestrator_past: { conversation: "c0", whole: true, items, earlier: 0, unclear: false },
  orchestrator_usage: { today: { questions: asked, tokens: 91_400 }, accounts: [{ account: "work", today: { questions: asked, tokens: 91_400 }, week: { questions: 41, tokens: 612_000 } }], limit: 20, more: false },
  orchestrator_leave_out: ({ ptyId, out }: { ptyId: string; out: boolean }) => (view = { ...view, leftOut: out ? [ptyId] : [] }),
  wall_chat_read: ({ ptyId }: { ptyId: string }) => ({ conversation: `c-${ptyId}`, whole: true, items: ptyId === "pty-0" ? items : [], earlier: 0 }),
});
void stub;

const ws = { id: "w", name: "Notes app", cwd: "/Users/someone/notes", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null };
useSettings.setState({ settings: { ...DEFAULT_SETTINGS, appearance: { ...DEFAULT_SETTINGS.appearance, theme }, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
useWorkspaces.setState({ workspaces: [ws], activeId: "w" });
useKanban.setState({ byWorkspace: { w: { cards: [], loaded: true } } } as never);
useUi.setState({ centerMode: { w: "wall" } });
useClaudeAccounts.setState({ rows: ACCOUNTS as never });
const env = { claudePath: "/c", codexPath: "/x" } as ShellEnvInfo;
useDoctor.setState({ env } as never);

const FREE: TileScreenNow = { tail: "", blockTail: "", promptIdle: true, draft: false, working: false, decision: false, overlay: false, readyBox: true, boxDrawn: true, lastOutputAt: 0, lastInputAt: 0, holds: () => null };
const t = useTiles.getState();
const QUESTION = "Should people stay signed in after they close the browser?";
const MIN = 60_000;
const start = Date.now();
type Sample = { ago: number; does: "working" | "asks" | "done" };
/** What each chat's own terminal would have read of it. */
const at = (id: string, { ago, does }: Sample) => useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, w: { ...s.byWorkspace.w, tiles: s.byWorkspace.w.tiles.map((x) => x.id !== id ? x : {
  ...x, status: "running" as const, startedAt: start - 90 * MIN, submittedAt: start - (ago + 4) * MIN, lastOutputAt: start - ago * MIN,
  questionInView: does === "asks",
  readiness: { lastOutputAt: start - ago * MIN, matcherIdle: does !== "working", leftReadyAt: start - (ago + 4) * MIN, ...(does === "working" ? { running: true } : does === "asks" ? { waiting: true } : {}) },
}) } } }));
const add = (name: string, pty: string, account: string | null, sample: Sample, screen: TileScreenNow = FREE) => {
  const tile = account === null ? t.addCodexTile("w", ws.cwd, { label: name, labelSource: "user" }) : t.addClaudeTile("w", ws.cwd, { label: name, labelSource: "user", account });
  // Its terminal names itself as it opens, and reads its own empty screen.
  window.setInterval(() => {
    if (useTiles.getState().getTileByPtyId(pty)?.id !== tile.id) t.setPtyId(tile.id, pty);
    registerTileScreen(tile.id, () => screen);
    if (sample.does === "asks") registerQuestionReader(`tile:${tile.id}`, () => QUESTION);
    at(tile.id, sample);
  }, 50);
  return tile.id;
};
const its = view.pty ? add("Orchestrator", "pty-0", "work", { ago: 1, does: "done" }) : null;
if (its) t.markOrchestrator(its);
if (now !== "one") {
add("Sign-in page", "pty-4", "work", { ago: 6, does: "asks" }, { ...FREE, promptIdle: false, readyBox: false, decision: true, tail: `${QUESTION}\n❯ 1. Yes\n  2. No` });
add("Dark mode", "pty-1", "work", { ago: 12, does: "done" });
add("Weekly calendar", "pty-2", "main", { ago: 9, does: "done" });
add("Reminders", "pty-3", null, { ago: 0, does: "working" }, { ...FREE, promptIdle: false, readyBox: false, working: true });
}

createRoot(document.getElementById("root")!).render(<><NewWorkspaceShell env={env} warmed={new Set(["w"])} workspaces={[ws]} activeId="w" /><OrchestratorChats />{now === "past" && <OrchestratorPast conversation="c0" account="work" onClose={() => undefined} />}</>);

setTimeout(() => {
  if (now === "sheet" || now === "one" || now === "details") askOrchestrator("w");
  if (now === "details") setTimeout(() => document.querySelector<HTMLElement>(".wall-orchestrator-agree .wall-fold")?.click(), 1500);
  if (its && now !== "tile") showTile("w", its);
  if (now === "chats" || now === "used") showSheet({ workspaceId: "w", of: now });
}, 500);
