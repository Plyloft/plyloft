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
import { waitingWords } from "../lib/needsYou";
import { setBuilderObserved, useBuilder } from "../store/builderStore";
import { GONE_MS, reloadHeldMessagesForTests, startHeldMessages, syncHeldMessages, unsentRows, useUnsent } from "../store/heldMessages";
import { useKanban } from "../store/kanbanStore";

const card = { id: "c1", workspaceId: "ws", title: "T", columnId: "in_progress", builder: { vendor: "claude", ptyId: "pty1", startedAt: 5, snapshots: [] } } as unknown as KanbanCard;
let disk: HeldMessage[] = [];
const texts = () => disk.map((m) => m.text);
const writes = () => tauri().callsOf("pty_write");
const board = (c: KanbanCard[]) => useKanban.setState({ byWorkspace: { ws: { cards: c, loaded: true } } } as never);

function busySession() {
  useBuilder.getState().attach("c1", "ws", "pty1", "claude");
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
  disk = [];
  useBuilder.setState({ byCard: {} });
  board([card]);
  await startHeldMessages();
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
  syncHeldMessages(Date.now() + GONE_MS + 1);
  expect(texts()).toHaveLength(1);
  done();
  await vi.waitFor(() => expect(disk).toEqual([]));
});

it("a session that ends as Plyloft quits leaves it on disk", async () => {
  busySession();
  useBuilder.getState().inject("c1", "[Plyloft] one");
  await vi.waitFor(() => expect(texts()).toHaveLength(1));
  useBuilder.getState().detach("c1", "pty1");
  syncHeldMessages();
  await Promise.resolve();
  expect(texts()).toHaveLength(1);
  // Still running later: that session's messages are over, as before.
  syncHeldMessages(Date.now() + GONE_MS + 1);
  await vi.waitFor(() => expect(disk).toEqual([]));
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
  syncHeldMessages(Date.now() + GONE_MS + 1);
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
