// What a message sent from the Wall starts: its chat's turn. From the box the
// person writes in, through the app's own guarded writes, to what the tile and
// the Inbox say once the turn is over. Nothing here sets when it was sent.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Tile } from "../components/Tile";
import { InboxPanel } from "../components/InboxPanel";
import { WallPage } from "../components/wallPage/WallPage";
import { WallWatch } from "../components/wallPage/WallWatch";
import type { ShellEnvInfo } from "../ipc";
import type { AskedNow } from "../lib/inboxQuestionsIpc";
import { DEFAULT_SETTINGS } from "../lib/settingsShape";
import { registerTileScreen, type TileScreenNow } from "../lib/tileScreen";
import { turnsEnded } from "../lib/waitingNotify";
import type { WallChatItem } from "../lib/wallChat";
import { useInboxQuestions } from "../store/askedInInbox";
import { useDoctor } from "../store/doctorStore";
import { readInboxQuestions } from "../store/inboxQuestions";
import { needsYouNow } from "../store/needsYouNow";
import { howManyWait } from "../store/outsideCount";
import { useSettings } from "../store/settingsStore";
import { ptyIdFor, useTiles } from "../store/tileStore";
import { useTileSeen } from "../store/tileSeenStore";
import { useUi } from "../store/uiStore";
import { resetWallBoxForTest } from "../store/wallBox";
import { cancelSend } from "../store/wallChatSend";
import { resetBackForTests, setChatView, useWallChatView } from "../store/wallChatView";
import { useWallOpen } from "../store/wallOpen";
import { BOARD_WS as WS, seedBoard } from "./boardFixtures";
import { act, fireEvent, renderUi, screen, tauri, within } from "./render";

vi.mock("../components/Terminal", () => ({ Terminal: () => <div className="terminal-pane"><textarea className="xterm-helper-textarea" aria-label="terminal" /></div> }));
vi.mock("../lib/pictures", () => ({ pictureUrl: async (path: string) => `blob:${path}` }));

const FREE: TileScreenNow = {
  tail: "", blockTail: "", promptIdle: true, draft: false, working: false, decision: false, overlay: false, readyBox: true, boxDrawn: true,
  lastOutputAt: 0, lastInputAt: 0, holds: () => null,
};
const WORKS: TileScreenNow = { ...FREE, working: true, promptIdle: false, readyBox: false };
type Ai = "claude" | "codex";
const ENV = { claudePath: "/c", codexPath: "/x", codexHealthy: true } as unknown as ShellEnvInfo;

let now: TileScreenNow;
let talk: WallChatItem[];
let turn: "none" | "open" | "done";
let endedAt: number;
let answer: string;
let ai: Ai;
/** What the AI makes of what it got. */
let gets: (text: string) => void;
let waiting: AskedNow[];
const offs: (() => void)[] = [];

