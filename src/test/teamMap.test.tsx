// The Wall's Map as it is drawn and pressed (5.6–5.8). Where each thing goes
// is `wallMap.test.tsx`; its sentences are `teamPage.test.tsx`.
import { readFileSync } from "node:fs";
import { cloneElement } from "react";
import { act as act_ } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TeamBriefs } from "../components/wallPage/TeamBriefs";
import { TeamMap, type TeamMapProps } from "../components/wallPage/TeamMap";
import type { GraphNode } from "../components/connect/Graph";
import type { ConnectState, Edge, Item, Peer, RunAfter, RunBlock, RunSlot, TeamRun } from "../lib/connectIpc";
import { briefFor, newsWords } from "../lib/teamBrief";
import { briefsOf, useTeamBriefs } from "../store/teamBriefs";
import { fixtureCard } from "../lib/cardPresentation.fixtures";
import { useKanban } from "../store/kanbanStore";
import { useUi } from "../store/uiStore";
import { tauri } from "./tauri";
import { NOT_LISTENING } from "../lib/connectListening";
import { showMapPage, showWallMap } from "../store/wallMap";
import { fireEvent, renderUi, screen, within } from "./render";

const NOW = 60 * 60_000, MIN = 60_000;
const slot = (id: string, extra: Partial<RunSlot> = {}): RunSlot => ({
  slot: id, provider: "Claude", part: "worker", role: null, byLead: false, copyId: null, place: "copies", state: "on", why: null, pty: `pty-${id}`, chat: id, ...extra,
});
const SLOTS = [slot("lead", { part: "lead" }), slot("a"), slot("b", { provider: "Codex" }), slot("r", { part: "reviewer", provider: "Codex" })];
const after = (task: string, extra: Partial<RunAfter> = {}): RunAfter => ({
  task, slot: "a", round: 0, stage: "working", now: null, base: "b", commit: "c", checks: null, notRun: [], checksOk: null, review: null, resumed: false, told: true, ...extra,
});
const run = (extra: Partial<TeamRun> = {}): TeamRun => ({
  id: "run-1", state: "on", why: null, goal: "Calendar", startedAt: 1, until: null, limits: { extra: 0, wakes: 40, hours: 4, rounds: 2 }, used: { extra: 0, wakes: 4, ms: 0 },
  place: "copies", checks: true, trials: {}, slots: SLOTS, todo: [], after: [], ready: false, look: [], finishing: [], spent: false, ...extra,
});
let made = 0;
const task = (id: string, to: string, status: Item["status"], extra: Partial<Item> = {}): Item => ({
  id, from: "lead", to: [to], text: id, revision: "", kind: "task", status, reviews: [], received: [], created: ++made, receivedAt: NOW - 2 * MIN, delegated: false, ...extra,
});
const edge = (from: string, to: string, extra: Partial<Edge> = {}): Edge => ({ id: `${from}-${to}`, from, to, both: true, topic: "", paused: false, delegate: null, ...extra });
type Now = { asks?: Record<string, string>; edges?: Edge[]; extra?: Partial<ConnectState>; others?: string[]; paused?: string[] };
const connect = vi.fn(async () => true), act = vi.fn(async () => true);
const on = { onFocus: vi.fn(), onOpen: vi.fn(), onSlot: vi.fn(), onMap: vi.fn(), onDetails: vi.fn(), onEnd: vi.fn(), onPauseAll: vi.fn(), onTurnOff: vi.fn(), onChats: vi.fn(), onOpenCopies: vi.fn() };
beforeEach(() => { vi.clearAllMocks(); showMapPage("w", null); });

function propsOf(r: TeamRun | null, items: Item[] = [], { asks = {}, edges = [], extra = {}, others = [], paused = [] }: Now = {}): TeamMapProps {
  const peers = (r?.slots ?? SLOTS).filter((s) => s.chat).map((s) => ({ id: s.chat, pty: s.pty, provider: s.provider, ready: true, capable: true, paused: paused.includes(s.slot), orchestrator: s.part === "lead" }) as Peer);
  const state = { enabled: true, paused: false, version: 1, nodes: peers, items: [...items].reverse(), run: r,
    edges: [...peers.filter((p) => !p.orchestrator).map((p) => edge("lead", p.id, { tasksTo: p.id })), ...edges], ...extra } as ConnectState;
  const nodes = [...peers.map((p) => p.id), ...others].map((id) => ({ id, name: `Chat ${id}`, provider: peers.find((p) => p.id === id)?.provider ?? "Claude", account: "", status: "", detail: "", paused: false, ready: true, chat: "yourTurn", attention: asks[id] }) as GraphNode);
  return { ws: "w", state, run: r, nodes, now: NOW, listening: NOT_LISTENING, wakeHeld: [], onReview: vi.fn(), runAct: vi.fn(async () => null), onListen: vi.fn(async () => []), act, connect, busy: false, ...on };
}
const map = (...args: Parameters<typeof propsOf>) => <TeamMap {...propsOf(...args)} />;
const FIX = { fixtures: { copy_list: [], connect_run_tools: null, terminal_sessions_history_all: { sessions: [] } } };
const show = (...args: Parameters<typeof map>) => renderUi(map(...args), FIX);
const lanes = () => [...document.querySelectorAll<HTMLElement>("[data-lane]")].map((l) => l.dataset.lane);
const black = () => [...document.querySelectorAll(".wall-act--main")].map((b) => b.textContent);
const TWO = () => run({ after: [after("Dates"), after("Week view", { slot: "b" })] });
const two = () => [task("Dates", "a", "accepted"), task("Week view", "b", "accepted")];

