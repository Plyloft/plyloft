// 1.186.0: what the card itself records for its Builder (the checks' result,
// the Reviewer's findings) and that can't go in yet gives the same signs as
// any message that waits: the card's sentence, the count, the quit sheet's.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { KanbanCard } from "../ipc";
import { boxOf, FREE_BOX } from "./freeBox";
import { tauri } from "./tauri";
import { BOX_UNREAD_NOTICE, draftHoldNotice, HELD_VALVE_MS, refreshBuilderScreens, setBuilderObserved, useBuilder, waitingMessageOf, writeBuilderInput } from "../store/builderStore";
import { insteadOfChecksResult, resetChecksDeliveryForTests, stepCard } from "../store/checksDelivery";
import { dueMessagesOf, heldLineNow, messagesNow, takeDueMessage, useDueCount } from "../store/dueMessages";
import { closeSessionBody } from "../store/heldMessages";
import { useKanban } from "../store/kanbanStore";
import { lookForLeftOverVerdicts } from "../store/leftOverVerdicts";
import { lookForLeftOverChecks, useUnsent } from "../store/unsentStore";

const RULE = "─".repeat(40);
const RUNNING = ["✻ Working… (esc to interrupt)", ...FREE_BOX.claude.slice(1)];
const ASKS = ["Do you want to proceed?", "❯ 1. Yes", "  2. No", "", "Esc to cancel · Tab to amend"];
const UNKNOWN = ["A screen nobody knows", RULE, "something new"];
const TYPED = "A Plyloft message is waiting: send or clear what you typed in the Builder's prompt.";

const base = { vendor: "claude", ptyId: "pty1", startedAt: 5, snapshots: [{ n: 1, sha: "a", at: 1 }] };
const review = { snapshotN: 1, at: 9, status: "done", verdict: "changes_requested", provider: "codex", builderHandoff: "- fix it", findings: [], ledger: [] };
const owes = {
  "the checks' result": { ...base, undeliveredChecks: { verifyRunId: "r1", at: 10 } },
  "the Reviewer's findings": { ...base, review, undeliveredVerdict: { snapshotN: 1, at: 9 } },
};
const cardWith = (builder: unknown) =>
  ({
    id: "c1",
    workspaceId: "ws",
    title: "T",
    columnId: "in_progress",
    verifyHistory: [{ verifyRunId: "r1", status: "passed", endedAt: 10, steps: [] }],
    builder,
  }) as unknown as KanbanCard;

let onDisk: KanbanCard;
const now = () => useKanban.getState().byWorkspace.ws!.cards[0];
const rt = () => useBuilder.getState().byCard.c1;
const notice = () => draftHoldNotice(rt(), dueMessagesOf(now()).length > 0);
const count = () => renderHook(() => useDueCount([now()])).result.current("c1");
const writes = () => tauri().callsOf("pty_write").map((c) => new TextDecoder().decode(new Uint8Array(c.args.data as number[]))).filter((w) => w.includes("[Plyloft]"));

async function screenIs(rows: string[], over: Record<string, unknown> = {}) {
  tauri().fixture("builder_session_screens", [{ key: "c1", vendor: "claude", exited: false, lastOutputAt: 1, contentChangedAt: 1, rows }]);
  tauri().fixture("builder_box_read", { ...boxOf("claude", rows), ...over });
  await refreshBuilderScreens();
}
async function given(builder: unknown, rows: string[], over: Record<string, unknown> = {}) {
  onDisk = cardWith(builder);
  useKanban.setState({ byWorkspace: { ws: { cards: [onDisk], loaded: true } } } as never);
  useBuilder.getState().attach("c1", "ws", "pty1", "claude");
  await screenIs(rows, over);
}

beforeEach(() => {
  vi.useRealTimers();
  tauri().allowUnhandled();
  tauri().fixture("pty_write", null);
  tauri().fixture("builder_last_output_at", null);
  tauri().fixture("kanban_load", () => [onDisk]);
  tauri().fixture("builder_checks_delivered", () => {
    onDisk = { ...onDisk, builder: { ...onDisk.builder!, undeliveredChecks: null } };
    return null;
  });
  resetChecksDeliveryForTests();
  useKanban.setState({ byWorkspace: { ws: { cards: [], loaded: true } } } as never);
  lookForLeftOverChecks();
  lookForLeftOverVerdicts();
  useBuilder.setState({ byCard: {}, verdictDelivery: {} });
  useUnsent.setState({ list: [], cantKeep: new Set() });
});

