// 1.186.0 (block 10): Plyloft's messages survive a quit, and never go in by
// themselves afterwards.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import type { KanbanCard } from "../ipc";
import { boxOf, FREE_BOX } from "./freeBox";
import { renderUi } from "./render";
import { tauri } from "./tauri";
import { UnsentChecks, UnsentMessages } from "../components/UnsentMessages";
import type { HeldMessage } from "../lib/heldMessagesIpc";
import { setBuilderObserved, untakenMessages, useBuilder } from "../store/builderStore";
import { closeSessionBody, readLostMessage, readTheirBoards, reloadHeldMessagesForTests, startHeldMessages, syncHeldMessages, unsentRows, useUnsent } from "../store/heldMessages";
import { useKanban } from "../store/kanbanStore";
import { quitLossNow } from "../store/quitGuardStore";
import { useToasts } from "../store/toastStore";
import { useWorkspaces } from "../store/workspaceStore";
import { laneKey } from "../lib/buildBoth";
import { unsentLine } from "../lib/heldOrigins";
import { waitingWords } from "../lib/needsYou";

const card = { id: "c1", workspaceId: "ws", title: "T", columnId: "in_progress", builder: { vendor: "claude", ptyId: "pty1", startedAt: 5, snapshots: [] } } as unknown as KanbanCard;
let disk: HeldMessage[] = [];
const texts = () => disk.map((m) => m.text);
const writes = () => tauri().callsOf("pty_write");
const board = (c: KanbanCard[]) => useKanban.setState({ byWorkspace: { ws: { cards: c, loaded: true } } } as never);

function busySession(pty = "pty1") {
  useBuilder.getState().attach("c1", "ws", pty, "claude");
  setBuilderObserved("c1", true);
  useBuilder.getState().markPromptBox("c1", false);
}

beforeEach(async () => {
  tauri().allowUnhandled();
  tauri().fixture("pty_write", null);
  tauri().fixture("builder_last_output_at", null);
  tauri().fixture("builder_box_read", boxOf("claude"));
  tauri().fixture("held_messages_load", () => disk);
  tauri().fixture("held_messages_save", ({ messages }: Record<string, unknown>) => {
    disk = messages as HeldMessage[];
    return null;
  });
  await startHeldMessages();
  // The test before this one is over: nothing of it ends or waits here.
  disk = [];
  await reloadHeldMessagesForTests();
  useBuilder.setState({ byCard: {}, changesSent: {} });
  board([card]);
  disk = [];
  await reloadHeldMessagesForTests();
});
afterEach(() => setBuilderObserved("c1", false));

it("is on disk while it waits, and gone once it went in", async () => {
  busySession();
  useBuilder.getState().inject("c1", "[Plyloft] one");
  void useBuilder.getState().deliverWhenIdle("c1", "[Plyloft] two", undefined, "line-comments")!.catch(() => {});
  await vi.waitFor(() => expect(texts()).toEqual(["[Plyloft] one", "[Plyloft] two"]));
  expect(disk.map((m) => m.origin)).toEqual(["notice", "line-comments"]);
  useBuilder.getState().markPromptBox("c1", true, true, false, true);
  await vi.waitFor(() => expect(writes()).toHaveLength(1));
  await vi.waitFor(() => expect(disk).toEqual([]));
});

it("stays on disk until its write is done", async () => {
  busySession();
  let done = () => {};
  tauri().fixture("pty_write", () => new Promise<null>((r) => (done = () => r(null))));
  useBuilder.getState().inject("c1", "[Plyloft] one");
  await vi.waitFor(() => expect(texts()).toHaveLength(1));
  useBuilder.getState().markPromptBox("c1", true, true, false, true);
  await vi.waitFor(() => expect(writes()).toHaveLength(1));
  syncHeldMessages();
  expect(texts()).toHaveLength(1);
  expect(useUnsent.getState().list).toEqual([]);
  done();
  await vi.waitFor(() => expect(disk).toEqual([]));
});

