// What keeps the number with the Wall on (`WallWatch`): how often it is worked
// out, and what it knows of a project nobody opened.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const worked = vi.hoisted(() => ({ times: 0 }));
vi.mock("../lib/wallItems", async (real) => {
  const its = await real<typeof import("../lib/wallItems")>();
  return { ...its, wallItems: (...a: Parameters<typeof its.wallItems>) => { worked.times += 1; return its.wallItems(...a); } };
});
import { WallWatch } from "../components/wallPage/WallWatch";
import { WallBarActions } from "../components/wallPage/WallBarActions";
import { InboxPanel } from "../components/InboxPanel";
import { WALL_MINUTES_MS } from "../hooks/useWallClock";
import { DEFAULT_SETTINGS } from "../lib/settingsShape";
import { forgetAnswersForTests } from "../hooks/useWallTiles";
import { resetClosedForTests } from "../store/closedProjects";
import { useConnectAttention } from "../store/connectAttention";
import { useConnectView } from "../store/connectView";
import { useInbox } from "../store/inboxStore";
import { needsYouNow } from "../store/needsYouNow";
import { howManyWait } from "../store/outsideCount";
import { useSettings } from "../store/settingsStore";
import { useTileSeen } from "../store/tileSeenStore";
import { useTiles } from "../store/tileStore";
import { useWallWaits } from "../store/wallWaits";
import { useWorkspaces } from "../store/workspaceStore";
import { BOARD_WS as WS, seedBoard } from "./boardFixtures";
import { act, renderUi, screen, tauri } from "./render";

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const count = () => { const { feed, rows } = needsYouNow(Date.now()); return howManyWait(feed, rows); };
const hide = (hidden: boolean) => act(() => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
});
const row = (workspaceId: string, over: object = {}) => ({ id: `e-${workspaceId}`, kind: "verify_failed", group: "needs_you", workspaceId, workspaceName: workspaceId, cardId: "k", runId: null, title: "Menu", detail: "Checks failed", url: null, at: 1, seenAt: null, seenEligible: true, ...over });
const feed = (...events: object[]) => useInbox.setState({ feed: { generatedAt: 1, windowDays: 28, events, costRollup: [], eligibilityProof: {} } as never });

beforeEach(() => {
  vi.useFakeTimers();
  const t = tauri();
  t.allowUnhandled();
  t.fixture("wall_read", () => ({ cards: [], copies: [] }));
  t.fixture("compare_tile_answer", () => ({ vendor: "claude", conversation: "known", turn: "done", answer: "Done.", answerKind: "text", cut: false, fromEarlierTurn: false, finishedAtMs: Date.now() }));
  resetClosedForTests();
  forgetAnswersForTests();
  useTileSeen.setState({ seen: {} });
  seedBoard([]);
  useConnectView.setState({ byWorkspace: {}, goneAt: {} });
  useConnectAttention.setState({ byWorkspace: {} });
  useTiles.setState({ byWorkspace: {} });
  feed();
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
});
afterEach(() => {
  hide(false);
  vi.useRealTimers();
});

const chats = (n: number) => act(() => {
  for (let i = 0; i < n; i++) useTiles.getState().addClaudeTile(WS, "/p", { label: `chat ${i}` });
  useTiles.setState((s) => ({ byWorkspace: { [WS]: { ...s.byWorkspace[WS]!, tiles: s.byWorkspace[WS]!.tiles.map((t, i) => ({ ...t, ptyId: `p${i}`, status: "running" as const, startedAt: Date.now() - 5_000, submittedAt: Date.now() - 1_000, readiness: { lastOutputAt: Date.now(), matcherIdle: true } })) } } }) as never);
});

describe("how often it is worked out", () => {
  it.each([["in front", false], ["hidden", true]])("at rest only for the minutes, %s", async (_, hidden) => {
    chats(8);
    hide(hidden);
    renderUi(<WallWatch />);
    await pass(30_000);
    worked.times = 0;
    await pass(10 * WALL_MINUTES_MS);
    expect(worked.times).toBeGreaterThan(0);
    expect(worked.times).toBeLessThanOrEqual(10);
  });

  it("what the chats print while they work is no reason to", async () => {
    chats(8);
    renderUi(<WallWatch />);
    await pass(30_000);
    act(() => useTiles.setState((s) => ({ byWorkspace: { [WS]: { ...s.byWorkspace[WS]!, tiles: s.byWorkspace[WS]!.tiles.map((t) => ({ ...t, readiness: { lastOutputAt: Date.now(), matcherIdle: false, running: true } })) } } }) as never));
    await pass(2_000);
    worked.times = 0;
    for (let s = 0; s < 60; s++) {
      act(() => { for (let i = 0; i < 8; i++) useTiles.getState().markOutput(`p${i}`); });
      await pass(1_100);
    }
    expect(worked.times).toBeLessThanOrEqual(4);
  });

  it("a chat that asks is there within a second", async () => {
    chats(1);
    renderUi(<WallWatch />);
    await pass(30_000);
    expect(count()).toBe(0);
    act(() => useTiles.getState().markQuestion("p0", "decision" as never));
    await pass(1_000);
    expect(count()).toBe(1);
  });
});

