// 1.186.0: a Builder's state is true with its card closed, or never opened.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KanbanCard } from "../ipc";
import { boxOf, FREE_BOX } from "./freeBox";
import { tauri } from "./tauri";
import { waitingSessions } from "../lib/needsYou";
import { sessionRows } from "../lib/sessionRows";
import { turnsEnded } from "../lib/waitingNotify";
import { refreshBuilderScreens, setBuilderObserved, useBuilder } from "../store/builderStore";
import { WorkspaceSidebar } from "../components/WorkspaceSidebar";
import { useWorkspaces } from "../store/workspaceStore";
import { renderUi } from "./render";
import { useTiles } from "../store/tileStore";
import { useKanban } from "../store/kanbanStore";
import { cardLiveFrom, cardLiveSourcesNow } from "../hooks/useCardLive";
import { laneKey } from "../lib/buildBoth";
import { sessionsToNotify, EMPTY_TRACKER, type WaitingTracker } from "../lib/waitingNotify";
import { STALE_MS, buildersForNews, seenBuildersNow, sessionStatesNow, startSessionStates, updateHiddenBuilders } from "../store/sessionStates";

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
    // Its content was seen to change since.
    await screenIs(NO_PROOF, 60_000, { contentChangedAfter: Date.now() - 61_000 });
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

it("the count has a line of its own in the sidebar, and the row's name and tooltip say both", async () => {
  useBuilder.getState().attach("c1", "ws", "pty1", "claude");
  tauri().fixture("builder_box_read", boxOf("claude", RUNNING));
  await screenIs(RUNNING, 500);
  useBuilder.getState().inject("c1", "[Plyloft] hello");
  tauri().fixture("drain_status", { draining: false, startedAt: null });
  useWorkspaces.setState({ workspaces: [{ id: "ws", name: "one", cwd: "/tmp/one", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null }], activeId: "ws" });
  renderUi(<WorkspaceSidebar env={null} />);
  const drawn = document.querySelector<HTMLElement>(".shell-session")!;
  const lines = [...drawn.querySelectorAll(".shell-session-state")].map((l) => l.textContent);
  expect(lines).toHaveLength(2);
  expect(lines[0]).toMatch(/^Claude · working/);
  expect(lines[1]).toBe("1 message waiting");
  expect(drawn.getAttribute("aria-label")).toMatch(/1 message waiting$/);
  expect(drawn.title).toContain("1 message waiting");
});

describe("a turn already over is no news", () => {
  let tracker: WaitingTracker = EMPTY_TRACKER;
  const notified = (now = Date.now()) => {
    const ended = turnsEnded({ tilesByWorkspace: {}, builders: buildersForNews(now), cardTitle: () => "T", now });
    const { notify, next } = sessionsToNotify(tracker, ended, null, now);
    tracker = next;
    return notify.length;
  };
  const atYourTurn = () => {
    useBuilder.getState().attach("c1", "ws", "pty1", "claude");
    setBuilderObserved("c1", true);
    useBuilder.getState().markOutput("c1");
    useBuilder.getState().markPromptBox("c1", true, true, false, true);
    return state().since;
  };
  const first = { contentChangedAt: Date.now(), contentChangedAfter: null };
  beforeEach(() => {
    tracker = EMPTY_TRACKER;
  });

  it.each([["with its done line", ENDED], ["without it", NO_PROOF]])("closing its card, %s", async (_n, rows) => {
    const since = atYourTurn();
    expect(notified()).toBe(0);
    setBuilderObserved("c1", false);
    // Leaving the terminal made Claude print, and it is the first reading.
    await screenIs(rows, 0, { ...first, contentChangedAt: Date.now() });
    expect(state()).toEqual({ kind: "yourTurn", since });
    expect(notified()).toBe(0);
    await screenIs(rows, 0, { ...first, contentChangedAt: Date.now() });
    expect(state().since).toBe(since);
    expect(notified()).toBe(0);
  });

  it("the computer waking up", async () => {
    const since = atYourTurn();
    setBuilderObserved("c1", false);
    await screenIs(ENDED, 60_000, { contentChangedAfter: 5 });
    notified();
    const woke = Date.now() + 3 * 60_000;
    // Before any answer: nothing is known, and nothing is news.
    expect(sessionStatesNow(woke)["builder:c1"].kind).toBe("unknown");
    expect(seenBuildersNow(woke).c1).toBeUndefined();
    expect(notified(woke)).toBe(0);
    updateHiddenBuilders(woke);
    expect(notified(woke)).toBe(0);
    // The first reading after the gap counts the content as changed now.
    await screenIs(ENDED, 0, { contentChangedAfter: 5 });
    expect(state()).toEqual({ kind: "yourTurn", since });
    expect(notified()).toBe(0);
  });

  it("a session read as not known stays so on waking, never at work", async () => {
    await screenIs(NO_PROOF, 60_000, { contentChangedAfter: 5 });
    expect(state().kind).toBe("unknown");
    await screenIs(NO_PROOF, 0, { contentChangedAfter: 5 });
    expect(state().kind).toBe("unknown");
  });

  it("a turn that ran since is news", async () => {
    const since = atYourTurn();
    setBuilderObserved("c1", false);
    await screenIs(ENDED, 0, first);
    notified();
    await screenIs(RUNNING, 0, { contentChangedAfter: Date.now() });
    expect(state().kind).toBe("working");
    expect(notified()).toBe(0);
    await screenIs(ENDED, 60_000, { contentChangedAfter: Date.now() + 1 });
    expect(state().kind).toBe("yourTurn");
    expect(state().since).not.toBe(since);
    expect(notified()).toBe(1);
  });
});

