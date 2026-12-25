// A card saves `queued` when its checks are asked for and keeps it until
// their result: whether they wait or run comes from the live job alone, and
// every surface says the same.
import { afterEach, describe, expect, it, vi } from "vitest";
import { CardDetailPanel } from "../components/CardDetailPanel";
import { KanbanBoard } from "../components/KanbanBoard";
import { VerifyPanel } from "../components/VerifyPanel";
import { cardLiveFrom, cardLiveSourcesNow, liveInboxCards } from "../hooks/useCardLive";
import type { KanbanCard, VerifyStateOut } from "../ipc";
import { boardListRow } from "../lib/boardList";
import { useNeedsYou } from "../hooks/useNeedsYou";
import { useInbox } from "../store/inboxStore";
import { renderHook } from "@testing-library/react";
import { reconcileFeed, type ReconciledEvent } from "../lib/inboxReconcile";
import { withLiveChecks } from "../lib/liveChecks";
import { presentCard } from "../lib/cardPresentation";
import { sessionRows } from "../lib/sessionRows";
import { useKanban } from "../store/kanbanStore";
import { useUi } from "../store/uiStore";
import { resetVerifyForTests, useVerify } from "../store/verifyStore";
import { BOARD_WS, boardCard, seedBoard } from "./boardFixtures";
import { act, renderUi, screen, waitFor, within } from "./render";
import { tauri } from "./tauri";

const saved = () =>
  boardCard("c1", {
    title: "Tidy the header",
    notes: "x",
    columnId: "in_progress",
    lastRunStatus: "success",
    verifyStatus: "queued",
    builder: {
      vendor: "claude",
      ptyId: "pty-1",
      bypass: false,
      sessionLost: false,
      startedAt: Date.now() - 60_000,
      snapshots: [{ n: 1, sha: "aaaaaaaa1", at: Date.now() - 500 }],
    },
  });

const WAITING: VerifyStateOut = { kind: "queued", position: 1 };
const RUNNING: VerifyStateOut = { kind: "running", step: "script", startedAt: 1 };

/** What the backend's registry holds for the card. */
function job(state: VerifyStateOut | null) {
  const status = state && { verifyRunId: "v1", workspaceId: BOARD_WS, cardId: "c1", state, steps: [] };
  tauri().fixture("verify_status", () => status);
  tauri().fixture("verify_list_inflight", () => (status && status.state.kind !== "passed" ? [status] : []));
}

function words(card: KanbanCard) {
  const p = presentCard(card, cardLiveFrom(cardLiveSourcesNow(), card));
  const session = sessionRows([], [card], Date.now(), { byKey: {}, presentOf: () => p })[0].state;
  return { title: p.headline, sentence: p.sentence, list: boardListRow(card, p).checks, session };
}

const listen = () => act(() => useVerify.getState().bootstrapListeners());
const emit = (event: string) => act(async () => tauri().emit(event, "v1"));

afterEach(() => useUi.setState({ selectedCardId: {} }));

