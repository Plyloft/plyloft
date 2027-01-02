// The Wall's map (5.6–5.8): from a team of Connect to its lanes. What waits is
// read with the hook the page uses, so a wait lands on the tile it belongs to.
import { describe, expect, it } from "vitest";
import { useTeamWaiting } from "../components/connect/Team";
import type { GraphNode } from "../components/connect/Graph";
import type { ConnectState, Edge, Item, Peer, RunAfter, RunSlot, TeamRun } from "../lib/connectIpc";
import { NOT_LISTENING } from "../lib/connectListening";
import { teamPage } from "../lib/teamPage";
import { heldMap, laneSays, MANY_LANES, mapStep, mapSub, wallMap, wireSays, wireWords, type MapLane, type MapWire, type WallMap } from "../lib/wallMap";
import { renderUi } from "./render";

const slot = (id: string, extra: Partial<RunSlot> = {}): RunSlot => ({
  slot: id, provider: "Claude", part: "worker", role: null, byLead: false, copyId: null, place: "copies", state: "on", why: null, pty: `pty-${id}`, chat: `chat-${id}`, ...extra,
});
const SLOTS = [slot("lead", { part: "lead" }), slot("a"), slot("b", { provider: "Codex" }), slot("r", { part: "reviewer", provider: "Codex" })];
const after = (task: string, extra: Partial<RunAfter> = {}): RunAfter => ({
  task, slot: "a", round: 0, stage: "done", now: null, base: "b", commit: "c", checks: "passed", notRun: [], checksOk: null, review: "approve", resumed: false, told: true, ...extra,
});
const run = (extra: Partial<TeamRun> = {}): TeamRun => ({
  id: "run-1", state: "on", why: null, goal: "Calendar", startedAt: 1, until: null, limits: { extra: 0, wakes: 40, hours: 4, rounds: 2 }, used: { extra: 0, wakes: 4, ms: 0 },
  place: "copies", checks: true, trials: {}, slots: SLOTS, todo: [], after: [], ready: false, look: [], finishing: [], spent: false, ...extra,
});
let made = 0;
const task = (id: string, status: Item["status"], extra: Partial<Item> = {}): Item => ({
  id, from: "chat-lead", to: ["chat-a"], text: id, revision: "", kind: "task", status, reviews: [], received: [], created: ++made, delegated: false, ...extra,
});
const byPlyloft = { from: "chat-lead", origin: "plyloft" as Item["origin"] };
const edge = (from: string, to: string, extra: Partial<Edge> = {}): Edge => ({ id: `${from}-${to}`, from, to, both: true, topic: "", paused: false, delegate: null, ...extra });

function map(r: TeamRun | null, items: Item[] = [], { asks = {}, edges = [], lead, nodes }: { asks?: Record<string, string>; edges?: Edge[]; lead?: string; nodes?: Peer[] } = {}): WallMap {
  const peers = nodes ?? (r?.slots ?? []).filter((s) => s.chat).map((s) => ({ id: s.chat, pty: s.pty, provider: s.provider, ready: true, capable: true, paused: false, orchestrator: s.part === "lead" }) as Peer);
  const state: ConnectState = { enabled: true, paused: false, version: 1, nodes: peers, items: [...items].reverse(), run: r,
    edges: [...(nodes ? [] : peers.filter((p) => !p.orchestrator).map((p) => edge("chat-lead", p.id, { tasksTo: p.id }))), ...edges] };
  const graph = [...peers.map((p) => p.id), "chat-other"].map((id) => ({ id, name: id, provider: "Claude", account: "", status: "", detail: "", paused: false, ready: true, chat: "yourTurn", attention: asks[id] }) as GraphNode);
  const props = { ws: "w", state, nodes: graph, now: 100, listening: NOT_LISTENING, onFocus: () => {}, onOpen: () => {} };
  let got!: ReturnType<typeof useTeamWaiting>;
  const Probe = () => { got = useTeamWaiting(props); return null; };
  renderUi(<Probe />).unmount();
  const page = teamPage({ run: r, state, nodes: graph, waiting: got.waiting, calls: got.calls, listening: NOT_LISTENING, now: 100, changed: 0, resume: null });
  return wallMap({ run: r, state, page, chats: graph.map((x) => x.id), lead });
}
const says = (m: WallMap) => m.lanes.map((l) => `${l.name}: ${l.say} [${l.mark}]`);