it("a working session is never your turn because the readings stopped", async () => {
  await screenIs(RUNNING, 500);
  expect(state().kind).toBe("working");
  const later = Date.now() + STALE_MS + 1;
  expect(seenBuildersNow(later).c1).toBeUndefined();
  expect(sessionStatesNow(later)["builder:c1"].kind).toBe("unknown");
});

describe("the card's own words", () => {
  const live = (c: KanbanCard) => cardLiveFrom(cardLiveSourcesNow(), c);
  it("never say at work when it isn't known", async () => {
    useBuilder.getState().attach("c1", "ws", "pty1", "claude");
    await screenIs(RUNNING, 500);
    expect(live(card).session?.state).toBe("working");
    await screenIs(NO_PROOF);
    expect(live(card).session?.state).toBeNull();
  });
  it("nor for either of two builds, read off their screens", async () => {
    const both = {
      ...card,
      builder: null,
      buildBoth: { lanes: [{ lane: "a", vendor: "claude", ptyId: "pa", startedAt: 5 }, { lane: "b", vendor: "codex", ptyId: "pb", startedAt: 5 }] },
    } as unknown as KanbanCard;
    useKanban.setState({ byWorkspace: { ws: { cards: [both], loaded: true } } } as never);
    useBuilder.getState().attach(laneKey("c1", "a"), "ws", "pa", "claude");
    useBuilder.getState().attach(laneKey("c1", "b"), "ws", "pb", "codex");
    await screenIs(NO_PROOF, 60_000, { key: laneKey("c1", "a") });
    const facts = live(both).both!;
    expect(facts.live.a).toBeNull();
    expect(facts.notKnown?.a).toBe(true);
    const s = useBuilder.getState();
    const rows = sessionRows([], [both], Date.now(), { byKey: seenBuildersNow(), sentAt: s.sentAt, submittedAt: s.submittedAt, doneAt: s.doneAt, pendingOf: () => 0 });
    expect(rows[0].state).toBe("Claude · session open");
  });
});

