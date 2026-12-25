// 1.186.0: a Builder's state is true with its card closed, or never opened.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { KanbanCard } from "../ipc";
import { boxOf, FREE_BOX } from "./freeBox";
import { tauri } from "./tauri";
import { waitingSessions } from "../lib/needsYou";
import { sessionRows } from "../lib/sessionRows";
import { turnsEnded } from "../lib/waitingNotify";
import { refreshBuilderScreens, setBuilderObserved, useBuilder } from "../store/builderStore";
import { useKanban } from "../store/kanbanStore";
import { STALE_MS, seenBuildersNow, sessionStatesNow, startSessionStates, updateHiddenBuilders } from "../store/sessionStates";

const RULE = "─".repeat(40);
const BOX = [RULE, "❯", RULE, "  ⏵⏵ auto mode on (shift+tab to cycle)"];
const ENDED = FREE_BOX.claude;
const NO_PROOF = ["Some earlier text", "", ...BOX];
const RUNNING = ["✻ Working… (12s · esc to interrupt)", "", ...BOX];
const ASKS = ["Do you want to proceed?", "❯ 1. Yes", "  2. No", "", "Esc to cancel · Tab to amend"];

const card = { id: "c1", workspaceId: "ws", title: "T", columnId: "in_progress", builder: { vendor: "claude", ptyId: "pty1", startedAt: 5, snapshots: [] } } as unknown as KanbanCard;

async function screenIs(rows: string[], ago = 60_000, over: Record<string, unknown> = {}) {
  const at = Date.now() - ago;
  tauri().fixture("builder_session_screens", [{ key: "c1", vendor: "claude", exited: false, lastOutputAt: at, contentChangedAt: at, rows, ...over }]);
  await refreshBuilderScreens();
  updateHiddenBuilders();
}
const state = () => sessionStatesNow()["builder:c1"];
const row = () => {
  const s = useBuilder.getState();
  return sessionRows([], [card], Date.now(), { byKey: seenBuildersNow(), sentAt: s.sentAt, submittedAt: s.submittedAt, doneAt: s.doneAt, pendingOf: (k) => s.byCard[k]?.pending.length ?? 0 })[0].state;
};
const inbox = () =>
  waitingSessions({ tilesByWorkspace: {}, builders: seenBuildersNow(), cardTitle: () => "T", card: () => card, loaded: () => true, now: Date.now() }).map((w) => w.session);

beforeEach(() => {
  tauri().allowUnhandled();
  tauri().fixture("pty_write", null);
  tauri().fixture("builder_last_output_at", null);
  useBuilder.setState({ byCard: {}, sentAt: {}, submittedAt: {}, doneAt: {}, trustAsking: {}, sessionBlocks: {} });
  useKanban.setState({ byWorkspace: { ws: { cards: [card], loaded: true } } } as never);
  startSessionStates();
});

describe.each([["never opened here", false], ["closed mid-turn", true]])("a card %s", (_n, opened) => {
  beforeEach(() => {
    if (!opened) return;
    useBuilder.getState().attach("c1", "ws", "pty1", "claude");
    setBuilderObserved("c1", true);
    useBuilder.getState().markOutput("c1");
    useBuilder.getState().markPromptBox("c1", false);
    setBuilderObserved("c1", false);
  });

  it("asks at once", async () => {
    await screenIs(ASKS, 0);
    expect(state()).toMatchObject({ kind: "asks", question: "choice" });
    expect(row()).toBe("Claude · asks you something");
    expect(inbox()).toEqual(["question"]);
  });
  it("is your turn only when its turn is proven over", async () => {
    await screenIs(ENDED);
    expect(state().kind).toBe("yourTurn");
    expect(row()).toBe("Claude · your turn");
    expect(inbox()).toEqual(["stopped"]);
    expect(turnsEnded({ tilesByWorkspace: {}, builders: seenBuildersNow(), cardTitle: () => "T", now: Date.now() })).toHaveLength(1);
    await screenIs(NO_PROOF);
    expect(state().kind).toBe("unknown");
    expect(row()).toBe("Claude · session open");
    expect(inbox()).toEqual([]);
  });
  it("works while its turn runs", async () => {
    await screenIs(RUNNING, 500);
    expect(state().kind).toBe("working");
    expect(row()).toMatch(/^Claude · working/);
    expect(inbox()).toEqual([]);
  });
  it("isn't known when its screen can't be read", async () => {
    await screenIs(RUNNING, 500);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    tauri().fixture("builder_session_screens", () => {
      throw new Error("gone");
    });
    await refreshBuilderScreens();
    expect(state().kind).toBe("working");
    updateHiddenBuilders(Date.now() + STALE_MS + 1);
    expect(state()?.kind ?? "unknown").toBe("unknown");
    expect(row()).toBe("Claude · session open");
  });
});

it("a message sent after that screen has a turn to start", async () => {
  await screenIs(ENDED);
  useBuilder.getState().noteSubmitted("c1");
  updateHiddenBuilders();
  expect(state().kind).toBe("working");
});

it("a session resumed out of sight is idle, not at work", async () => {
  useBuilder.getState().attach("c1", "ws", "pty1", "claude");
  useBuilder.setState((s) => ({ byCard: { c1: { ...s.byCard.c1, resumedAt: Date.now() } } }));
  await screenIs(NO_PROOF, 100);
  expect(state().kind).toBe("idle");
});

it("with the card closed a message shows on its row, and goes at the next empty prompt", async () => {
  useBuilder.getState().attach("c1", "ws", "pty1", "claude");
  tauri().fixture("builder_box_read", boxOf("claude", RUNNING));
  await screenIs(RUNNING, 500);
  useBuilder.getState().inject("c1", "[Plyloft] hello");
  expect(row()).toMatch(/^Claude · working.* · 1 message waiting$/);
  expect(tauri().callsOf("pty_write")).toHaveLength(0);
  tauri().fixture("builder_box_read", boxOf("claude"));
  await screenIs(ENDED);
  await vi.waitFor(() => expect(tauri().callsOf("pty_write")).toHaveLength(1));
  expect(row()).not.toContain("waiting");
});
