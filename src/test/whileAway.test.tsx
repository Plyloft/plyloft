// 1.186.0: "While you were away" in the Inbox, from what Plyloft records.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WhileAway } from "../components/WhileAway";
import { SLEPT_MS } from "../lib/whileAway";
import { LAST_USE_KEY, LAUNCH_WAIT_MS, personHere, resetPresenceForTests, startPresence, useWhileAway } from "../store/presence";
import { useKanban } from "../store/kanbanStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { useUnsent } from "../store/unsentStore";
import { useWorkspaces } from "../store/workspaceStore";
import { boardCard, boardWorkspace } from "./boardFixtures";
import { act, renderUi, screen, waitFor } from "./render";

const T0 = 1_800_000_000_000;
const MIN = 60_000;
const feed = (rows: object[]) => ({ generatedAt: 0, windowDays: 28, stats: { medianRunSecs: null }, truncated: false, tabTotals: { checks: rows.length }, rows });
const check = (over: object) => ({
  id: "v", kind: "verify", state: "failed", title: "Dark mode", detail: "", workspaceId: "b", workspaceName: "B", cardId: "c1", runId: null, at: T0 + 5 * MIN, count: 1, ...over,
});

function show(rows: object[], boards: Record<string, object[]> = {}) {
  const r = renderUi(<WhileAway now={T0 + 60 * MIN} visible />, {
    fixtures: { activity_feed: feed(rows), while_away_cards: ((args: { workspaceIds: string[] }) => args.workspaceIds.flatMap((id) => boards[id] ?? [])) as never },
  });
  r.tauri.allowUnhandled();
  return r;
}

beforeEach(() => {
  resetPresenceForTests();
  localStorage.clear();
  act(() => {
    useKanban.setState({ byWorkspace: {} });
    useTiles.setState({ byWorkspace: {} });
    useWorkspaces.setState({ workspaces: ["a", "b"].map((id) => ({ ...boardWorkspace, id, name: `Project ${id}` })), activeId: "a" });
  });
});