const waitingOne = async (text = "[Plyloft] one", pty = "pty1") => {
  busySession(pty);
  useBuilder.getState().inject("c1", text);
  await vi.waitFor(() => expect(texts()).toContain(text));
};

it("a session that ends leaves its messages on the card, and nothing sends them by itself", async () => {
  await waitingOne();
  useBuilder.getState().detach("c1", "pty1");
  await vi.waitFor(() => expect(disk[0].why).toBe("ended"));
  expect(useUnsent.getState().list).toHaveLength(1);
  // The next session at its empty prompt: only the person's press.
  useBuilder.getState().attach("c1", "ws", "pty1", "claude");
  setBuilderObserved("c1", true);
  useBuilder.getState().markPromptBox("c1", true, true, false, true);
  syncHeldMessages();
  await new Promise((r) => setTimeout(r, 20));
  expect(writes()).toHaveLength(0);
  const { user } = renderUi(<UnsentMessages card={card} />);
  expect(screen.getByText("The session ended before this message reached the Builder.")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Send" }));
  await vi.waitFor(() => expect(disk).toEqual([]));
  expect(writes()).toHaveLength(1);
});

it("a session replaced by another (Continue on, Start fresh) leaves them too, once each", async () => {
  await waitingOne();
  useBuilder.getState().attach("c1", "ws", "pty2", "claude");
  useBuilder.getState().markPromptBox("c1", true, true, false, true);
  syncHeldMessages();
  syncHeldMessages();
  await vi.waitFor(() => expect(disk.map((m) => m.why)).toEqual(["ended"]));
  expect(useUnsent.getState().list).toHaveLength(1);
  expect(writes()).toHaveLength(0);
});

it("sent again from where it came, the one left on the card goes", async () => {
  busySession();
  const send = (text: string) => useBuilder.getState().deliverWhenIdle("c1", text, undefined, "pr-fix")!;
  const first = send("[Plyloft] fix, as it was").catch(() => "ended");
  await vi.waitFor(() => expect(texts()).toHaveLength(1));
  useBuilder.getState().detach("c1", "pty1");
  expect(await first).toBe("ended");
  busySession();
  useBuilder.getState().markPromptBox("c1", true, true, false, true);
  await send("[Plyloft] fix, as it is now");
  await vi.waitFor(() => expect(disk).toEqual([]));
  expect(useUnsent.getState().list).toEqual([]);
});

it("two different requests of the person's never replace each other", async () => {
  await relaunchedWith({ origin: "review-changes", text: "[Plyloft] make it blue" });
  busySession();
  useBuilder.getState().markPromptBox("c1", true, true, false, true);
  await useBuilder.getState().deliverWhenIdle("c1", "[Plyloft] make it big", undefined, "review-changes");
  expect(useUnsent.getState().list).toHaveLength(1);
});

it("is marked on disk before the first key, and says so after a crash there", async () => {
  // Its write never ends: a session of its own.
  await waitingOne("[Plyloft] one", "ptyCrash");
  let onDiskAtWrite: boolean | undefined;
  tauri().fixture("pty_write", () => {
    onDiskAtWrite = disk[0]?.tried;
    return new Promise<null>(() => {});
  });
  useBuilder.getState().markPromptBox("c1", true, true, false, true);
  await vi.waitFor(() => expect(writes()).toHaveLength(1));
  expect(onDiskAtWrite).toBe(true);
  // Plyloft is killed here, and opened again.
  await reloadHeldMessagesForTests();
  renderUi(<UnsentMessages card={card} />);
  expect(
    screen.getByText("Plyloft closed while this message was going in. It may have arrived already: look at the session before you send it again."),
  ).toBeTruthy();
  const [row] = unsentRows(useUnsent.getState().list, useKanban.getState().byWorkspace);
  expect(waitingWords(row).title).toBe("A message to the Builder may not have arrived");
});

it("isn't marked when the box wasn't free: nothing was typed", async () => {
  await waitingOne();
  tauri().fixture("builder_box_read", boxOf("claude", ["Do you want to proceed?", "❯ 1. Yes", "  2. No", "", ...FREE_BOX.claude.slice(-1)]));
  useBuilder.getState().markPromptBox("c1", true, true, false, true);
  await new Promise((r) => setTimeout(r, 200));
  expect(writes()).toHaveLength(0);
  expect(disk[0].tried ?? false).toBe(false);
});

it("a write that failed leaves it on the card with the doubt said", async () => {
  await waitingOne();
  tauri().fixture("pty_write", () => Promise.reject(new Error("broken pipe")));
  useBuilder.getState().markPromptBox("c1", true, true, false, true);
  await vi.waitFor(() => expect(disk[0]?.why).toBe("failed"));
  expect(unsentLine(disk[0])).toMatch(/^Plyloft couldn't finish typing this message into the session\. It may have arrived already/);
});

it("Send does what the first send would have done: the request is the card's, the comments are sent", async () => {
  await relaunchedWith({
    text: "[Plyloft] Comment: rename it",
    follow: { requests: [{ text: "make it blue", source: "notRight" }], comments: ["k1", "k2"], changesSent: true, round: "", pr: "" },
  });
  const withComments = {
    ...card,
    builder: { ...card.builder, snapshots: [{ n: 3 }] },
    lineComments: [
      { id: "k1", body: "rename it" },
      { id: "k2", body: "changed since" },
    ],
  } as unknown as KanbanCard;
  board([withComments]);
  tauri().fixture("kanban_card_add_later_request", { ...withComments, laterRequests: [{ id: "r", text: "make it blue" }] });
  tauri().fixture("card_line_comments_mark_sent", withComments);
  busySession();
  useBuilder.getState().markPromptBox("c1", true, true, false, true);
  const { user } = renderUi(<UnsentMessages card={withComments} />);
  await user.click(screen.getByRole("button", { name: "Send" }));
  await vi.waitFor(() => expect(tauri().callsOf("kanban_card_add_later_request")).toHaveLength(1));
  await vi.waitFor(() => expect(tauri().callsOf("card_line_comments_mark_sent")).toHaveLength(1));
  expect(JSON.stringify(tauri().callsOf("card_line_comments_mark_sent")[0])).not.toContain("k2");
  expect(useBuilder.getState().changesSent.c1).toBe(3);
});

it("what the card records itself isn't kept twice", async () => {
  const { noteOrigin } = await import("../lib/heldOrigins");
  busySession();
  noteOrigin("c1", "[Plyloft] findings", null);
  useBuilder.getState().inject("c1", "[Plyloft] findings");
  syncHeldMessages();
  await Promise.resolve();
  expect(disk).toEqual([]);
});

async function relaunchedWith(over: Partial<HeldMessage> = {}) {
  disk = [{ id: "m1", workspaceId: "ws", sessionKey: "c1", ptyId: "old", text: "[Plyloft] one", origin: "line-comments", at: 5, ...over }];
  await reloadHeldMessagesForTests();
}

it("after a restart it is shown and asked, and goes only on Send", async () => {
  await relaunchedWith();
  busySession();
  useBuilder.getState().markPromptBox("c1", true, true, false, true);
  syncHeldMessages();
  await new Promise((r) => setTimeout(r, 20));
  expect(writes()).toHaveLength(0);
  const [row] = unsentRows(useUnsent.getState().list, useKanban.getState().byWorkspace);
  expect(waitingWords(row)).toEqual({ title: "A message to the Builder wasn't sent", detail: "In “T”" });
  const { user } = renderUi(<UnsentMessages card={card} />);
  expect(screen.getByText("Plyloft closed before your line comments reached the Builder.")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Send" }));
  await vi.waitFor(() => expect(writes()).toHaveLength(1));
  await vi.waitFor(() => expect(disk).toEqual([]));
  expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
});

it("can't be sent into a session that isn't open, and Discard lets go of it", async () => {
  await relaunchedWith();
  const { user } = renderUi(<UnsentMessages card={card} />);
  expect(screen.getByRole("button", { name: "Send" }).getAttribute("aria-disabled") ?? screen.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Discard" }));
  await vi.waitFor(() => expect(disk).toEqual([]));
  expect(writes()).toHaveLength(0);
});

it("isn't typed over a question, and stays", async () => {
  await relaunchedWith();
  busySession();
  tauri().fixture("builder_box_read", boxOf("claude", ["Do you want to proceed?", "❯ 1. Yes", "  2. No", "", ...FREE_BOX.claude.slice(-1)]));
  const { user } = renderUi(<UnsentMessages card={card} />);
  await user.click(screen.getByRole("button", { name: "Send" }));
  await new Promise((r) => setTimeout(r, 20));
  expect(writes()).toHaveLength(0);
  expect(texts()).toHaveLength(1);
});

it("the failing checks sent by hand speak for the result the card owes", async () => {
  await relaunchedWith({ origin: "checks-fix" });
  const owing = {
    ...card,
    verifyStatus: "failed",
    verifyHistory: [{ verifyRunId: "r", status: "failed", endedAt: 5, steps: [] }],
    builder: { ...card.builder, undeliveredChecks: { verifyRunId: "r", at: 5 } },
  } as unknown as KanbanCard;
  board([owing]);
  expect(unsentRows(useUnsent.getState().list, useKanban.getState().byWorkspace)[0].unsent).toBe(1);
  renderUi(
    <>
      <UnsentChecks card={owing} />
      <UnsentMessages card={owing} />
    </>,
  );
  expect(screen.getAllByRole("button", { name: "Send" })).toHaveLength(1);
});

it("goes with a card that shipped or was deleted", async () => {
  await relaunchedWith();
  board([{ ...card, shipStatus: "shipped" } as KanbanCard]);
  syncHeldMessages();
  await vi.waitFor(() => expect(disk).toEqual([]));
});

it("the card and the Inbox go by the same rule: archived, or moved back without a Builder, neither says it", async () => {
  await relaunchedWith();
  for (const over of [{ archived: true }, { builder: null, columnId: "todo" }]) {
    const c = { ...card, ...over } as unknown as KanbanCard;
    board([c]);
    syncHeldMessages();
    expect(unsentRows(useUnsent.getState().list, useKanban.getState().byWorkspace)).toEqual([]);
    const { unmount } = renderUi(<UnsentMessages card={c} />);
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    unmount();
  }
  // Kept: the card may come back.
  expect(texts()).toHaveLength(1);
});

it("a project taken out of Plyloft takes them with it", async () => {
  await relaunchedWith();
  const before = useWorkspaces.getState();
  useWorkspaces.setState({ workspaces: [], loaded: true });
  useKanban.setState({ byWorkspace: {} } as never);
  syncHeldMessages();
  await vi.waitFor(() => expect(disk).toEqual([]));
  useWorkspaces.setState({ workspaces: before.workspaces, loaded: before.loaded });
});

it("one that can't be kept is said once, still waits, and the sheets don't promise it stays", async () => {
  tauri().fixture("held_messages_save", ({ messages }: Record<string, unknown>) => (messages as HeldMessage[]).map((m) => m.id));
  busySession();
  useBuilder.getState().inject("c1", "[Plyloft] one");
  await vi.waitFor(() => expect(useToasts.getState().toasts.filter((t) => t.title === "A message can't be kept")).toHaveLength(1));
  expect(closeSessionBody("c1", "X.")).toBe("X. 1 message from Plyloft can't be kept: it's lost once Plyloft closes.");
  expect(quitLossNow()).toMatchObject({ messages: 1, messagesLost: 1 });
  expect(untakenMessages("c1")).toEqual(["[Plyloft] one"]);
});

it("the Inbox names the cards of a project not opened yet", async () => {
  const before = useWorkspaces.getState();
  useWorkspaces.setState({ workspaces: [{ id: "ws" }, { id: "quiet" }] as never, loaded: true });
  useKanban.setState({ byWorkspace: {} } as never);
  await relaunchedWith();
  useKanban.setState({ byWorkspace: {} } as never);
  tauri().fixture("held_messages_projects", ["ws"]);
  tauri().fixture("kanban_load", () => [card]);
  expect(unsentRows(useUnsent.getState().list, useKanban.getState().byWorkspace)).toEqual([]);
  await readTheirBoards();
  expect(unsentRows(useUnsent.getState().list, useKanban.getState().byWorkspace)).toHaveLength(1);
  expect(useKanban.getState().byWorkspace.quiet).toBeUndefined();
  useWorkspaces.setState({ workspaces: before.workspaces, loaded: before.loaded });
});

it("a board that couldn't be read, or came back empty, keeps its messages: the Inbox shows them", async () => {
  const boards = [{ cards: [], loaded: true, loadFailed: true }, { cards: [], loaded: true }];
  for (const b of boards) {
    await relaunchedWith();
    useKanban.setState({ byWorkspace: { ws: b } } as never);
    syncHeldMessages();
    await Promise.resolve();
    expect(texts()).toEqual(["[Plyloft] one"]);
    const rows = unsentRows(useUnsent.getState().list, useKanban.getState().byWorkspace);
    expect(rows.map((r) => waitingWords(r))).toEqual([{ title: "A message to the Builder wasn't sent", detail: "Its card isn't on the board" }]);
  }
  const { user } = renderUi(<div />);
  void readLostMessage("m1");
  expect(await screen.findByText("[Plyloft] one")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Discard" }));
  await vi.waitFor(() => expect(disk).toEqual([]));
});

it("a card deleted here takes its messages with it", async () => {
  await relaunchedWith();
  syncHeldMessages();
  board([]);
  syncHeldMessages();
  await vi.waitFor(() => expect(disk).toEqual([]));
});

it("the brief sent as a fix is never replaced by the pull request's own", async () => {
  await relaunchedWith({ origin: "brief-fix", text: "[Plyloft] the brief" });
  busySession();
  useBuilder.getState().markPromptBox("c1", true, true, false, true);
  await useBuilder.getState().deliverWhenIdle("c1", "[Plyloft] fix the checks", undefined, "pr-fix");
  expect(useUnsent.getState().list.map((m) => m.text)).toEqual(["[Plyloft] the brief"]);
  // Held, it is kept as what it is, and the two sends still exclude each other.
  useBuilder.getState().markPromptBox("c1", false);
  void useBuilder.getState().deliverWhenIdle("c1", "[Plyloft] brief 2", undefined, "pr-fix", { origin: "brief-fix" })!.catch(() => {});
  await expect(useBuilder.getState().deliverWhenIdle("c1", "x", undefined, "pr-fix")).rejects.toThrow();
  await vi.waitFor(() => expect(disk.map((m) => m.origin)).toContain("brief-fix"));
  expect(unsentLine({ origin: "brief-fix", why: "ended", tried: false } as never)).toBe("The session ended before the brief as it reads now reached the Builder.");
});

it("left on the build that wasn't chosen, it says so and can't be sent", async () => {
  await relaunchedWith({ sessionKey: laneKey("c1", "b") });
  const picked = { ...card, buildBoth: { lanes: [{ lane: "a", vendor: "claude" }, { lane: "b", vendor: "codex" }], outcome: { kind: "picked", lane: "a", at: 1 } } } as unknown as KanbanCard;
  board([picked]);
  const view = renderUi(<UnsentMessages card={picked} />);
  expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  expect(document.body.textContent + document.body.innerHTML).toContain("the build you didn't choose");
  view.unmount();
  // The chosen one's goes to the card's Builder.
  await relaunchedWith({ sessionKey: laneKey("c1", "a") });
  busySession();
  useBuilder.getState().markPromptBox("c1", true, true, false, true);
  const { user } = renderUi(<UnsentMessages card={picked} />);
  let marked: unknown = null;
  tauri().fixture("pty_write", () => {
    marked = disk.find((m) => m.id === "m1")?.tried;
    return null;
  });
  await user.click(screen.getByRole("button", { name: "Send" }));
  await vi.waitFor(() => expect(writes()).toHaveLength(1));
  expect(marked).toBe(true);
});
