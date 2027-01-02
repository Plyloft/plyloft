// What is written in a chat of the Wall and not sent outlives Plyloft.
import { cleanup, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { Tile } from "../components/Tile";
import type { ShellEnvInfo } from "../ipc";
import { registerTileScreen, type TileScreenNow } from "../lib/tileScreen";
import { resetWallRestForTest, useWallRest } from "../hooks/useWallRest";
import { useTiles } from "../store/tileStore";
import { resetWallBoxForTest } from "../store/wallBox";
import { resetWallDraftsForTests } from "../store/wallDrafts";
import { setChatView, useWallChatView } from "../store/wallChatView";
import { closeOnWall } from "../store/wallResume";
import { useWorkspaces } from "../store/workspaceStore";
import { act, fireEvent, renderUi, screen, waitFor } from "./render";

vi.mock("../components/Terminal", () => ({ Terminal: () => <div className="terminal-pane" /> }));
const FREE: TileScreenNow = { tail: "", blockTail: "", promptIdle: true, draft: false, working: false, decision: false, overlay: false, readyBox: true, boxDrawn: true, lastOutputAt: 0, lastInputAt: 0, holds: () => null };
const WORKS = { ...FREE, working: true, promptIdle: false, readyBox: false };
type Kept = { text?: string; drafts?: { conversation: string; text: string; files: number }[] };
let disk: Kept | null;
let talk: string;
let wrote: string[];
let screenNow: TileScreenNow;
let items: unknown[];

/** Plyloft was closed: only the disk is left. */
function closed() {
  cleanup();
  resetWallBoxForTest();
  resetWallDraftsForTests();
  useWallChatView.setState({ byTile: {} });
  useTiles.setState({ byWorkspace: {} });
}
beforeEach(() => {
  closed();
  resetWallRestForTest();
  disk = null;
  talk = "c1";
  wrote = [];
  items = [];
  screenNow = FREE;
});
function open(kind: "claude" | "codex" = "claude") {
  const tiles = useTiles.getState();
  const { id } = kind === "claude" ? tiles.addClaudeTile("w", "/p") : tiles.addCodexTile("w", "/p");
  act(() => {
    useTiles.getState().setPtyId(id, "pty-1");
    useTiles.getState().markPromptBox("pty-1", true, true, false);
    useTiles.setState((s) => ({ byWorkspace: { w: { ...s.byWorkspace.w, tiles: s.byWorkspace.w!.tiles.map((t) => ({ ...t, status: "running" as const, readiness: { lastOutputAt: 0, matcherIdle: true, leftReadyAt: 0 } })) } } as never }));
  });
  registerTileScreen(id, () => screenNow);
  const view = renderUi(<Tile tile={useTiles.getState().byWorkspace.w!.tiles[0]} env={{ claudePath: "/c", codexPath: "/x", codexHealthy: true } as unknown as ShellEnvInfo} workspaceCwd="/p" hidden={false} place="front" />, {
    fixtures: {
      wall_chat_read: () => ({ conversation: talk, whole: true, items, earlier: 0 }),
      wall_chat_mark: () => ({ conversation: talk, at: items.length }),
      wall_chat_since: ({ mark }: { mark: { at: number } }) => items.slice(mark.at),
      compare_tile_answer: () => ({ vendor: kind, conversation: "known", turn: "done", cut: false }),
      tile_screen_block: () => null, connect_refused: () => undefined, wall_box_gone: () => [], terminal_paused_close: () => undefined,
      wall_box_load: () => structuredClone(disk),
      wall_box_save: ({ kept }: { kept: Kept }) => void (disk = structuredClone(kept)),
      pty_write: ({ data }: { data: number[] }) => {
        const text = new TextDecoder().decode(new Uint8Array(data)).replace(/\x1b\[20[01]~|\r/g, "");
        wrote.push(text);
        items = [...items, { kind: "user", id: `s${wrote.length}`, text, pastedImages: 0, files: [], queued: false }];
      },
    },
  });
  view.tauri.allowUnhandled();
  return { ...view, id };
}
const field = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: /^Message to / });
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const write = async (value: string) => fireEvent.change(await field(), { target: { value } });
const texts = () => (disk?.drafts ?? []).map((d) => [d.conversation, d.text]);

