// Send, and another page at once: the message goes on by itself. From the real
// press in the box, through the app's own guarded writes. Where it can't get
// there, the text stays and the chat's tile and the Inbox say so, once.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Tile } from "../components/Tile";
import { WallPage } from "../components/wallPage/WallPage";
import type { ShellEnvInfo } from "../ipc";
import type { AskedNow } from "../lib/inboxQuestionsIpc";
import { DEFAULT_SETTINGS } from "../lib/settingsShape";
import { registerTileScreen, type TileScreenNow } from "../lib/tileScreen";
import type { WallChatItem } from "../lib/wallChat";
import { useInboxQuestions } from "../store/askedInInbox";
import { useDoctor } from "../store/doctorStore";
import { needsYouNow } from "../store/needsYouNow";
import { gatedNotify } from "../store/notifyGate";
import { isWallChatCovered } from "../store/onScreen";
import { useSettings } from "../store/settingsStore";
import { ptyIdFor, useTiles } from "../store/tileStore";
import { useTileSeen } from "../store/tileSeenStore";
import { useUi } from "../store/uiStore";
import { resetWallBoxForTest, useWallBox } from "../store/wallBox";
import { resetBackForTests, useWallChatView } from "../store/wallChatView";
import { showTile } from "../store/tileActions";
import { openWaitingSession } from "../store/openWaitingSession";
import { createWaitingNotifier } from "../store/waitingNotifier";
import { putWallChats, useWallOpen } from "../store/wallOpen";
import { BOARD_WS as WS, seedBoard } from "./boardFixtures";
import { act, fireEvent, renderUi, screen, tauri } from "./render";

vi.mock("../components/Terminal", () => ({ Terminal: () => <div className="terminal-pane"><textarea className="xterm-helper-textarea" aria-label="terminal" /></div> }));
vi.mock("../store/notifyGate", async (real) => ({ ...(await real<object>()), gatedNotify: vi.fn() }));
vi.mock("../lib/pictures", () => ({ pictureUrl: async (path: string) => `blob:${path}` }));

const FREE: TileScreenNow = {
  tail: "", blockTail: "", promptIdle: true, draft: false, working: false, decision: false, overlay: false, readyBox: true, boxDrawn: true,
  lastOutputAt: 0, lastInputAt: 0, holds: () => null,
};
const WORKS: TileScreenNow = { ...FREE, working: true, promptIdle: false, readyBox: false };
/** Plyloft can’t tell yet if it is ready. */
const BLANK: TileScreenNow = { ...FREE, promptIdle: null, draft: null };
type Ai = "claude" | "codex";
const ENV = { claudePath: "/c", codexPath: "/x", codexHealthy: true } as unknown as ShellEnvInfo;

/** Plyloft's window is the one in front, or another app is. */
const plyloft = (front: boolean) => {
  vi.spyOn(document, "hasFocus").mockReturnValue(front);
  act(() => void window.dispatchEvent(new Event(front ? "focus" : "blur")));
};

let now: TileScreenNow;
let talk: WallChatItem[];
let turn: "none" | "open" | "done";
let endedAt = 0;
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
  plyloft(true);
  now = FREE;
  talk = [];
  turn = "none";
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
  t.fixture("compare_tile_answer", () => ({ vendor: ai, conversation: "known", turn, answer: "Which blue?", answerKind: "text", cut: false, fromEarlierTurn: false, finishedAtMs: endedAt }));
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
const page = () => <div className="center-mode-wall"><WallPage workspaceId={WS} /></div>;


