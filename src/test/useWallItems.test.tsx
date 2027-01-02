// The Wall's list from the live stores: open projects from memory, the others
// from what was read of them.
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { KanbanCard } from "../ipc";
import { useWallItems } from "../hooks/useWallItems";
import { readClosedProjects, type WallProjectRead } from "../lib/wallIpc";
import { wallSentence, wallStateLine } from "../components/wall";
import { wallTileProps } from "../lib/wallSentence";
import { useBuilder } from "../store/builderStore";
import { useCardFacts } from "../store/cardFactsStore";
import { useBuilderWaiting } from "../store/builderWaitingStore";
import { useConnectView } from "../store/connectView";
import { useKanban } from "../store/kanbanStore";
import { useSwarms } from "../store/swarmStore";
import { useTiles } from "../store/tileStore";
import { useWorkspaces } from "../store/workspaceStore";
import { closePaused, readPaused, resetPausedForTests, usePaused } from "../store/pausedStore";
import { clearOnceStarted, dismissReopen, useReopen } from "../store/reopenStore";
import { tauri } from "./tauri";

const ws = (id: string) => ({ id, name: id, cwd: `/code/${id}` }) as ReturnType<typeof useWorkspaces.getState>["workspaces"][number];
const card = (id: string) =>
  ({ id, workspaceId: "open", title: id, columnId: "in_progress", worktreePath: `/code/open/.w/${id}`, builder: { vendor: "claude", bypass: false, startedAt: 5, sessionLost: false, snapshots: [] } }) as unknown as KanbanCard;
const closed: Record<string, WallProjectRead> = {
  open: { cards: [{ id: "stale", title: "stale", columnId: "in_progress", worktreePath: "/x" }], copies: null, team: null, at: 1 },
  shut: { cards: [{ id: "far", title: "far", columnId: "in_progress", worktreePath: "/y" }], copies: [], team: null, at: 1 },
};

beforeEach(() => {
  useConnectView.setState({ byWorkspace: {}, goneAt: {} });
  resetPausedForTests();
  useTiles.setState({ byWorkspace: {} });
  tauri().fixture("terminal_paused", () => ({}));
});

it("joins the stores and the closed projects, and draws again only for something new", () => {
  useWorkspaces.setState({ workspaces: [ws("open"), ws("shut")] });
  useKanban.setState((s) => ({ byWorkspace: { ...s.byWorkspace, open: { ...s.byWorkspace.open, cards: [card("a")], loaded: true } as never } }));
  const { result, rerender } = renderHook(({ now }) => useWallItems(now, closed), { initialProps: { now: 1_000 } });
  expect(result.current.map((i) => i.id)).toEqual(["card:shut:far", "card:open:a"]);

  const first = result.current;
  rerender({ now: 2_000 });
  expect(result.current).toBe(first);

  let id = "";
  act(() => { id = useTiles.getState().addShellTile("shut", "/code/shut").id; });
  expect(result.current.map((i) => i.id)).toEqual(["card:shut:far", "card:open:a", `tile:shut:${id}`]);
  expect(result.current[0]).toBe(first[0]);

  const run = { id: "r", state: "on", goal: "G", startedAt: 1, slots: [], after: [], look: [], ready: false } as never;
  act(() => useConnectView.getState().publish("open", { paused: false, run }));
  expect(result.current.map((i) => i.id)).toContain("run:open:r");
  act(() => useConnectView.getState().publish("open", null));
  expect(result.current.map((i) => i.id)).not.toContain("run:open:r");
});