describe("the lanes of a team", () => {
  const reviewing = after("Colours", { stage: "reviewing", now: "rev", review: null });
  const items = () => [task("Colours", "completed"), task("Week view", "accepted", { to: ["chat-b"] }), task("rev", "accepted", { ...byPlyloft, to: ["chat-r"], receivedAt: 40 })];

  it("has who plans, a lane for each task and who reviews, each once", () => {
    const m = map(run({ after: [reviewing] }), items());
    expect(m.lead).toMatchObject({ name: "Planner", by: "Claude" });
    expect(m.checks.map((c) => [c.id, c.mark])).toEqual([["r", "working"]]);
    expect(m.lanes.map((l) => l.name).sort()).toEqual(["Colours", "Week view"]);
    expect(m.outside).toEqual(["chat-other"]);
  });
  it("counts no time on a line of a stopped team", () => {
    expect(map(run({ state: "paused", why: "person", after: [reviewing] }), items()).lanes.find((l) => l.name === "Colours")!.wire).toMatchObject({ say: "to review", since: null });
  });
  it("doesn't call who plans at work while the others are", () => {
    expect(map(run({ after: [reviewing] }), items()).lead).toMatchObject({ mark: "quiet", say: "0 of 2 tasks done" });
    expect(map(run()).lead).toMatchObject({ mark: "working" });
  });
  it("marks the reviewer as the one that works, not the chat that waits for it", () => {
    const lane = map(run({ after: [reviewing] }), items()).lanes.find((l) => l.name === "Colours")!;
    expect(lane).toMatchObject({ mark: "quiet", say: "Being reviewed", wire: { item: "rev", way: "out", say: "to review", since: 40, stopped: false } });
  });
  it("doesn't call a reviewer at work that hasn't started", () => {
    const m = map(run({ after: [reviewing] }), items().map((i) => (i.id === "rev" ? { ...i, status: "sent" as const, receivedAt: null } : i)));
    expect(m.checks[0].mark).toBe("quiet");
  });
  it("puts a wait of the reviewer on the reviewer, and stops the line there", () => {
    const m = map(run({ after: [reviewing] }), items(), { asks: { "chat-r": "Asks for a permission" } });
    expect(m.checks[0]).toMatchObject({ mark: "needs-you", asks: ["ask-chat-r"] });
    expect(m.lanes.find((l) => l.name === "Colours")).toMatchObject({ mark: "quiet", asks: [], open: false, chat: "chat-a", wire: { stopped: true } });
  });
  it("sends back only what the review found, not what the checks did", () => {
    const fix = task("fix", "accepted", byPlyloft);
    const back = (extra: Partial<RunAfter>) => map(run({ after: [after("Colours", { stage: "fixing", now: "fix", ...extra })] }), [task("Colours", "completed"), fix]).lanes[0].wire;
    expect(back({ review: "changes" })).toMatchObject({ way: "back", say: "to fix", item: "fix" });
    expect(back({ review: null, checks: "failed" })).toMatchObject({ way: null, item: null, since: null });
    expect(back({ review: "changes", checks: "failed" })).toMatchObject({ way: null, item: null });
  });
  it("draws no line to a reviewer that isn't there", () => {
    const m = map(run({ slots: SLOTS.slice(0, 3), after: [after("Colours", { review: null })] }), [task("Colours", "completed")]);
    expect(m.checks).toEqual([]);
    expect(m.lanes.every((l) => !l.wire && !l.check)).toBe(true);
  });
  it("keeps a chat with no task in sight, and one chat alone", () => {
    expect(says(map(run(), [task("Dates", "accepted")]))).toEqual(["Dates: Working on it [working]", "Worker 2: No task yet [quiet]"]);
    expect(map(run({ slots: SLOTS.slice(0, 1) }))).toMatchObject({ lead: { chat: "chat-lead" }, lanes: [], checks: [] });
  });
});

