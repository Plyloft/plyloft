// Dev only, see ask.html. Everything drawn is the app's, pressed as a person
// does; only Tauri, and what the two AIs say, is played.
import { createRoot } from "react-dom/client";
import "../App.css";
import "../components/shell.css";
import { NewWorkspaceShell } from "../components/NewWorkspaceShell";
import type { ShellEnvInfo } from "../ipc";
import type { WallChatItem } from "../lib/wallChat";
import { useCopies } from "../store/copiesStore";
import { useDoctor } from "../store/doctorStore";
import { useKanban } from "../store/kanbanStore";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { showTile } from "../store/tileActions";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces } from "../store/workspaceStore";
import { installTauriStub } from "../test/tauri";

const query = new URLSearchParams(location.search);
const theme = (query.get("theme") ?? "light") as "light" | "dark";
const what = query.get("do") ?? "ask";
document.documentElement.dataset.theme = theme;
document.documentElement.dataset.platform = query.get("platform") ?? "mac";

const RULE = "─".repeat(60);
const SCREENS = {
  claude: ["✻ Worked for 3s · done 9:20 AM", "", RULE, "❯ ", RULE, "  ⏵⏵ auto mode on (shift+tab to cycle)"],
  codex: ["─ Worked for 3s • 11:22", "", "› ", "", "  gpt-6 high · ~/notes", "  ? for shortcuts"],
  working: ["⏺ I’m looking at the pages first.", "", "✳ Searching… (12s · esc to interrupt)", "", RULE, "❯ ", RULE, "  ⏵⏵ auto mode on (shift+tab to cycle)"],
  trust: ["  Do you trust the contents of this directory?", "", "› 1. Yes, continue", "  2. No, quit", "", "  Press enter to continue"],
  plan: ["⏺ Here is Claude's plan:", "", "  1. Add the week view next to the month view.", "  2. Put each note on its day, in order of time.", "  3. Test the week when the clocks change.", "", RULE, " Claude has written up a plan and is ready to execute. Would you like to proceed?", "", " ❯ 1. Yes, and use auto mode", "   2. Yes, manually approve edits", "   3. No, keep planning", ""],
};
type Screen = keyof typeof SCREENS;
interface There { screen: Screen; talk: WallChatItem[]; endedAt: number }
const there: Record<string, There> = {};
const user = (text: string): WallChatItem => ({ kind: "user", id: `u${Math.random()}`, text, pastedImages: 0, files: [], queued: false });
const said = (text: string): WallChatItem => ({ kind: "assistant", id: `a${Math.random()}`, text, done: true }) as WallChatItem;
const DONE = "The week view is ready.\n\n- Each note is on its day, in order of time.\n- Notes without a date stay in the list.\n- The week starts on Monday.\n\nThe tests pass.";
const REVIEW = "The week view does what you asked, with one mistake and one gap.\n\n- **Wrong day.** A note dated just after midnight shows on the day before.\n- **Not tested.** The week when the clocks change.";
const PLAN = "1. Add the week view next to the month view.\n2. Put each note on its day, in order of time.\n3. Test the week when the clocks change.";