it("a question looked at is no longer counted a second later, with nothing printed", async () => {
  tauri().fixture("compare_tile_answer", () => ({ vendor: "claude", conversation: "known", turn: "done", answer: "Shall I go on?", answerKind: "text", cut: false, fromEarlierTurn: false, finishedAtMs: Date.now() }));
  chats(1);
  renderUi(<WallWatch />);
  await pass(63_000);
  expect(count()).toBe(1);
  act(() => useTileSeen.getState().markSeen(needsYouNow(Date.now()).waiting.flatMap((r) => (r.episode && r.target.kind === "tile" ? [{ tileId: r.target.tileId!, episode: r.episode }] : []))));
  await pass(1_000);
  expect(count()).toBe(0);
});

describe("a project nobody opened", () => {
  const two = () => act(() => useWorkspaces.setState((s) => ({ workspaces: [...s.workspaces, { ...s.workspaces[0], id: "w2", name: "Shop" }] })));
  const inbox = () => {
    renderUi(<InboxPanel />);
    return screen.queryByRole("group", { name: "Needs you" })?.textContent ?? "";
  };

  it("with Plyloft started hidden, what the Inbox knows of it is counted and listed", async () => {
    two();
    hide(true);
    feed(row("w2"));
    renderUi(<WallWatch />);
    await pass(60_000);
    expect(tauri().callsOf("wall_read")).toHaveLength(0);
    expect(count()).toBe(1);
    expect(inbox()).toContain("Menu");
  });

  it("and so while its cards can't be read; the bar then never says that nothing waits", async () => {
    two();
    tauri().fixture("wall_read", () => ({ cards: null, copies: null }));
    feed(row("w2"));
    renderUi(<><WallWatch /><WallBarActions workspaceId={WS} items={[]} out={new Set()} waits={false} now={Date.now()} /></>);
    await pass(5_000);
    expect(count()).toBe(1);
    act(() => feed());
    await pass(1_000);
    expect([count(), useWallWaits.getState().unread]).toEqual([0, true]);
    expect(document.body.textContent).not.toContain("Nothing needs you");
  });
});

it("a message or cards of a chat in no team, left to the person: its tile is orange, and it counts once", async () => {
  chats(2);
  const node = { id: "n0", pty: "p0", provider: "Claude", account: null, cwd: "/p" };
  const other = { ...node, id: "n1", pty: "p1" };
  const item = { id: "r1", kind: "ask", status: "manual", from: "n0", to: ["n1"], received: [], reviews: [], created: Date.now() };
  const proposal = { id: "r2", from: "n1", stage: "open", cards: [{ title: "A" }, { title: "B" }], at: 1 };
  act(() => useConnectView.getState().publish(WS, { run: null, cardRun: null, paused: false, nodes: [node, other], items: [item], proposals: [proposal] } as never));
  const tileOf = (i: number) => useTiles.getState().byWorkspace[WS]!.tiles[i].id;
  const row = (i: number, request: string) => ({ id: `connect:${request}`, workspaceId: WS, agent: "Claude", where: "x", since: 0, target: { kind: "tile", tileId: tileOf(i) }, connect: { request, label: "Your decision", deadline: Number.MAX_SAFE_INTEGER, decision: true } });
  act(() => useConnectAttention.setState({ byWorkspace: { [WS]: [row(0, "r1"), row(1, "r2")] } as never }));
  renderUi(<WallWatch />);
  await pass(20_000);
  expect(useWallWaits.getState().all!.map((x) => [x.state, x.say])).toEqual([["needs-you", "Its request to another chat waits for your decision"], ["needs-you", "Proposes 2 cards"]]);
  expect(count()).toBe(2);
  renderUi(<InboxPanel />);
  expect(screen.getByRole("group", { name: "Needs you" }).querySelectorAll(".wall-mark--needs-you")).toHaveLength(2);
  // What they said last is another thing, and asks for nothing.
  expect(screen.getByRole("group", { name: "To look at" }).querySelector(".wall-mark--needs-you")).toBeNull();
});