describe("their order", () => {
  it("has the one that waits for the person first, then what goes on, then what is next, then what is over", () => {
    const m = map(run({ after: [after("Zones")] }), [task("Zones", "completed"), task("Next", "sent"), task("Week view", "accepted", { to: ["chat-b"] })], { asks: { "chat-b": "Asks for a permission" } });
    expect(m.lanes.map((l) => l.name)).toEqual(["Week view", "Next", "Zones"]);
    expect(m.lanes[0]).toMatchObject({ mark: "needs-you", open: true, asks: ["ask-chat-b"] });
    expect(m.lanes.slice(1).some((l) => l.open)).toBe(false);
  });
  it("has first, of several that wait, the one the sentence is about", () => {
    const asks = { "chat-a": "Asks for a permission", "chat-b": "Asks for a permission" };
    const m = map(run(), [task("Week view", "accepted", { to: ["chat-b"] }), task("Dates", "accepted")], { asks });
    expect(m.lanes.map((l) => l.name)).toEqual(["Dates", "Week view"]);
  });
  it("says what a task starts after, right under it, and only of the same chat", () => {
    const m = map(run(), [task("Dates", "accepted"), task("Week view", "accepted", { to: ["chat-b"] }), task("Reminders", "sent"), task("Alarms", "sent")]);
    expect(m.lanes.map((l) => [l.name, l.say, l.after])).toEqual([
      ["Dates", "Working on it", null], ["Reminders", "Starts after “Dates”", "Dates"], ["Alarms", "Starts after “Reminders”", "Reminders"], ["Week view", "Working on it", null],
    ]);
    expect(map(run(), [task("Dates", "sent")]).lanes[0]).toMatchObject({ say: "Up next", after: null });
  });
  it("doesn't change with the words or the time alone", () => {
    const items = [task("Dates", "accepted"), task("Week view", "accepted", { to: ["chat-b"] })];
    const one = map(run(), items), two = map(run({ used: { extra: 0, wakes: 9, ms: 9 } }), items.map((i) => ({ ...i, receivedAt: 77 })));
    expect(two.lanes.map((l) => l.id)).toEqual(one.lanes.map((l) => l.id));
  });
  it("doesn't change with a pause", () => {
    const items = [task("Reminders", "sent"), task("Dates", "accepted", { to: ["chat-b"] }), task("Week view", "accepted"), task("Zones", "completed")];
    const at = (state: TeamRun["state"]) => map(run({ state, why: state === "paused" ? "person" : null, after: [after("Zones")] }), items);
    expect(at("on").lanes.map((l) => l.id)).toEqual(["Dates", "Week view", "Reminders", "Zones"]);
    expect(at("paused").lanes.map((l) => l.id)).toEqual(["Dates", "Week view", "Reminders", "Zones"]);
    expect(at("paused").lanes[2]).toMatchObject({ after: "Week view", mark: "quiet" });
  });
  it("gathers what is over and fine once there are many, never what needs a look", () => {
    const names = Array.from({ length: MANY_LANES }, (_, i) => `T${i}`);
    const r = run({ after: names.map((id) => after(id, { slot: "b" })), look: [{ what: "findings", task: "T3", slot: "b" }] });
    const items = [...names.map((id) => task(id, "completed", { to: ["chat-b"] })), task("Dates", "accepted")];
    const m = map(r, items);
    expect(m.done.map((l) => l.id)).toEqual(names.filter((id) => id !== "T3"));
    expect(m.lanes.map((l) => l.id)).toEqual(["T3", "Dates"]);
    expect(map(run({ after: names.slice(0, 7).map((id) => after(id, { slot: "b" })) }), [...items.slice(0, 7), items[MANY_LANES]]).done).toEqual([]);
  });
});

describe("links between chats that do the work", () => {
  const items = () => [task("Dates", "accepted"), task("Week view", "accepted", { to: ["chat-b"] })];
  it("are drawn between two lanes one under the other, with what passes", () => {
    const old = task("old", "sent", { kind: "note", from: "chat-a", to: ["chat-b"], created: 50 }), ask = task("q", "sent", { kind: "ask", from: "chat-b", to: ["chat-a"], created: 60 });
    const m = map(run(), [...items(), old, ask], { edges: [edge("chat-a", "chat-b")] });
    expect(m.lanes[0].down).toMatchObject({ link: "chat-a-chat-b", item: "q", way: "back", say: "question", since: 60 });
    expect(m.lanes.flatMap((l) => l.talks)).toEqual([]);
    expect(map(run(), items(), { edges: [edge("chat-a", "chat-b", { paused: true })] }).lanes[0].down).toMatchObject({ say: "paused", item: null });
  });
  it("are said on both where another lane is between them", () => {
    const m = map(run(), [...items(), task("Reminders", "sent")], { edges: [edge("chat-a", "chat-b")] });
    expect(m.lanes.map((l) => [l.name, l.down, l.talks.map((t) => t.with)])).toEqual([["Dates", null, ["Week view"]], ["Reminders", null, []], ["Week view", null, ["Dates"]]]);
  });
});