it("a card is checked only with its checks passed, its last work approved, and nothing added since", async () => {
  useWorkspaces.setState({ workspaces: [ws("open")] });
  const approve = { snapshotN: 1, provider: "codex", status: "done", verdict: "approve", at: 9 };
  const done = async (over: object, review: object | null, tip: string | null | undefined = "s1") => {
    tauri().fixture("card_review_tip", () => { if (tip === undefined) throw "no"; return { branchTip: tip, commitsSinceReview: 0 }; });
    const base = card("a");
    const its = { ...base, columnId: "complete", lastRunStatus: "success", verifyStatus: "passed", ...over, builder: { ...base.builder, snapshots: [{ n: 1, sha: "s1", at: 8 }], review } } as unknown as KanbanCard;
    useKanban.setState((s) => ({ byWorkspace: { ...s.byWorkspace, open: { ...s.byWorkspace.open, cards: [its], loaded: true } as never } }));
    const { result, unmount } = renderHook(() => useWallItems(1_000, {}));
    const first = result.current[0].checked;
    await act(async () => {});
    const { checked, reason } = result.current[0];
    unmount();
    return [first, checked, reason?.skipped];
  };
  expect(await done({}, approve)).toEqual([null, true, undefined]);
  // Its Builder is closed, and somebody commits in its copy: the tip read
  // before is not the one of now.
  expect(await done({}, approve, "s2")).toEqual([null, false, undefined]);
  expect(await done({}, approve, null)).toEqual([false, null, undefined]);
  // The person overruled the changes it asked for, or skipped it.
  for (const review of [null, { ...approve, status: "skipped", verdict: "changes_requested", note: "fine by me" }, { snapshotN: 1, provider: "codex", status: "skipped", at: 9 }]) {
    expect((await done({}, review)).slice(1)).toEqual([false, "review"]);
  }
  expect((await done({ verifyStatus: "skipped" }, approve)).slice(1)).toEqual([false, "checks"]);
  expect((await done({ verifyStatus: "skipped" }, null)).slice(1)).toEqual([false, "both"]);
});

it("a card is done only when its Builder says so and nobody cut it off, and says when it can ship", async () => {
  useWorkspaces.setState({ workspaces: [ws("open")] });
  tauri().fixture("card_review_tip", () => ({ branchTip: "s1", commitsSinceReview: 0 }));
  const why = async (over: object) => {
    useKanban.setState((s) => ({ byWorkspace: { ...s.byWorkspace, open: { ...s.byWorkspace.open, cards: [{ ...card("a"), ...over }], loaded: true } as never } }));
    const { result, unmount } = renderHook(() => useWallItems(1_000, {}));
    await act(async () => {});
    const { reason } = result.current[0];
    unmount();
    return [reason?.why, reason?.words];
  };
  const live = { lastRunStatus: "running", builder: { vendor: "claude", bypass: false, startedAt: 5, sessionLost: false, snapshots: [], ptyId: "b" } };
  const at = (turnInterrupted: boolean) => {
    useBuilder.setState({ byCard: { a: { workspaceId: "open", ptyId: "b", vendor: "claude", startedAt: 5, pending: [], turnInterrupted } } });
    useBuilderWaiting.setState({ byCard: { "open::a": { vendor: "claude", state: "stopped", releaseAt: null } } });
  };
  at(false);
  expect(await why(live)).toEqual(["done", "Your turn"]);
  at(true);
  expect(await why(live)).toEqual(["card", "Your turn"]);
  expect((await why({ columnId: "complete", lastRunStatus: "success", verifyStatus: "failed" }))[0]).toBe("card");
  expect(await why({ columnId: "complete", lastRunStatus: "success", verifyStatus: "passed", builder: { ...live.builder, ptyId: null, snapshots: [{ n: 1, sha: "s1", at: 8 }], review: { snapshotN: 1, provider: "codex", status: "done", verdict: "approve", at: 9 } } })).toEqual(["ship", "Ready to ship"]);
});

