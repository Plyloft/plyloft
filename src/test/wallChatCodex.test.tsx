// Card 3.2: a Codex terminal open on the Wall, drawn as a chat like Claude's
// (`wallChat.test.tsx`). Here is only what isn't the same.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Tile } from "../components/Tile";
import type { ShellEnvInfo } from "../ipc";
import type { CompareAnswer } from "../lib/compareIpc";
import { setPlatformForTests } from "../lib/platform";
import { registerTileScreen, type TileScreenNow } from "../lib/tileScreen";
import type { WallChatItem, WallChatRead } from "../lib/wallChat";
import { sendRoleMessage } from "../store/connectSend";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { textSizeNow } from "../store/textZoomStore";
import { useTiles } from "../store/tileStore";
import { setWallOpen, wallChatOf } from "../store/wallOpen";
import { useUi } from "../store/uiStore";
import { useWorkspaces } from "../store/workspaceStore";
import { TILE_SHOWN_EVENT } from "../store/tileActions";
import { useWallBox } from "../store/wallBox";
import { chatViewOf, resetBackForTests, setChatView, useWallChatView } from "../store/wallChatView";
import { act, fireEvent, renderUi, screen, waitFor } from "./render";

vi.mock("../lib/pictures", () => ({ pictureUrl: async (path: string) => `blob:${path}` }));
vi.mock("../components/Terminal", () => ({ Terminal: () => <div className="terminal-pane"><textarea className="xterm-helper-textarea" aria-label="terminal" /></div> }));

const FREE: TileScreenNow = {
  tail: "› Ask Codex", blockTail: "› Ask Codex", promptIdle: true, draft: false, working: false, decision: false, overlay: false, readyBox: true, boxDrawn: true,
  lastOutputAt: 0, lastInputAt: 0, holds: () => null,
};
const WORKS: TileScreenNow = { ...FREE, working: true, promptIdle: false, readyBox: false };
const TRUST: TileScreenNow = { ...FREE, tail: "Do you trust this folder?", decision: true, boxDrawn: false, readyBox: false, promptIdle: false };
const UNCLEAR = "Plyloft can’t tell which conversation this is. Go on in this terminal, or open a new chat.";
const user = (id: string, text: string): WallChatItem => ({ kind: "user", id, text, pastedImages: 0, files: [], queued: false });
const said = (id: string, text: string): WallChatItem => ({ kind: "assistant", id, text, done: true, isError: false });

let now: TileScreenNow | null;
let talk: Pick<WallChatRead, "conversation" | "items" | "unclear">;
let wrote: string[];
let turn: CompareAnswer["turn"];

// jsdom's File has no `arrayBuffer`.
beforeAll(() => { File.prototype.arrayBuffer = async () => new Uint8Array([120]).buffer; });
beforeEach(() => {
  now = FREE;
  talk = { conversation: "c1", items: [user("u1", "Read the notes"), said("a1", "They say hello.")] };
  wrote = [];
  turn = "done";
  resetBackForTests();
  localStorage.clear();
  act(() => { useWallBox.setState({ byWorkspace: {} }); useWallChatView.setState({ byTile: {} }); useTiles.setState({ byWorkspace: {} }); });
});

