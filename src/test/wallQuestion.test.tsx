// Cards 2.6 and 2.7: a question answered on its tile of the Wall. Seeing the
// tile is not looking at the chat; only the chat open large is.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WallPage } from "../components/wallPage/WallPage";
import type { KanbanCard } from "../ipc";
import type { AskedNow } from "../lib/inboxQuestionsIpc";
import { DEFAULT_SETTINGS } from "../lib/settingsShape";
import { useInboxQuestions } from "../store/askedInInbox";
import { useBuilder } from "../store/builderStore";
import { readInboxQuestions, settleInboxQuestions, watchInboxQuestions } from "../store/inboxQuestions";
import { goToNextWaiting, resetNextWaitingForTests } from "../store/nextWaiting";
import { useSettings } from "../store/settingsStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { setWallOpen, useWallOpen, wallOpenOf } from "../store/wallOpen";
import { useWorkspaces } from "../store/workspaceStore";
import { boardCard, BOARD_WS, seedBoard } from "./boardFixtures";
import { act, fireEvent, renderUi, screen, tauri, within } from "./render";

const colour = {
  question: "Which colour for the old-notes button?",
  header: "Colour",
  multiSelect: false,
  options: [{ label: "Red", description: "Warm, and easy to see" }, { label: "Blue", description: "" }],
};
let waiting: AskedNow[] = [];
let n = 0;
let front = true;
let stop: (() => void) | null = null;
const asked = (ptyId: string, over: object = {}, count = 1): AskedNow => ({
  id: `q${++n}`, ptyId, askedAt: Date.now() - 30_000, expiresAt: Date.now() + 540_000,
  questions: Array.from({ length: count }, (_, i) => ({ ...colour, ...over, ...(i ? { question: `And ${i}?` } : {}) })),
});
const released = () => tauri().callsOf("inbox_question_release").map((c) => c.args.id);
const answers = () => tauri().callsOf("inbox_question_answer").map((c) => c.args);

function chat(name: string, over: object = {}, ws = BOARD_WS): string {
  let id = "";
  act(() => {
    id = useTiles.getState().addClaudeTile(ws, "/Users/someone/code/lark", { args: [] }).id;
    useTiles.setState((s) => ({
      byWorkspace: { ...s.byWorkspace, [ws]: { ...s.byWorkspace[ws], tiles: s.byWorkspace[ws].tiles.map((t) => (t.id === id ? { ...t, label: name, ptyId: `pty-${name}`, status: "running" as const, lastOutputAt: Date.now(), ...over } : t)) } },
    }) as never);
  });
  return id;
}
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
/** Longer than a press waits after the questions moved. */
const rest = () => wait(520);
const soon = () => wait(20);
async function wall(list: AskedNow[]) {
  waiting = list;
  const r = renderUi(<div className="center-mode-wall"><WallPage workspaceId={BOARD_WS} /></div>, { withToasts: true });
  stop = watchInboxQuestions();
  await act(() => readInboxQuestions());
  await rest();
  return r;
}
const tileOf = (name: string) => screen.getByRole("article", { name });
const form = (name: string) => within(tileOf(name)).queryByRole("group", { name: `Claude's question in “${name}”` });
const toAnswer = (name: string) => within(tileOf(name)).queryByRole("button", { name: "Open to answer" });

beforeEach(() => {
  waiting = [];
  front = true;
  resetNextWaitingForTests();
  vi.spyOn(document, "hasFocus").mockImplementation(() => front);
  tauri().allowUnhandled();
  tauri().fixture("terminal_paused", () => ({}));
  tauri().fixture("copy_list", () => []);
  tauri().fixture("inbox_questions_list", () => waiting);
  tauri().fixture("inbox_question_release", ({ id }: { id?: unknown }) => {
    waiting = waiting.filter((q) => q.id !== id);
    return true;
  });
  const on = structuredClone(DEFAULT_SETTINGS);
  on.behavior.answerQuestionsInInbox = true;
  on.behavior.wall = true;
  tauri().fixture("settings_get", on);
  seedBoard([]);
  act(() => {
    useSettings.setState({ settings: on, loaded: true });
    useUi.setState((s) => ({ settingsOverlayOpen: false, centerMode: { ...s.centerMode, [BOARD_WS]: "wall" } }));
    useWallOpen.setState({ byWorkspace: {}, open: {}, used: {}, fit: 2 });
  });
});
afterEach(() => {
  stop?.();
  stop = null;
  vi.restoreAllMocks();
});