describe("a team made by hand", () => {
  it("shows the chats of the one that was asked for, and no one else's", () => {
    const peer = (id: string, orchestrator = false) => ({ id, pty: id, provider: "Claude", ready: true, capable: true, paused: false, orchestrator }) as Peer;
    const nodes = [peer("l1", true), peer("x"), peer("l2", true), peer("y")];
    const edges = [edge("l1", "x", { tasksTo: "x" }), edge("l2", "y", { tasksTo: "y" })];
    const items = [task("One", "accepted", { from: "l1", to: ["x"] }), task("Two", "accepted", { from: "l2", to: ["y"] })];
    const m = map(null, items, { nodes, edges, lead: "l1" });
    expect(m.lead).toMatchObject({ id: "l1", name: "l1", by: "Gives the tasks" });
    expect(m.lanes.map((l) => [l.name, l.by, l.chat, l.check])).toEqual([["One", "x", "x", null]]);
    expect(map(null, [], { nodes, edges, lead: "l2" }).lanes.map((l) => l.chat)).toEqual(["y"]);
  });
});

describe("while the pointer is on it", () => {
  const before = () => map(run(), [task("Dates", "accepted"), task("Week view", "accepted", { to: ["chat-b"] })]);
  it("moves nothing and opens nothing, and only its words are new", () => {
    const shown = before();
    const next = map(run(), [task("Dates", "accepted"), task("Week view", "accepted", { to: ["chat-b"] }), task("Late", "sent")], { asks: { "chat-b": "Asks for a permission" } });
    expect(next.lanes[0].name).toBe("Week view");
    const held = heldMap(shown, next, true);
    expect(held.lanes.map((l) => [l.name, l.mark, l.open])).toEqual([["Dates", "working", false], ["Week view", "needs-you", false], ["Late", "quiet", false]]);
    expect(heldMap(shown, next, false)).toBe(next);
    expect(heldMap(null, next, true)).toBe(next);
  });
  it("keeps the place of one that went away, with nothing to press", () => {
    const shown = map(run(), [task("Dates", "accepted"), task("Week view", "accepted", { to: ["chat-b"] })], { asks: { "chat-a": "Asks for a permission" } });
    expect(shown.lanes[0].asks).toEqual(["ask-chat-a"]);
    const next = map(run(), [task("Week view", "accepted", { to: ["chat-b"] })]);
    const held = heldMap(shown, next, true);
    expect(held.lanes.slice(0, 2).map((l) => [l.name, !!l.gone, l.asks])).toEqual([["Dates", true, []], ["Week view", false, []]]);
  });
  it("gathers nothing away from under it", () => {
    const names = Array.from({ length: MANY_LANES + 1 }, (_, i) => `T${i}`);
    const items = names.map((id) => task(id, "completed", { to: ["chat-b"] }));
    const last = (stage: RunAfter["stage"]) => map(run({ after: names.map((id, i) => after(id, { slot: "b", stage: i ? "done" : stage })) }), items);
    const shown = last("checking"), next = last("done");
    expect([shown.done.length, next.done.length]).toEqual([MANY_LANES, MANY_LANES + 1]);
    const held = heldMap(shown, next, true);
    expect(held.lanes.map((l) => l.id)).toContain("T0");
    expect(held.done.map((l) => l.id)).toEqual(shown.done.map((l) => l.id));
  });
});

describe("what is counted as done", () => {
  it("leaves the count once it waits for the person again, also while the Map is held", () => {
    const names = Array.from({ length: MANY_LANES + 1 }, (_, i) => `T${i}`);
    const at = (mark: MapLane["mark"]): WallMap => {
      const m = map(run({ after: names.map((id) => after(id, { slot: "b" })) }), names.map((id) => task(id, "completed", { to: ["chat-b"] })));
      return { ...m, done: m.done.map((d) => (d.id === "T3" ? { ...d, mark } : d)) };
    };
    const held = heldMap(at("ready"), at("needs-you"), true);
    expect(held.done.map((d) => d.id)).not.toContain("T3");
    expect(held.lanes[held.lanes.length - 1]).toMatchObject({ id: "T3", mark: "needs-you" });
  });
});