describe("what waits is pressed where it stands", () => {
  it("has one filled button, on the tile the sentence names", async () => {
    const r = show(TWO(), two(), { asks: { a: "Asks for a permission", b: "Asks you something" } });
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("“Dates” asks for a permission.");
    expect(lanes()).toEqual(["Dates", "Week view"]);
    expect(black()).toEqual(["Open the chat"]);
    const tile = document.querySelector<HTMLElement>('[data-map-tile="Dates"]')!;
    expect(tile.querySelector(".wall-act--main")).toBeTruthy();
    // The other has its own, not filled.
    await r.user.click(screen.getByRole("button", { name: "Open the chat: Week view" }));
    expect(on.onFocus).toHaveBeenCalledWith(["b"]);
  });
  it("counts the tasks done once, on who plans", () => {
    show(TWO(), two());
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("2 tasks are under way.");
    expect(screen.getAllByText(/0 of 2/).map((e) => e.textContent)).toEqual(["0 of 2 tasks done"]);
    expect(screen.getByText("You don’t need to do anything.")).toBeTruthy();
  });
  it("has it at the top where no tile is what it is about", () => {
    show(run({ state: "paused", why: "person", after: [after("Dates")] }), [task("Dates", "a", "accepted")]);
    expect(black()).toEqual(["Resume team"]);
    expect(document.querySelector(".wall-map-lanes .wall-act--main")).toBeNull();
  });
  it("puts what the reviewer asks on the reviewer", () => {
    show(run({ after: [after("Dates", { stage: "reviewing", now: "rev" })] }), [task("Dates", "a", "completed"), task("rev", "r", "accepted", { origin: "plyloft" as never })], { asks: { r: "Asks for a permission" } });
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("The reviewer asks for a permission.");
    expect(document.querySelector('[data-map-tile="r"] .wall-act--main')).toBeTruthy();
  });
});

const BLOCK: RunBlock = { task: "Dates", slot: "a", what: "findings", round: 2, rounds: 2, commit: "c", found: "Line 48: drawn twice.", can: ["again", "take"], mark: "m1" };
const stuck = (block: Partial<RunBlock> = {}, extra: Partial<TeamRun> = {}) => run({
  after: [after("Dates", { stage: "done", round: 2, checks: "passed", review: "changes" }), after("Week view", { slot: "b" })],
  look: [{ what: block.what ?? "findings", task: "Dates", slot: "a" }], blocks: [{ ...BLOCK, ...block }], ...extra,
});
const settled = () => [task("Dates", "a", "completed"), task("Week view", "b", "accepted")];

describe("the cards it proposed", () => {
  const card = (id: string, title: string, extra: object = {}) => ({ ...fixtureCard(id, { notes: "x", ...extra }), title, workspaceId: "w" });
  const proposed = (...ids: string[]): Partial<ConnectState> => ({ proposals: [{ id: "p", from: "lead", at: 1, stage: "decided", cleaned: false, cards: ids.map((id) => ({ id, title: id, text: "", area: null, created: true })) }] });
  const withCards = (cards: object[], now: Now = {}, r: TeamRun | null = TWO()) => {
    useKanban.setState({ byWorkspace: { w: { cards } } } as never);
    return show(r, r ? two() : [], { ...now, extra: { ...proposed(...cards.map((c) => (c as { id: string }).id)), ...now.extra } });
  };
  const says = (id: string) => document.querySelector(`[data-map-tile="${id}"] p`)?.textContent;
  afterEach(() => useKanban.setState({ byWorkspace: {} } as never));

  it("stand under the tasks, each under the one it starts after", async () => {
    const r = withCards([card("c2", "Export", { blockedBy: ["c1"] }), card("c1", "Dark mode"), card("c3", "Print", { blockedBy: ["c2", "c1"] }), card("c4", "Share", { blockedBy: ["else"] }), ]);
    expect(lanes()).toEqual(["Dates", "Week view", "c1", "c2", "c3", "c4"]);
    expect(["c1", "c2", "c3", "c4"].map(says)).toEqual(["Not started", "Starts after “Dark mode”", "Starts after “Export” and 1 more", "Not started"]);
    expect([...document.querySelectorAll("[data-after]")].map((t) => (t as HTMLElement).dataset.mapTile)).toEqual(["c2", "c3"]);
    await r.user.click(screen.getByRole("button", { name: /^Export\./ }));
    expect(useUi.getState().selectedCardId.w).toBe("c2");
  });
  it("say the one before, where they are merged one at a time", () => {
    withCards([card("c1", "Dark mode"), card("c2", "Export")], { extra: { cardRun: { proposal: "p", cards: [{ id: "c1", step: "waiting" }, { id: "c2", step: "waiting" }], atOnce: 1, afterMerge: true, hours: 4, ms: 0, until: null, why: null } } });
    expect(["c1", "c2"].map(says)).toEqual(["Up next", "Starts after “Dark mode”"]);
  });
  it("wait for nothing that has merged, and two that wait for each other are both there", () => {
    withCards([card("c1", "Dark mode", { shipStatus: "shipped", columnId: "done" }), card("c2", "Export", { blockedBy: ["c1"] }), card("c3", "Print", { blockedBy: ["c4"] }), card("c4", "Share", { blockedBy: ["c3"] })]);
    expect(says("c2")).toBe("Not started");
    expect(lanes()).toEqual(expect.arrayContaining(["c1", "c2", "c3", "c4"]));
  });
  it("stay while the chat that plans isn't here, as after a restart", () => {
    const away = { proposals: proposed("c1").proposals!.map((p) => ({ ...p, from: "p", who: { name: null, provider: "Claude" } })) };
    useKanban.setState({ byWorkspace: { w: { cards: [card("c1", "Dark mode")] } } } as never);
    const r = show({ ...TWO(), proposals: ["p"] }, two(), { extra: away });
    expect(lanes()).toContain("c1");
    r.rerender(map(TWO(), two(), { extra: away }));
    expect(lanes()).not.toContain("c1");
  });
  it("are the first thing said where one waits for the person, before what the chats do", () => {
    const failed = (id: string, title: string) => card(id, title, { verifyStatus: "failed" });
    const title = () => screen.getByRole("heading", { level: 2 });
    const r = withCards([failed("c1", "Dark mode")]);
    expect(title().textContent).toBe("“Dark mode” waits for you.");
    expect(title().closest("div")!.parentElement!.querySelector("p")!.textContent).toMatch(/^Checks failed\. 2 tasks are under way\./);
    expect(screen.queryByText(/You don’t need to do anything/)).toBeNull();
    expect(black()).toEqual(["Open the card"]);
    act_(() => useKanban.setState({ byWorkspace: { w: { cards: [failed("c1", "Dark mode"), failed("c2", "Export")] } } } as never));
    r.rerender(map(TWO(), two(), { extra: proposed("c1", "c2") }));
    expect(title().textContent).toBe("2 cards wait for you.");
    // What a chat asks is pressed in its own words.
    r.rerender(map(TWO(), two(), { asks: { a: "Asks for a permission" }, extra: proposed("c1", "c2") }));
    expect(title().textContent).toBe("“Dates” asks for a permission.");
  });
  it("go over the chats at work only with what starts after the one that waits", () => {
    withCards([card("c3", "Share"), card("c1", "Dark mode", { verifyStatus: "failed" }), card("c2", "Export", { blockedBy: ["c1"] })]);
    expect(lanes()).toEqual(["c1", "c2", "Dates", "Week view", "c3"]);
  });
  it("one under the other are joined by one line", () => {
    withCards([card("c1", "Dark mode"), card("c2", "Export", { blockedBy: ["c1"] }), card("c3", "Print", { blockedBy: ["c1"] }), card("c4", "Share")]);
    expect([...document.querySelectorAll<HTMLElement>("[data-next]")].map((t) => t.dataset.mapTile)).toEqual(["c2"]);
  });
  it("are only those of this team, and only the ones that were created", () => {
    useKanban.setState({ byWorkspace: { w: { cards: [card("c1", "Dark mode"), card("c9", "Else")] } } } as never);
    show(TWO(), two(), { extra: proposed("c1") });
    expect(lanes()).toEqual(["Dates", "Week view", "c1"]);
  });
});