type Place = "front" | "parked" | null;
/** A chat open large with the Wall beside it, and a way to leave it. */
async function open(): Promise<(place: Place, other?: boolean) => void> {
  act(() => void (ai === "claude" ? useTiles.getState().addClaudeTile(WS, "/p") : useTiles.getState().addCodexTile(WS, "/p")));
  talk = [{ kind: "user", id: "first", text: "Hello", pastedImages: 0, files: [], queued: false }];
  turn = "done";
  starts();
  const draw = (place: Place) => <>{page()}<Tile tile={tile()} env={ENV} workspaceCwd="/p" hidden={place === null} place={place} /></>;
  act(() => putWallChats(WS, { open: [tile().id], used: [] }));
  const view = renderUi(draw("front"));
  await pass(1_000);
  return (place, other) => {
    act(() => putWallChats(WS, { open: place === "front" ? [tile().id] : [], used: [] }));
    view.rerender(other ? <p>another page</p> : draw(place));
  };
}
const box = () => field(ai === "claude" ? "Message to Claude" : "Message to Codex");
/** Written and sent, with no time in between for anything else. */
function send(text: string): void {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.keyDown(box(), { key: "Enter" });
}
const NEW = "What do you want to get done?";
const view = () => useWallChatView.getState().byTile[tile().id];
const got = (text: string) => talk.filter((i) => i.kind === "user" && i.text.includes(text)).length;
const article = () => document.querySelector<HTMLElement>(".wall-tile")!;
const rows = () => needsYouNow(Date.now()).rows;
const end = () => act(() => useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [WS]: { ...s.byWorkspace[WS]!, tiles: s.byWorkspace[WS]!.tiles.map((t) => ({ ...t, status: "crashed" as const })) } } })));
const WENT = "Your message wasn’t sent. Open it to send it.";
const saysSo = (words: string) => {
  expect(article().textContent).toContain(words);
  expect(article().querySelector(".wall-mark--needs-you")).not.toBeNull();
  expect(document.querySelectorAll(".wall-tile").length).toBe(1);
  expect(rows().map((r) => r.id)).toEqual([`tile:${tile().id}`]);
};