const draw = (pty: string) => {
  const t = there[pty];
  if (!t) return;
  const rows = SCREENS[t.screen];
  const box = rows.findIndex((r) => r === "❯ " || r === "› ");
  const data = [...new TextEncoder().encode(`\x1b[2J\x1b[H${rows.join("\r\n")}${box >= 0 ? `\x1b[${box + 1};3H` : ""}`)];
  stub.emit("pty://data", { id: pty, data, offset: data.length });
};
const tileOf = (pty: string) => useTiles.getState().byWorkspace.w!.tiles.find((t) => t.ptyId === pty || t.wantedPty === pty);
const of = (a: Record<string, unknown>) => there[a.ptyId as string];
const rows = [{ id: null, name: "Work", signedIn: "yes", isCurrent: true }, { id: "p", name: "Personal", signedIn: "yes", isCurrent: false }];
function begins(pty: string): void {
  const tile = tileOf(pty);
  const [weekly, dark] = ["Weekly calendar", "Dark mode"];
  const first = tile?.label === weekly;
  const check = !first && tile?.kind === "codex";
  there[pty] = {
    screen: check ? (what === "waits" ? "trust" : "codex") : first && what === "plan" ? "plan" : tile?.label === dark ? "working" : "claude",
    talk: check ? [] : first ? [user("Add a week view to the calendar. A note with a date goes on its day."), ...(what === "plan" ? [] : [said(DONE)])] : [user("Go on"), said("Done.")],
    endedAt: 2_000,
  };
  draw(pty);
}
const stub = installTauriStub({
  pty_spawn: (a: Record<string, unknown>) => {
    const pty = a.id as string;
    // Once its tile has the name of its terminal.
    setTimeout(() => begins(pty), 50);
    return pty;
  },
  pty_write: (a: Record<string, unknown>) => {
    const text = new TextDecoder().decode(new Uint8Array(a.data as number[])).replace(/\x1b\[20[01]~|\r$/g, "");
    const t = there[a.id as string];
    if (!t || text.length < 20) return;
    t.talk = [...t.talk, user(text)];
    setTimeout(() => {
      t.talk = [...t.talk, said(tileOf(a.id as string)?.kind === "codex" ? REVIEW : "You’re right on both. The day is fixed, and the week when the clocks change has a test.")];
      t.endedAt = Date.now();
    }, 300);
  },
  pty_resize: (a: Record<string, unknown>) => void (there[a.id as string] && setTimeout(() => draw(a.id as string), 20)),
  connect_page_wait: (a: Record<string, unknown>) => new Promise((done) => setTimeout(done, a.ms as number)),
  pty_kill: () => undefined,
  pty_shell_alone: false,
  terminal_paused: {},
  copy_list: [],
  drain_status: { draining: false, startedAt: null },
  ship_pending_count: 0,
  ship_pending_cards: null,
  ship_unverified_count: 0,
  ai_accounts_list: rows,
  tile_screen_block: null,
  wall_box_load: null,
  wall_box_gone: [],
  wall_files_gone: [],
  inbox_questions_list: [],
  wall_chat_read: (a: Record<string, unknown>) => ({ conversation: of(a)?.talk.length ? a.ptyId : null, whole: true, earlier: 0, items: of(a)?.talk ?? [] }),
  wall_chat_mark: (a: Record<string, unknown>) => ({ conversation: a.ptyId, at: of(a).talk.length }),
  wall_chat_since: (a: Record<string, unknown>) => of(a).talk.slice((a.mark as { at: number }).at).flatMap((i) => (i.kind === "user" ? [{ text: i.text, pastedImages: 0 }] : [])),
  compare_tile_answer: (a: Record<string, unknown>) => {
    const t = of(a);
    const back = [...(t?.talk ?? [])].reverse();
    const asked = back.find((i) => i.kind === "user");
    const answer = back.find((i) => i.kind === "assistant");
    return {
      vendor: tileOf(a.ptyId as string)?.kind, conversation: t?.talk.length ? "known" : "unstarted", turn: !t?.talk.length ? "none" : t.screen === "plan" ? "open" : "done", cut: false, fromEarlierTurn: false,
      ...(t?.screen === "plan" ? { planPending: true, answerKind: "plan", answer: PLAN, finishedAtMs: 2_000 } : answer?.kind === "assistant" ? { answerKind: "text", answer: answer.text, finishedAtMs: t.endedAt } : {}),
      ...(asked?.kind === "user" ? { turnAsks: { status: "known", cut: false, messages: [{ text: asked.text, atMs: 1_000, kind: "prompt" }] } } : {}),
    };
  },
  compare_prepare_paste: (a: Record<string, unknown>) => {
    const p = a.parts as Record<string, string>;
    return { text: ` ${[p.lead, p.question && `${p.questionLabel}\n${p.question}`, `${p.fromLabel}\n${p.answer}`].filter(Boolean).join("\n\n")}`, question: p.question, questionCut: false, questionLeftOut: false, answerCut: false };
  },
});

const ws = { id: "w", name: "Notes app", cwd: "/Users/someone/notes", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null };
const ENV = { claudePath: "/c", codexPath: "/x", codexHealthy: true } as unknown as ShellEnvInfo;
useSettings.setState({ settings: { ...DEFAULT_SETTINGS, appearance: { ...DEFAULT_SETTINGS.appearance, theme }, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
useWorkspaces.setState({ workspaces: [ws], activeId: "w" });
useKanban.setState({ byWorkspace: { w: { cards: [], loaded: true } } } as never);
useUi.setState({ centerMode: { w: "wall" } });
useCopies.setState({ byWorkspace: {} });
useDoctor.setState({ env: ENV } as never);
for (const [label, account] of [["Weekly calendar", "main"], ["Dark mode", "main"], ["Search in notes", "p"]]) useTiles.getState().addClaudeTile("w", ws.cwd, { label, labelSource: "user", account });

createRoot(document.getElementById("root")!).render(<NewWorkspaceShell env={ENV} warmed={new Set(["w"])} workspaces={[ws]} activeId="w" />);

const find = (words: string) => [...document.querySelectorAll<HTMLElement>("[role^=menuitem]"), ...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim().startsWith(words) && b.textContent.trim() !== "Show terminal" && !b.closest(".wall-tile") && !(b as HTMLButtonElement).disabled);
/** As a person: once it is there. */
async function press(words: string): Promise<void> {
  for (let i = 0; i < 150; i += 1) {
    const at = find(words);
    if (at) {
      at.click();
      return void (await rest(400));
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  (window as unknown as { errors: string[] }).errors.push(`No "${words}"`);
}
const rest = (ms: number) => new Promise((r) => setTimeout(r, ms));
void (async () => {
  await rest(500);
  showTile("w", useTiles.getState().byWorkspace.w!.tiles[0].id);
  if (what === "button") await rest(3_000);
  else {
    await press("Ask another AI");
    if (what === "menu") await press("New chat ·");
    if (what === "show") await press("Show");
    if (what === "refused") {
      await press("New chat ·");
      await press("Search in notes");
      there[useTiles.getState().byWorkspace.w!.tiles[2].ptyId!].screen = "working";
      draw(useTiles.getState().byWorkspace.w!.tiles[2].ptyId!);
      await rest(300);
      await press("Ask Claude");
    }
    if (["waits", "sent", "back", "done"].includes(what)) await press("Ask Codex");
    if (what === "back" || what === "done") await press("Send back to Weekly");
    if (what === "done") await press("Send back");
  }
  await rest(what === "sent" || what === "done" ? 7_000 : 2_500);
  document.title = "ready";
})();