it.each(["claude", "codex"] as const)("written in a %s chat, it is back in that conversation's field, and isn't sent", async (kind) => {
  disk = { text: "In the box" };
  screenNow = WORKS;
  open(kind);
  await write("Then the tests");
  await waitFor(() => expect(texts()).toEqual([["c1", "Then the tests"]]));
  expect(disk?.text).toBe("In the box");
  closed();
  // Another conversation first: it isn't its text.
  screenNow = FREE;
  talk = "c2";
  open(kind);
  await wait(700);
  expect((await field()).value).toBe("");
  closed();
  talk = "c1";
  open(kind);
  await waitFor(async () => expect((await field()).value).toBe("Then the tests"));
  await wait(1000);
  expect(wrote).toEqual([]);
  expect(texts()).toEqual([["c1", "Then the tests"]]);
});

it("it goes once it is sent, or the field is empty", async () => {
  const { user } = open();
  await write("One");
  await waitFor(() => expect(texts()).toEqual([["c1", "One"]]));
  await write("");
  await waitFor(() => expect(texts()).toEqual([]));
  await write("Two");
  await waitFor(() => expect(texts()).toEqual([["c1", "Two"]]));
  await user.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(texts()).toEqual([]), { timeout: 4000 });
  expect(wrote).toEqual(["Two"]);
});

it("it stays with a project that is put away", async () => {
  const { id } = open();
  await write("One");
  await waitFor(() => expect(texts()).toEqual([["c1", "One"]]));
  act(() => useTiles.setState({ byWorkspace: {} }));
  await wait(700);
  expect(texts()).toEqual([["c1", "One"]]);
  closed();
  const again = open();
  await waitFor(async () => expect((await field()).value).toBe("One"));
  expect(again.id).not.toBe(id);
});

const close = (id: string) => act(() => useTiles.getState().removeTile(id));
/** The tile's page goes with it; Plyloft stays open. */
function closeChat(id: string) {
  close(id);
  cleanup();
}

it.each(["claude", "codex"] as const)("a %s chat closed with words in its field has them back once resumed, and sends nothing", async (kind) => {
  const { id } = open(kind);
  await write("Then the tests");
  await waitFor(() => expect(texts()).toEqual([["c1", "Then the tests"]]));
  closeChat(id);
  await wait(700);
  expect(texts()).toEqual([["c1", "Then the tests"]]);
  // Another chat: not its words.
  talk = "c2";
  const other = open(kind);
  await wait(700);
  expect((await field()).value).toBe("");
  closeChat(other.id);
  talk = "c1";
  const again = open(kind);
  await waitFor(async () => expect((await field()).value).toBe("Then the tests"));
  await wait(700);
  expect(wrote).toEqual([]);
  // Sent now, they are nowhere else.
  await again.user.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(texts()).toEqual([]), { timeout: 4000 });
  closeChat(again.id);
  open(kind);
  await wait(700);
  expect((await field()).value).toBe("");
  expect(wrote).toEqual(["Then the tests"]);
});

it("closed right after the last key, and again right after it is back, the words are kept once", async () => {
  const first = open();
  await field();
  await waitFor(() => expect(useWallChatView.getState().byTile[first.id]?.talk).toBe("c1"));
  act(() => {
    setChatView(first.id, { draft: "One" });
    useTiles.getState().removeTile(first.id);
  });
  cleanup();
  await waitFor(() => expect(texts()).toEqual([["c1", "One"]]));
  // Closed before its conversation is read, then as soon as it is.
  closeChat(open().id);
  const third = open();
  await waitFor(() => expect(useWallChatView.getState().byTile[third.id]?.talk).toBe("c1"));
  closeChat(third.id);
  await wait(700);
  expect(texts()).toEqual([["c1", "One"]]);
});

it("emptied and closed at once, nothing is back", async () => {
  const { id } = open();
  await write("One");
  await waitFor(() => expect(texts()).toEqual([["c1", "One"]]));
  act(() => {
    setChatView(id, { draft: "" });
    useTiles.getState().removeTile(id);
  });
  await waitFor(() => expect(texts()).toEqual([]));
});

it("a closed chat's files aren't kept, and it says so", async () => {
  const { id } = open();
  await field();
  act(() => setChatView(id, { draft: "See this", files: [{ path: "/p/a.png", name: "a.png" }] }));
  await waitFor(() => expect(disk?.drafts?.[0]).toMatchObject({ files: 1 }));
  closeChat(id);
  open();
  await screen.findByText("The file you added wasn’t kept. Add it again.");
  expect((await field()).value).toBe("See this");
});