it("a card whose checks failed says what failed, from its last run", async () => {
  useWorkspaces.setState({ workspaces: [ws("open")] });
  tauri().fixture("card_review_tip", () => ({ branchTip: "s1", commitsSinceReview: 0 }));
  const run = { verifyRunId: "r", status: "failed", endedAt: 9, steps: [{ kind: "script:t.sh", passed: false, elapsedMs: 1, reason: "test notes::prints_well ... FAILED" }] };
  const failed = async (over: object) => {
    useKanban.setState((s) => ({ byWorkspace: { ...s.byWorkspace, open: { ...s.byWorkspace.open, cards: [{ ...card("a"), columnId: "complete", lastRunStatus: "success", verifyHistory: [run], ...over }], loaded: true } as never } }));
    const { result, unmount } = renderHook(() => useWallItems(1_000, {}));
    await act(async () => {});
    const { reason } = result.current[0];
    unmount();
    return [reason?.words, reason?.failed];
  };
  expect(await failed({ verifyStatus: "failed" })).toEqual(["Checks failed", "“prints well” didn’t pass"]);
  expect((await failed({ verifyStatus: "passed" }))[1]).toBeUndefined();
});

it("a card that can ship says so only when its page has nothing else to say", async () => {
  useWorkspaces.setState({ workspaces: [ws("open")] });
  const approve = { snapshotN: 1, provider: "codex", status: "done", verdict: "approve", at: 9 };
  const says = async (over: object, review: object | null = approve, { tip = "s1", more = {}, bare = false, read = false }: { tip?: string; more?: object; bare?: boolean; read?: boolean } = {}) => {
    tauri().fixture("card_review_tip", () => ({ branchTip: tip, commitsSinceReview: 1 }));
    const base = card("a");
    const its = { ...base, columnId: "complete", lastRunStatus: "success", verifyStatus: "passed", ...over, builder: bare ? null : { ...base.builder, snapshots: [{ n: 1, sha: "s1", at: 8 }], review, ...more } } as unknown as KanbanCard;
    if (read) useCardFacts.getState().setOutcome({ ...its, workspaceId: "open" }, { loading: false, filesChanged: 2, shipBusy: false, noRemote: false, reviewFreshness: "current" } as never);
    useKanban.setState((s) => ({ byWorkspace: { ...s.byWorkspace, open: { ...s.byWorkspace.open, cards: [its], loaded: true } as never } }));
    const { result, unmount } = renderHook(() => useWallItems(1_000, {}));
    await act(async () => {});
    const [item] = result.current;
    const tile = wallTileProps(item, { now: 1_000, accounts: null as never, of: () => ({}) });
    unmount();
    return [tile.state, wallSentence(tile) ?? wallStateLine(tile), item.checked];
  };
  const ready = ["ready", "Ready to ship. Checks and review passed.", true];
  expect(await says({})).toEqual(ready);
  expect(await says({}, null)).toEqual(["quiet", "Can ship. Its review was skipped.", false]);

  // Approved, and its ship failed: never green, whether its page was opened
  // (the result is read) or the press was made elsewhere.
  useCardFacts.getState().setShipFailure({ workspaceId: "open", id: "a" }, "ship-it");
  expect(await says({})).toEqual(["needs-you", "Ship didn't go through", false]);
  expect(await says({}, null)).toEqual(["needs-you", "Ship didn't go through", false]);
  expect(await says({}, approve, { read: true })).toEqual(["needs-you", "Ship didn't go through", false]);
  // The same over a newer build than the reviewed one.
  expect(await says({}, approve, { tip: "s2", more: { snapshots: [{ n: 1, sha: "s1", at: 8 }, { n: 2, sha: "s2", at: 9 }] } })).toEqual(["needs-you", "Ship didn't go through", false]);
  useCardFacts.getState().setShipFailure({ workspaceId: "open", id: "a" }, null);
  expect(await says({})).toEqual(ready);

  // It asks which version of an edit to keep: that, never green.
  const asked = (part: string) => ({ ghIssueNumber: 7, editConflicts: [{ part, theirs: "x" }] });
  expect(await says(asked("brief"))).toEqual(["needs-you", "The brief changed on GitHub. Choose which version to keep.", false]);
  expect(await says(asked("title"), null)).toEqual(["needs-you", "The title changed on GitHub. Choose which version to keep.", false]);

  const pr = { number: 5, state: "closed", closedAt: 5 };
  expect(await says({ prUrl: "https://github.com/o/r/pull/5", pr })).toEqual(["needs-you", "Pull request closed", false]);
  const failed = { snapshotN: 1, provider: "codex", status: "failed", error: "timed out", at: 9 };
  expect(await says({}, failed)).toEqual(["needs-you", "The last commit was not reviewed", false]);
  expect(await says({}, { ...approve, failedPasses: 1 })).toEqual(["needs-you", "The last commit was not reviewed", false]);
  // Committed in its copy since: Ship doesn't take that until it is saved.
  expect(await says({}, approve, { tip: "s2" })).toEqual(["needs-you", "1 commit since the last review", false]);
  const twice = { snapshots: [{ n: 1, sha: "s1", at: 8 }, { n: 2, sha: "s2", at: 9 }] };
  expect(await says({}, approve, { tip: "s2", more: twice })).toEqual(["quiet", "Can ship. It changed after its review.", false]);
  for (const unread of [failed, { ...approve, failedPasses: 1 }]) {
    expect((await says({}, unread, { tip: "s2", more: twice })).slice(0, 2)).toEqual(["needs-you", "The last commit was not reviewed"]);
  }
  const owed = { ...twice, handedOver: { snapshotN: 1, findingIds: ["F1"], handoff: "Fix F1.", at: 9 } };
  expect((await says({}, { ...failed, snapshotN: 2 }, { tip: "s2", more: owed })).slice(0, 2)).toEqual(["needs-you", expect.stringMatching(/^1 finding still open/)]);

  // It asks nothing and no chat speaks for it.
  useSwarms.setState({ byWorkspace: { open: { swarms: [{ id: "sw", status: "suspended" }] } } as never });
  expect((await says({ columnId: "in_progress", verifyStatus: null, linkedSwarmId: "sw" }, null, { bare: true })).slice(0, 2)).toEqual(["quiet", "Paused"]);
  useSwarms.setState({ byWorkspace: {} });
});