const tile = () => useTiles.getState().byWorkspace[WS]!.tiles[0];
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const field = (name: string) => screen.getByRole<HTMLTextAreaElement>("textbox", { name });
/** As the terminal's own scan tells it. */
const scan = (over: object) => act(() => {
  useTiles.getState().markOutput(tile().ptyId!);
  useTiles.getState().markReadiness(tile().ptyId!, ai, { lastOutputAt: Date.now(), ...over } as never);
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, "hasFocus").mockReturnValue(false);
  now = FREE;
  talk = [];
  turn = "none";
  answer = "Which blue?";
  waiting = [];
  gets = (text) => {
    talk = [...talk, { kind: "user", id: `u${talk.length}`, text, pastedImages: 0, files: [], queued: false }];
    turn = "open";
    now = WORKS;
  };
  resetBackForTests();
  resetWallBoxForTest();
  const t = tauri();
  t.allowUnhandled();
  for (const name of ["terminal_paused", "claude_accounts"]) t.fixture(name, () => ({}));
  t.fixture("copy_list", () => []);
  t.fixture("wall_box_load", () => null);
  t.fixture("wall_box_gone", () => []);
  t.fixture("wall_files_gone", () => []);
  t.fixture("tile_screen_block", () => null);
  t.fixture("inbox_questions_list", () => waiting);
  t.fixture("wall_chat_read", () => ({ conversation: "c1", whole: true, earlier: 0, items: talk }));
  t.fixture("wall_chat_mark", () => ({ conversation: "c1", at: talk.length }));
  t.fixture("wall_chat_since", ({ mark }: Record<string, unknown>) => talk.slice((mark as { at: number }).at).flatMap((i) => (i.kind === "user" ? [{ text: i.text, pastedImages: 0 }] : [])));
  t.fixture("compare_tile_answer", () => ({ vendor: ai, conversation: "known", turn, answer, answerKind: "text", cut: false, fromEarlierTurn: false, finishedAtMs: endedAt }));
  t.fixture("pty_write", ({ data }: Record<string, unknown>) => {
    const bytes = new TextDecoder().decode(new Uint8Array(data as number[]));
    const text = bytes.replace(/\x1b\[20[01]~/g, "").replace(/\r$/, "");
    if (bytes.endsWith("\r") && text) gets(text);
  });
  seedBoard([]);
  act(() => {
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.behavior.wall = true;
    useSettings.setState({ settings, loaded: true });
    useUi.setState((s) => ({ settingsOverlayOpen: false, centerMode: { ...s.centerMode, [WS]: "wall" } }));
    useTiles.setState({ byWorkspace: {} });
    useTileSeen.setState({ seen: {} });
    useWallChatView.setState({ byTile: {} });
    useInboxQuestions.setState({ waiting: [], left: [], answered: [], drafts: {}, said: null });
    useWallOpen.setState({ byWorkspace: {}, open: {}, used: {}, fit: 2 });
    useDoctor.setState({ env: ENV } as never);
  });
});
afterEach(() => {
  offs.splice(0).forEach((off) => off());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Its terminal is there, at a free prompt. */
function starts(): void {
  offs.push(registerTileScreen(tile().id, () => now));
  act(() => {
    const { id } = tile();
    useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [WS]: { ...s.byWorkspace[WS]!, tiles: s.byWorkspace[WS]!.tiles.map((t) => ({ ...t, ptyId: ptyIdFor(id), wantedPty: undefined, status: "running" as const })) } } }));
    useTiles.getState().markPromptBox(tile().ptyId!, true, true, false);
  });
  scan({ matcherIdle: true });
}
const page = () => <><div className="center-mode-wall"><WallPage workspaceId={WS} /></div><WallWatch /></>;

/** "New chat", with its first message. */
async function newChat(text: string): Promise<void> {
  renderUi(page());
  await pass(0);
  fireEvent.change(field("What do you want to get done?"), { target: { value: text } });
  fireEvent.keyDown(field("What do you want to get done?"), { key: "Enter" });
  starts();
  await pass(3_000);
}
/** A chat open large, and the Wall beside it. */
async function chatPage(): Promise<void> {
  act(() => void (ai === "claude" ? useTiles.getState().addClaudeTile(WS, "/p") : useTiles.getState().addCodexTile(WS, "/p")));
  talk = [{ kind: "user", id: "first", text: "Hello", pastedImages: 0, files: [], queued: false }];
  turn = "done";
  starts();
  renderUi(<>{page()}<Tile tile={tile()} env={ENV} workspaceCwd="/p" hidden={false} place="front" /></>);
  await pass(1_000);
}
async function sendFromPage(text: string): Promise<void> {
  const box = field(ai === "claude" ? "Message to Claude" : "Message to Codex");
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  await pass(1_500);
}
const article = () => document.querySelector<HTMLElement>(".wall-tile")!;
const working = async () => {
  scan({ matcherIdle: false, running: true });
  // Its scan drops a question that was answered.
  act(() => useTiles.getState().markQuestion(tile().ptyId!, null));
  await pass(1_000);
};
const over = async () => {
  now = FREE;
  turn = "done";
  endedAt = Date.now();
  scan({ matcherIdle: true });
  // The Inbox lists a chat quiet for ten seconds.
  await pass(12_000);
};
/** The tile's words; the Inbox's rows, its number; what would be notified. */
const says = () => {
  const at = Date.now();
  const { feed, rows } = needsYouNow(at);
  return {
    tile: article().textContent,
    inbox: rows.map((r) => r.id),
    count: howManyWait(feed, rows),
    told: turnsEnded({ tilesByWorkspace: useTiles.getState().byWorkspace, builders: {}, cardTitle: () => null, now: at }).map((t) => t.id),
  };
};
const waits = () => {
  const its = says();
  expect(its.tile).toContain("Which blue?");
  expect([its.inbox, its.count, its.told]).toEqual([[`tile:${tile().id}`], 1, [`tile:${tile().id}`]]);
};
const rests = () => {
  const its = says();
  expect(its.tile).not.toContain("Which blue?");
  expect([its.inbox, its.count, its.told]).toEqual([[], 0, []]);
};