describe("the line under the title", () => {
  const lead = (say: string) => ({ id: "l", name: "Planner", by: "Claude", say, mark: "quiet", chat: "c", asks: [] }) as WallMap["lead"];
  const page = { sub: "0 of 2 done. You don’t need to do anything.", count: "0 of 2 done." };
  it("leaves the count to who plans, and says it where that one doesn't", () => {
    expect(mapSub(page, lead("0 of 2 tasks done"))).toBe("You don’t need to do anything.");
    expect(mapSub(page, lead("Working: 0 of 2 tasks done"))).toBe("You don’t need to do anything.");
    expect(mapSub(page, lead("Asks you something"))).toBe(page.sub);
    expect(mapSub(page, null)).toBe(page.sub);
    expect(mapSub({ sub: "Fix 1 of 2." }, lead("0 of 1 task done"))).toBe("Fix 1 of 2.");
  });
});

describe("the words of a line, for who can't see it", () => {
  const wire = (say: string, way: MapWire["way"], extra: Partial<MapWire> = {}): MapWire => ({ item: "x", say, way, since: 0, stopped: false, ...extra });
  const at = 61 * 60_000;
  it("say who waits for whom, and since when", () => {
    expect(wireWords(wire("question", "back"), "Dates", "Week view", 60_000)).toBe("“Week view” asked “Dates” a question 1 minute ago and waits for the answer.");
    expect(wireWords(wire("question", "out", { stopped: true }), "Dates", "Week view", at)).toBe("“Dates” asked “Week view” a question 1 hour 1 minute ago and waits for the answer. It waits for your OK first.");
    expect(wireWords(wire("to review", "out", { since: null }), "Dates", null, at)).toBe("“Dates” went to the reviewer and waits for the review.");
    expect(wireWords(wire("to review", "out", { stopped: true }), "Dates", null, at)).toContain("The reviewer waits for you.");
    expect(wireWords(wire("to fix", "back"), "Dates", null, 25 * 60_000)).toBe("The reviewer sent “Dates” back 25 minutes ago, to be fixed.");
    expect(wireWords(wire("answer", "out"), "Dates", "Week view", at)).toBe("“Dates” answered “Week view”.");
  });
  it("are short where they are drawn, with no time under a minute", () => {
    expect(wireSays(wire("question", "out"), 59_000)).toBe("question");
    expect(wireSays(wire("question", "out"), 120_000)).toBe("question · 2 min");
  });
  it("to the reviewer are the tile's own words, with the time only of a review or a fix", () => {
    const says = (say: string, w: MapWire | null, now = 120_000) => laneSays({ say, wire: w }, now);
    expect(says("Being reviewed", wire("to review", "out"))).toBe("Being reviewed · 2 min");
    expect(says("Being fixed", wire("to fix", "back"), 59_000)).toBe("Being fixed");
    expect(says("Asks for a permission", wire("to fix", "back"))).toBe("Asks for a permission");
    expect(says("Checked and reviewed", wire("approved", null, { item: null, since: null }))).toBe("Checked and reviewed");
    expect(says("Working on it", null)).toBe("Working on it");
  });
  it("turn the answer round: it goes back to who asked", () => {
    const linked = { edges: [edge("chat-a", "chat-b")] };
    const items = (status: Item["status"]) => [task("Dates", "accepted"), task("Week view", "accepted", { to: ["chat-b"] }), task("q", status, { from: "chat-b", to: ["chat-a"], kind: "ask" })];
    expect(map(run(), items("waiting"), linked).lanes[0].down).toMatchObject({ say: "question", way: "back" });
    expect(map(run(), items("approved"), linked).lanes[0].down).toMatchObject({ say: "answer", way: "out" });
  });
});

describe("the arrows", () => {
  const spots = [{ row: 0, col: 0 }, { row: 0, col: 1 }, { row: 1, col: 1 }, { row: 2, col: 1 }, { row: 2, col: 2 }, { row: 0, col: 3 }];
  const go = (row: number, col: number, key: string) => { const to = mapStep(spots, spots.find((s) => s.row === row && s.col === col)!, key); return to && [to.row, to.col]; };
  it("go along a lane, and over a lane with no line to who reviews", () => {
    expect([go(0, 0, "ArrowRight"), go(0, 1, "ArrowRight"), go(2, 1, "ArrowRight"), go(2, 2, "ArrowRight"), go(1, 1, "ArrowLeft")]).toEqual([[0, 1], [0, 3], [2, 2], [0, 3], [0, 0]]);
  });
  it("go from one lane to the next, never in a circle", () => {
    expect([go(0, 1, "ArrowDown"), go(2, 1, "ArrowDown"), go(2, 1, "ArrowUp"), go(0, 0, "ArrowUp"), go(1, 1, "x")]).toEqual([[1, 1], null, [1, 1], null, null]);
  });
});