it("a tip that can't be read any more isn't green, and git is asked less often than for an open card", async () => {
  vi.useFakeTimers();
  try {
    useWorkspaces.setState({ workspaces: [ws("open")] });
    const its = { ...card("a"), columnId: "complete", lastRunStatus: "success", verifyStatus: "passed", builder: { ...card("a").builder, snapshots: [{ n: 1, sha: "s1", at: 8 }], review: { snapshotN: 1, provider: "codex", status: "done", verdict: "approve", at: 9 } } } as unknown as KanbanCard;
    useKanban.setState((s) => ({ byWorkspace: { ...s.byWorkspace, open: { ...s.byWorkspace.open, cards: [its], loaded: true } as never } }));
    let git: () => unknown = () => ({ branchTip: "s1", commitsSinceReview: 0 });
    tauri().fixture("card_review_tip", () => git());
    const { result, rerender, unmount } = renderHook(({ now }) => useWallItems(now, {}), { initialProps: { now: 1_000 } });
    const after = async (ms: number) => {
      await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      rerender({ now: Date.now() });
      return result.current[0].checked;
    };
    const asked = () => tauri().callsOf("card_review_tip").length;
    expect(await after(0)).toBe(true);
    const first = asked();
    expect(await after(29_000)).toBe(true);
    expect(asked()).toBe(first);
    expect(await after(2_000)).toBe(true);
    expect(asked()).toBe(first + 1);
    git = () => { throw "no"; };
    expect(await after(30_000)).toBe(null);
    git = () => ({ branchTip: "s1", commitsSinceReview: 0 });
    expect(await after(30_000)).toBe(true);
    // Git doesn't answer at all: the disk is gone.
    git = () => new Promise(() => {});
    expect(await after(30_000)).toBe(true);
    expect(await after(60_000)).toBe(null);
    unmount();
  } finally {
    vi.useRealTimers();
  }
});