/** `sending`: what the Wall's box opened it for. */
function open(sending?: string) {
  const { id } = useTiles.getState().addCodexTile("w", "/p");
  act(() => {
    useTiles.getState().setPtyId(id, "pty-1");
    useTiles.getState().markPromptBox("pty-1", true, true, false);
    useTiles.setState((s) => ({ byWorkspace: { w: { ...s.byWorkspace.w, tiles: s.byWorkspace.w!.tiles.map((t) => ({ ...t, status: "running" as const, readiness: { lastOutputAt: 0, matcherIdle: true, leftReadyAt: 0 } })) } } as never }));
    if (sending) unsent(id, sending);
  });
  registerTileScreen(id, () => now);
  const tile = useTiles.getState().byWorkspace.w!.tiles[0];
  const view = renderUi(<Tile tile={tile} env={{ codexPath: "/c", codexHealthy: true } as unknown as ShellEnvInfo} workspaceCwd="/p" hidden={false} place="front" />, {
    fixtures: {
      wall_chat_read: (): WallChatRead => ({ whole: true, earlier: 0, ...talk }),
      wall_chat_mark: () => talk.conversation && { conversation: talk.conversation, at: talk.items.length },
      wall_chat_since: ({ mark }: { mark: { at: number } }) => talk.items.slice(mark.at).flatMap((i) => (i.kind === "user" ? [{ text: i.text, pastedImages: i.pastedImages, pictures: i.pictures ?? [] }] : [])),
      compare_tile_answer: () => ({ vendor: "codex", conversation: "known", turn, cut: false }) as CompareAnswer,
      tile_screen_block: () => null,
      wall_box_gone: () => [],
      connect_refused: () => undefined,
      pty_write: (a: Record<string, unknown>) => {
        const bytes = new TextDecoder().decode(new Uint8Array(a.data as number[]));
        wrote.push(bytes);
        const text = bytes.replace(/\x1b\[20[01]~/g, "").replace(/\r$/, "");
        if (bytes.endsWith("\r") && text) talk = { ...talk, items: [...talk.items, user(`sent${wrote.length}`, text)] };
      },
    },
  });
  view.tauri.allowUnhandled();
  return { ...view, id };
}
function unsent(tileId: string, text: string | null, why: string | null = null) {
  const list = text === null ? [] : [{ tileId, text, files: [], why }];
  useWallBox.setState({ byWorkspace: { w: { unsent: list } } } as never);
}
const chat = () => document.querySelector<HTMLElement>(".wall-chat");
const box = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Message to Codex" });
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

describe("a Codex chat of the Wall", () => {
  it("is a conversation over its own terminal, by its own name", async () => {
    const { user: u } = open();
    const field = await box();
    expect(field.placeholder).toBe("Message Codex");
    expect(chat()!.textContent).toContain("They say hello.");
    now = WORKS;
    await screen.findByText("Codex is working…");
    now = FREE;
    await waitFor(() => expect(screen.queryByText("Codex is working…")).toBeNull(), { timeout: 2000 });
    await u.type(field, "hello there{Enter}");
    await waitFor(() => expect(field.value).toBe(""), { timeout: 3000 });
    expect(wrote.filter((w) => w.includes("hello there"))).toHaveLength(1);
    expect(document.body.textContent).not.toContain("Claude");
  });

  // /new and a pick in /resume retire Compare and Connect there for good; the
  // person's own chat goes on once Codex's file says which conversation it is.
  it.each([["/new", {}], ["/resume", { connectResumePty: "pty-1" }]])("after %s it takes messages again only once the conversation is known", async (_, more) => {
    const { user: u } = open();
    const field = await box();
    const change = (to: object) => act(() => useTiles.setState((s) => ({ byWorkspace: { w: { ...s.byWorkspace.w, tiles: s.byWorkspace.w!.tiles.map((t) => ({ ...t, ...to })) } } as never })));
    change({ newConversation: true, codexChange: { generation: 1 }, cliSessionId: undefined, ...more });
    await u.type(field, "too early{Enter}");
    await wait(1000);
    expect(wrote).toEqual([]);
    change({ cliSessionId: "c1" });
    await waitFor(() => expect(field.value).toBe(""), { timeout: 4000 });
    expect(wrote.filter((w) => w.includes("too early"))).toHaveLength(1);
    expect(await sendRoleMessage("pty-1", "a role", () => null)).toBe("Can't tell if Codex is ready. Click its tile and try again.");
    expect(wrote.join("")).not.toContain("a role");
  });

  // A /new Plyloft hasn't noticed yet: what it knows is of the one before.
  it.each([["the first conversation", {}], ["one after /new", { newConversation: true, codexChange: { generation: 1 } }]])("on Codex's start screen nothing goes into %s", async (_, more) => {
    const { user: u } = open();
    const field = await box();
    act(() => useTiles.setState((s) => ({ byWorkspace: { w: { ...s.byWorkspace.w, tiles: s.byWorkspace.w!.tiles.map((t) => ({ ...t, cliSessionId: "c1", ...more })) } } as never })));
    now = { ...FREE, startScreen: true };
    await u.type(field, "for the one before{Enter}");
    await wait(1000);
    expect(wrote).toEqual([]);
    expect(field.value).toBe("for the one before");
    now = FREE;
    await waitFor(() => expect(wrote.filter((w) => w.includes("for the one before"))).toHaveLength(1), { timeout: 4000 });
  });

  // Plyloft types the name as /rename, and Codex writes the conversation then.
  it("the first message goes into an empty chat that was given a name", async () => {
    talk = { conversation: "c1", items: [] };
    turn = "none";
    const { user: u } = open();
    const field = await box();
    act(() => useTiles.setState((s) => ({ byWorkspace: { w: { ...s.byWorkspace.w, tiles: s.byWorkspace.w!.tiles.map((t) => ({ ...t, cliSessionId: "c1" })) } } as never })));
    now = { ...FREE, startScreen: true };
    await u.type(field, "the first one{Enter}");
    await waitFor(() => expect(field.value).toBe(""), { timeout: 4000 });
    expect(wrote.filter((w) => w.includes("the first one"))).toHaveLength(1);
  });

  it.each([["a question", TRUST], ["its earlier messages", { ...FREE, overlay: true }], ["a screen it doesn't know", { ...FREE, boxDrawn: false }]])("%s shows the real terminal", async (_, over) => {
    open();
    await box();
    now = over;
    await waitFor(() => expect(chat()).toBeNull(), { timeout: 2000 });
  });

  it("⌘= and ⌘0 change its text with its terminal's, and write nothing to it", async () => {
    act(() => useSettings.setState({ settings: DEFAULT_SETTINGS, loaded: true }));
    open();
    const field = await box();
    for (const [key, size] of [["=", 14], ["0", 13]] as const) {
      fireEvent.keyDown(field, { key, metaKey: true });
      expect([chat()!.style.getPropertyValue("--wall-chat-text"), textSizeNow("terminals")]).toEqual([`${size + 1}px`, size]);
    }
    expect(wrote).toEqual([]);
    await wait(200);
  });

  it("two presses of Stop are one Esc", async () => {
    open();
    now = WORKS;
    const stop = await screen.findByRole("button", { name: "Stop" });
    fireEvent.click(stop);
    fireEvent.click(stop);
    await wait(300);
    expect(wrote).toEqual(["\x1b"]);
  });

  it("when it can't be told which conversation it is, the terminal says so", async () => {
    talk = { conversation: null, items: [], unclear: true };
    open();
    await wait(1000);
    expect(screen.queryByText(UNCLEAR)).toBeNull();
    await screen.findByText(UNCLEAR, {}, { timeout: 3000 });
    expect(chat()).toBeNull();
    talk = { conversation: "c1", items: [user("u1", "Read the notes")] };
    await box();
    expect(screen.queryByText(UNCLEAR)).toBeNull();
  });

  it("and from there a new chat is one press: same folder and model, open, and the old one stays", async () => {
    talk = { conversation: null, items: [], unclear: true };
    const { id, user: u } = open();
    act(() => useTiles.setState((s) => ({ byWorkspace: { w: { ...s.byWorkspace.w, tiles: s.byWorkspace.w!.tiles.map((t) => ({ ...t, cwd: "/p/copy", args: ["-m", "m1", "resume", "old"] })) } } as never })));
    act(() => { setWallOpen("w", id); useUi.setState({ centerMode: { w: "wall" } }); useWorkspaces.setState({ activeId: "w" }); });
    const files = [{ path: "/p/a.png", name: "a.png" }] as never;
    act(() => setChatView(id, { draft: "not sent yet", files }));
    await screen.findByText(UNCLEAR, {}, { timeout: 4000 });
    const shown: string[] = [];
    const hear = (e: Event) => shown.push((e as CustomEvent<string>).detail);
    window.addEventListener(TILE_SHOWN_EVENT, hear);
    await u.click(screen.getByRole("button", { name: "New chat" }));
    const [old, fresh, ...more] = useTiles.getState().byWorkspace.w!.tiles;
    expect([old.id, old.status, more.length]).toEqual([id, "running", 0]);
    expect(fresh).toMatchObject({ kind: "codex", cwd: "/p/copy", args: ["-m", "m1"] });
    expect(fresh.cliSessionId).toBeUndefined();
    expect(wallChatOf("w")).toBe(fresh.id);
    expect(wrote).toEqual([]);
    // What was written and not sent goes along, and the keyboard too.
    expect(chatViewOf(useWallChatView.getState(), fresh.id)).toMatchObject({ draft: "not sent yet", files });
    expect(chatViewOf(useWallChatView.getState(), id)).toMatchObject({ draft: "", files: [] });
    expect(shown).toEqual([fresh.id]);
    window.removeEventListener(TILE_SHOWN_EVENT, hear);
  });

  it("the first time it asks, one line under the header says that the chat comes back", async () => {
    open();
    await box();
    now = TRUST;
    await screen.findByText("Back to the chat after you answer", {}, { timeout: 2000 });
    // Then it can't be told which conversation it is: one line, not two.
    now = FREE;
    talk = { conversation: null, items: [], unclear: true };
    await screen.findByText(UNCLEAR, {}, { timeout: 4000 });
    expect(document.querySelectorAll("[data-ply-wall-chat-line]")).toHaveLength(1);
  });

  const DROPPED = "/c/dropped/11111111-1111-4111-8111-111111111111-Shot.png";
  const data = (path: string) => ({ types: path ? ["application/x-atelier-path"] : ["text/plain"], files: [], items: [], getData: (t: string) => (path ? (t === "application/x-atelier-path" ? path : "") : t === "text/plain" ? "some words" : "") });

  it("takes a file, a picture and words dropped on it or pasted, and sends each picture by itself", async () => {
    const { user: u, tauri } = open();
    tauri.fixture("fs_save_dropped_file", () => DROPPED);
    // As Codex 0.180.0 writes it: where its own copies are, and a mark for each.
    const COPIES = ["/t/codex-clipboard-a1.png", "/t/codex-clipboard-b2.png"];
    tauri.fixture("pty_write", (a: Record<string, unknown>) => {
      wrote.push(new TextDecoder().decode(new Uint8Array(a.data as number[])));
      talk = { ...talk, items: [...talk.items, { ...user("m9", "[Image #1] [Image #2]  some words\n'/p/a b.md'"), pastedImages: 2, pictures: COPIES } as WallChatItem] };
    });
    const field = await box();
    expect(chat()!.dataset.dropZone).toBe("wall-chat");
    fireEvent.drop(chat()!, { dataTransfer: data("/p/a b.md") });
    fireEvent.drop(chat()!, { dataTransfer: data("/p/plan.png") });
    fireEvent.drop(chat()!, { dataTransfer: data("") });
    fireEvent.paste(field, { clipboardData: { types: ["Files"], files: [new File(["x"], "Shot.png", { type: "image/png" })], getData: () => "" } });
    await screen.findByText(/^Pasted image .*\.png$/);
    screen.getByText("a b.md");
    expect(field.value).toBe("some words");
    expect(wrote).toEqual([]);
    await u.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(wrote).toHaveLength(1), { timeout: 3000 });
    const paste = (t: string) => `\x1b[200~${t}\x1b[201~`;
    expect(wrote[0]).toBe(`${paste("'/p/plan.png'")}${paste(`'${DROPPED}'`)}${paste(" some words\n'/p/a b.md'")}\r`);
    await waitFor(() => expect(field.value).toBe(""), { timeout: 3000 });
    expect(wrote).toHaveLength(1);
    await waitFor(() => expect(document.querySelectorAll(".wall-chat-you img")).toHaveLength(2));
    const mine = [...document.querySelectorAll(".wall-chat-you")].pop()!;
    expect(mine.textContent).toContain("some words");
    expect(mine.textContent).not.toMatch(/Image #|codex-clipboard/);
    expect([...mine.querySelectorAll("button")].map((b) => b.title)).toEqual(["Picture", "Picture"]);
  });

  it.each([["a question", TRUST], ["a turn at work", WORKS], ["the person's own text in its box", { ...FREE, draft: true, promptIdle: false }]])("with %s a picture isn't written", async (_, over) => {
    const { user: u } = open();
    await box();
    fireEvent.drop(chat()!, { dataTransfer: data("/p/plan.png") });
    const send = screen.getByRole("button", { name: "Send" });
    now = over;
    await u.click(send);
    await wait(1200);
    expect(wrote).toEqual([]);
    expect(Object.values(useWallChatView.getState().byTile)[0]!.files).toEqual([{ path: "/p/plan.png", name: "plan.png" }]);
  });

  it("with only the picture in its box, the message isn't sent and stays in the chat", async () => {
    setPlatformForTests("windows");
    try {
      const { user: u, id } = open();
      const field = await box();
      fireEvent.drop(chat()!, { dataTransfer: data("/p/plan.png") });
      await u.type(field, "some words");
      // The person types in its terminal before the picture shows.
      const send = screen.getByRole("button", { name: "Send" });
      const typing = setInterval(() => { if (wrote.length) now = { ...FREE, draft: true, promptIdle: false, lastInputAt: Date.now() }; }, 20);
      await u.click(send);
      await screen.findByText("Not sent: only part of your message is in Codex’s box. Clear it in the terminal, then send it again.", {}, { timeout: 4000 });
      clearInterval(typing);
      // Their Enter sends what is there.
      now = FREE;
      talk = { ...talk, items: [...talk.items, { ...user("m9", "[Image #1] "), pastedImages: 1, pictures: ["/t/codex-clipboard-a1.png"] } as WallChatItem] };
      await wait(1500);
      expect(wrote).toHaveLength(1);
      expect(chatViewOf(useWallChatView.getState(), id)).toMatchObject({ draft: "some words", going: "no", files: [{ path: "/p/plan.png" }] });
    } finally {
      setPlatformForTests(null);
    }
  });

  it("not begun yet it is the terminal, with nothing said", async () => {
    talk = { conversation: null, items: [] };
    open();
    await wait(2600);
    expect(chat()).toBeNull();
    expect(screen.queryByText(UNCLEAR)).toBeNull();
  });
});

describe("a Codex chat the Wall's box opened", () => {
  beforeEach(() => { talk = { conversation: null, items: [] }; });

  it("shows the message while Codex starts, then the conversation, with no terminal between", async () => {
    now = { ...FREE, tail: "", blockTail: "", boxDrawn: null, decision: null };
    const { id } = open("Plan the garden");
    expect(chat()!.textContent).toContain("Plan the garden");
    screen.getByText("Starting Codex…");
    expect(screen.queryByRole("textbox", { name: "Message to Codex" })).toBeNull();
    let bare = 0;
    const watch = new MutationObserver(() => { bare += Number(chat() === null); });
    watch.observe(document.body, { childList: true, subtree: true });
    now = FREE;
    await wait(300);
    now = WORKS;
    act(() => unsent(id, null));
    await screen.findByText("Codex is working…");
    talk = { conversation: "c1", items: [user("u1", "Plan the garden")] };
    const field = await box();
    watch.disconnect();
    expect(bare).toBe(0);
    expect(document.activeElement).toBe(field);
  });

  it.each([["a question", TRUST], ["a screen it doesn't know", { ...FREE, boxDrawn: false }], ["one it can't tell about", { ...FREE, decision: null }]])("%s shows the terminal at once, and it stays", async (_, over) => {
    now = null;
    open("Plan the garden");
    expect(chat()).not.toBeNull();
    now = over;
    await waitFor(() => expect(chat()).toBeNull(), { timeout: 400 });
    now = FREE;
    await wait(600);
    expect(chat()).toBeNull();
  });

  it("a message held back is the terminal's", async () => {
    const { id } = open("Plan the garden");
    expect(chat()).not.toBeNull();
    act(() => unsent(id, "Plan the garden", "Codex asks something"));
    await waitFor(() => expect(chat()).toBeNull(), { timeout: 400 });
  });

  it("without the conversation it isn't shown for long", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      open("Plan the garden");
      await act(() => vi.advanceTimersByTimeAsync(7_000));
      expect(chat()).not.toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(1_500));
      expect(chat()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