describe.each<Ai>(["claude", "codex"])("Send to %s, and another page at once", (which) => {
  beforeEach(() => { ai = which; });

  it.each<[string, Place, boolean]>([
    ["the Wall, or another chat", "parked", false],
    ["the Board, Terminals or another project", null, false],
    ["a page where the chat isn't drawn at all", null, true],
  ])("%s: it arrives, once", async (_, place, other) => {
    const leave = await open();
    send("Pick a colour");
    leave(place, other);
    await pass(5_000);
    expect(got("Pick a colour")).toBe(1);
    expect([view().draft, view().going, rows()]).toEqual(["", "no", []]);
    leave("front");
    await pass(20_000);
    expect(got("Pick a colour")).toBe(1);
  });

  it("with a file", async () => {
    const leave = await open();
    act(() => useWallChatView.setState((s) => ({ byTile: { ...s.byTile, [tile().id]: { ...s.byTile[tile().id], files: [{ path: "/p/notes.md", name: "notes.md" }] } } })));
    send("Read this");
    leave("parked");
    await pass(5_000);
    expect(got("/p/notes.md")).toBe(1);
    expect([view().draft, view().files]).toEqual(["", []]);
  });

  it("not ready yet: it waits on the other page too, and goes when it can", async () => {
    const leave = await open();
    now = BLANK;
    send("Pick a colour");
    leave("parked");
    await pass(4_000);
    expect(got("Pick a colour")).toBe(0);
    expect(rows()).toEqual([]);
    now = FREE;
    await pass(3_000);
    expect(got("Pick a colour")).toBe(1);
  });

  it("New chat, and the page left before its chat is ready", async () => {
    if (which === "codex") tauri().fixture("wall_box_load", () => ({ pick: { provider: "codex" } }));
    const shown = renderUi(page());
    await pass(0);
    fireEvent.change(field(NEW), { target: { value: "Pick a colour" } });
    fireEvent.keyDown(field(NEW), { key: "Enter" });
    shown.rerender(<p>another page</p>);
    starts();
    await pass(5_000);
    expect(got("Pick a colour")).toBe(1);
    expect(useWallBox.getState().byWorkspace[WS].unsent).toEqual([]);
  });

  it("it can't get there: the text stays, its tile says so in orange and the Inbox counts it once, until it is sent", async () => {
    const leave = await open();
    now = BLANK;
    send("Pick a colour");
    leave("parked");
    await pass(25_000);
    expect(view().draft).toBe("Pick a colour");
    saysSo(WENT);
    expect(rows()[0].question).toBe("not-sent");
    now = FREE;
    await pass(10_000);
    expect(got("Pick a colour")).toBe(0);
    // Back on it, nothing calls any more; its text is there, and why.
    leave("front");
    await pass(1_000);
    expect(rows()).toEqual([]);
    expect(box().value).toBe("Pick a colour");
    expect(screen.getByText(/^Not sent: Plyloft couldn’t tell/)).toBeTruthy();
    leave("parked");
    await pass(1_000);
    saysSo(WENT);
    leave("front");
    fireEvent.keyDown(box(), { key: "Enter" });
    await pass(3_000);
    expect(got("Pick a colour")).toBe(1);
    expect(article().textContent).not.toContain("wasn’t sent");
    expect(rows()).toEqual([]);
  });

  it("a question came first: that is what its tile says, then the message", async () => {
    const leave = await open();
    now = { ...FREE, decision: true };
    send("Pick a colour");
    leave("parked");
    act(() => useTiles.getState().markQuestion(tile().ptyId!, "decision"));
    await pass(12_000);
    expect(got("Pick a colour")).toBe(0);
    expect(article().textContent).not.toContain("wasn’t sent");
    expect(rows()).toHaveLength(1);
    now = FREE;
    act(() => useTiles.getState().markQuestion(tile().ptyId!, null));
    await pass(2_000);
    saysSo(WENT);
  });

  it("nobody can tell if it arrived: said the same way, and not sent again", async () => {
    const leave = await open();
    let writes = 0;
    gets = () => { writes += 1; };
    send("Pick a colour");
    leave("parked");
    await pass(40_000);
    saysSo("Plyloft can’t tell if your message arrived. Open it to look.");
    expect(writes).toBe(1);
  });

  it("the chat ended: its text goes with it when it is started again", async () => {
    const leave = await open();
    now = BLANK;
    send("Pick a colour");
    leave("parked");
    end();
    await pass(2_000);
    saysSo(WENT);
    leave("front");
    expect(screen.getByText("Your message wasn’t sent. Start the chat again to send it.")).toBeTruthy();
    const before = tile().id;
    act(() => void useTiles.getState().restartTile(before, "fresh"));
    expect(tile().id).not.toBe(before);
    expect(view().draft).toBe("Pick a colour");
    expect(useWallChatView.getState().byTile[before]).toBeUndefined();
  });

  it("the AI is at work: with the chat in front nothing calls, left like that it does, and back on it no more", async () => {
    const leave = await open();
    now = WORKS;
    send("Pick a colour");
    await pass(3_000);
    expect(got("Pick a colour")).toBe(0);
    expect(box().value).toBe("Pick a colour");
    expect(screen.getByText(/is working. You can send this when it’s done.$/)).toBeTruthy();
    expect(rows()).toEqual([]);
    expect(article().querySelector(".wall-mark--needs-you")).toBeNull();
    leave("parked");
    await pass(1_000);
    saysSo(WENT);
    leave("front");
    await pass(1_000);
    expect(rows()).toEqual([]);
    expect(article().querySelector(".wall-mark--needs-you")).toBeNull();
    expect(box().value).toBe("Pick a colour");
  });

  it("the AI is at work, and the chat was left right after the press: it calls at once", async () => {
    const leave = await open();
    now = WORKS;
    send("Pick a colour");
    leave("parked");
    await pass(3_000);
    saysSo(WENT);
  });

  it("the AI is at work, and the person goes to another app: it is counted, and no notice comes", async () => {
    await open();
    now = WORKS;
    send("Pick a colour");
    await pass(3_000);
    const notify = createWaitingNotifier();
    notify(Date.now());
    plyloft(false);
    await pass(1_000);
    saysSo(WENT);
    notify(Date.now());
    expect(gatedNotify).not.toHaveBeenCalled();
    plyloft(true);
    await pass(1_000);
    expect(rows()).toEqual([]);
  });

  it("a send that failed while another app was in front is counted until Plyloft is back", async () => {
    await open();
    now = BLANK;
    send("Pick a colour");
    plyloft(false);
    await pass(25_000);
    saysSo(WENT);
    plyloft(true);
    await pass(1_000);
    expect(rows()).toEqual([]);
    expect(box().value).toBe("Pick a colour");
  });

  it("under a file it isn't in front: counted, also on the way back to Plyloft, until the file is closed", async () => {
    await open();
    now = BLANK;
    send("Pick a colour");
    act(() => {
      useUi.getState().openReadingPanel(WS, "/p/a.ts");
      useWallOpen.setState({ panelSide: null });
    });
    expect(isWallChatCovered(WS, tile().id)).toBe(true);
    await pass(25_000);
    plyloft(false);
    plyloft(true);
    await pass(1_000);
    expect(rows()).toHaveLength(1);
    act(() => useUi.getState().closeReadingPanel(WS));
    await pass(1_000);
    expect(rows()).toEqual([]);
    expect(box().value).toBe("Pick a colour");
  });

  it("a send that really failed calls also with the chat in front", async () => {
    await open();
    now = BLANK;
    send("Pick a colour");
    await pass(25_000);
    saysSo(WENT);
  });

  it.each<[string, () => void]>([
    ["the Inbox's row", () => openWaitingSession(rows()[0])],
    ["a notice, the sidebar, While you were away", () => showTile(WS, tile().id)],
  ])("%s opens the chat on its Wall from the Board, where the text and Send are", async (_, press) => {
    const leave = await open();
    now = BLANK;
    send("Pick a colour");
    leave(null);
    act(() => useUi.setState((s) => ({ centerMode: { ...s.centerMode, [WS]: "board" } })));
    await pass(25_000);
    act(press);
    expect(useUi.getState().centerMode[WS]).toBe("wall");
    expect(useWallOpen.getState().byWorkspace[WS]).toEqual([tile().id]);
  });

  it("the chat is closed while a later try is writing: New chat doesn't say that it didn't get it", async () => {
    await open();
    let writes = 0;
    tauri().fixture("pty_write", () => { writes += 1; return new Promise((done) => setTimeout(done, 200)); });
    now = BLANK;
    send("Pick a colour");
    await pass(1_000);
    expect(view().going).toBe("waiting");
    now = FREE;
    for (let i = 0; i < 40 && !writes; i += 1) await pass(50);
    expect(writes).toBe(1);
    const { id } = tile();
    act(() => useTiles.getState().removeTile(id));
    await pass(2_000);
    expect(field(NEW).value).toBe("Pick a colour");
    expect(screen.queryByText(/before it got your message/)).toBeNull();
    expect(screen.getByText(/closed, and Plyloft can’t tell if it got your message. It’s back here.$/)).toBeTruthy();
  });

  it("the chat is closed before it left: its text is in New chat", async () => {
    await open();
    now = BLANK;
    send("Pick a colour");
    await pass(500);
    const { id } = tile();
    act(() => useTiles.getState().removeTile(id));
    await pass(2_000);
    expect(field(NEW).value).toBe("Pick a colour");
    expect(useWallChatView.getState().byTile[id]).toBeUndefined();
    expect(screen.getByText("That chat was closed before it got your message. It’s back here.")).toBeTruthy();
  });
});

