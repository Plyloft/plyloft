// Cards 3.1 and 3.3: a Claude chat open on the Wall, drawn over its terminal.
// Sending is the app's own guarded one (`connectSend`), down to the bytes that
// reach the terminal; the screen and the conversation are given here.
import { moreOf } from "./chatBar";
import { ENTER_HELD } from "../lib/heldEnter";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Tile } from "../components/Tile";
import { resetBackForTests, useWallChatView } from "../store/wallChatView";
import type { CompareAnswer } from "../lib/compareIpc";
import { registerTileScreen, type TileScreenNow } from "../lib/tileScreen";
import type { WallChatItem, WallChatRead } from "../lib/wallChat";
import { focusChosen, focusTile } from "../store/tileActions";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { textSizeNow, zoomText } from "../store/textZoomStore";
import { useTiles } from "../store/tileStore";
import type { ShellEnvInfo } from "../ipc";
import { act, fireEvent, renderUi, screen, waitFor } from "./render";

const shots = vi.hoisted(() => ({ gone: false, asked: [] as [string, boolean][] }));
vi.mock("../lib/pictures", () => ({ pictureUrl: async (path: string, small: boolean) => { shots.asked.push([path, small]); if (shots.gone) throw "gone"; return `blob:${path}`; } }));
vi.mock("../components/Terminal", () => ({ Terminal: () => <div className="terminal-pane"><textarea className="xterm-helper-textarea" aria-label="terminal" /></div> }));

const FREE: TileScreenNow = {
  tail: "", blockTail: "", promptIdle: true, draft: false, working: false, decision: false, overlay: false, readyBox: true, boxDrawn: true,
  lastOutputAt: 0, lastInputAt: 0, holds: () => null,
};
const rule = "─".repeat(40);
const writing = (text: string): Partial<TileScreenNow> => ({ working: true, promptIdle: false, readyBox: false, blockTail: [`⏺ ${text}`, "", rule, "❯ ", rule, "  esc to interrupt"].join("\n") });
const user = (id: string, text: string): WallChatItem => ({ kind: "user", id, text, pastedImages: 0, files: [], queued: false });
const said = (id: string, text: string): WallChatItem => ({ kind: "assistant", id, text, done: true, isError: false });

let now: TileScreenNow | null;
let answer: CompareAnswer;
let talk: { conversation: string | null; items: WallChatItem[] };
/** Read again from further back: more of what was there before. */
let older: WallChatItem[];
let wrote: string[];
let sinceReads = 0;
let cannotRead = false;
/** What Claude makes of what it got: by itself, a message of the conversation. */
let gets: (bytes: string) => void;
let read: () => Promise<void> | void;
let writes: () => Promise<void> | void;