it("a message that may have left goes to the box alone", async () => {
  useWorkspaces.setState({ workspaces: [{ id: "w", name: "W", cwd: "/p" }] as never });
  const { id } = open();
  await write("One");
  await waitFor(() => expect(texts()).toEqual([["c1", "One"]]));
  act(() => setChatView(id, { going: "written" }));
  closeChat(id);
  await waitFor(() => expect(disk?.text).toBe("One"));
  await waitFor(() => expect(texts()).toEqual([]));
  useWorkspaces.setState({ workspaces: [] });
});

it("where it can't be told which conversation it is, the words aren't kept", async () => {
  // Still the other chat's: this one's own isn't read.
  for (const unsure of [{ carried: true }, { unclear: true }]) {
    const { id } = open();
    await write("One");
    await waitFor(() => expect(texts()).toEqual([["c1", "One"]]));
    act(() => setChatView(id, unsure));
    closeChat(id);
    await waitFor(() => expect(texts()).toEqual([]));
  }
});

it("after /clear and a close, only the new conversation has them", async () => {
  const { id } = open();
  await write("One");
  await waitFor(() => expect(texts()).toEqual([["c1", "One"]]));
  talk = "c2";
  await waitFor(() => expect(texts()).toEqual([["c2", "One"]]), { timeout: 4000 });
  closeChat(id);
  talk = "c1";
  const old = open();
  await wait(700);
  expect((await field()).value).toBe("");
  closeChat(old.id);
  talk = "c2";
  open();
  await waitFor(async () => expect((await field()).value).toBe("One"));
});

it("a paused chat taken off the Wall keeps them, for History's Resume; a conversation that is gone doesn't", async () => {
  disk = { drafts: ["c1", "c3", "c4"].map((conversation) => ({ conversation, text: conversation, files: 0, kind: "claude" }) as never) };
  talk = "c9";
  open().tauri.fixture("terminal_sessions_history_all", () => ({ unreadable: [], sessions: [
    { id: "1", kind: "claude", workspaceId: "w", cliSessionId: "c1", resumable: false, gone: "conversation" },
    { id: "2", kind: "claude", workspaceId: "w", cliSessionId: "c3", resumable: false, gone: "conversation" },
    { id: "3", kind: "claude", workspaceId: "w", cliSessionId: "c3", resumable: true },
    { id: "4", kind: "claude", workspaceId: "w", cliSessionId: "c4", resumable: false, gone: "folder" },
  ].map((s) => ({ ...s, cwd: "/p", startedAt: Date.now(), endedAt: Date.now(), title: "T", titleSource: "auto" })) }));
  await field();
  await act(() => closeOnWall("w", [{ id: "r", kind: "claude", cliSessionId: "c1" } as never]));
  await wait(700);
  expect(texts().map(([c]) => c)).toEqual(["c1", "c3", "c4"]);
  renderHook(() => useWallRest("w", [], Date.now()));
  await waitFor(() => expect(texts().map(([c]) => c)).toEqual(["c3", "c4"]));
});

it("after /clear it is the new conversation's", async () => {
  open();
  await write("One");
  await waitFor(() => expect(texts()).toEqual([["c1", "One"]]));
  talk = "c2";
  await waitFor(() => expect(texts()).toEqual([["c2", "One"]]), { timeout: 4000 });
});

it("files aren't kept, and it says so; nor can it tell that a message on its way arrived", async () => {
  const { id } = open();
  await field();
  act(() => setChatView(id, { draft: "See this", files: [{ path: "/p/a.png", name: "a.png" }] }));
  await waitFor(() => expect(disk?.drafts?.[0]).toMatchObject({ text: "See this", files: 1 }));
  expect(JSON.stringify(disk!.drafts)).not.toContain("a.png");
  closed();
  const { id: next } = open();
  await screen.findByText("The file you added wasn’t kept. Add it again.");
  expect((await field()).value).toBe("See this");
  act(() => setChatView(next, { going: "written", says: null }));
  await waitFor(() => expect(disk?.drafts?.[0]).toMatchObject({ pressed: true }));
  closed();
  open();
  await screen.findByText("Plyloft can’t tell if this arrived.");
  expect((await field()).value).toBe("See this");
  // Closed again with nothing touched: it still can't tell.
  await wait(700);
  closed();
  open();
  await screen.findByText("Plyloft can’t tell if this arrived.");
  await write("See this one");
  expect(screen.queryByText("Plyloft can’t tell if this arrived.")).toBeNull();
  await waitFor(() => expect(disk?.drafts?.[0]).toMatchObject({ text: "See this one", pressed: false }));
});