describe("what stands out", () => {
  const faded = () => document.querySelector<HTMLElement>(".wall-map-lanes")!.dataset.waiting;
  it("is what waits for the person; with nothing waiting no tile steps back", () => {
    const r = show(TWO(), two());
    expect(faded()).toBeUndefined();
    r.rerender(map(TWO(), two(), { asks: { a: "Asks for a permission" } }));
    expect(faded()).toBe("true");
    expect(document.querySelectorAll("[data-waits]")).toHaveLength(1);
  });
  it("steps back in an ink that is read, never by being see-through", () => {
    const css = readFileSync("src/components/wallPage/teamMap.css", "utf8");
    const rules = [...css.matchAll(/\.wall-map-lanes\[data-waiting\][^{]*\{[^}]*\}/g)].map((m) => m[0]).join("\n");
    expect(rules).toMatch(/color: var\(--wall-soft\)/);
    expect(rules).not.toMatch(/opacity|filter/);
  });
});

describe("who works and who waits", () => {
  it("says what the reviewer waits for", () => {
    const r = show(TWO(), two());
    const reviewer = () => document.querySelector('[data-map-tile="r"] p')?.textContent;
    expect(reviewer()).toBe("Waits for work to review");
    r.rerender(map(run({ after: [after("Dates", { stage: "fixing", now: "fix", review: "changes" })] }), [task("Dates", "a", "completed"), task("fix", "a", "accepted")]));
    expect(reviewer()).toBe("Waits for the fixes");
  });
  it("by hand, marks a chat all the time it works, and says what who plans waits for", () => {
    const props = propsOf(null, [task("Dates", "a", "accepted")], {});
    const r = renderUi(<TeamMap {...props} />, FIX);
    expect(document.querySelector('[data-map-tile="lead"] p')?.textContent).toBe("Waits for “Dates”");
    const idle = propsOf(null);
    r.rerender(<TeamMap {...idle} nodes={idle.nodes.map((n) => (n.id === "b" ? { ...n, chat: "working" as const } : n))} />);
    expect(document.querySelector('[data-map-tile="b"] .wall-mark--working')).toBeTruthy();
    expect(document.querySelector('[data-map-tile="b"] p')?.textContent).toBe("Working");
  });
});