describe.each<Ai>(["claude", "codex"])("a message from the Wall to %s", (which) => {
  beforeEach(() => { ai = which; });

  it("New chat, with its first message: once it has answered it waits for the person, here and in the Inbox", async () => {
    if (which === "codex") tauri().fixture("wall_box_load", () => ({ pick: { provider: "codex" } }));
    await newChat("Pick a colour");
    expect(talk).toHaveLength(1);
    await working();
    rests();
    await over();
    waits();
  });

  it("from the chat's page: the time is of this turn, and then it waits for the person", async () => {
    await chatPage();
    rests();
    await pass(14 * 60_000);
    await sendFromPage("Pick a colour");
    await working();
    expect(article().textContent).toMatch(/Working/);
    expect(article().textContent).not.toMatch(/1\d min/);
    await over();
    waits();
    // Seen, and asked again: another turn.
    act(() => useTileSeen.getState().markSeen(needsYouNow(Date.now()).waiting.flatMap((r) => (r.episode ? [{ tileId: tile().id, episode: r.episode }] : []))));
    await pass(1_000);
    expect(says().inbox).toEqual([]);
    await pass(5 * 60_000);
    await sendFromPage("And a darker one");
    await working();
    expect(article().textContent).not.toMatch(/\d min/);
    await over();
    waits();
  });

  it("one that only ended its turn is grey: in the Inbox further down, and not counted", async () => {
    await chatPage();
    answer = "I painted it blue.";
    await sendFromPage("Paint it blue");
    await working();
    await over();
    expect(article().querySelector(".wall-mark--needs-you")).toBeNull();
    expect(says().inbox).toEqual([`tile:${tile().id}`]);
    expect(says().count).toBe(0);
    tauri().fixture("inbox_feed", () => ({ generatedAt: 1, windowDays: 28, events: [], costRollup: [], eligibilityProof: {} }));
    renderUi(<InboxPanel />);
    await pass(1_000);
    const list = screen.getByRole("group", { name: "To look at" });
    expect(list.textContent).toContain("painted it blue");
    // By its name, as on the Wall: not "Claude finished".
    expect(list.textContent).not.toContain("finished");
    expect(list.querySelector(".wall-mark--needs-you")).toBeNull();
    expect(screen.queryByRole("group", { name: "Needs you" })).toBeNull();
  });

  it("an answer nobody can read asks, and is counted", async () => {
    await chatPage();
    await sendFromPage("Paint it blue");
    await working();
    tauri().fixture("compare_tile_answer", () => ({ conversation: "none", turn: "none", cut: false }));
    await over();
    expect(article().querySelector(".wall-mark--needs-you")).toBeTruthy();
    expect(says().count).toBe(1);
  });

  it("an answer over before anything could be seen of it counts too", async () => {
    await chatPage();
    const send = gets;
    gets = (text) => { send(text); now = FREE; turn = "done"; endedAt = Date.now() + 200; };
    await sendFromPage("Pick a colour");
    await over();
    waits();
  });

  it("cancelled while it waited to go, it starts no turn", async () => {
    await chatPage();
    now = { ...FREE, boxDrawn: false };
    await sendFromPage("Pick a colour");
    cancelSend(tile().id, "cancelled");
    await pass(1_000);
    now = FREE;
    await over();
    expect(talk).toHaveLength(1);
    expect(tile().submittedAt).toBeUndefined();
    rests();
  });

  it("left in the box of its terminal, or refused, it starts no turn", async () => {
    await chatPage();
    gets = (text) => { now = { ...FREE, draft: true, readyBox: false, blockTail: `❯ ${text}` }; };
    await sendFromPage("Pick a colour");
    await pass(9_000);
    await over();
    expect(tile().submittedAt).toBeUndefined();
    act(() => setChatView(tile().id, { draft: "", going: "no", says: null }));
    rests();
  });
});