it("a card that comes to be approved, or no longer is, leaves the others' green as it is", async () => {
  useWorkspaces.setState({ workspaces: [ws("open")] });
  let git: () => unknown = () => ({ branchTip: "s1", commitsSinceReview: 0 });
  tauri().fixture("card_review_tip", () => git());
  const its = (id: string, verdict: string) =>
    ({ ...card(id), columnId: "complete", lastRunStatus: "success", verifyStatus: "passed", builder: { ...card(id).builder, snapshots: [{ n: 1, sha: "s1", at: 8 }], review: { snapshotN: 1, provider: "codex", status: "done", verdict, at: 9 } } }) as unknown as KanbanCard;
  const put = (b: string) => act(() => useKanban.setState((s) => ({ byWorkspace: { ...s.byWorkspace, open: { ...s.byWorkspace.open, cards: [its("a", "approve"), its("b", b)], loaded: true } as never } })));
  put("changes_requested");
  const { result, rerender, unmount } = renderHook(({ now }) => useWallItems(now, {}), { initialProps: { now: 1_000 } });
  const green = () => result.current.find((i) => i.id === "card:open:a")!.checked;
  await act(async () => {});
  expect(green()).toBe(true);
  // A second goes by while git still answers for the other one.
  git = () => new Promise(() => {});
  put("approve");
  rerender({ now: 2_000 });
  expect(green()).toBe(true);
  put("changes_requested");
  rerender({ now: 3_000 });
  expect(green()).toBe(true);
  unmount();
});

it("a paused chat whose disk didn't answer is there, and is looked at again until it does", async () => {
  vi.useFakeTimers();
  try {
    useWorkspaces.setState({ workspaces: [ws("open")] });
    useKanban.setState({ byWorkspace: {} });
    tauri().fixture("terminal_paused", () => ({ open: [row("p", { notChecked: true })] }));
    const { result, unmount } = renderHook(() => useWallItems(1_000, {}));
    const after = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const asked = () => tauri().callsOf("terminal_paused").length;
    await after(0);
    expect([result.current.length, asked()]).toEqual([1, 1]);
    await after(15_000);
    expect(asked()).toBe(2);
    // One reading that fails is asked again too.
    tauri().fixture("terminal_paused", () => { throw "no"; });
    await after(15_000);
    expect(asked()).toBe(3);
    tauri().fixture("terminal_paused", () => ({ open: [row("p")] }));
    await after(15_000);
    expect(asked()).toBe(4);
    await after(60_000);
    expect([result.current.length, asked()]).toEqual([1, 4]);
    unmount();
  } finally {
    vi.useRealTimers();
  }
});

it("the page of one project says the same of it, and asks git nothing of the others", async () => {
  useWorkspaces.setState({ workspaces: [ws("open"), ws("shut")] });
  tauri().fixture("card_review_tip", () => ({ branchTip: "s1", commitsSinceReview: 0 }));
  const ready = (workspaceId: string, id: string) => {
    const base = card(id);
    return { ...base, workspaceId, worktreePath: `/code/${workspaceId}/.w/${id}`, columnId: "complete", lastRunStatus: "success", verifyStatus: "passed", builder: { ...base.builder, snapshots: [{ n: 1, sha: "s1", at: 8 }], review: { snapshotN: 1, provider: "codex", status: "done", verdict: "approve", at: 9 } } } as unknown as KanbanCard;
  };
  useKanban.setState((s) => ({ byWorkspace: { ...s.byWorkspace, open: { ...s.byWorkspace.open, cards: [ready("open", "a")], loaded: true } as never, shut: { ...s.byWorkspace.open, cards: [ready("shut", "b")], loaded: true } as never } }));
  // Saved in one project, open in the other: there once, and not in the first.
  tauri().fixture("terminal_paused", () => ({ open: [row("p", { cliSessionId: "talk" })] }));
  run("shut", "talk");
  const one = renderHook(() => useWallItems(1_000, {}, "open"));
  await act(async () => {});
  expect(tauri().callsOf("card_review_tip").map((c) => c.args)).toEqual([expect.objectContaining({ cardId: "a" })]);
  const said = one.result.current;
  one.unmount();
  const whole = renderHook(() => useWallItems(1_000, {}));
  await act(async () => {});
  expect(said.map((i) => i.id)).toEqual(["card:open:a"]);
  expect(said).toEqual(whole.result.current.filter((i) => i.workspaceId === "open"));
  expect(whole.result.current.length).toBeGreaterThan(1);
});