describe("a task that stopped with something still wrong", () => {
  it("is what the sentence is about, and its tile has the way to answer", async () => {
    const r = show(stuck(), settled());
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("“Dates” waits for your answer.");
    expect(black()).toEqual(["Decide…"]);
    await r.user.click(screen.getByRole("button", { name: "Decide…: Dates" }));
    const sheet = within(screen.getByRole("dialog"));
    expect(sheet.getByText("The reviewer still found something after 2 fixes.")).toBeTruthy();
    expect(sheet.getByText("Line 48: drawn twice.")).toBeTruthy();
  });
  it.each([["One more try", "again"], ["Take it as it is", "take"]])("%s is about exactly what was shown, also where the team moved under the sheet", async (name, way) => {
    const r = show(stuck(), settled());
    tauri().fixture("connect_run_unblock", () => null);
    await r.user.click(screen.getByRole("button", { name: "Decide…: Dates" }));
    r.rerender(map(stuck({ mark: "m2", found: "Something else." }), settled()));
    expect(within(screen.getByRole("dialog")).getByText("Line 48: drawn twice.")).toBeTruthy();
    await r.user.click(within(screen.getByRole("dialog")).getByRole("button", { name }));
    expect(tauri().callsOf("connect_run_unblock").map((c) => c.args)).toEqual([{ workspaceId: "w", task: "Dates", mark: "m1", way }]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("turned down because it moved, it says so and stays open", async () => {
    const r = show(stuck(), settled());
    tauri().fixture("connect_run_unblock", () => { throw "This changed since you looked at it. Look again, then choose."; });
    await r.user.click(screen.getByRole("button", { name: "Decide…: Dates" }));
    await r.user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "One more try" }));
    const said = await within(screen.getByRole("dialog")).findByRole("alert");
    expect(said.textContent).toContain("changed since you looked");
    // Before what to choose from, not after it.
    expect(said.compareDocumentPosition(screen.getByText("Line 48: drawn twice.")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // It shows how it is now, and the next answer is about that.
    r.rerender(map(stuck({ mark: "m2", found: "Line 50: drawn twice.", moved: true }), settled()));
    const sheet = within(screen.getByRole("dialog"));
    expect(sheet.getByText("Line 50: drawn twice.")).toBeTruthy();
    expect(sheet.getByText(/a newer commit since then/)).toBeTruthy();
    r.rerender(map(stuck({ mark: "m3", found: "Not read yet." }), settled()));
    expect(sheet.queryByText("Not read yet.")).toBeNull();
    await r.user.click(sheet.getByRole("button", { name: "Take it as it is" }));
    expect(tauri().callsOf("connect_run_unblock").map((c) => (c.args as { mark: string }).mark)).toEqual(["m1", "m2"]);
  });
  it("turned down because nothing is left to answer, it can only be closed", async () => {
    const r = show(stuck(), settled());
    tauri().fixture("connect_run_unblock", () => { throw "This is already settled."; });
    await r.user.click(screen.getByRole("button", { name: "Decide…: Dates" }));
    await r.user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Take it as it is" }));
    await within(screen.getByRole("dialog")).findByRole("alert");
    r.rerender(map(stuck({}, { blocks: [] }), settled()));
    expect(within(screen.getByRole("dialog")).queryByRole("button", { name: /One more try|Take it as it is/ })).toBeNull();
    await r.user.click(within(screen.getByRole("dialog")).getByText("Close"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("closes without a choice from its cross, where the keyboard doesn't start", async () => {
    const r = show(stuck(), settled());
    await r.user.click(screen.getByRole("button", { name: "Decide…: Dates" }));
    const cross = within(screen.getByRole("dialog")).getByRole("button", { name: "Close" });
    await vi.waitFor(() => expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true));
    expect(document.activeElement).not.toBe(cross);
    await r.user.click(cross);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(tauri().callsOf("connect_run_unblock")).toEqual([]);
  });
  it("findings too long to show are not said to be lost", async () => {
    const r = show(stuck({ found: null, tooLong: true }), settled());
    await r.user.click(screen.getByRole("button", { name: "Decide…: Dates" }));
    expect(within(screen.getByRole("dialog")).getByText(/too long to show here/)).toBeTruthy();
    expect(within(screen.getByRole("dialog")).queryByText(/after a restart/)).toBeNull();
  });
  it("offers no try where there can't be one", async () => {
    const r = show(stuck({ can: ["take"] }), settled());
    await r.user.click(screen.getByRole("button", { name: "Decide…: Dates" }));
    expect(within(screen.getByRole("dialog")).queryByRole("button", { name: "One more try" })).toBeNull();
    expect(within(screen.getByRole("dialog")).getByText(/Another try isn’t possible now/)).toBeTruthy();
  });
  it("taken as it is, is never green nor approved, in the middle and at the end", () => {
    const taken = (extra: Partial<TeamRun>) => run({ after: [after("Dates", { stage: "done", round: 2, checks: "passed", review: "changes", taken: true }), after("Week view", { slot: "b", stage: "done", checks: "passed", review: "approve" })], ...extra });
    const items = [task("Dates", "a", "completed"), task("Week view", "b", "completed")];
    const mark = () => document.querySelector('[data-map-tile="Dates"] .wall-mark')!.getAttribute("class");
    const r = show(taken({}), items);
    expect(mark()).toContain("quiet");
    expect(document.querySelector('[data-lane="Dates"]')!.textContent).toContain("Taken as it is, not approved");
    r.rerender(map(taken({ ready: true }), items));
    expect(mark()).toContain("quiet");
    expect(screen.getByText("You took 1 of 2 tasks as it is, not approved. The others went well.")).toBeTruthy();
    const unread = run({ ready: true, after: [after("Dates", { stage: "done", round: 2, checks: "passed", review: "changes", taken: true }), after("Week view", { slot: "b", stage: "done", checks: "notRun", review: "notDone" })] });
    r.rerender(map(unread, items));
    expect(screen.getByText(/You took 1 of 2 tasks as it is, not approved\. 1 of the others wasn’t fully checked/)).toBeTruthy();
  });
});

describe("its team in few words, for beside a chat", () => {
  const brief = (...args: Parameters<typeof propsOf>) => {
    const r = renderUi(<TeamBriefs {...propsOf(...args)} tileOf={(chat) => (chat ? `t-${chat}` : null)} />, FIX);
    return { ...r, all: briefsOf("w")(useTeamBriefs.getState()) };
  };
  it("says the Map's own sentence and lanes, and when something last passed", () => {
    const r = brief(TWO(), [...two(), task("Reminders", "a", "sent", { receivedAt: null })]);
    expect(r.all[0]).toMatchObject({ name: "Calendar", head: "2 tasks are under way.", mark: "working", news: NOW - 2 * MIN });
    expect(r.all[0].rows.map((x) => [x.name, x.say, x.tile, x.after])).toEqual([
      ["Planner", "0 of 3 tasks done", "t-lead", false], ["Dates", "Working on it", "t-a", false], ["Reminders", "Starts after “Dates”", "t-a", true],
      ["Week view", "Working on it", "t-b", false], ["Reviewer", "Waits for work to review", "t-r", false],
    ]);
    r.unmount();
    expect(briefsOf("w")(useTeamBriefs.getState())).toEqual([]);
  });
  it("keeps the way to a chat whose tasks are all in the line of the ones done", () => {
    const names = Array.from({ length: 9 }, (_, i) => `Task ${i + 1}`);
    const fine = { stage: "done", checks: "passed", review: "approve" } as const;
    const all = brief(run({ id: "run-3", after: names.map((n, i) => after(n, i ? fine : { slot: "b" })) }), names.map((n, i) => task(n, i ? "a" : "b", i ? "completed" : "accepted"))).all.find((b) => b.key === "run-3")!;
    expect(all.rows.map((x) => [x.name, x.tile])).toEqual([["Planner", "t-lead"], ["Task 1", "t-b"], ["8 tasks done", null], ["Reviewer", "t-r"], ["Worker 1", "t-a"]]);
  });
  it("says a chat by the person's name, in quotes inside a sentence", () => {
    const slots = SLOTS.map((s) => (s.slot === "a" ? { ...s, called: "Prices" } : s));
    const all = brief(run({ id: "run-4", slots }), [], { asks: { a: "Asks for a permission" } }).all.find((b) => b.key === "run-4")!;
    expect([all.head, all.rows.map((x) => x.name)]).toEqual(["“Prices” asks for a permission.", ["Planner", "Prices", "Worker 2", "Reviewer"]]);
  });
  it("is orange while a task waits, and times nothing once it stopped", () => {
    expect(brief(stuck(), settled()).all[0]).toMatchObject({ mark: "needs-you", head: "“Dates” waits for your answer." });
    expect(brief(run({ id: "run-2", state: "paused", why: "person", after: [after("Dates")] }), [task("Dates", "a", "accepted")]).all.find((b) => b.key === "run-2")).toMatchObject({ mark: "quiet", news: null });
  });
  it("is the one of the chats in front, else one that waits", () => {
    const of = (key: string, mark: string, tiles: string[]) => ({ key, mark, tiles }) as never;
    const all = [of("a", "working", ["1"]), of("b", "needs-you", ["2"])];
    expect([briefFor(all, ["1"]), briefFor(all, ["9"]), briefFor([], ["1"])].map((b) => b?.key)).toEqual(["a", "b", undefined]);
    expect([newsWords(NOW - 5_000, NOW), newsWords(NOW - 4 * MIN, NOW)]).toEqual(["Last news just now", "Last news 4 min ago"]);
  });
});

describe("whose chat a task is in", () => {
  it("is on its tile, by the name that chat has once it is open", () => {
    show(run({ after: [after("Dates"), after("Week view", { slot: "b" })] }), [...two(), task("Reminders", "a", "sent")]);
    const say = (id: string) => document.querySelector(`[data-map-tile="${id}"] .wall-map-head > p`)!.textContent;
    expect([say("Dates"), say("Week view"), say("r")]).toEqual(["Worker 1 · Working on it", "Worker 2 · Working on it", "Waits for work to review"]);
    // The same chat as the one above it: said once.
    expect(say("Reminders")).toBe("Starts after “Dates”");
  });
});

describe("under the pointer nothing moves", () => {
  it("keeps every lane in its place until the pointer leaves", () => {
    const r = show(TWO(), two());
    fireEvent.pointerOver(document.querySelector('[data-map-tile="Week view"]')!);
    r.rerender(map(TWO(), two(), { asks: { b: "Asks for a permission" } }));
    expect(lanes()).toEqual(["Dates", "Week view"]);
    expect(document.querySelector('[data-map-tile="Week view"] .wall-map-acts')).toBeNull();
    // What to do is not lost meanwhile: it is at the top.
    expect(black()).toEqual(["Open the chat"]);
    fireEvent.pointerLeave(document.querySelector(".wall-map-lanes")!);
    expect(lanes()).toEqual(["Week view", "Dates"]);
  });
});

describe("the keyboard keeps its place", () => {
  const reviewing = () => run({ after: [after("Dates", { stage: "reviewing", now: "rev" }), after("Week view", { slot: "b" })] });
  const items = (status: Item["status"]) => [task("Dates", "a", "completed"), task("Week view", "b", "accepted"), task("rev", "r", status, { origin: "plyloft" as never })];
  const name = (id: string) => document.querySelector<HTMLElement>(`[data-map-tile="${id}"] .wall-map-open`);
  it("on its lane, when the line it was on is no button any more", async () => {
    const r = show(reviewing(), items("accepted"));
    name("Dates")!.focus();
    await r.user.keyboard("{ArrowRight}");
    expect(document.activeElement!.getAttribute("aria-label")).toMatch(/^Being reviewed\. “Dates” went to the reviewer/);
    r.rerender(map(run({ after: [after("Dates", { stage: "done", checks: "passed", review: "approve" }), after("Week view", { slot: "b" })] }), items("completed")));
    expect(document.activeElement).toBe(name("Dates"));
  });
  it("on the nearest one, when its lane went away, and lets go of the Map after", async () => {
    const r = show(TWO(), two());
    name("Dates")!.focus();
    await r.user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(name("Week view"));
    r.rerender(map(run({ after: [after("Dates")] }), [two()[0]]));
    expect(document.activeElement).toBe(name("Dates"));
    expect(lanes()).toContain("Week view");
    fireEvent.blur(document.activeElement!);
    expect(lanes()).not.toContain("Week view");
  });
});

describe("the lines", () => {
  const asked = (extra: Partial<Item> = {}) => [...two(), task("q", "a", "waiting", { from: "b", kind: "ask", text: "Which day comes first?", created: NOW - 2 * MIN, ...extra })];
  const linked = { edges: [edge("a", "b")] };
  it("say who waits for whom to who can't see them", () => {
    show(TWO(), asked(), linked);
    const line = screen.getByRole("button", { name: "“Week view” asked “Dates” a question 2 minutes ago and waits for the answer." });
    expect(line.textContent).toBe("question · 2 min");
    expect(line.querySelector("[data-way]")?.getAttribute("data-way")).toBe("up");
  });
  it("open what was said, pause only that link, and close with Esc", async () => {
    const r = show(TWO(), asked(), linked);
    const line = screen.getByRole("button", { name: /^“Week view” asked/ });
    await r.user.click(line);
    const said = within(screen.getByRole("region", { name: /^“Week view” asked/ }));
    expect(said.getByText("Which day comes first?")).toBeTruthy();
    await r.user.click(said.getByRole("button", { name: "Pause this line…" }));
    expect(connect).not.toHaveBeenCalled();
    expect(screen.getByText(/What is on its way is cancelled/)).toBeTruthy();
    await r.user.click(screen.getByRole("button", { name: "Pause this line" }));
    expect(connect.mock.calls).toEqual([[{ op: "pause", id: "a-b", paused: true }]]);
    said.getByRole("button", { name: "Close" }).focus();
    await r.user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: /^“Week view” asked/ })).toBeNull();
    expect(document.activeElement).toBe(line);
  });
  it("take the focus where a press doesn't give it, so that Esc closes them", () => {
    show(TWO(), asked(), linked);
    const line = screen.getByRole("button", { name: /^“Week view” asked/ });
    fireEvent.click(line);
    expect(document.activeElement).toBe(line);
  });
  it("offer no pause of one line on a review, which is no link of its own", async () => {
    const r = show(run({ after: [after("Dates", { stage: "reviewing", now: "rev" })] }), [task("Dates", "a", "completed"), task("rev", "r", "accepted", { origin: "plyloft" as never, text: "Read it" })]);
    const wire = screen.getByRole("button", { name: "Being reviewed. “Dates” went to the reviewer 2 minutes ago and waits for the review." });
    // It is the one thing its task's tile says.
    expect(document.querySelector('[data-map-tile="Dates"] p')!.textContent).toBe("Worker 1 · Being reviewed · 2 min");
    expect(wire.textContent).toBe("Being reviewed · 2 min");
    await r.user.click(wire);
    expect(screen.getByText("Read it")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Pause this line/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Pause review…" })).toBeTruthy();
    await r.user.click(screen.getByRole("button", { name: "See it in all messages" }));
    expect(on.onOpen).toHaveBeenCalledWith("rev");
  });
});

it("opens the chat on words that ask, and the reviewer's answer once that is over", async () => {
  const fixing = run({ after: [after("Dates", { stage: "fixing", now: "fix", review: "changes" }), after("Week view", { slot: "b" })] });
  const items = [task("Dates", "a", "completed"), task("Week view", "b", "accepted"), task("fix", "a", "accepted", { origin: "plyloft" as never, text: "Mind the month" })];
  const says = () => document.querySelector<HTMLElement>('[data-map-tile="Dates"] p')!;
  const r = show(fixing, items, { asks: { a: "Asks for a permission" } });
  expect(says().textContent).toMatch(/^Worker 1 · Asks for a permission\. The reviewer sent “Dates” back 2 minutes ago/);
  expect(within(says()).queryByRole("button")).toBeNull();
  await r.user.click(screen.getByRole("button", { name: /^Dates\. Worker 1 · Asks for a permission/ }));
  expect(on.onFocus).toHaveBeenCalledWith(["a"]);
  r.unmount();
  // The question itself, where the Wall has it, and still no button over it.
  const real = renderUi(cloneElement(map(fixing, items, { asks: { a: "Asks you something" } }), { asked: (chat: string) => (chat === "a" ? "Being strict here breaks the import, go on?" : null) }), FIX);
  expect(says().textContent).toMatch(/^Worker 1 · Being strict here breaks the import, go on\?/);
  expect(within(says()).queryByRole("button")).toBeNull();
  real.unmount();
  const again = show(fixing, items);
  await again.user.click(within(says()).getByRole("button", { name: /^Being fixed\. The reviewer sent “Dates” back/ }));
  expect(screen.getByText("Mind the month")).toBeTruthy();
  // It asks while that is open: closed, the keyboard is on the tile.
  again.rerender(map(fixing, items, { asks: { a: "Asks for a permission" } }));
  await again.user.click(screen.getByRole("button", { name: "Close" }));
  expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Dates\. Worker 1 · Asks for a permission/);
});

it("says to who can't see it that the reviewer approved, next to the tile's words", () => {
  show(run({ after: [after("Dates", { stage: "done", checks: "passed", review: "approve" }), after("Week view", { slot: "b" })] }), [task("Dates", "a", "completed"), task("Week view", "b", "accepted")]);
  const says = document.querySelector('[data-map-tile="Dates"] p')!;
  expect(says.textContent).toBe("Worker 1 · Checked and reviewed. The reviewer approved “Dates”.");
  expect(says.querySelector(".wall-unseen")!.textContent).toBe(". The reviewer approved “Dates”.");
  expect(document.querySelector('[data-map-tile="Week view"] p')!.textContent).toBe("Worker 2 · Working on it");
});

describe("the keyboard", () => {
  it("goes along a lane and from one to the next", async () => {
    const r = show(run({ after: [after("Dates", { stage: "reviewing", now: "rev" }), after("Week view", { slot: "b" })] }), [task("Dates", "a", "completed"), task("Week view", "b", "accepted"), task("rev", "r", "accepted", { origin: "plyloft" as never })]);
    const at = () => document.activeElement!.getAttribute("aria-label")!.split(/[.”]/)[0];
    document.querySelector<HTMLElement>('[data-map-tile="Dates"] .wall-map-open')!.focus();
    const go = async (key: string) => { await r.user.keyboard(`{${key}}`); return at(); };
    expect(await go("ArrowRight")).toBe("Being reviewed");
    expect(await go("ArrowRight")).toBe("Reviewer");
    expect(await go("ArrowLeft")).toBe("Being reviewed");
    expect(await go("ArrowLeft")).toBe("Dates");
    expect(await go("ArrowDown")).toBe("Week view");
    expect(await go("ArrowLeft")).toBe("Planner");
  });
});

describe("a team that was over when Plyloft was closed", () => {
  const gone = SLOTS.map((s) => ({ ...s, state: "toOpen" as const, chat: null, pty: null, conversation: "talk" }));
  const over = (extra: Partial<TeamRun> = {}) => run({ state: "finished", ready: true, slots: gone, after: [after("Dates", { stage: "done", checks: "passed", review: "approve" })], ...extra });
  const before = { before: [{ id: "Dates", from: { id: null, name: null, provider: "Claude" }, to: { id: null, name: null, provider: "Claude" }, text: "Dates", state: "completed" as const, received: true, created: 1, at: 2, report: null, facts: null, needs: null, slot: "a" }] };
  it("is over on its Map, and goes on only from its menu, after being asked", async () => {
    const r = show(over(), [], { extra: before });
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("The task is ready.");
    expect([lanes().includes("Dates"), black().includes("Resume team"), screen.queryByRole("button", { name: "Stop" })]).toEqual([true, false, null]);
    expect(document.querySelector(".wall-map")!.textContent).not.toMatch(/Plyloft was closed|Waits for its turn|Paused/);
    await r.user.click(screen.getByRole("button", { name: "More for this team" }));
    await r.user.click(screen.getByRole("menuitem", { name: "Resume team…" }));
    const sheet = await screen.findByRole("dialog", { name: "Resume this team?" });
    expect(act).not.toHaveBeenCalled();
    await r.user.click(within(sheet).getByRole("button", { name: "Cancel" }));
    expect([screen.queryByRole("dialog"), act.mock.calls.length]).toEqual([null, 0]);
    await r.user.click(screen.getByRole("button", { name: "More for this team" }));
    await r.user.click(screen.getByRole("menuitem", { name: "Resume team…" }));
    await r.user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Resume team" }));
    expect(act.mock.calls).toEqual([[{ op: "resumeRun" }]]);
  });
  it("has no Resume in its menu while it is open and over, nor while it works", async () => {
    for (const r0 of [over({ state: "on", slots: SLOTS }), TWO()]) {
      const r = show(r0);
      await r.user.click(screen.getByRole("button", { name: "More for this team" }));
      expect(screen.queryByRole("menuitem", { name: "Resume team…" })).toBeNull();
      r.unmount();
    }
  });
  it("with nothing left to use, says what Resume adds", async () => {
    const r = show(over({ spent: true, used: { extra: 0, wakes: 20, ms: 0 }, limits: { extra: 0, wakes: 20, hours: 4, rounds: 2 } }), [], { extra: before });
    await r.user.click(screen.getByRole("button", { name: "More for this team" }));
    await r.user.click(screen.getByRole("menuitem", { name: "Resume team…" }));
    const sheet = await screen.findByRole("dialog");
    expect(sheet.textContent).toContain("Nothing is left to use, so this adds 10 turns and 2 hours.");
    expect(within(sheet).getByRole("button", { name: "Add and resume" })).toBeTruthy();
  });
});

describe("its menus", () => {
  it("stop a chat's messages only after saying what that does", async () => {
    const r = show(TWO(), two());
    await r.user.click(screen.getByRole("button", { name: "More for Dates" }));
    await r.user.click(screen.getByRole("menuitem", { name: "Stop its messages…" }));
    expect(connect).not.toHaveBeenCalled();
    const sheet = within(screen.getByRole("dialog"));
    expect(sheet.getByText(/open tasks and messages are cancelled, and resuming doesn’t bring them back.*The team waits until you resume them/)).toBeTruthy();
    await r.user.click(sheet.getByRole("button", { name: "Stop its messages" }));
    expect(connect.mock.calls).toEqual([[{ op: "pause", id: "a", paused: true }]]);
  });
  it("give them back at once", async () => {
    const r = show(TWO(), two(), { paused: ["a"] });
    await r.user.click(screen.getByRole("button", { name: "More for Dates" }));
    await r.user.click(screen.getByRole("menuitem", { name: "Resume its messages" }));
    expect(connect.mock.calls).toEqual([[{ op: "pause", id: "a", paused: false }]]);
  });
  it("reach today's map, and don't turn off Connect: that is the whole project's", async () => {
    const r = show(TWO(), two());
    await r.user.click(screen.getByRole("button", { name: "More for this team" }));
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Time, turns and copies", "All links and messages", "Pause all links…", "End team…"]);
    await r.user.click(screen.getByRole("menuitem", { name: "All links and messages" }));
    expect(on.onMap).toHaveBeenCalledOnce();
  });
});

describe("nothing goes without a word", () => {
  it("counts the chats that aren't in this team, and shows them on a press", async () => {
    const r = show(TWO(), two(), { others: ["x"] });
    expect(document.body.textContent).toContain("1 chat of this project isn’t in this team");
    await r.user.click(screen.getByRole("button", { name: "Show the chats that aren’t in this team" }));
    await r.user.click(screen.getByRole("button", { name: "Open the chat: Chat x" }));
    expect(on.onFocus).toHaveBeenCalledWith(["x"]);
  });
  it("gathers what is done in one line, whole again on a press", async () => {
    const all = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
    const done = { stage: "done" as const, checks: "passed" as const, review: "approve" as const };
    const r = show(run({ slots: SLOTS.filter((s) => s.slot !== "b"), after: [after("0"), ...all.map((id) => after(id, done))] }), [task("0", "a", "accepted"), ...all.map((id) => task(id, "a", "completed"))]);
    expect(lanes()).toEqual(["0"]);
    expect(document.body.textContent).toContain("9 tasks done");
    await r.user.click(screen.getByRole("button", { name: "Show the finished tasks" }));
    expect(lanes()).toHaveLength(10);
  });
  it("shows one team made by hand at a time, and names the others", async () => {
    const hand = [slot("lead", { part: "lead" }), slot("a"), slot("p", { part: "lead" }), slot("c")];
    const peers = hand.map((s) => ({ id: s.chat, pty: s.pty, provider: "Claude", ready: true, capable: true, paused: false, orchestrator: s.part === "lead" }) as Peer);
    const r = show(null, [task("Dates", "a", "accepted"), task("Print", "c", "accepted", { from: "p" })], { others: ["p", "c"],
      extra: { nodes: peers, edges: [edge("lead", "a", { tasksTo: "a" }), edge("p", "c", { tasksTo: "c" })] } });
    expect(lanes()).toEqual(["Dates"]);
    await r.user.click(screen.getByRole("button", { name: /^Team of “Chat lead”/ }));
    await r.user.click(screen.getByRole("menuitemradio", { name: "Team of “Chat p”" }));
    expect(lanes()).toEqual(["Print"]);
  });
  const closed = [slot("lead", { part: "lead" }), slot("a", { copyId: "copy-a" })].map((s) => ({ ...s, chat: null, pty: null, state: "gone" as const, why: "closed" as const, closed: true }));
  const over = (extra: Partial<RunAfter> = {}) => map(run({ slots: closed, ready: true, after: [after("Dates", { stage: "done", checks: "passed", review: "approve", ...extra })] }), [task("Dates", "a", "completed")]);
  const copy = (s: string, count: number) => ({ id: `copy-${s}`, workspaceId: "w", name: `calendar-${s}`, branch: `plyloft/copy-${s}`, path: `/p/${s}`, baseBranch: "main", baseCommit: "b", createdAt: 7, state: "active", changed: { count, files: [] }, saved: 0, terminals: 0, present: true, restorable: false });
  const changed = (count: number) => ({ fixtures: { ...FIX.fixtures, copy_list: [copy("a", count)],
    chat_changes: { base: "b", count: 1, files: [{ path: "src/week.ts", kind: "modified" }], undated: ["old.ts"], before: [], since: 1, whole: true } } });
  it("finished with its chats closed, asks to see the changes; to end it is in the menu", async () => {
    const r = renderUi(over(), changed(3));
    expect(screen.queryByRole("button", { name: "End team…" })).toBeNull();
    await r.user.click(await screen.findByRole("button", { name: "See the changes" }));
    // Its one copy's own, in the Map's place, since it was made.
    const page = within(await screen.findByRole("region", { name: "What changed" }));
    expect(await page.findByText("week.ts")).toBeTruthy();
    expect(page.getByText("old.ts")).toBeTruthy();
    expect(r.tauri.callsOf("chat_changes")[0].args).toMatchObject({ cwd: "/p/a", since: 7 });
    expect([on.onOpenCopies.mock.calls.length, document.querySelector<HTMLElement>(".wall-map")!.hidden]).toEqual([0, true]);
    act_(() => showMapPage("w", null));
    expect(black()).toEqual(["See the changes"]);
    expect(screen.queryByRole("button", { name: "End team…" })).toBeNull();
    await r.user.click(screen.getByRole("button", { name: "More for this team" }));
    expect(screen.getByRole("menuitem", { name: "End team…" })).toBeTruthy();
  });
  it("with more copies changed, lists the team's alone, each opening its changes", async () => {
    const two = [...closed, { ...closed[1], slot: "b", copyId: "copy-b" }];
    const r = renderUi(map(run({ slots: two, ready: true, after: [after("Dates", { stage: "done", checks: "passed", review: "approve" })] }), [task("Dates", "a", "completed")]),
      { fixtures: { ...changed(3).fixtures, copy_list: [copy("a", 3), copy("b", 1), copy("other", 9)] } });
    await r.user.click(await screen.findByRole("button", { name: "See the changes" }));
    const list = within(await screen.findByRole("region", { name: "Copies" }));
    expect(list.getAllByRole("button", { name: /^See the changes: / }).map((b) => b.getAttribute("aria-label"))).toEqual(["See the changes: Worker 1", "See the changes: Worker 2"]);
    expect(list.queryByText("calendar-other")).toBeNull();
    await r.user.click(list.getByRole("button", { name: "See the changes: Worker 2" }));
    expect(await screen.findByText("week.ts")).toBeTruthy();
    expect(r.tauri.callsOf("chat_changes")[0].args).toMatchObject({ cwd: "/p/b" });
    // One step at a time: back to the list.
    await r.user.keyboard("{Escape}");
    expect(screen.getByRole("region", { name: "Copies" })).toBeTruthy();
  });
  it("finished with nothing to see, has End team, not filled, and asks for no look", async () => {
    renderUi(over({ review: null }), changed(0));
    expect(await screen.findByRole("button", { name: "End team…" })).toBeTruthy();
    expect(black()).toEqual([]);
    expect(document.querySelector(".wall-map-top")!.textContent).not.toContain("have a look");
  });
  it.each([["finished", run({ slots: closed, ready: true })], ["paused", run({ state: "paused", why: "pausedAll" })]])("says what there is to read, also %s", async (_, its) => {
    const r = renderUi(cloneElement(map(its), { toRead: 2 }), FIX);
    await r.user.click(screen.getByRole("button", { name: "Details · 2 to read" }));
    expect(on.onDetails).toHaveBeenCalledTimes(1);
  });
  it("opens on the team whose tile was pressed, also when another one waits", () => {
    const hand = [slot("p", { part: "lead" }), slot("c")].map((s) => ({ id: s.chat, pty: s.pty, provider: "Claude", ready: true, capable: true, paused: false, orchestrator: s.part === "lead" }) as Peer);
    const of = () => {
      const r = show(run({ slots: [slot("lead", { part: "lead", chat: null, pty: null, state: "gone", why: "closed", closed: true })], ready: true }), [], { others: ["p", "c"], asks: { c: "Asks for a permission" }, extra: { nodes: hand, edges: [edge("p", "c", { tasksTo: "c" })] } });
      const name = screen.getByRole("button", { name: /^(Team of|Calendar)/ }).textContent;
      r.unmount();
      return name;
    };
    expect(of()).toMatch(/^Team of “Chat p”/);
    showWallMap("w", true, true);
    expect(of()).toMatch(/^Calendar/);
    // Its own tab asks for none.
    showWallMap("w", true);
    expect(of()).toMatch(/^Team of “Chat p”/);
    showWallMap("w", false);
  });
  it("asks about a message to another team, and says nothing of one between others", () => {
    const hand = [slot("lead", { part: "lead" }), slot("a"), slot("p", { part: "lead" }), slot("c")];
    const peers = hand.map((s) => ({ id: s.chat, pty: s.pty, provider: "Claude", ready: true, capable: true, paused: false, orchestrator: s.part === "lead" }) as Peer);
    const now = { others: ["p", "c"], extra: { nodes: peers, edges: [edge("lead", "a", { tasksTo: "a" }), edge("p", "c", { tasksTo: "c" })] } };
    const head = () => screen.getByRole("heading", { level: 2 }).textContent;
    const between = show(null, [task("Print", "c", "manual", { from: "p" })], now);
    expect(head()).toBe("This team isn’t started yet.");
    between.unmount();
    show(null, [task("Print", "p", "manual", { kind: "ask" })], now);
    expect(head()).toBe("Chat lead needs your decision.");
    expect(black()).toHaveLength(1);
  });
});

it("Stop, pressed with the mouse, leaves the keyboard on the title of what comes after", async () => {
  const r = show(run());
  const stop = screen.getByRole("button", { name: "Stop" });
  fireEvent.click(stop);
  // WebKit doesn't focus what the mouse presses.
  act_(() => (document.activeElement as HTMLElement | null)?.blur());
  expect(act).toHaveBeenCalledWith({ op: "pauseRun" });
  r.rerender(map(run({ state: "paused" })));
  await act_(async () => { await new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go))); });
  expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  expect([document.activeElement?.tagName, document.activeElement?.textContent]).toEqual(["H2", document.querySelector(".wall-map h2")!.textContent]);
});

it("a team paused by itself doesn't take the keyboard", async () => {
  const r = show(run());
  r.rerender(map(run({ state: "paused" })));
  await act_(async () => { await new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go))); });
  expect(document.activeElement).toBe(document.body);
});

it("nor after a Stop that didn't go through", async () => {
  act.mockResolvedValueOnce(false);
  const r = show(run());
  await act_(async () => { fireEvent.click(screen.getByRole("button", { name: "Stop" })); });
  act_(() => (document.activeElement as HTMLElement | null)?.blur());
  r.rerender(map(run({ state: "paused" })));
  await act_(async () => { await new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go))); });
  expect(document.activeElement).toBe(document.body);
});

describe("how the Map's words stand", () => {
  const css = readFileSync("src/components/wallPage/teamMap.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (selector: string) => css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)`))?.[1] ?? "";
  it("keeps a task's name at the left also on two lines: it is a button", () =>
    expect(rule(".wall-map-open")).toMatch(/text-align:\s*start/));
  it("keeps the choice of the team as wide as its words", () =>
    expect(rule('.wall-map-top > div:first-child .wall-act[aria-haspopup="menu"]:first-child')).toMatch(/align-self:\s*flex-start;\s*text-align:\s*start/));
});