describe("Claude", () => {
  beforeEach(() => { ai = "claude"; });
  const HALF: TileScreenNow = { ...WORKS, boxDrawn: false, tail: "❯ Hello\n\n⏺ Hi." };
  const LEFT: TileScreenNow = { ...FREE, draft: true, readyBox: false, blockTail: "❯ [Pasted text]" };

  it("a screen read half drawn isn't its work: what then stays in the box starts no turn", async () => {
    await chatPage();
    gets = () => { now = HALF; };
    await sendFromPage("Pick a colour");
    now = LEFT;
    await pass(9_000);
    expect(tile().submittedAt).toBeUndefined();
  });

  it("nor is it in a new chat", async () => {
    gets = () => { now = HALF; };
    await newChat("Pick a colour");
    now = LEFT;
    await pass(9_000);
    expect(tile().submittedAt).toBeUndefined();
  });

  it("once nobody can tell whether it arrived, other work there isn't its turn, and its conversation still tells", async () => {
    await chatPage();
    const send = gets;
    gets = () => {};
    await sendFromPage("Pick a colour");
    await pass(60_000);
    expect(useWallChatView.getState().byTile[tile().id]!.going).toBe("unsure");
    now = WORKS;
    await pass(5_000);
    expect(tile().submittedAt).toBeUndefined();
    send("Pick a colour");
    await pass(20_000);
    expect(tile().submittedAt).toBeTypeOf("number");
  });

  it("a file alone is a message as well", async () => {
    await chatPage();
    act(() => setChatView(tile().id, { files: [{ path: "/p/a.png", name: "a.png" }] }));
    await sendFromPage("");
    expect(talk).toHaveLength(2);
    await working();
    await over();
    waits();
  });

  it("New chat that ends before it has the message starts no turn", async () => {
    gets = () => {};
    await newChat("Pick a colour");
    act(() => useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [WS]: { ...s.byWorkspace[WS]!, tiles: s.byWorkspace[WS]!.tiles.map((t) => ({ ...t, status: "crashed" as const })) } } })));
    await pass(2_000);
    expect(field("What do you want to get done?").value).toBe("Pick a colour");
    expect(tile().submittedAt).toBeUndefined();
    // It waits for the person by its message, not by a turn.
    expect(says().inbox).toEqual([`tile:${tile().id}`]);
    expect(says().told).toEqual([]);
  });

  it("its question answered on the tile is a new turn, and one that didn't get there isn't", async () => {
    await chatPage();
    const ask = { id: "q1", ptyId: tile().ptyId!, askedAt: Date.now(), expiresAt: Date.now() + 540_000, questions: [{ question: "Which colour?", header: "Colour", multiSelect: false, options: [{ label: "Red", description: "" }, { label: "Blue", description: "" }] }] };
    waiting = [ask];
    await act(() => readInboxQuestions());
    await pass(1_000);
    let fails = true;
    tauri().fixture("inbox_question_answer", () => {
      if (fails) throw "Claude didn’t get it.";
      waiting = [];
      now = WORKS;
      return ["Red"];
    });
    fireEvent.click(screen.getByRole("radio", { name: /Red/ }));
    const press = () => fireEvent.click(within(screen.getByRole("group", { name: /^Claude's question/ })).getByRole("button", { name: /^(Answer|Send)/ }));
    press();
    await pass(1_000);
    expect(tile().submittedAt).toBeUndefined();
    fails = false;
    press();
    await pass(1_000);
    await working();
    await over();
    waits();
  });
});