describe("While you were away", () => {
  it("tells what happened since, a line a card, each opening its place, until dismissed", async () => {
    const review = { workspaceId: "b", id: "c1", title: "Dark mode", review: { status: "done", verdict: "approve", at: T0 + 4 * MIN } };
    const r = show([check({}), check({ cardId: "c0", title: "Before", at: T0 - 1 })], { b: [review] });
    act(() => personHere(T0));
    expect(document.body.textContent).not.toContain("While you were away");
    act(() => personHere(T0 + 30 * MIN));
    await waitFor(() => expect(screen.getByText("While you were away")).toBeTruthy());
    expect(document.body.textContent).toContain("Checks failed · The Reviewer approved");
    expect(document.body.textContent).toContain("Project b");
    expect(document.body.textContent).not.toContain("Before");
    // Nothing is written but the time.
    expect(r.tauri.calls.every((c) => ["activity_feed", "while_away_cards"].includes(c.cmd))).toBe(true);
    await r.user.click(screen.getByRole("button", { name: /Dark mode/ }));
    expect(useUi.getState().selectedCardId.b).toBe("c1");
    await r.user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(document.body.textContent).not.toContain("While you were away");
  });

  it("a message nobody took is told of, with its doubt and without its words", async () => {
    const held = (id: string, over: object) => ({ id, workspaceId: "b", sessionKey: id, ptyId: "p", text: "PROMPT WORDS", origin: "fix", at: T0 + MIN, ...over });
    act(() => useUnsent.setState({ list: [held("c1", {}), held("c2", { tried: true }), held("c3", { at: T0 - 1 })] as never }));
    const card = (id: string) => ({ ...boardCard(id, { title: `Card ${id}` }), workspaceId: "b", builder: { vendor: "claude" } });
    act(() => useKanban.setState({ byWorkspace: { b: { cards: ["c1", "c2", "c3"].map(card), loaded: true } } } as never));
    show([]);
    act(() => personHere(T0));
    act(() => personHere(T0 + 30 * MIN));
    await waitFor(() => expect(document.body.textContent).toContain("A message wasn't sent"));
    expect(document.body.textContent).toContain("A message may not have arrived");
    expect(document.body.textContent).not.toContain("Card c3");
    expect(document.body.textContent).not.toContain("PROMPT WORDS");
    act(() => useUnsent.setState({ list: [] }));
  });

  it("shows nothing when nothing happened, nor after a short pause", async () => {
    const r = show([]);
    act(() => personHere(T0));
    act(() => personHere(T0 + SLEPT_MS - 1));
    expect(r.tauri.callsOf("activity_feed")).toHaveLength(0);
    act(() => personHere(T0 + 60 * MIN));
    await waitFor(() => expect(r.tauri.callsOf("while_away_cards")).toHaveLength(1));
    expect(useWhileAway.getState().away).toBeNull();
    expect(document.body.textContent).not.toContain("While you were away");
  });

  it("a session is named by hand or by its AI, never by the first message", async () => {
    act(() => {
      const a = useTiles.getState().addClaudeTile("a", "/x")!;
      useTiles.setState((s) => ({
        byWorkspace: {
          ...s.byWorkspace,
          a: {
            ...s.byWorkspace.a,
            tiles: s.byWorkspace.a.tiles.map((t) =>
              t.id === a.id ? { ...t, status: "running", label: "PROMPT WORDS", labelSource: "auto", question: "trust", sessionIdleSince: T0 + MIN, lastOutputAt: T0 + MIN } : t,
            ),
          },
        },
      }));
    });
    show([]);
    act(() => personHere(T0));
    act(() => personHere(T0 + 30 * MIN));
    await waitFor(() => expect(document.body.textContent).toContain("Stopped on a question"));
    expect(document.body.textContent).toContain("Claude session");
    expect(document.body.textContent).not.toContain("PROMPT WORDS");
  });

  it("a page that moves under a still pointer isn't the person; a pointer that moves is", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(T0);
    show([]);
    act(() => startPresence());
    const move = (x: number) => act(() => void window.dispatchEvent(new MouseEvent("pointermove", { screenX: x, screenY: 1 })));
    move(5);
    clock.mockReturnValue(T0 + MIN);
    move(5);
    expect(localStorage.getItem(LAST_USE_KEY)).toBe(String(T0));
    move(6);
    expect(localStorage.getItem(LAST_USE_KEY)).toBe(String(T0 + MIN));
    vi.restoreAllMocks();
  });

  it("remembers the last use across a launch; an older version's nothing, or garbage, is no absence", async () => {
    vi.useFakeTimers({ now: T0 + 30 * MIN });
    for (const old of [null, "what", String(T0 + 90 * MIN)]) {
      resetPresenceForTests();
      if (old == null) localStorage.removeItem(LAST_USE_KEY);
      else localStorage.setItem(LAST_USE_KEY, old);
      const r = show([check({})]);
      act(() => startPresence());
      await act(async () => void (await vi.advanceTimersByTimeAsync(LAUNCH_WAIT_MS)));
      expect(r.tauri.callsOf("activity_feed")).toHaveLength(0);
      expect(localStorage.getItem(LAST_USE_KEY)).toBe(String(T0 + 30 * MIN));
      vi.setSystemTime(T0 + 30 * MIN);
      r.unmount();
    }
    resetPresenceForTests();
    localStorage.setItem(LAST_USE_KEY, String(T0));
    const r = show([check({})]);
    act(() => startPresence());
    // The launch comes first; and a quit before the last look loses nothing.
    expect(r.tauri.callsOf("activity_feed")).toHaveLength(0);
    await act(async () => void (await vi.advanceTimersByTimeAsync(LAUNCH_WAIT_MS)));
    expect(document.body.textContent).toContain("Checks failed");
    act(() => personHere());
    expect(localStorage.getItem(LAST_USE_KEY)).toBe(String(T0));
    await act(async () => void (await vi.advanceTimersByTimeAsync(90_000)));
    expect(Number(localStorage.getItem(LAST_USE_KEY))).toBeGreaterThan(T0 + 30 * MIN);
    vi.useRealTimers();
  });

  it("away again before the readings end: it still counts from the first time", async () => {
    vi.useFakeTimers({ now: T0 });
    const r = show([]);
    act(() => personHere(T0));
    act(() => personHere(T0 + 30 * MIN));
    act(() => personHere(T0 + 33 * MIN));
    r.tauri.fixture("activity_feed", feed([check({ at: T0 + 5 * MIN })]));
    await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)));
    expect(document.body.textContent).toContain("Checks failed");
    vi.useRealTimers();
  });

  it("a clock that paused for a minute and a half is no sleep, later on either", async () => {
    vi.useFakeTimers({ now: T0 });
    const r = show([check({})]);
    act(() => startPresence());
    vi.setSystemTime(T0 + 60_000);
    await vi.advanceTimersByTimeAsync(30_000);
    act(() => personHere(T0 + 150_000));
    await vi.advanceTimersByTimeAsync(10);
    expect(r.tauri.callsOf("activity_feed")).toHaveLength(0);
    vi.useRealTimers();
  });
});