describe("what counts as looked at", () => {
  it("a tile in view isn't, not even with the keyboard in it: the question stays there", async () => {
    chat("Dark mode");
    await wall([asked("pty-Dark mode")]);
    act(() => within(tileOf("Dark mode")).getByRole("button", { name: "Dark mode" }).focus());
    await soon();
    act(() => settleInboxQuestions());
    expect(released()).toEqual([]);
    expect(form("Dark mode")).toBeTruthy();
  });

  it("the chat open large is, one or side by side; another one open isn't it", async () => {
    const one = chat("Dark mode");
    const two = chat("Prices");
    const three = chat("Menu");
    const [a, b] = [asked("pty-Dark mode"), asked("pty-Prices")];
    await wall([a, b]);
    act(() => setWallOpen(BOARD_WS, three));
    await soon();
    expect(released()).toEqual([]);
    act(() => useWallOpen.setState({ byWorkspace: { [BOARD_WS]: [one, two] }, open: { [BOARD_WS]: [one, two] }, used: { [BOARD_WS]: [one, two] } }));
    await soon();
    expect(released().sort()).toEqual([a.id, b.id].sort());
  });

  it("one under a file isn't: its question is on its tile; the file closed, it goes back", async () => {
    const one = chat("Dark mode");
    const two = chat("Prices");
    const q = asked("pty-Prices");
    await wall([q]);
    act(() => {
      useUi.getState().openChatFiles(BOARD_WS, one);
      useWallOpen.setState({ byWorkspace: { [BOARD_WS]: [one, two] }, open: { [BOARD_WS]: [one, two] }, used: { [BOARD_WS]: [two, one] } });
    });
    await soon();
    act(() => settleInboxQuestions());
    expect(released()).toEqual([]);
    expect(form("Prices")).toBeTruthy();
    act(() => useUi.getState().closeReadingPanel(BOARD_WS));
    await soon();
    expect(released()).toEqual([q.id]);
  });

  it("one open with no room to show it isn't", async () => {
    const one = chat("Dark mode");
    const two = chat("Prices");
    await wall([asked("pty-Dark mode")]);
    act(() => useWallOpen.setState({ byWorkspace: { [BOARD_WS]: [two] }, open: { [BOARD_WS]: [one, two] }, used: { [BOARD_WS]: [one, two] }, fit: 1 }));
    await soon();
    expect(released()).toEqual([]);
  });

  it("another window in front, or Settings over it, isn't; back on it, it is", async () => {
    const one = chat("Dark mode");
    const q = asked("pty-Dark mode");
    await wall([q]);
    front = false;
    act(() => setWallOpen(BOARD_WS, one));
    await soon();
    act(() => settleInboxQuestions());
    expect(released()).toEqual([]);
    act(() => useUi.setState({ settingsOverlayOpen: true }));
    front = true;
    act(() => void window.dispatchEvent(new Event("focus")));
    await soon();
    expect(released()).toEqual([]);
    act(() => useUi.setState({ settingsOverlayOpen: false }));
    await soon();
    expect(released()).toEqual([q.id]);
  });
});