describe("a card's checks, as they are now", () => {
  it("wait, then run, with the card saved as queued all along", async () => {
    const card = saved();
    seedBoard([card]);
    job(WAITING);
    await listen();
    const waiting = words(card);
    expect(waiting).toMatchObject({ title: "Checks waiting", list: "Queued", session: "Checks waiting" });
    expect(waiting.sentence).toMatch(/^They start when it's their turn\. /);

    job(RUNNING);
    await emit("verify://progress");
    const running = words(card);
    expect(running).toMatchObject({ title: "Running checks", list: "Running", session: "Running checks" });
    expect(running.sentence).toMatch(/^Plyloft is running the checks\. /);
  });

  it("say so on the Board and the card page, and change by themselves", async () => {
    seedBoard([saved()]);
    job(WAITING);
    await listen();
    const board = renderUi(<KanbanBoard workspaceId={BOARD_WS} />);
    board.tauri.allowUnhandled();
    job(WAITING);
    const onBoard = () => document.querySelector('[data-ply-board-card-id="c1"]')!.textContent;
    expect(onBoard()).toContain("Checks waiting");
    job(RUNNING);
    await emit("check-queue://changed");
    await waitFor(() => expect(onBoard()).toContain("Running checks"));
    board.unmount();

    useUi.setState({ selectedCardId: { [BOARD_WS]: "c1" }, centerMode: { [BOARD_WS]: "board" } });
    const page = renderUi(<CardDetailPanel workspaceId={BOARD_WS} />, { withToasts: true });
    page.tauri.allowUnhandled();
    const now = () => screen.getByRole("region", { name: "Now" }).textContent;
    job(WAITING);
    await emit("verify://progress");
    await waitFor(() => expect(now()).toContain("Checks waiting"));
    expect(now()).toContain("They start when it's their turn.");
    job(RUNNING);
    await emit("verify://progress");
    await waitFor(() => expect(now()).toContain("Running checks"));
    expect(now()).toContain("Plyloft is running the checks.");
  });

  it("say on the Board and the card that memory is what they wait for, and can start anyway", async () => {
    const memory: VerifyStateOut = { kind: "queued", position: 1, memory: true };
    seedBoard([saved()]);
    job(memory);
    await listen();
    expect(words(saved())).toMatchObject({ title: "Checks waiting for memory", list: "Queued" });
    const board = renderUi(<KanbanBoard workspaceId={BOARD_WS} />);
    board.tauri.allowUnhandled();
    job(memory);
    const onBoard = () => document.querySelector('[data-ply-board-card-id="c1"]')!.textContent;
    expect(onBoard()).toContain("Checks waiting for memory");
    board.unmount();

    useUi.setState({ selectedCardId: { [BOARD_WS]: "c1" }, centerMode: { [BOARD_WS]: "board" } });
    const page = renderUi(<CardDetailPanel workspaceId={BOARD_WS} />, { withToasts: true });
    page.tauri.allowUnhandled();
    job(memory);
    await emit("check-queue://changed");
    const now = () => screen.getByRole("region", { name: "Now" }).textContent;
    await waitFor(() => expect(now()).toContain("This computer is short of memory."));
    const press = await screen.findByRole("button", { name: "Start anyway" });
    // Beside Now's other presses, in its box.
    expect(press.closest(".ux-callout-actions")).toBeTruthy();
    page.tauri.fixture("check_start_anyway", () => (job(RUNNING), true));
    await page.user.click(press);
    expect(page.tauri.callsOf("check_start_anyway").map((c) => c.args)).toEqual([{ workspaceId: BOARD_WS, cardId: "c1" }]);
    await emit("check-queue://changed");
    await waitFor(() => expect(now()).toContain("Running checks"));
    expect(screen.queryByRole("button", { name: "Start anyway" })).toBeNull();
  });

  it("neither wait nor run after a restart in the middle of them, and can run again", async () => {
    const card = saved();
    seedBoard([card]);
    job(null);
    await listen();
    const after = words(card);
    expect(after).toMatchObject({ title: "The checks didn't finish", list: "Didn't finish" });
    expect(after.sentence).toBe("They stopped before a result, so this work isn't checked yet.");
    expect(after.session).toBe("Claude · session open");

    const view = renderUi(<VerifyPanel card={card} />);
    view.tauri.allowUnhandled();
    job(null);
    const panel = within(screen.getByRole("region", { name: "Checks" }));
    expect(panel.getByText("Didn't finish")).toBeTruthy();
    expect(panel.queryByText(/Queued|Running/)).toBeNull();
    expect(panel.getByRole<HTMLButtonElement>("button", { name: "Run the checks" }).disabled).toBe(false);
  });

  it("the card's own press runs them again after that restart", async () => {
    seedBoard([saved()]);
    useUi.setState({ selectedCardId: { [BOARD_WS]: "c1" }, centerMode: { [BOARD_WS]: "board" } });
    const page = renderUi(<CardDetailPanel workspaceId={BOARD_WS} />, { withToasts: true });
    page.tauri.allowUnhandled();
    job(null);
    tauri().fixture("kanban_load", () => [saved()]);
    await listen();
    const now = () => within(screen.getByRole("region", { name: "Now" }));
    page.tauri.fixture("verify_start", () => (job(WAITING), "v1"));
    await page.user.click(now().getByRole("button", { name: "Run the checks" }));
    await waitFor(() => expect(now().getAllByText(/^Checks waiting/).length).toBeGreaterThan(0));
    expect(page.tauri.callsOf("verify_start")).toHaveLength(1);
  });

  it("a real result is never taken for an unfinished one", async () => {
    for (const verifyStatus of ["passed", "failed", "skipped", "none"] as const) {
      const card = { ...saved(), verifyStatus };
      expect(withLiveChecks(card, null)).toBe(card);
    }
  });

  it("over an earlier pass, new checks that wait or run are what is said", async () => {
    const card = { ...saved(), verifyStatus: "passed" as const };
    seedBoard([card]);
    job(WAITING);
    await listen();
    expect(words(card)).toMatchObject({ title: "Checks waiting", list: "Queued" });
    const view = renderUi(<VerifyPanel card={card} />);
    view.tauri.allowUnhandled();
    job(RUNNING);
    await emit("verify://progress");
    const head = () => document.querySelector(".ux-card-challenge-head")!.textContent;
    await waitFor(() => expect(head()).toContain("Running"));
    expect(head()).not.toMatch(/Queued|Passed/);
  });

  it("a finished job is read after its card, so no moment says they never ran", async () => {
    const card = saved();
    seedBoard([card]);
    job(RUNNING);
    await listen();
    const seen: string[] = [];
    const look = () => seen.push(words(useKanban.getState().byWorkspace[BOARD_WS]!.cards[0]).list);
    const stop = [useVerify.subscribe(look), useKanban.subscribe(look)];
    tauri().allowUnhandled();
    tauri().fixture("kanban_load", () => [{ ...card, verifyStatus: "passed", verifyHistory: [{ verifyRunId: "v1", status: "passed", steps: [{ kind: "script", passed: true }], endedAt: 2 }] }]);
    job({ kind: "passed" });
    await emit("verify://done");
    await waitFor(() => expect(seen).toContain("Passed"));
    stop.forEach((s) => s());
    expect(new Set(seen)).toEqual(new Set(["Running", "Passed"]));
  });

  it("before the jobs are read, a card saved as asked for says neither that they ended nor offers them again", async () => {
    const card = saved();
    seedBoard([card]);
    let answer!: (list: unknown[]) => void;
    tauri().fixture("verify_status", () => new Promise(() => {}));
    tauri().fixture("verify_list_inflight", () => new Promise((done) => (answer = done)));
    const read = useVerify.getState().bootstrapListeners();
    await waitFor(() => expect(answer).toBeTruthy());
    expect(words(card).title).not.toBe("The checks didn't finish");
    const view = renderUi(<VerifyPanel card={card} />);
    view.tauri.allowUnhandled();
    const panel = within(screen.getByRole("region", { name: "Checks" }));
    expect(panel.queryByText("Didn't finish")).toBeNull();
    expect(panel.queryByRole<HTMLButtonElement>("button", { name: "Run the checks" })?.disabled ?? true).toBe(true);
    tauri().fixture("kanban_load", () => [card]);
    tauri().fixture("verify_status", () => null);
    await act(async () => {
      answer([]);
      await read;
    });
    await waitFor(() => expect(panel.getByText("Didn't finish")).toBeTruthy());
    expect(words(card).title).toBe("The checks didn't finish");
  });

  it("a first read that fails is made again, and a listener that fails doesn't stop it", async () => {
    vi.useFakeTimers();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, ...rest: unknown[]) => unknown } }).__TAURI_INTERNALS__;
    const invoke = internals.invoke;
    try {
      let broken = true;
      let progress = 0;
      internals.invoke = (cmd, ...rest) => {
        const event = (rest[0] as { event?: string } | undefined)?.event;
        if (cmd === "plugin:event|listen" && event === "verify://progress" && progress++ === 0) return Promise.reject(new Error("no"));
        if (cmd === "verify_list_inflight" && broken) return Promise.reject(new Error("no"));
        return invoke(cmd, ...rest);
      };
      const card = saved();
      seedBoard([card]);
      job(RUNNING);
      await listen();
      expect(useVerify.getState().known).toBe(false);
      expect(words(card).title).not.toBe("The checks didn't finish");
      broken = false;
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(progress).toBe(2);
      expect(words(card).title).toBe("Running checks");
      job(WAITING);
      tauri().emit("verify://progress", "v1");
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(words(card).title).toBe("Checks waiting");
    } finally {
      internals.invoke = invoke;
      errors.mockRestore();
      vi.useRealTimers();
    }
  });

  /** Every word the card had, from here on. */
  function watched() {
    const seen: string[] = [];
    const look = () => seen.push(words(useKanban.getState().byWorkspace[BOARD_WS]!.cards[0]).list);
    const stops = [useVerify.subscribe(look), useKanban.subscribe(look)];
    return { seen, stop: () => stops.forEach((s) => s()) };
  }

  const passed = () => ({
    ...saved(),
    verifyStatus: "passed",
    verifyHistory: [{ verifyRunId: "v1", status: "passed", steps: [{ kind: "script", passed: true }], endedAt: 2 }],
  });

  it("just asked for, with the board here before the jobs, they never read as unfinished", async () => {
    seedBoard([{ ...saved(), verifyStatus: "none" }]);
    job(null);
    await listen();
    expect(useVerify.getState().known).toBe(true);
    const { seen, stop } = watched();
    job(WAITING);
    tauri().fixture("kanban_load", () => [saved()]);
    await act(() => useKanban.getState().loadFromDisk(BOARD_WS, true));
    await waitFor(() => expect(words(saved()).title).toBe("Checks waiting"));
    stop();
    expect(seen).not.toContain("Didn't finish");
  });

  it("checks that ended before they were seen give their result, never unfinished", async () => {
    seedBoard([{ ...saved(), verifyStatus: "none" }]);
    job(null);
    await listen();
    const { seen, stop } = watched();
    // Saved as asked for at the first look, passed at the next.
    let reads = 0;
    tauri().fixture("kanban_load", () => [reads++ === 0 ? saved() : passed()]);
    await act(() => useKanban.getState().loadFromDisk(BOARD_WS, true));
    await waitFor(() => expect(seen).toContain("Passed"));
    stop();
    expect(seen).not.toContain("Didn't finish");
  });

  it("checks that vanished without a result are let go of", async () => {
    const card = saved();
    seedBoard([card]);
    job(RUNNING);
    await listen();
    expect(words(card).title).toBe("Running checks");
    tauri().fixture("kanban_load", () => [card]);
    job(null);
    await emit("check-queue://changed");
    await waitFor(() => expect(words(card).title).toBe("The checks didn't finish"));
    expect(useVerify.getState().byKey).toEqual({});
  });

  it("the first of two runs ends: the card waits for the second, and is unfinished if Plyloft quits there", async () => {
    // As saved then: the first's result in the history, the status the second's.
    for (const status of ["passed", "failed"] as const) {
      const card: KanbanCard = {
        ...saved(),
        verifyHistory: [{ verifyRunId: "v0", status, steps: [{ kind: "script", passed: status === "passed", elapsedMs: 1 }], endedAt: Date.now() }],
      };
      seedBoard([card]);
      job(WAITING);
      await listen();
      await act(() => useVerify.getState().refreshInflight());
      expect(words(card)).toMatchObject({ title: "Checks waiting", list: "Queued" });
      resetVerifyForTests();
      job(null);
      tauri().fixture("kanban_load", () => [card]);
      await listen();
      expect(words(card)).toMatchObject({ title: "The checks didn't finish", list: "Didn't finish" });
      expect(presentCard(card, cardLiveFrom(cardLiveSourcesNow(), card)).readyToShip).toBe(false);
      resetVerifyForTests();
    }
  });

  it("stranded cards read their board once per workspace, not once each", async () => {
    const cards = ["c1", "c2", "c3"].map((id) => ({ ...saved(), id }));
    seedBoard(cards);
    job(null);
    tauri().fixture("kanban_load", () => cards);
    await listen();
    for (const card of cards) expect(words(card).title).toBe("The checks didn't finish");
    expect(tauri().callsOf("kanban_load")).toHaveLength(1);
  });

  it("a card with checks running and more in line runs", async () => {
    const card = saved();
    seedBoard([card]);
    const of = (state: VerifyStateOut) => ({ verifyRunId: state.kind, workspaceId: BOARD_WS, cardId: "c1", state, steps: [] });
    tauri().fixture("verify_list_inflight", () => [of(RUNNING), of(WAITING)]);
    await listen();
    expect(words(card).title).toBe("Running checks");
  });

  it("a refused second press shows the checks already there", async () => {
    const card = { ...saved(), verifyStatus: "none" as const };
    seedBoard([card]);
    job(RUNNING);
    tauri().fixture("verify_start", () => Promise.reject("The checks are already waiting or running for this card."));
    await expect(useVerify.getState().start({ workspaceId: BOARD_WS, cardId: "c1" })).rejects.toMatch(/already/);
    expect(words(card).title).toBe("Running checks");
  });

  it("unfinished, the card is in the Inbox as on the Board, whatever its record says", async () => {
    for (const extra of [{}, { lastRunStatus: "running" }, { lastRunStatus: null }, { reviewStatus: "changes_requested" }] as Partial<KanbanCard>[]) {
      const card: KanbanCard = { ...saved(), ...extra };
      seedBoard([card]);
      job(null);
      tauri().fixture("kanban_load", () => [card]);
      await listen();
      await act(() => useVerify.getState().refreshInflight());
      const src = cardLiveSourcesNow();
      const board = presentCard(card, cardLiveFrom(src, card));
      const loaded = liveInboxCards(src);
      const feed = reconcileFeed({ feed: { events: [], cardSeen: {} } as never, loaded, waitingCards: new Set() })!;
      const row = feed.events.find((e) => e.cardId === "c1" && e.group === "needs_you");
      expect([JSON.stringify(extra), row !== undefined]).toEqual([JSON.stringify(extra), board.column === "needs-you"]);
      if (board.rule === "checks-unfinished") expect(row).toMatchObject({ presented: { detail: "The checks didn't finish" } });
    }
  });

  it("in a workspace whose board isn't loaded, the Inbox never says the work is done over checks without a result", async () => {
    useKanban.setState({ byWorkspace: {} });
    const row = {
      id: "review:c1:v1", kind: "review_needed", group: "needs_you", workspaceId: BOARD_WS, workspaceName: "web", cardId: "c1",
      runId: null, title: "Card W", detail: "checks asked for", url: null, at: 1, seenAt: null, seenEligible: true,
    };
    useInbox.setState({ feed: { events: [row], cardSeen: {} } as never });
    const view = renderHook(() => useNeedsYou(Date.now()));
    const now = () => {
      const { feed, total } = view.result.current;
      const e = feed!.events[0] as ReconciledEvent;
      return { group: e.group, words: e.presented?.detail, dot: e.presented?.dot, total };
    };
    expect(now()).toEqual({ group: "needs_you", words: "Checks waiting", dot: undefined, total: 1 });
    job(null);
    await listen();
    expect(now()).toEqual({ group: "needs_you", words: "The checks didn't finish", dot: "aborted", total: 1 });
    job(RUNNING);
    await emit("verify://progress");
    await waitFor(() => expect(now()).toEqual({ group: "running", words: "Running checks", dot: undefined, total: 0 }));
    // Its board, once loaded, says the same as the cold row did.
    job(null);
    tauri().fixture("kanban_load", () => [saved()]);
    await emit("check-queue://changed");
    act(() => seedBoard([saved()]));
    await waitFor(() => expect(now()).toMatchObject({ group: "needs_you", words: "The checks didn't finish", total: 1 }));
    expect(view.result.current.feed!.events).toHaveLength(1);
  });

  it("an older answer never takes the place of a newer one", async () => {
    let late!: (list: unknown[]) => void;
    const of = (state: VerifyStateOut) => ({ verifyRunId: "v1", workspaceId: BOARD_WS, cardId: "c1", state, steps: [] });
    tauri().fixture("verify_list_inflight", () => new Promise((done) => (late = done)));
    const first = useVerify.getState().refreshInflight();
    await waitFor(() => expect(late).toBeTruthy());
    tauri().fixture("verify_list_inflight", () => [of(RUNNING)]);
    await useVerify.getState().refreshInflight();
    late([of(WAITING)]);
    await first;
    expect(useVerify.getState().byKey[`${BOARD_WS}::c1`].state.kind).toBe("running");
  });
});