describe.each(Object.entries(owes))("%s that can't go in", (_what, builder) => {
  it("behind typed letters the session hasn't drawn: the sentence, the count, the quit's", async () => {
    // The screen still shows an empty prompt: only the look says it.
    await given(builder, FREE_BOX.claude, { typedUnseen: true });
    setBuilderObserved("c1", true);
    useBuilder.getState().markPromptBox("c1", true, true, false, true);
    writeBuilderInput("pty1", "abc");
    await stepCard(now());
    expect(writes()).toEqual([]);
    expect(notice()).toBe(TYPED);
    expect(count()).toBe(1);
    expect(messagesNow()).toEqual({ messages: 1, messagesLost: 0 });
    expect(heldLineNow()).toMatch(/^1 message from Plyloft hasn't reached its Builder yet/);
    expect(closeSessionBody("c1", "X.")).toMatch(/^X\. 1 message from Plyloft/);
    setBuilderObserved("c1", false);
  });

  it.each([["a turn at work", RUNNING], ["a question", ASKS]])("behind %s: counted, with nothing asked of the person's prompt", async (_n, rows) => {
    await given(builder, rows);
    await stepCard(now());
    expect(writes()).toEqual([]);
    expect(notice()).toBeNull();
    expect(count()).toBe(1);
    expect(messagesNow().messages).toBe(1);
  });

  it("on a screen Plyloft doesn't know: said after a while, with its text to copy", async () => {
    vi.useFakeTimers();
    await given(builder, UNKNOWN);
    await stepCard(now());
    expect(notice()).toBeNull();
    for (let gone = 0; gone <= HELD_VALVE_MS; gone += 30_000) {
      await vi.advanceTimersByTimeAsync(30_000);
      await stepCard(now());
    }
    expect(notice()).toBe(BOX_UNREAD_NOTICE);
    const [{ text }] = dueMessagesOf(now());
    expect(waitingMessageOf(rt(), text)).toBe(text);
    expect(await takeDueMessage(now(), text)).toBe(true);
    expect(dueMessagesOf(now())).toEqual([]);
    expect(await takeDueMessage(now(), text)).toBe(false);
    expect(writes()).toEqual([]);
  });

  it("isn't counted for a session that ended, a shipped card or an archived one", async () => {
    await given(builder, RUNNING);
    await stepCard(now());
    const c = now();
    expect(dueMessagesOf(c)).toHaveLength(1);
    expect(dueMessagesOf({ ...c, builder: { ...c.builder!, ptyId: null } } as KanbanCard)).toEqual([]);
    expect(dueMessagesOf({ ...c, shipStatus: "shipped" } as KanbanCard)).toEqual([]);
    expect(dueMessagesOf({ ...c, archived: true } as KanbanCard)).toEqual([]);
  });
});

describe("the checks' result", () => {
  const builder = owes["the checks' result"];
  it("goes in once the prompt is free, and is counted no more", async () => {
    await given(builder, RUNNING);
    await stepCard(now());
    await screenIs(FREE_BOX.claude);
    await stepCard(now());
    expect(writes()).toHaveLength(1);
    expect(messagesNow().messages).toBe(0);
  });

  it("isn't counted before it was found that it can't go in", async () => {
    await given(builder, FREE_BOX.claude);
    expect(count()).toBe(0);
    await stepCard(now());
    expect(writes()).toHaveLength(1);
  });

  it("isn't counted beside the failing checks the person sent", async () => {
    await given(builder, RUNNING);
    await stepCard(now());
    await insteadOfChecksResult(now(), async () => {
      useBuilder.setState((s) => ({ byCard: { c1: { ...s.byCard.c1, pending: ["[Plyloft] fix"] } } }));
      expect(messagesNow().messages).toBe(1);
      return "queued";
    });
    useBuilder.setState((s) => ({ byCard: { c1: { ...s.byCard.c1, pending: [] } } }));
    useUnsent.setState({ list: [{ id: "m", workspaceId: "ws", sessionKey: "c1", ptyId: "pty1", text: "[Plyloft] fix", origin: "checks-fix", at: 11, why: "failed" }] });
    expect(messagesNow().messages).toBe(0);
  });
});