describe("what calls nobody", () => {
  beforeEach(() => { ai = "claude"; });

  it("Cancel, and text changed after it wasn't sent", async () => {
    const leave = await open();
    now = BLANK;
    send("Pick a colour");
    await pass(1_000);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await pass(1_000);
    expect(rows()).toEqual([]);
    fireEvent.keyDown(box(), { key: "Enter" });
    await pass(20_000);
    expect(rows()).toHaveLength(1);
    fireEvent.change(box(), { target: { value: "Pick a colour, please" } });
    leave("parked");
    await pass(1_000);
    expect(rows()).toEqual([]);
  });
});

it("New chat that ended without its message: its tile says where the text is, and the Inbox opens the Wall", async () => {
  ai = "claude";
  gets = () => {};
  const shown = renderUi(page());
  await pass(0);
  fireEvent.change(field(NEW), { target: { value: "Pick a colour" } });
  fireEvent.keyDown(field(NEW), { key: "Enter" });
  now = BLANK;
  starts();
  await pass(1_000);
  end();
  await pass(2_000);
  saysSo("Your message wasn’t sent. It’s back in New chat.");
  act(() => useUi.setState((s) => ({ centerMode: { ...s.centerMode, [WS]: "terminals" } })));
  act(() => openWaitingSession(rows()[0]));
  expect(useUi.getState().centerMode[WS]).toBe("wall");
  shown.rerender(page());
  fireEvent.change(field(NEW), { target: { value: "Something else" } });
  await pass(1_000);
  expect(rows()).toEqual([]);
});