describe("a chat in a terminal", () => {
  const T = 1_000_000_000;
  const MIN = 60_000;
  afterEach(() => void vi.useRealTimers());
  const open = (opts?: Parameters<ReturnType<typeof useTiles.getState>["addClaudeTile"]>[2]) => {
    vi.useFakeTimers({ now: T });
    useTiles.setState({ byWorkspace: {} });
    const { id } = useTiles.getState().addClaudeTile("ws", "/w", opts);
    useTiles.getState().setPtyId(id, "p");
    return (after: number) => {
      vi.setSystemTime(T + after);
      return sessionStatesNow()[`tile:${id}`];
    };
  };
  const wrote = (at: number, over = {}) => {
    vi.setSystemTime(T + at);
    useTiles.getState().markOutput("p");
    useTiles.getState().markReadiness("p", "claude", { lastOutputAt: T + at, matcherIdle: true, ...over });
  };

  it("ended its turn when its answer ended, whatever it writes by itself after", () => {
    const at = open();
    vi.setSystemTime(T + MIN);
    useTiles.getState().markSubmitted("p");
    wrote(MIN + 500, { running: true, matcherIdle: false });
    wrote(4 * MIN);
    expect(at(5 * MIN)).toEqual({ kind: "yourTurn", since: T + 4 * MIN });
    wrote(7 * MIN);
    expect(at(8 * MIN)).toEqual({ kind: "yourTurn", since: T + 4 * MIN });
    // At work again: that one ends later.
    wrote(9 * MIN, { running: true, matcherIdle: false });
    wrote(10 * MIN);
    expect(at(11 * MIN)).toEqual({ kind: "yourTurn", since: T + 10 * MIN });
  });

  it("with the box still free just after a message, its turn isn't over there", () => {
    const at = open();
    vi.setSystemTime(T + MIN);
    useTiles.getState().markSubmitted("p");
    wrote(MIN + 300);
    wrote(MIN + 5_000, { matcherIdle: null });
    wrote(6 * MIN);
    expect(at(7 * MIN)).toEqual({ kind: "yourTurn", since: T + 6 * MIN });
  });

  it("on a model the person chose, it opens too", () => {
    const at = open({ args: ["--model", "opus"] });
    wrote(1_000, { matcherIdle: false });
    expect(at(1_500)).toMatchObject({ kind: "unknown", opening: true });
  });

  it("stays over while Claude adds its recap: the same Inbox row, and no second notice", () => {
    const at = open();
    vi.setSystemTime(T + MIN);
    useTiles.getState().markSubmitted("p");
    wrote(MIN + 500, { running: true, matcherIdle: false });
    wrote(4 * MIN);
    const look = (after: number) => {
      const kind = at(after).kind;
      const { byWorkspace: tilesByWorkspace } = useTiles.getState();
      const now = T + after;
      const rows = waitingSessions({ tilesByWorkspace, builders: {}, cardTitle: () => null, card: () => null, loaded: () => true, now });
      return { kind, rows: rows.map((r) => [r.since, r.episode]), ended: turnsEnded({ tilesByWorkspace, builders: {}, cardTitle: () => null, now }) };
    };
    let tracker: WaitingTracker = { episodes: new Set(), sentAt: new Map() };
    const told = (ended: ReturnType<typeof turnsEnded>, now: number) => {
      const { notify, next } = sessionsToNotify(tracker, ended, null, now);
      tracker = next;
      return notify.length;
    };
    const before = look(6 * MIN);
    expect(before).toMatchObject({ kind: "yourTurn", rows: [[T + 4 * MIN, `ready@${T + MIN}`]] });
    expect(told(before.ended, T + 6 * MIN)).toBe(1);
    wrote(7 * MIN);
    // As it writes, and when it is quiet again.
    for (const after of [7 * MIN + 100, 7 * MIN + 30_000]) {
      const now = look(after);
      expect(now).toEqual(before);
      expect(told(now.ended, T + after)).toBe(0);
    }
  });

  it("that crashed after its turn waits for nobody in the Inbox, its limit still noted", () => {
    open();
    vi.setSystemTime(T + MIN);
    useTiles.getState().markSubmitted("p");
    wrote(MIN + 500, { running: true, matcherIdle: false });
    wrote(4 * MIN);
    const rows = (over: object) => {
      const { ws } = useTiles.getState().byWorkspace;
      const tilesByWorkspace = { ws: { ...ws, tiles: ws.tiles.map((t) => ({ ...t, question: "usageLimit" as const, ...over })) } };
      return waitingSessions({ tilesByWorkspace, builders: {}, cardTitle: () => null, card: () => null, loaded: () => true, now: T + 6 * MIN }).length;
    };
    expect(rows({})).toBe(1);
    expect(rows({ status: "crashed" })).toBe(0);
  });

  it("that only opens isn't at work", () => {
    const at = open({ args: ["--resume", "c"] });
    expect(at(500)).toMatchObject({ kind: "unknown", opening: true });
    wrote(1_000, { matcherIdle: false });
    expect(at(1_500)).toMatchObject({ kind: "unknown", opening: true });
    wrote(2_000);
    expect(at(5_000)).toMatchObject({ kind: "idle" });
    useTiles.getState().markSubmitted("p");
    wrote(6_000, { running: true, matcherIdle: false });
    expect(at(6_500).kind).toBe("working");
  });
});