it("a team that ended in an open project isn't back from an older reading", () => {
  useWorkspaces.setState({ workspaces: [ws("open")] });
  useKanban.setState({ byWorkspace: {} });
  const team = { paused: false, run: { id: "r", state: "on", goal: "G", startedAt: 1, slots: [], after: [], look: [], ready: false } } as never;
  const read = (at: number) => ({ open: { cards: null, copies: null, team, at } });
  const { result, rerender } = renderHook(({ closed }) => useWallItems(1_000, closed), { initialProps: { closed: read(Date.now() - 5) } });
  expect(result.current).toHaveLength(1);
  act(() => useConnectView.getState().publish("open", { paused: false, run: null }));
  expect(result.current).toHaveLength(0);
  act(() => useConnectView.getState().publish("open", null));
  expect(result.current).toHaveLength(0);
  rerender({ closed: read(Date.now() + 5) });
  expect(result.current).toHaveLength(1);
});

it("reads the closed projects one at a time, each given at once, and one that fails is still there", async () => {
  tauri().fixture("wall_read", (args: unknown) => { if ((args as { workspaceId: string }).workspaceId === "bad") throw "no"; return { cards: [], copies: null }; });
  tauri().fixture("connect_control", () => { throw "no"; });
  const seen: string[] = [];
  const all = await readClosedProjects(["bad", "shut"], (id) => seen.push(`${id} ${tauri().callsOf("wall_read").length}`));
  expect(all).toEqual({ bad: { cards: null, copies: null, team: null, at: expect.any(Number) }, shut: { cards: [], copies: null, team: null, at: expect.any(Number) } });
  expect(seen).toEqual(["bad 1", "shut 2"]);
  expect(await readClosedProjects([])).toEqual({});
});

const row = (id: string, over: object = {}) => ({ id, kind: "claude", cwd: "/code/open", cliSessionId: `talk-${id}`, startedAt: 1, endedAt: 5, live: false, title: id, ...over });
const left = () => Object.values(usePaused.getState().byWorkspace).flat().map((r) => r.id);
/** A terminal in a conversation, running, in any project. */
const run = (ws: string, cliSessionId?: string, kind: "claude" | "codex" = "claude") => {
  const id = useTiles.getState().addShellTile(ws, "/code/open").id;
  const put = (over: object) =>
    act(() => useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [ws]: { ...s.byWorkspace[ws], tiles: s.byWorkspace[ws].tiles.map((t) => (t.id === id ? { ...t, ...over } : t)) } } })));
  put({ kind, cliSessionId, status: "running", ptyId: null });
  return { id, start: () => put({ ptyId: `pty-${id}` }), close: () => act(() => useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [ws]: { ...s.byWorkspace[ws], tiles: s.byWorkspace[ws].tiles.filter((t) => t.id !== id) } } }))) };
};