describe("Claude's question on its tile", () => {
  it("shows all of it, picks nothing itself, and sends the person's choice once, to that question", async () => {
    chat("Dark mode");
    const q = asked("pty-Dark mode");
    const r = await wall([q]);
    const its = within(form("Dark mode")!);
    for (const words of [colour.question, "Red", "Warm, and easy to see", "Blue"]) expect(its.getByText(words)).toBeTruthy();
    // Once: the tile's own sentence would say it again.
    expect(within(tileOf("Dark mode")).getAllByText(colour.question)).toHaveLength(1);
    expect(its.getAllByRole("radio").some((c) => (c as HTMLInputElement).checked)).toBe(false);
    const send = its.getByRole("button", { name: "Send to Claude" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    await r.user.click(its.getByRole("radio", { name: /Blue/ }));
    expect(answers()).toEqual([]);
    r.tauri.fixture("inbox_question_answer", () => {
      waiting = [];
      return ["Blue"];
    });
    await r.user.dblClick(send);
    expect(answers()).toEqual([{ id: q.id, ptyId: "pty-Dark mode", answers: [{ choices: [1], other: null }] }]);
    expect(form("Dark mode")).toBeNull();
    expect(screen.getByText("“Dark mode” has your answer.").getAttribute("role")).toBe("status");
    // Answered here: no chat was opened, nothing was typed.
    expect(wallOpenOf(BOARD_WS)).toEqual([]);
    expect(released()).toEqual([]);
    expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
  });

  it("a tile that moved a while ago takes the first press, though nothing was drawn since", async () => {
    chat("Dark mode");
    await wall([asked("pty-Dark mode")]);
    const el = form("Dark mode")!;
    const were = Element.prototype.getBoundingClientRect;
    // The window got wider: only the page's own layout moved it.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this === el ? new DOMRect(300, 90, 200, 200) : were.call(this);
    });
    await wait(900);
    fireEvent.click(within(el).getByRole("radio", { name: /Red/ }), { detail: 1 });
    expect(within(el).getByRole("radio", { name: /Red/ })).toHaveProperty("checked", true);
  });

  it("Enter held on Send opens no chat, and the keyboard goes to the next question", async () => {
    chat("Dark mode");
    chat("Prices");
    await wall([asked("pty-Dark mode"), asked("pty-Prices")]);
    fireEvent.click(within(form("Dark mode")!).getByRole("radio", { name: /Red/ }), { detail: 0 });
    const send = within(form("Dark mode")!).getByRole("button", { name: "Send to Claude" });
    act(() => send.focus());
    tauri().fixture("inbox_question_answer", ({ id }: { id?: unknown }) => {
      waiting = waiting.filter((q) => q.id !== id);
      return true;
    });
    await act(async () => fireEvent.click(send, { detail: 0 }));
    await rest();
    expect(form("Dark mode")).toBeNull();
    expect(form("Prices")!.contains(document.activeElement)).toBe(true);
    // Still held, wherever the keyboard is: nothing is pressed.
    const open = within(tileOf("Prices")).getByRole("button", { name: "Prices" });
    act(() => open.focus());
    expect(fireEvent.keyDown(open, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(open, { key: "Enter" })).toBe(true);
  });

  it("one that leaves after a choice says so on the Wall, until it is dismissed", async () => {
    chat("Dark mode");
    const q = asked("pty-Dark mode");
    await wall([q]);
    fireEvent.click(within(form("Dark mode")!).getByRole("radio", { name: /Red/ }), { detail: 0 });
    waiting = [];
    await act(() => readInboxQuestions());
    const note = screen.getByRole("group", { name: "Claude's question in “Dark mode”" });
    expect(note.textContent).toContain("Not sent. You had: Which colour for the old-notes button? → Red");
    fireEvent.click(within(note).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Not sent. You had:")).toBeNull();
  });

  it("takes no press right after the questions moved", async () => {
    chat("Dark mode");
    const r = await wall([asked("pty-Dark mode")]);
    const red = within(form("Dark mode")!).getByRole("radio", { name: /Red/ }) as HTMLInputElement;
    act(() => useInboxQuestions.setState({ movedAt: Date.now() }));
    await r.user.click(red);
    expect(red.checked).toBe(false);
    await rest();
    await r.user.click(red);
    expect(red.checked).toBe(true);
  });

  it.each([
    ["more than one question", {}, 2],
    ["more than one choice to make", { multiSelect: true }, 1],
    ["too long to be read whole there", { question: "Which colour? ".repeat(60) }, 1],
    ["options too long to be read whole there", { options: ["Red", "Blue", "Green"].map((label) => ({ label, description: "It is a colour. ".repeat(20) })) }, 1],
  ])("%s: the tile opens the chat", async (_, over, count) => {
    const id = chat("Dark mode");
    const q = asked("pty-Dark mode", over, count);
    const r = await wall([q]);
    expect(form("Dark mode")).toBeNull();
    await r.user.click(toAnswer("Dark mode")!);
    await soon();
    expect(wallOpenOf(BOARD_WS)).toEqual([id]);
    expect(released()).toEqual([q.id]);
  });

  it("words written for it in the Inbox aren't hidden: the tile opens the chat", async () => {
    chat("Dark mode");
    const q = asked("pty-Dark mode");
    await wall([q]);
    act(() => useInboxQuestions.setState({ drafts: { [q.id]: { answers: [{ choices: [], other: "teal" }], reviewing: false } } }));
    expect(form("Dark mode")).toBeNull();
    expect(toAnswer("Dark mode")).toBeTruthy();
  });
});

describe("what a tile never answers", () => {
  it.each([
    ["a permission of Claude", { question: "decision" as const, questionInView: true }],
    ["the folder's trust", { question: "trust" as const }],
    ["Codex, whatever it asks", { kind: "codex", question: "decision" as const, questionInView: true }],
  ])("%s: Open to answer, and the terminal opens", async (_, over) => {
    const id = chat("Dark mode", over);
    const r = await wall([]);
    expect(within(tileOf("Dark mode")).queryAllByRole("radio")).toEqual([]);
    await r.user.click(toAnswer("Dark mode")!);
    expect(wallOpenOf(BOARD_WS)).toEqual([id]);
    expect(answers()).toEqual([]);
  });

  it("a card's Builder that asks: its session opens, not the card's first page", async () => {
    const card = boardCard("Add search", {
      columnId: "in_progress",
      builder: { vendor: "claude", bypass: false, ptyId: "p2", sessionLost: false, startedAt: Date.now() - 90_000, snapshots: [] } as unknown as KanbanCard["builder"],
    });
    act(() => {
      seedBoard([card]);
      useUi.setState((s) => ({ centerMode: { ...s.centerMode, [BOARD_WS]: "wall" } }));
      useBuilder.getState().attach(card.id, BOARD_WS, "p2", "claude");
    });
    const r = await wall([asked("p2", {}, 2)]);
    await r.user.click(toAnswer("Add search")!);
    expect(useUi.getState().selectedCardId[BOARD_WS]).toBe(card.id);
    expect(useUi.getState().cardStep[card.id]).toBe("run");
  });

  it("who asks nothing has no such button", async () => {
    chat("Dark mode");
    await wall([]);
    expect(tileOf("Dark mode")).toBeTruthy();
    expect(toAnswer("Dark mode")).toBeNull();
  });
});

describe("the key to the next one waiting", () => {
  it("goes to a question the tile can take, with the keyboard in it, and leaves it there", async () => {
    const other = chat("Prices");
    chat("Dark mode");
    await wall([asked("pty-Dark mode")]);
    act(() => setWallOpen(BOARD_WS, other));
    act(() => goToNextWaiting());
    await wait(150);
    expect(wallOpenOf(BOARD_WS)).toEqual([]);
    expect(form("Dark mode")!.contains(document.activeElement)).toBe(true);
    expect(released()).toEqual([]);
  });

  it("goes to a chat that is open already, and leaves the others open", async () => {
    const other = chat("Prices");
    const id = chat("Dark mode");
    await wall([asked("pty-Dark mode")]);
    act(() => useWallOpen.setState({ byWorkspace: { [BOARD_WS]: [other] }, open: { [BOARD_WS]: [id, other] }, used: { [BOARD_WS]: [id, other] } }));
    act(() => goToNextWaiting());
    await soon();
    const { open, used } = useWallOpen.getState();
    expect([open[BOARD_WS], used[BOARD_WS].slice(-1)]).toEqual([[id, other], [id]]);
  });

  it("with chats side by side it goes beside them when there is room, and to its tile when there isn't", async () => {
    const one = chat("Menu");
    const two = chat("Dark mode");
    const three = chat("Prices");
    await wall([asked("pty-Dark mode")]);
    const both = { [BOARD_WS]: [one, three] };
    act(() => useWallOpen.setState({ byWorkspace: both, open: both, used: both, fit: 4 }));
    act(() => goToNextWaiting());
    await soon();
    expect(wallOpenOf(BOARD_WS)).toEqual([one, three, two]);
    act(() => useWallOpen.setState({ byWorkspace: both, open: both, used: both, fit: 2 }));
    waiting = [asked("pty-Dark mode")];
    await act(() => readInboxQuestions());
    resetNextWaitingForTests();
    act(() => goToNextWaiting());
    await wait(150);
    expect(wallOpenOf(BOARD_WS)).toEqual([]);
  });

  it("opens the chat of one it can't", async () => {
    const id = chat("Dark mode", { question: "decision", questionInView: true });
    await wall([]);
    act(() => goToNextWaiting());
    expect(wallOpenOf(BOARD_WS)).toEqual([id]);
  });

  it("goes to another project's Wall for one there", async () => {
    act(() => useWorkspaces.setState((s) => ({ workspaces: [...s.workspaces, { ...s.workspaces[0], id: "other", name: "Other" }] })));
    chat("Dark mode", {}, "other");
    await wall([asked("pty-Dark mode")]);
    act(() => goToNextWaiting());
    await soon();
    expect(useWorkspaces.getState().activeId).toBe("other");
    expect(useUi.getState().centerMode.other).toBe("wall");
    expect(wallOpenOf("other")).toEqual([]);
    expect(released()).toEqual([]);
  });

  it("with the Wall off it is as it was", async () => {
    act(() => useSettings.setState((s) => ({ settings: { ...s.settings, behavior: { ...s.settings.behavior, wall: false } } })));
    const id = chat("Dark mode");
    waiting = [asked("pty-Dark mode")];
    await act(() => readInboxQuestions());
    act(() => goToNextWaiting());
    expect(useTiles.getState().byWorkspace[BOARD_WS].expandedTileId).toBe(id);
  });
});