beforeEach(() => {
  shots.gone = false;
  shots.asked = [];
  now = FREE;
  answer = { vendor: "claude", conversation: "known", turn: "done", cut: false } as CompareAnswer;
  talk = { conversation: "c1", items: [user("u1", "Read the notes"), { kind: "tool", id: "t1", name: "Read", detail: "/p/notes.md", outcome: "done" }, said("a1", "They say **hello**.")] };
  older = [];
  wrote = [];
  sinceReads = 0;
  cannotRead = false;
  read = () => {};
  writes = () => {};
  gets = (bytes) => {
    const text = bytes.replace(/\x1b\[20[01]~/g, "").replace(/\r$/, "");
    if (bytes.endsWith("\r") && text) talk = { ...talk, items: [...talk.items, user(`sent${wrote.length}`, text)] };
  };
  resetBackForTests();
  localStorage.clear();
  act(() => { useWallChatView.setState({ byTile: {} }); useTiles.setState({ byWorkspace: {} }); });
});

function open(place: "front" | "parked" | null = "front") {
  const { id } = useTiles.getState().addClaudeTile("w", "/p");
  act(() => {
    useTiles.getState().setPtyId(id, "pty-1");
    useTiles.getState().markPromptBox("pty-1", true, true, false);
    useTiles.setState((s) => ({ byWorkspace: { w: { ...s.byWorkspace.w, tiles: s.byWorkspace.w.tiles.map((t) => ({ ...t, status: "running" as const, readiness: { lastOutputAt: 0, matcherIdle: true, leftReadyAt: 0 } })) } } as never }));
  });
  registerTileScreen(id, () => now);
  const tileNow = () => useTiles.getState().byWorkspace.w!.tiles[0];
  const draw = (at: typeof place) => <Tile tile={tileNow()} env={{ claudePath: "/c" } as unknown as ShellEnvInfo} workspaceCwd="/p" hidden={false} place={at} />;
  const view = renderUi(draw(place), {
    fixtures: {
      wall_chat_read: async (): Promise<WallChatRead> => (await read(), { conversation: talk.conversation, whole: true, items: [...older, ...talk.items], earlier: 0 }),
      // By the file's own position, whatever the page shows.
      wall_chat_mark: () => talk.conversation && { conversation: talk.conversation, at: talk.items.length },
      wall_chat_since: ({ mark }: { mark: { conversation: string; at: number } }) => { sinceReads += 1; if (cannotRead) throw new Error("not now"); if (mark.conversation !== talk.conversation) throw "lost"; return talk.items.slice(mark.at).flatMap((i) => (i.kind === "user" ? [{ text: i.text, pastedImages: i.pastedImages, pictures: i.pictures }] : [])); },
      compare_tile_answer: () => answer,
      tile_screen_block: () => null,
      connect_refused: () => undefined,
      // A text size is saved once the keys rest, which a slow run reaches.
      settings_set: ({ settings }: { settings: unknown }) => settings,
      pty_write: (a: Record<string, unknown>) => { const bytes = new TextDecoder().decode(new Uint8Array(a.data as number[])); wrote.push(bytes); gets(bytes); return writes(); },
    },
  });
  view.tauri.allowUnhandled();
  return { ...view, id, show: (at: typeof place) => view.rerender(draw(at)) };
}
const chat = () => document.querySelector<HTMLElement>(".wall-chat");
const box = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Message to Claude" });
const terminal = () => screen.getByLabelText<HTMLElement>("terminal");
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const draft = (id: string) => useWallChatView.getState().byTile[id].draft;
const files = (id: string) => useWallChatView.getState().byTile[id].files.map((f) => f.name);
const sent = () => wrote.filter((w) => w.includes("hello there"));

describe("a Claude chat of the Wall", () => {
  it("is a conversation over its own terminal, which stays there and takes no key", async () => {
    const { user: u, show } = open();
    await box();
    expect(chat()!.textContent).toContain("Read the notes");
    await waitFor(() => expect(chat()!.querySelector("strong")?.textContent).toBe("hello"));
    expect(chat()!.querySelector("summary")!.textContent).toBe("Read notes.md");
    const own = terminal();
    expect(own.closest<HTMLElement>("[inert]") ?? own.parentElement!.inert).toBeTruthy();
    // Its scrollbar's layer stays in it, under the chat.
    expect([...chat()!.parentElement!.children].filter((el) => el !== chat()).every((el) => (el as HTMLElement).style.isolation === "isolate")).toBe(true);
    await u.click(screen.getByRole("tab", { name: "Terminal" }));
    expect(chat()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(terminal()));
    await u.click(screen.getByRole("tab", { name: "Chat" }));
    const back = await box();
    await waitFor(() => expect(document.activeElement).toBe(back));
    // The press keeps the keyboard there for a few frames, long ones in a slow run.
    for (let i = 0; i < 6; i += 1) await act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    // With the arrows the keyboard stays on the tabs, and Enter goes in.
    act(() => screen.getByRole("tab", { name: "Chat" }).focus());
    await u.keyboard("{ArrowRight}");
    expect([chat(), document.activeElement]).toEqual([null, screen.getByRole("tab", { name: "Terminal", selected: true })]);
    await wait(50);
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Terminal" }));
    expect(screen.getByRole("tab", { name: "Terminal" }).getAttribute("aria-controls")).toBe(screen.getByRole("tabpanel").id);
    await u.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(terminal()));
    expect(terminal()).toBe(own);
    await u.click(screen.getByRole("tab", { name: "Chat" }));
    await box();
    show("parked");
    expect(chat()).toBeNull();
    show(null);
    expect(terminal()).toBe(own);
  });

  it("⌘= ⌘− ⌘0 in the chat change its text and its terminal's, by one setting", async () => {
    act(() => useSettings.setState({ settings: DEFAULT_SETTINGS, loaded: true }));
    const { user: u } = open();
    const field = await box();
    const text = () => chat()!.style.getPropertyValue("--wall-chat-text");
    expect([text(), textSizeNow("terminals")]).toEqual(["14px", 13]);
    await u.type(field, "hello");
    for (const [key, size] of [["=", 14], ["=", 15], ["-", 14], ["0", 13], ["+", 14]] as const) {
      expect(fireEvent.keyDown(field, { key, metaKey: true })).toBe(false);
      expect([text(), textSizeNow("terminals")]).toEqual([`${size + 1}px`, size]);
    }
    // From the conversation too; a plain = is a letter.
    fireEvent.keyDown(screen.getByRole("list", { name: "Conversation" }), { key: "=", metaKey: true });
    expect(fireEvent.keyDown(field, { key: "=" })).toBe(true);
    expect([text(), field.value]).toEqual(["16px", "hello"]);
    // Changed in the terminal, the chat comes back at that size.
    await u.click(screen.getByRole("tab", { name: "Terminal" }));
    act(() => zoomText("terminals", "in"));
    await u.click(screen.getByRole("tab", { name: "Chat" }));
    await box();
    expect(text()).toBe("17px");
    act(() => zoomText("terminals", "reset"));
    await wait(200);
  });

  it("keeps the reader's place when the text changes size", async () => {
    act(() => useSettings.setState({ settings: DEFAULT_SETTINGS, loaded: true }));
    open();
    await box();
    const list = screen.getByRole("list", { name: "Conversation" });
    let height = 1000;
    Object.defineProperties(list, { scrollHeight: { get: () => height }, clientHeight: { get: () => 200 } });
    const zoom = (key: string, to: number) => { height = to; fireEvent.keyDown(list, { key, metaKey: true }); };
    list.scrollTop = 300;
    fireEvent.scroll(list);
    zoom("=", 2000);
    expect(list.scrollTop).toBe(600);
    // At the end it stays at the end.
    list.scrollTop = 1800;
    fireEvent.scroll(list);
    zoom("0", 1000);
    expect(list.scrollTop).toBe(1000);
    await wait(200);
  });

  it("isn't drawn in Terminals", async () => {
    open(null);
    await wait(50);
    expect(chat()).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("the keyboard asked for in the tile goes to the box of the chat", async () => {
    const { id } = open();
    const field = await box();
    act(() => focusTile(id));
    await waitFor(() => expect(document.activeElement).toBe(field));
  });

  it.each([
    ["a question", { decision: true }],
    ["a screen it doesn't know", { boxDrawn: false }],
    ["no screen", null],
  ])("%s shows the real terminal, and the text stays for after", async (_, over) => {
    const { user: u } = open();
    await u.type(await box(), "hello there");
    now = over && { ...FREE, ...over };
    await waitFor(() => expect(chat()).toBeNull(), { timeout: 2000 });
    await waitFor(() => expect(document.activeElement).toBe(terminal()));
    expect(screen.queryByRole("button", { name: /Show/ })).toBeNull();
    now = FREE;
    expect((await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Message to Claude" }, { timeout: 2000 })).value).toBe("hello there");
    expect(wrote).toEqual([]);
  });

  it("a question asked while the chat was closed is never covered, not for a frame", async () => {
    const { show } = open();
    await box();
    show("parked");
    now = { ...FREE, decision: true };
    show("front");
    expect(chat()).toBeNull();
  });

  it("without the conversation it is the terminal", async () => {
    talk = { conversation: null, items: [] };
    open();
    await wait(300);
    expect(chat()).toBeNull();
  });

  it("the first question says that the chat comes back, the next ones don't", async () => {
    const line = "Back to the chat after you answer";
    open();
    await box();
    now = { ...FREE, decision: true };
    // A sentence, above the terminal: not among the header's buttons.
    expect((await screen.findByText(line)).closest(".wall-chat-bar")).toBeNull();
    now = { ...FREE, boxDrawn: false };
    await wait(700);
    expect(screen.queryByText(line), "it stays while Claude draws again").not.toBeNull();
    now = FREE;
    await screen.findByRole("textbox", { name: "Message to Claude" }, { timeout: 2000 });
    now = { ...FREE, decision: true };
    await waitFor(() => expect(chat()).toBeNull());
    await wait(200);
    expect(screen.queryByText(line)).toBeNull();
  });

  it("the lines being written show until the conversation has them, never both", async () => {
    open();
    await box();
    now = { ...FREE, ...writing("Pears are old") };
    await waitFor(() => expect(chat()!.querySelector("pre")?.textContent).toBe("Pears are old"));
    now = FREE;
    await wait(400);
    expect(chat()!.querySelector("pre")?.textContent).toBe("Pears are old");
    // Every redraw, also one that lasts a moment.
    let twice = 0;
    const watch = new MutationObserver(() => { twice += Number((chat()!.textContent!.match(/Pears are old/g) ?? []).length > 1); });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    talk = { conversation: "c1", items: [...talk.items, user("u2", "pears"), said("a2", "Pears are old")] };
    await waitFor(() => expect(chat()!.querySelector("pre")).toBeNull());
    watch.disconnect();
    expect(twice).toBe(0);
    expect(chat()!.textContent!.match(/Pears are old/g)).toHaveLength(1);
  });
});

describe("a message from the chat", () => {
  it("three presses are one message, and the box empties once it left", async () => {
    const { user: u } = open();
    const field = await box();
    await u.type(field, "hello there");
    for (let i = 0; i < 3; i += 1) fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(field.value).toBe(""));
    expect(sent()).toHaveLength(1);
  });

  it("after Send with the mouse the next words go in the same box, unless the person goes elsewhere", async () => {
    let arrive = () => {};
    const { user: u } = open();
    const field = await box();
    for (const away of [false, true]) {
      writes = () => new Promise<void>((r) => { arrive = r; });
      await u.type(field, "hello there");
      await u.click(screen.getByRole("button", { name: "Send" }));
      expect(document.activeElement).toBe(field);
      const other = moreOf(useTiles.getState().byWorkspace.w!.tiles[0].id);
      if (away) act(() => other.focus());
      await waitFor(() => expect(wrote.length).toBeGreaterThan(0));
      await act(async () => arrive());
      writes = () => {};
      await act(async () => arrive());
      await waitFor(() => expect(field.value).toBe(""));
      expect(document.activeElement).toBe(away ? other : field);
    }
  });

  it("given the keyboard after an Enter, it holds the next one until the person does something there", async () => {
    const { user: u, id } = open();
    const field = await box();
    const back = async (give = focusTile) => {
      act(() => moreOf(useTiles.getState().byWorkspace.w!.tiles[0].id).focus());
      // As the one that closed a chat.
      fireEvent.keyDown(document.activeElement!, { key: "Enter" });
      act(() => give(id));
      await waitFor(() => expect(document.activeElement).toBe(field));
    };
    act(() => useWallChatView.setState((s) => ({ byTile: { ...s.byTile, [id]: { ...s.byTile[id], draft: "hello there" } } })));
    await back();
    fireEvent.keyDown(field, { key: "Enter", repeat: true });
    expect(screen.queryByText(ENTER_HELD)).toBeNull();
    await u.keyboard("{Enter}{Enter}");
    expect(screen.getByText(ENTER_HELD)).toBeTruthy();
    await wait(50);
    expect([field.value, wrote]).toEqual(["hello there", []]);
    await u.keyboard("{ArrowLeft}");
    expect(screen.queryByText(ENTER_HELD)).toBeNull();
    // Away and back, and a press in it.
    await back();
    await u.click(field);
    await u.keyboard("{Enter}");
    await waitFor(() => expect(sent()).toHaveLength(1));
    // The chat the person chose sends at once.
    await waitFor(() => expect(field.value).toBe(""));
    await u.type(field, "hello there");
    await back(focusChosen);
    await u.keyboard("{Enter}");
    await waitFor(() => expect(sent()).toHaveLength(2));
  });

  it("holds none for a new line, a press that chose the chat and is held down, or a message on its way", async () => {
    const { user: u, id } = open();
    const field = await box();
    const away = (over: object = {}) => {
      act(() => moreOf(useTiles.getState().byWorkspace.w!.tiles[0].id).focus());
      fireEvent.keyDown(document.activeElement!, { key: "Enter", ...over });
    };
    await u.type(field, "hello there");
    away({ shiftKey: true });
    act(() => field.focus());
    await u.keyboard("{Enter}");
    await waitFor(() => expect(sent()).toHaveLength(1));
    await waitFor(() => expect(field.value).toBe(""));
    await u.type(field, "hello there");
    away();
    act(() => focusChosen(id));
    fireEvent.keyDown(document.activeElement!, { key: "Enter", repeat: true });
    await waitFor(() => expect(document.activeElement).toBe(field));
    let arrive = () => {};
    writes = () => new Promise<void>((r) => { arrive = r; });
    await u.keyboard("{Enter}");
    await waitFor(() => expect(sent()).toHaveLength(2));
    // Its words are still there while it goes.
    expect(field.value).toBe("hello there");
    away();
    act(() => field.focus());
    await u.keyboard("{Enter}");
    expect(screen.queryByText(ENTER_HELD)).toBeNull();
    writes = () => {};
    await act(async () => arrive());
    await waitFor(() => expect(field.value).toBe(""));
    expect(sent()).toHaveLength(2);
  });

  it("while Claude works it isn't taken, and the text stays", async () => {
    const { user: u } = open();
    now = { ...FREE, working: true, promptIdle: false, readyBox: false };
    const field = await box();
    await u.type(field, "hello there{Enter}");
    await screen.findByText("Claude is working. You can send this when it’s done.");
    expect(field.value).toBe("hello there");
    expect(wrote).toEqual([]);
  });

  it("while Plyloft can't tell it waits by itself, then leaves once", async () => {
    const { user: u } = open();
    now = { ...FREE, promptIdle: null, draft: null };
    const field = await box();
    await u.type(field, "hello there{Enter}");
    await screen.findByText("Waiting for Claude to be ready…");
    expect(wrote).toEqual([]);
    now = FREE;
    await waitFor(() => expect(field.value).toBe(""), { timeout: 2000 });
    expect(sent()).toHaveLength(1);
  });

  it.each([
    ["a question", { decision: true }],
    ["text of the person in the terminal", { draft: true, readyBox: false }],
    ["work", { working: true, promptIdle: false, readyBox: false }],
  ])("%s coming while it waits holds it for good", async (_, over) => {
    const { user: u, id } = open();
    now = { ...FREE, promptIdle: null, draft: null };
    await u.type(await box(), "hello there{Enter}");
    await screen.findByText("Waiting for Claude to be ready…");
    now = { ...FREE, ...over };
    await waitFor(() => expect(screen.queryByText("Waiting for Claude to be ready…")).toBeNull(), { timeout: 2000 });
    now = FREE;
    await wait(1200);
    expect(wrote).toEqual([]);
    expect(useWallChatView.getState().byTile[id].draft).toBe("hello there");
  });

  it("Cancel, and taking its terminal, keep it here", async () => {
    const { user: u, id } = open();
    now = { ...FREE, promptIdle: null, draft: null };
    const field = await box();
    await u.type(field, "hello there{Enter}");
    await u.click(await screen.findByRole("button", { name: "Cancel" }));
    await screen.findByRole("button", { name: "Send" });
    fireEvent.keyDown(field, { key: "Enter" });
    await screen.findByText("Waiting for Claude to be ready…");
    await u.click(screen.getByRole("tab", { name: "Terminal" }));
    now = FREE;
    await wait(700);
    expect(wrote).toEqual([]);
    expect(useWallChatView.getState().byTile[id].draft).toBe("hello there");
  });

  it("Stop is an Esc while Claude works, and nothing when it asks", async () => {
    const { user: u } = open();
    now = { ...FREE, working: true, promptIdle: false, readyBox: false };
    const stop = await screen.findByRole("button", { name: "Stop" });
    now = { ...FREE, working: true, decision: true };
    fireEvent.click(stop);
    await wait(100);
    expect(wrote).toEqual([]);
    now = { ...FREE, working: true, promptIdle: false, readyBox: false };
    await u.click(await screen.findByRole("button", { name: "Stop" }, { timeout: 2000 }));
    await waitFor(() => expect(wrote).toEqual(["\x1b"]));
  });
});

// What comes after the write: written isn't sent.
describe("until the conversation has it", () => {
  const LEFT = "Not sent yet: your message is in Claude’s box. Press Enter there.";
  const box24 = (text: string) => ["", rule, `❯ ${text}`, rule].join("\n");
  const held = (text: string): TileScreenNow => ({ ...FREE, draft: true, readyBox: false, blockTail: box24(text) });

  it("an Enter that Claude drops with a picture is pressed once more, on that very text", async () => {
    const { user: u, id } = open();
    gets = (bytes) => {
      if (bytes !== "\r") now = held("hello there [Image #1]");
      else { now = FREE; talk = { ...talk, items: [...talk.items, { ...user("u9", "hello there [Image #1]"), pastedImages: 1, pictures: ["/p/a.png"] } as WallChatItem] }; }
    };
    await u.type(await box(), "hello there /p/a.png{Enter}");
    await waitFor(() => expect(wrote.filter((w) => w === "\r")).toHaveLength(1), { timeout: 4000 });
    await waitFor(() => expect(draft(id)).toBe(""), { timeout: 2000 });
    expect(sent()).toHaveLength(1);
  });

  it("when it stays in Claude's box the terminal shows, says so, and the text goes once it was sent there", async () => {
    const { user: u, id } = open();
    gets = () => { now = held("hello there"); };
    await u.type(await box(), "hello there{Enter}");
    await screen.findByText(LEFT, {}, { timeout: 9000 });
    expect(chat()).toBeNull();
    expect(draft(id)).toBe("hello there");
    now = { ...FREE, lastInputAt: Date.now() };
    talk = { ...talk, items: [...talk.items, user("u9", "hello there")] };
    await waitFor(() => expect(draft(id)).toBe(""), { timeout: 2000 });
    expect(sent()).toHaveLength(1);
  }, 15_000);

  it("Claude closing right after the write leaves the text here", async () => {
    const { user: u, id } = open();
    gets = () => { useTiles.setState((s) => ({ byWorkspace: { w: { ...s.byWorkspace.w!, tiles: s.byWorkspace.w!.tiles.map((t) => ({ ...t, status: "exited" as const })) } } as never })); };
    await u.type(await box(), "hello there{Enter}");
    await wait(600);
    expect(sent()).toHaveLength(1);
    expect(draft(id)).toBe("hello there");
  });

  it("older messages shown while it is on its way aren't it", async () => {
    const { user: u, id } = open();
    gets = () => { older = [user("o1", "hello there"), user("o2", "older")]; };
    await u.type(await box(), "hello there{Enter}");
    await waitFor(() => expect(chat()!.textContent).toContain("older"));
    await wait(400);
    expect(draft(id)).toBe("hello there");
  });

  it("stopped early, with the text back in Claude's box: it isn't sent again", async () => {
    const { user: u, id } = open();
    gets = (bytes) => { now = bytes === "\x1b" ? held("hello there") : { ...FREE, working: true, promptIdle: false, readyBox: false }; };
    await u.type(await box(), "hello there{Enter}");
    await u.click(await screen.findByRole("button", { name: "Stop" }));
    await waitFor(() => expect(wrote).toContain("\x1b"));
    await screen.findByText(LEFT, {}, { timeout: 4000 });
    await wait(1000);
    expect(wrote.filter((w) => w === "\r")).toEqual([]);
    expect(draft(id)).toBe("hello there");
  }, 10_000);

  it("a dropped Enter is pressed once, never twice", async () => {
    const { user: u } = open();
    let entered = false;
    gets = (bytes) => {
      if (bytes !== "\r") now = held("hello there");
      else if (!entered) { entered = true; now = FREE; setTimeout(() => (now = held("hello there")), 700); }
    };
    await u.type(await box(), "hello there{Enter}");
    await screen.findByText(LEFT, {}, { timeout: 8000 });
    expect(wrote.filter((w) => w === "\r")).toHaveLength(1);
  }, 12_000);

  it("a picture's message the person sends by hand from the terminal has arrived, and the chat comes back", async () => {
    const { user: u, id } = open();
    gets = (bytes) => { if (bytes !== "\r") now = held("hello there [Image #1]"); };
    await u.type(await box(), "hello there /p/a.png{Enter}");
    await screen.findByText(LEFT, {}, { timeout: 9000 });
    now = { ...FREE, lastInputAt: Date.now() };
    talk = { ...talk, items: [...talk.items, { ...user("u9", "hello there [Image #1]"), pastedImages: 1, pictures: ["/p/a.png"] } as WallChatItem] };
    await waitFor(() => expect(draft(id)).toBe(""), { timeout: 2000 });
    await box();
  }, 15_000);

  it("when it can't tell it says so, with the two ways on, and sends again only on that press", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      open();
      gets = () => {};
      const field = await box();
      fireEvent.change(field, { target: { value: "hello there" } });
      fireEvent.keyDown(field, { key: "Enter" });
      await act(() => vi.advanceTimersByTimeAsync(17_000));
      expect(screen.getByText("Plyloft can’t tell if this arrived.")).toBeTruthy();
      expect(field.value).toBe("hello there");
      fireEvent.keyDown(field, { key: "Enter" });
      await act(() => vi.advanceTimersByTimeAsync(2_000));
      expect(sent()).toHaveLength(1);
      expect(screen.getByRole("button", { name: "Open the terminal" })).toBeTruthy();
      gets = (bytes) => { if (bytes.includes("hello")) talk = { ...talk, items: [...talk.items, user("again", "hello there")] }; };
      fireEvent.click(screen.getByRole("button", { name: "Send again" }));
      await act(() => vi.advanceTimersByTimeAsync(3_000));
      expect(sent()).toHaveLength(2);
      expect(field.value).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["/clear", "!ls"])("%s isn't sent as words: it says where commands run, and stays", async (command) => {
    const { user: u, id } = open();
    await u.type(await box(), `${command}{Enter}`);
    await screen.findByText("Commands run in the terminal.");
    expect(wrote).toEqual([]);
    await u.click(screen.getByRole("button", { name: "Open the terminal" }));
    expect(chat()).toBeNull();
    expect(draft(id)).toBe(command);
  });

  it("text left in Claude's box holds it, with the way to the terminal", async () => {
    const { user: u, id } = open();
    const field = await box();
    now = held("something of before");
    act(() => useTiles.getState().markPromptBox("pty-1", true, false, true));
    await u.type(field, "hello there{Enter}");
    await screen.findByText("Claude's box has text you typed. Send it or clear it first.");
    expect(wrote).toEqual([]);
    await u.click(screen.getByRole("button", { name: "Open the terminal" }));
    expect(chat()).toBeNull();
    expect(draft(id)).toBe("hello there");
  });

  it("after an answer the chat comes back by itself, and takes no keyboard from elsewhere", async () => {
    const { container } = open();
    await box();
    const other = container.ownerDocument.body.appendChild(document.createElement("input"));
    now = { ...FREE, decision: true, boxDrawn: false, readyBox: false, promptIdle: false };
    await waitFor(() => expect(chat()).toBeNull());
    other.focus();
    now = FREE;
    await box();
    expect(document.activeElement).toBe(other);
    other.remove();
  });

  it("a message is followed only in its own tile, never in a later one with the same terminal's name", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { id } = open();
      gets = () => {};
      const field = await box();
      fireEvent.change(field, { target: { value: "hello there" } });
      fireEvent.keyDown(field, { key: "Enter" });
      await act(() => vi.advanceTimersByTimeAsync(3_000));
      expect(sinceReads).toBeGreaterThan(0);
      act(() => useTiles.setState((s) => ({ byWorkspace: { w: { ...s.byWorkspace.w, tiles: s.byWorkspace.w!.tiles.map((t) => (t.id === id ? { ...t, id: "another" } : t)) } } as never })));
      await act(() => vi.advanceTimersByTimeAsync(500));
      const before = sinceReads;
      await act(() => vi.advanceTimersByTimeAsync(3_000));
      expect(sinceReads).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it("another conversation meanwhile: nothing is sent again by itself, and the text can be sent anew", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      open();
      gets = () => {};
      const field = await box();
      fireEvent.change(field, { target: { value: "hello there" } });
      fireEvent.keyDown(field, { key: "Enter" });
      await act(() => vi.advanceTimersByTimeAsync(17_000));
      talk = { conversation: "c2", items: [] };
      const again = screen.queryByRole("button", { name: "Send again" });
      if (again) fireEvent.click(again);
      await act(() => vi.advanceTimersByTimeAsync(4_000));
      expect(sent()).toHaveLength(1);
      expect(field.value).toBe("hello there");
      expect(screen.getByText("Plyloft can’t tell if this arrived.")).toBeTruthy();
      expect(screen.getByRole<HTMLButtonElement>("button", { name: "Send" }).disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a conversation that can't be read when it is sent again: nothing is written, and it can be pressed again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      open();
      gets = () => {};
      const field = await box();
      fireEvent.change(field, { target: { value: "hello there" } });
      fireEvent.keyDown(field, { key: "Enter" });
      await act(() => vi.advanceTimersByTimeAsync(17_000));
      const before = sinceReads;
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(sinceReads - before, "one read every 2 s").toBeLessThanOrEqual(5);
      cannotRead = true;
      const pressedAt = sinceReads;
      fireEvent.click(screen.getByRole("button", { name: "Send again" }));
      await act(() => vi.advanceTimersByTimeAsync(300));
      expect(sinceReads, "read at once").toBeGreaterThan(pressedAt);
      await act(() => vi.advanceTimersByTimeAsync(3_000));
      expect(sent()).toHaveLength(1);
      expect(screen.getByText("Plyloft can’t tell if this arrived.")).toBeTruthy();
      // It had arrived: said as soon as it can be read, and not sent again.
      cannotRead = false;
      talk = { ...talk, items: [...talk.items, user("late", "hello there")] };
      await act(() => vi.advanceTimersByTimeAsync(3_000));
      expect([sent().length, field.value]).toEqual([1, ""]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a path at the start is no command", async () => {
    const { user: u } = open();
    await u.type(await box(), "/tmp/a hello there{Enter}");
    await waitFor(() => expect(sent()).toHaveLength(1));
  });

  it("a path dropped while it waits is still there after", async () => {
    const { user: u, id } = open();
    now = { ...FREE, promptIdle: null, draft: null };
    await u.type(await box(), "hello there{Enter}");
    await screen.findByText("Waiting for Claude to be ready…");
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.assign(drop, { dataTransfer: { types: ["application/x-atelier-path"], getData: (t: string) => (t === "application/x-atelier-path" ? "/p/b.md" : ""), files: [] } });
    act(() => void document.querySelector(".wall-chat-bar")!.dispatchEvent(drop));
    expect(files(id)).toEqual(["b.md"]);
    now = FREE;
    await waitFor(() => expect(sent()).toHaveLength(1), { timeout: 2000 });
    await waitFor(() => expect(draft(id)).toBe(""));
    expect(files(id)).toEqual(["b.md"]);
    expect(sent()[0]).not.toContain("b.md");
  });

  it("the Enter that ends a word of an input method sends nothing, nor one held down", async () => {
    const { user: u } = open();
    const field = await box();
    await u.type(field, "hello there");
    fireEvent.keyDown(field, { key: "Enter", keyCode: 229 });
    fireEvent.keyDown(field, { key: "Enter", repeat: true });
    await wait(300);
    expect(wrote).toEqual([]);
  });

  it("closed and opened again while it is on its way, a second Enter sends nothing", async () => {
    const { user: u, show } = open();
    gets = () => {};
    let go = () => {};
    writes = () => new Promise<void>((r) => (go = r));
    await u.type(await box(), "hello there{Enter}");
    await waitFor(() => expect(sent()).toHaveLength(1));
    show("parked");
    show("front");
    fireEvent.keyDown(await box(), { key: "Enter" });
    await wait(600);
    go();
    expect(sent()).toHaveLength(1);
  });

  it("a slow read of the conversation never keeps a question covered", async () => {
    open();
    await box();
    let go = () => {};
    read = () => new Promise<void>((r) => (go = r));
    await wait(700);
    now = { ...FREE, decision: true };
    await waitFor(() => expect(chat()).toBeNull(), { timeout: 600 });
    go();
  });

  it("a conversation that can't be read any more gives way to the terminal", async () => {
    open();
    await box();
    read = () => Promise.reject(new Error("no"));
    await waitFor(() => expect(chat()).toBeNull(), { timeout: 3000 });
    read = () => {};
    await box();
  });
});

describe("files of a Claude chat's message", () => {
  const SHOT = "/c/dropped/15c9c57e-ec77-45f4-a68d-ec34e7bdb65f-Shot.png";
  // jsdom's File has no `arrayBuffer`.
  beforeAll(() => { File.prototype.arrayBuffer = async () => new Uint8Array([120]).buffer; });
  const file = (name: string, type: string) => new File(["x"], name, { type });
  const data = (files: File[], text: Record<string, string> = {}) => ({ types: [...(files.length ? ["Files"] : []), ...Object.keys(text)], files, items: [], getData: (t: string) => text[t] ?? "" });
  const listed = () => [...document.querySelectorAll(".wall-chat .wall-box-files li > span")].map((x) => x.textContent);
  const opened = () => {
    const its = open();
    its.tauri.fixture("fs_open_dropped", () => ({ path: "/p/docs/notes.md", inside: true }));
    its.tauri.fixture("fs_save_dropped_file", () => SHOT);
    its.tauri.fixture("wall_box_gone", () => []);
    return its;
  };

  it("dropped or pasted they wait in the box by name, and go with the words on one press", async () => {
    const { user: u, id } = opened();
    await box();
    fireEvent.dragOver(chat()!, { dataTransfer: data([file("notes.md", "text/markdown")]) });
    expect(chat()!.dataset.over).toBe("true");
    fireEvent.drop(chat()!, { dataTransfer: data([file("notes.md", "text/markdown")]) });
    expect(chat()!.dataset.over).toBeUndefined();
    await waitFor(() => expect(listed()).toEqual(["notes.md"]));
    expect(document.activeElement).toBe(await box());
    fireEvent.paste(await box(), { clipboardData: data([file("Shot.png", "image/png")]) });
    await waitFor(() => expect(listed()).toEqual(["notes.md", expect.stringMatching(/^Pasted image .*\.png$/)]));
    // Its copy beside its words is text, pasted by the field itself.
    fireEvent.paste(await box(), { clipboardData: data([file("page.png", "image/png")], { "text/plain": "words" }) });
    await wait(50);
    expect(listed()).toHaveLength(2);
    expect(wrote).toEqual([]);
    await u.type(await box(), "hello there{Enter}");
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toContain(`hello there\n'/p/docs/notes.md' '${SHOT}'`);
    await waitFor(() => expect(files(id)).toEqual([]));
    // In the conversation: the names and the picture, never where they are.
    expect(await screen.findByRole("button", { name: "Open Shot.png" })).toBeTruthy();
    expect(chat()!.textContent).toContain("notes.md");
    expect(chat()!.textContent).not.toMatch(/\/c\/|\/p\/docs/);
  });

  it("a file alone can be sent, one removed doesn't go, and one that went is said", async () => {
    const { user: u, tauri: t } = opened();
    await box();
    fireEvent.drop(chat()!, { dataTransfer: data([], { "application/x-atelier-path": "/p/a.md", "text/plain": "/p/a.md" }) });
    fireEvent.drop(chat()!, { dataTransfer: data([], { "application/x-atelier-path": "/p/b.md" }) });
    fireEvent.drop(chat()!, { dataTransfer: data([], { "application/x-atelier-path": "/p/b.md" }) });
    expect(listed()).toEqual(["a.md", "b.md"]);
    await u.click(screen.getByRole("button", { name: "Remove a.md" }));
    t.fixture("wall_box_gone", ({ paths }: { paths: string[] }) => paths);
    await u.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText(/b\.md isn’t there any more/);
    expect(wrote).toEqual([]);
    t.fixture("wall_box_gone", () => []);
    await u.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(wrote.join("")).toContain("'/p/b.md'"));
    expect(wrote.join("")).not.toContain("a.md");
  });

  it("a file can't be taken away once its message is going", async () => {
    const { user: u } = opened();
    await box();
    fireEvent.drop(chat()!, { dataTransfer: data([], { "application/x-atelier-path": "/p/a.md" }) });
    now = null as unknown as TileScreenNow;
    await u.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByRole("button", { name: "Cancel" });
    expect(listed()).toEqual(["a.md"]);
    expect(screen.queryByRole("button", { name: "Remove a.md" })).toBeNull();
    await u.click(screen.getByRole("button", { name: "Cancel" }));
    await screen.findByRole("button", { name: "Remove a.md" });
    expect(wrote).toEqual([]);
  });

  it("words dropped over the conversation join the ones written", async () => {
    const { user: u, id } = opened();
    await u.type(await box(), "See");
    fireEvent.drop(chat()!, { dataTransfer: data([], { "text/plain": "these words" }) });
    expect(draft(id)).toBe("See these words");
    // Over the field they go where they are dropped: the browser's own.
    fireEvent.drop(await box(), { dataTransfer: data([], { "text/plain": "more" }) });
    expect(draft(id)).toBe("See these words");
    expect(wrote).toEqual([]);
  });

  it("a picture is small, whole once pressed, and one that went says so", async () => {
    talk.items = [{ ...user("p1", "[Image #1]"), pastedImages: 1, pictures: [SHOT] } as WallChatItem];
    const { user: u, unmount } = opened();
    await u.click(await screen.findByRole("button", { name: "Open Shot.png" }));
    expect(chat()!.textContent).not.toMatch(/Image #1|1 image/);
    expect((await screen.findByRole("img", { name: "Shot.png" })).closest(".tile"), "over the window, not in the chat").toBeNull();
    expect(shots.asked).toEqual([[SHOT, true], [SHOT, false]]);
    await u.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("img", { name: "Shot.png" })).toBeNull());
    unmount();
    shots.gone = true;
    open();
    await screen.findByText("Shot.png isn’t there any more");
  });
});