it("one paused chat opened leaves the others, and it isn't back when it is closed", async () => {
  useWorkspaces.setState({ workspaces: [ws("open"), ws("shut")] });
  useKanban.setState({ byWorkspace: {} });
  const rows = ["a", "b", "c"].map((id) => row(id));
  tauri().fixture("terminal_paused", () => ({ open: rows }));
  tauri().fixture("terminal_reopen_dismiss", () => null);
  tauri().fixture("terminal_paused_close", () => null);
  const { result } = renderHook(() => useWallItems(1_000, {}));
  await act(async () => {});
  const states = () => result.current.map((i) => `${i.id} ${i.state.kind}`);
  expect(states()).toEqual(["chat:open:claude:talk-a paused", "chat:open:claude:talk-b paused", "chat:open:claude:talk-c paused"]);

  // In another project's terminal: from History, or on another account.
  const t = run("shut", "talk-b");
  t.start();
  expect(left()).toEqual(["a", "c"]);
  expect(result.current.filter((i) => i.id.endsWith("claude:talk-b"))).toHaveLength(1);
  // The offer goes; the chats don't.
  act(() => useReopen.setState({ byWorkspace: { open: rows as never } }));
  act(() => dismissReopen("open"));
  t.close();
  expect(states()).toEqual(["chat:open:claude:talk-a paused", "chat:open:claude:talk-c paused"]);
  // An answer from before it was opened.
  await act(() => readPaused(["open"]));
  expect(left()).toEqual(["a", "c"]);
  // The project closed, and open again.
  await act(async () => useWorkspaces.setState({ workspaces: [ws("shut")] }));
  expect(states()).toEqual([]);
  await act(async () => useWorkspaces.setState({ workspaces: [ws("open"), ws("shut")] }));
  expect(states()).toEqual(["chat:open:claude:talk-a paused", "chat:open:claude:talk-c paused"]);
});

it("a paused chat closed is gone for good, or back if that isn't saved", async () => {
  tauri().fixture("terminal_paused", () => ({ open: [row("a"), row("b")] }));
  await readPaused(["open"]);
  tauri().fixture("terminal_paused_close", () => { throw "disk full"; });
  await expect(closePaused("open", ["a"])).rejects.toBe("disk full");
  expect(left().sort()).toEqual(["a", "b"]);
  tauri().fixture("terminal_paused_close", () => null);
  await closePaused("open", ["a"]);
  expect(tauri().callsOf("terminal_paused_close").slice(-1)[0].args).toEqual({ workspaceId: "open", rows: ["a"] });
  await readPaused(["open"]);
  expect(left()).toEqual(["b"]);
  tauri().fixture("terminal_paused", () => { throw "no"; });
  await readPaused(["open"]);
  expect(left()).toEqual(["b"]);
});

it("a Codex chat whose conversation wasn't known goes once the one picked for it runs", async () => {
  tauri().fixture("terminal_paused", () => ({ open: [row("a", { kind: "codex", cliSessionId: undefined }), row("b")] }));
  tauri().fixture("terminal_reopen_dismiss", () => null);
  tauri().fixture("terminal_paused_close", () => null);
  await readPaused(["open"]);
  const t = run("open", "picked", "codex");
  act(() => clearOnceStarted("open", "a", t.id));
  expect(left()).toEqual(["a", "b"]);
  t.start();
  expect(left()).toEqual(["b"]);
  expect(tauri().callsOf("terminal_paused_close").map((c) => c.args)).toEqual([{ workspaceId: "open", rows: ["a"] }]);
});

it("the page of one project asks for its own paused chats alone, and leaves the others' as they were", async () => {
  useWorkspaces.setState({ workspaces: [ws("open"), ws("shut")] });
  useKanban.setState({ byWorkspace: {} });
  usePaused.setState({ byWorkspace: { shut: [row("s")] } } as never);
  tauri().fixture("terminal_paused", () => ({ open: [row("p")] }));
  const { unmount } = renderHook(() => useWallItems(1_000, {}, "open"));
  await act(async () => {});
  expect(tauri().callsOf("terminal_paused").map((c) => c.args)).toEqual([{ workspaceIds: ["open"] }]);
  expect(Object.keys(usePaused.getState().byWorkspace).sort()).toEqual(["open", "shut"]);
  // Another project asked for meanwhile doesn't make its answer a late one.
  const give: ((v: object) => void)[] = [];
  tauri().fixture("terminal_paused", () => new Promise((done) => give.push(done)));
  const both = [readPaused(["open"]), readPaused(["shut"])];
  await vi.waitFor(() => expect(give).toHaveLength(2));
  give[1]({ shut: [row("s2")] });
  give[0]({ open: [row("p2")] });
  await act(async () => void (await Promise.all(both)));
  expect(Object.values(usePaused.getState().byWorkspace).flat().map((r) => r.id).sort()).toEqual(["p2", "s2"]);
  unmount();
});
