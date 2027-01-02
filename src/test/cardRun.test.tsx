// 1.191.0: Create and start. The rules, then the driver against a pretend
// backend that keeps the line as `connect/run/cards.rs` does.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CardRunRow } from "../components/connect/CardRunRow";
import type { KanbanCard } from "../ipc";
import { cardsMoreWords, cardsReceive, cardsStartWords } from "../lib/connectRunView";
import { lineWords, nextToStart, pausedWords, standing, STILL_MS, type CardNow } from "../lib/cardRun";
import type { CardRun, CardStep, ConnectState, Provider } from "../lib/connectIpc";
import { TICK } from "../lib/connectTick";
import { setPlatformForTests } from "../lib/platform";
import { refreshBuilderScreens, useBuilder, type StartOutcome } from "../store/builderStore";
import { isFollowed } from "../store/cardRunFollowed";
import { noteLine, resetCardRunForTests, restartVersions, resumeLine, startCardRuns, startLine, stepLine, stopLine, useCardRun } from "../store/cardRunStore";
import { fixRoundSessionOf, resetFixRoundForTests } from "../store/fixRoundStore";
import { useKanban } from "../store/kanbanStore";
import { useHiddenBuilders } from "../store/sessionStates";
import { useSettings } from "../store/settingsStore";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { renderUi, screen, tauri, waitFor } from "./render";

const WS = "w";
const run = (steps: CardStep[], over: Partial<CardRun> = {}): CardRun => ({
  proposal: "p", cards: steps.map((step, i) => ({ id: `c${i + 1}`, step })), atOnce: 2, afterMerge: false, hours: 4, ms: 0, until: null, why: null, ...over,
});
const card = (id: string, over: Partial<KanbanCard> = {}): KanbanCard =>
  ({ id, workspaceId: WS, title: `Card ${id}`, columnId: "todo", createdAt: 1, updatedAt: 1, ...over }) as KanbanCard;
const built = (id: string, startedAt: number, over: Record<string, unknown> = {}) =>
  card(id, { columnId: "in_progress", worktreePath: `/x/${id}`, builder: { vendor: "claude", bypass: false, startedAt, ptyId: `pty-${id}`, snapshots: [], ...over } as never });
const seen = (over: Partial<CardNow> = {}): CardNow => ({ busy: false, roundsByItself: true, roundHeld: false, stillSince: null, ...over });

describe("the rules of the line", () => {
  it("starts in the person's order, a few at a time", () => {
    expect(nextToStart(run(["waiting", "waiting", "waiting"]), 0)).toBe("c1");
    expect(nextToStart(run(["working", "waiting", "waiting"]), 0)).toBe("c2");
    expect(nextToStart(run(["working", "starting", "waiting"]), 0)).toBeNull();
    // A place frees when a card is ready or waits for the person.
    expect(nextToStart(run(["ready", "working", "waiting"]), 0)).toBe("c3");
    expect(nextToStart(run(["needsYou", "working", "waiting"]), 0)).toBe("c3");
    expect(nextToStart(run(["ready", "ready"]), 0)).toBeNull();
  });
  it("after the merge of every card before, when asked", () => {
    const after = { afterMerge: true, atOnce: 1 };
    expect(nextToStart(run(["ready", "waiting"], after), 0)).toBeNull();
    expect(nextToStart(run(["needsYou", "waiting"], after), 0)).toBeNull();
    expect(nextToStart(run(["merged", "waiting"], after), 0)).toBe("c2");
  });
  it("nothing starts paused or past its time", () => {
    expect(nextToStart(run(["waiting"], { why: "person" }), 0)).toBeNull();
    expect(nextToStart(run(["waiting"], { until: 100 }), 100)).toBeNull();
    expect(nextToStart(run(["waiting"], { until: 100 }), 99)).toBe("c1");
  });
  it("where a card stands", () => {
    const review = (verdict: string) => ({ snapshots: [{ n: 1, sha: "a", at: 0 }], review: { snapshotN: 1, provider: "codex", degraded: false, status: "done", verdict, at: 1 } });
    const at = (c: KanbanCard | undefined, s: Partial<CardNow> = {}, step: CardStep = "working") => standing(c, step, seen(s), STILL_MS);
    expect(at(undefined)).toBe("needsYou");
    expect(at({ ...built("a", 0, review("approve")), verifyStatus: "passed" })).toBe("ready");
    expect(at({ ...built("a", 0, review("approve")), verifyStatus: "running" })).toBeNull();
    const asked = { ...built("a", 0, review("changes_requested")), verifyStatus: "passed" as const };
    expect(at(asked, { busy: true })).toBeNull();
    // The person's setting is respected: findings then wait for them.
    expect(at(asked, { busy: true, roundsByItself: false })).toBe("needsYou");
    expect(at(asked, { roundHeld: true })).toBe("needsYou");
    // Approved, but the checks failed: nobody fixes that by itself.
    const failed = { ...built("a", 0, review("approve")), verifyStatus: "failed" as const };
    expect(at(failed, { stillSince: 1 })).toBeNull();
    expect(at(failed, { stillSince: 0 })).toBe("needsYou");
    expect(at({ ...asked, shipStatus: "shipped", archived: true })).toBe("merged");
    expect(at({ ...asked, prUrl: "u", pr: { state: "open" } as never })).toBe("ready");
    // What the person goes on with later is followed to its end.
    expect(at({ ...built("a", 0, review("approve")), verifyStatus: "passed" }, {}, "needsYou")).toBe("ready");
    expect(at({ ...asked, shipStatus: "shipped" }, {}, "ready")).toBe("merged");
  });
  it("says it plainly", () => {
    expect(lineWords(run(["starting", "working", "ready", "waiting", "waiting"]))).toBe("Cards: 2 working, 1 ready, 2 to start");
    expect(lineWords(run(["needsYou", "merged"]))).toBe("Cards: 1 merged, 1 needs you");
    expect(pausedWords(run([], { why: "refused" }), 0, "Login")).toBe("Paused: “Login” didn’t start");
    expect(pausedWords(run(["waiting", "waiting"], { why: "asked" }), 0, "Login", "c1")).toBe("Paused: “Login” has started, the others wait");
    expect(pausedWords(run(["waiting"], { why: "asked" }), 0, "Login", "c1")).toBe("Paused: “Login” has started");
    expect(pausedWords(run([], { until: 5 }), 6)).toBe("Paused: the time is over");
  });

  // Each pair is who builds and who reviews one card.
  const on = (x: string): Provider => (x === "C" ? "Claude" : "Codex");
  const sides = (pairs: string) => pairs.split(" ").map((p) => ({ builds: on(p[0]), reviews: on(p[1]) }));
  const said = (pairs: string, checks: Parameters<typeof cardsReceive>[1]) => cardsReceive(sides(pairs), checks).map((r) => `${r.who} · ${r.what}`);
  const script = { claude: false, text: "npm test" }, slash = (text: string) => ({ claude: true, text });
  const BOTH = "Both · what their chats read in the project, the last lines of a failed check";
  const ITS = "what its chats read in the project, the last lines of a failed check";

  it.each<[string, string[]]>([
    ["CO", ["Anthropic · the text of 1 card, its review", "OpenAI · the text of 1 card and its changes", BOTH]],
    ["OC", ["OpenAI · the text of 1 card, its review", "Anthropic · the text of 1 card and its changes", BOTH]],
    ["CO CO CO", ["Anthropic · the text of 3 cards, their review", "OpenAI · the text of 3 cards and their changes", BOTH]],
    ["CO OC", ["Anthropic · the text of 2 cards, the changes of 1, the review of the other", "OpenAI · the text of 2 cards, the changes of 1, the review of the other", BOTH]],
    ["CO CO OC", ["Anthropic · the text of 3 cards, the changes of 1, the review of the other 2", "OpenAI · the text of 3 cards, the changes of 2, the review of the other", BOTH]],
    ["CC", [`Anthropic · the text of 1 card and its changes, ${ITS}`]],
    ["OO OO", [`OpenAI · the text of 2 cards and their changes, ${ITS}`]],
  ])("says who receives what, a row for each company: %s", (pairs, want) => {
    expect(said(pairs, [script])).toEqual(want);
  });

  it("names Anthropic for a check that is a Claude command, whoever builds", () => {
    expect(said("CO CO", [script, slash("/test")])[0]).toBe("Anthropic · the text of 2 cards, their review, what /test reads in each card’s copy");
    expect(said("OO", [slash("/test"), slash("/lint")])).toEqual([`OpenAI · the text of 1 card and its changes, ${ITS}`, "Anthropic · what /test and /lint read in the card’s copy"]);
    // Not read yet: said as it may be.
    expect(said("OO", null)).toEqual([`OpenAI · the text of 1 card and its changes, ${ITS}`, "Anthropic · what a check reads, if it is a Claude command"]);
    expect(said("CO", [])[2]).toBe("Both · what their chats read in the project");
  });

  it("says what starts in one line, and the rest under it", () => {
    expect(cardsStartWords(sides("CO"), 2)).toBe("1 Claude chat builds it now and Codex reviews it, with your plans. Nothing is shipped.");
    expect(cardsStartWords(sides("CO CO"), 2)).toBe("2 Claude chats build them now and Codex reviews them, with your plans. Nothing is shipped.");
    expect(cardsStartWords(sides("CO OC CO"), 2)).toBe("2 Claude chats and 1 Codex chat build them, 2 at a time, and the other AI reviews them, with your plans. Nothing is shipped.");
    expect(cardsStartWords(sides("CO CO"), 1)).toContain("build them, one at a time,");
    expect(cardsMoreWords(sides("CO CO"), [script, slash("/test")], true)).toEqual([
      "When a chat finishes, Plyloft presses Finish and check once: your checks run and Codex reviews the changes.",
      "If the review asks for changes, the chat gets up to 2 more rounds, each with another review.",
      "If a check fails, the end of what it printed goes to the chat that built the card, and to the one that reviews it if it reviews that work.",
      "/test runs as a Claude chat.",
      "Claude and Codex still ask you for permissions.",
    ]);
    const reviewer = (pairs: string) => /check once: (.*) reviews/.exec(cardsMoreWords(sides(pairs), [], false)[0])![1];
    expect(["CC", "CO OC", "CC OC"].map(reviewer)).toEqual(["another Claude chat", "the other AI", "another chat"]);
    expect(cardsMoreWords(sides("CO"), [], false).join(" ")).toMatch(/the card waits for you, as you set/);
    expect(cardsMoreWords(sides("CO"), [], false).join(" ")).not.toMatch(/check fails|Claude chat/);
  });
});

// ── The driver ──────────────────────────────────────────────────────────

let line = null as CardRun | null;
let version = 1;
let steps: string[] = [];
let starts: { id: string; byItself?: boolean }[] = [];
let finishes: { id: string; unwatched?: boolean }[] = [];
let answer: (id: string) => Promise<StartOutcome>;
let changed: boolean | null = true;
const board = () => useKanban.getState().byWorkspace[WS]!.cards;
const put = (next: KanbanCard) => useKanban.setState({ byWorkspace: { [WS]: { cards: board().map((c) => (c.id === next.id ? next : c)), loaded: true } } } as never);
const state = () => ({ enabled: true, paused: false, version, nodes: [], edges: [], items: [], cardRun: line }) as unknown as ConnectState;

function backend(action: { op: string; id?: string; step?: CardStep; why?: CardRun["why"]; hours?: number; consent?: { ids: string[]; atOnce: number; afterMerge: boolean; hours: number; proposal: string } }) {
  if (action.op === "startCards") line = { proposal: "p", cards: action.consent!.ids.map((id) => ({ id, step: "waiting" })), atOnce: action.consent!.atOnce, afterMerge: action.consent!.afterMerge, hours: action.consent!.hours, ms: 0, until: null, why: null };
  if (line && action.op === "cardStep") {
    if (action.step === "starting" && nextToStart(line, 0) !== action.id) throw "Not now.";
    steps.push(`${action.id} ${action.step}`);
    line = { ...line, cards: line.cards.map((c) => (c.id === action.id ? { ...c, step: action.step! } : c)) };
  }
  if (line && action.op === "pauseCards") { line = { ...line, why: line.why ?? action.why! }; steps.push(`paused ${line.why}`); }
  if (line && action.op === "resumeCards") line = { ...line, why: null };
  if (action.op === "endCards") line = null;
  if (action.op !== "view") version += 1;
  return state();
}
const stepOf = (id: string) => line!.cards.find((c) => c.id === id)!.step;
/** Off screen, as a card nobody opened: at its prompt since `at`, or working. */
const session = (id: string, at: number | null, over: Record<string, unknown> = {}) => useHiddenBuilders.setState((s) => ({
  byKey: { ...s.byKey, [id]: { ptyId: `pty-${id}`, state: { kind: at == null ? "working" : "yourTurn", since: at }, turn: null, mark: null,
    runtime: { workspaceId: WS, ptyId: `pty-${id}`, vendor: "claude", startedAt: 0, pending: [], turnIdle: at != null, turnIdleAt: at ?? undefined, ...over } } },
}) as never);
const look = async (now?: number) => { await stepLine(WS, now); await new Promise((r) => setTimeout(r, 0)); };
const begin = (n: number, over = {}) => startLine(WS, { proposal: "p", ids: Array.from({ length: n }, (_, i) => `c${i + 1}`), atOnce: 2, afterMerge: false, hours: 4, ...over });

beforeEach(async () => {
  setPlatformForTests("mac");
  resetCardRunForTests();
  resetFixRoundForTests();
  [line, version, steps, starts, finishes, changed] = [null, 1, [], [], [], true];
  useHiddenBuilders.setState({ byKey: {} });
  useWorkspaces.setState({ activeId: WS, workspaces: [{ id: WS, name: "Shop", cwd: "/p", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null } as unknown as Workspace] });
  useKanban.setState({ byWorkspace: { [WS]: { cards: ["c1", "c2", "c3"].map((id) => card(id)), loaded: true } }, loadFromDisk: async () => {} } as never);
  answer = async (id) => { put(built(id, 1_000)); session(id, null); return "started"; };
  useBuilder.setState({
    selfCheck: {}, doneBusy: {},
    start: async (_w: string, id: string, _r: unknown, _a: unknown, opts?: { byItself?: boolean }) => { starts.push({ id, byItself: opts?.byItself }); return answer(id); },
    done: async (_w: string, id: string, opts?: { unwatched?: boolean }) => {
      finishes.push({ id, unwatched: opts?.unwatched });
      const c = board().find((x) => x.id === id)!;
      put({ ...c, verifyStatus: "running", builder: { ...c.builder!, snapshots: [{ n: 1, sha: "a", at: 1 }] } });
      return null;
    },
  } as never);
  const t = tauri();
  // The screens were just read: what is set below is what they say.
  t.fixture("builder_session_screens", []);
  await refreshBuilderScreens();
  t.fixture("connect_control", (args: Record<string, unknown>) => backend(args.action as never));
  t.fixture("card_fix_round_changed", (args: Record<string, unknown>) => { expect(args.sinceStart).toBe(true); return changed; });
});

describe("the driver of the line", () => {
  it("looks at the backend's tick while the page's own timers stand still", async () => {
    const none = vi.spyOn(globalThis, "setInterval").mockReturnValue(0 as never);
    startCardRuns();
    none.mockRestore();
    // Longer than the short wait before a look, twice: a start asks for one more.
    const settle = () => new Promise((r) => setTimeout(r, 700));
    await begin(2, { atOnce: 1 });
    await settle();
    // A second place, which nothing but the next look sees.
    line = { ...line!, atOnce: 2 };
    version += 1;
    noteLine(WS, state());
    const later = Date.now() + 60_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => later);
    await settle();
    expect(starts.map((s) => s.id)).toEqual(["c1"]);
    tauri().emit(TICK, null);
    await waitFor(() => expect(starts.map((s) => s.id)).toEqual(["c1", "c2"]));
    clock.mockRestore();
  });

  it("starts two of three in order; the press answers questions only for the first", async () => {
    await begin(3);
    await look(); await look(); await look();
    expect(starts).toEqual([{ id: "c1", byItself: false }, { id: "c2", byItself: true }]);
    expect([stepOf("c1"), stepOf("c2"), stepOf("c3")]).toEqual(["working", "working", "waiting"]);
  });

  it("finishes the first build once, at a clean end of turn with changes, and frees the place when it is ready", async () => {
    await begin(3);
    await look(); await look();
    await look(2_000); // the turn is seen under way
    session("c1", 50_000);
    await look(55_000); // too soon: a pause in what it prints
    await look(70_000);
    expect(finishes).toEqual([]);
    await look(71_000);
    await look(72_000); await look(73_000);
    expect(finishes).toEqual([{ id: "c1", unwatched: true }]);
    const c = board().find((x) => x.id === "c1")!;
    put({ ...c, verifyStatus: "passed", builder: { ...c.builder!, review: { snapshotN: 1, provider: "codex", degraded: false, status: "done", verdict: "approve", at: 2 } } });
    await look(80_000); await look(81_000);
    expect(stepOf("c1")).toBe("ready");
    expect(starts.map((s) => s.id)).toEqual(["c1", "c2", "c3"]);
  });

  it("a question keeps the place, and is never finished over", async () => {
    await begin(3);
    await look(); await look(); await look(2_000);
    session("c1", 3_000, { questionInView: true, turnIdle: false });
    for (const t of [20_000, 90_000, 400_000]) await look(t);
    expect(finishes).toEqual([]);
    expect(stepOf("c1")).toBe("working");
    expect(starts).toHaveLength(2);
  });

  it("a build that changed nothing isn't finished: it needs the person", async () => {
    changed = false;
    await begin(1);
    await look(); await look(2_000);
    session("c1", 10_000);
    for (const t of [21_000, 28_000, 29_000, 62_000, 69_000, 70_000, 76_000, 77_000]) await look(t);
    expect(finishes).toEqual([]);
    expect(stepOf("c1")).toBe("needsYou");
  });

  it.each([["refused"], ["asked"]] as const)("a start that is %s pauses the line, gives the card back and Resume tries it again", async (how) => {
    const works = answer;
    answer = async () => how;
    await begin(2);
    await look(); await look();
    expect(steps).toEqual(["c1 starting", "c1 waiting", `paused ${how}`]);
    expect(starts).toHaveLength(1);
    expect(useCardRun.getState().stoppedAt[WS]).toBe("c1");
    answer = works;
    await resumeLine(WS);
    await look();
    expect(starts[1]).toEqual({ id: "c1", byItself: false });
    expect(stepOf("c1")).toBe("working");
    expect(useCardRun.getState().stoppedAt[WS]).toBeUndefined();
  });

  it("a card whose own account can't be used needs the person, and the line goes on", async () => {
    const accounts = (signedIn: string) => [{ id: null, name: "Main", signedIn: "yes", isCurrent: true, folder: null }, { id: "aaaa1111", name: "Work", signedIn, isCurrent: false, folder: null }];
    tauri().fixture("ai_accounts_list", () => accounts("no"));
    const on = (id: string, account: string) => put({ ...board().find((c) => c.id === id)!, accounts: { claude: { builder: account } } });
    on("c1", "gone0000");
    on("c2", "aaaa1111");
    await begin(3);
    for (let i = 0; i < 5; i += 1) await look();
    expect(steps.filter((s) => !s.endsWith("starting"))).toEqual(["c1 needsYou", "c2 needsYou", "c3 working"]);
    // No start of theirs was pressed, and the press's questions go to c3.
    expect(starts).toEqual([{ id: "c3", byItself: false }]);
    expect(line!.why).toBeNull();
  });

  it("an account signed out while its card starts stops that card only", async () => {
    let signedIn = "yes";
    tauri().fixture("ai_accounts_list", () => [{ id: null, name: "Main", signedIn: "yes", isCurrent: true, folder: null }, { id: "aaaa1111", name: "Work", signedIn, isCurrent: false, folder: null }]);
    put({ ...board()[0]!, accounts: { claude: { builder: "aaaa1111" } } });
    const works = answer;
    answer = async (id) => { if (id !== "c1") return works(id); signedIn = "no"; throw new Error("Work isn’t signed in."); };
    await begin(2);
    for (let i = 0; i < 4; i += 1) await look();
    expect([stepOf("c1"), stepOf("c2")]).toEqual(["needsYou", "working"]);
    expect(line!.why).toBeNull();
  });

  it("a start that throws is refused, and nothing after it starts", async () => {
    answer = async () => { throw new Error("no"); };
    await begin(3);
    await look(); await look();
    expect(line!.why).toBe("refused");
    expect(starts).toHaveLength(1);
  });

  it("a line that was ended isn't brought back by what was read before", () => {
    const at = (version: number, cardRun: CardRun | null) => noteLine(WS, { version, cardRun });
    at(1, run(["waiting"], { why: "quit" }));
    at(2, null);
    at(1, run(["waiting"], { why: "quit" }));
    expect(useCardRun.getState().lines[WS]).toBeUndefined();
    at(3, run(["waiting"]));
    expect(useCardRun.getState().lines[WS]).toBeTruthy();
    // The project was closed and opened again: its versions begin again.
    restartVersions(WS);
    at(1, run(["waiting"], { why: "quit" }));
    expect(useCardRun.getState().lines[WS]?.run.why).toBe("quit");
    at(4, null);
    restartVersions(WS);
    at(1, run(["waiting"], { why: "quit" }));
    expect(useCardRun.getState().lines[WS]?.run.why).toBe("quit");
  });

  it("Stop while a card starts: it is recorded, and nothing else starts or is finished", async () => {
    let go!: () => void;
    const works = answer;
    answer = (id) => new Promise((r) => { go = () => void works(id).then(r); });
    await begin(2);
    await look();
    await stopLine(WS);
    go();
    await waitFor(() => expect(stepOf("c1")).toBe("working"));
    session("c1", 3_000);
    for (const t of [20_000, 21_000, 22_000]) await look(t);
    expect(starts).toHaveLength(1);
    expect(finishes).toEqual([]);
    expect(isFollowed("c1")).toBe(false);
  });

  it("Stop takes back a self-check that isn't in the session yet, and Resume presses again", async () => {
    await begin(1);
    await look(); await look(2_000);
    session("c1", 3_000);
    useBuilder.setState({ done: async (_w: string, id: string) => {
      finishes.push({ id });
      useBuilder.setState({ selfCheck: { [id]: { workspaceId: WS, startedAt: 0, deliveredAt: null, message: "m", token: "t" } } });
      return null;
    }, cancelSelfCheck: () => { useBuilder.setState({ selfCheck: {} }); return true; } } as never);
    await look(20_000); await look(21_000);
    expect(finishes).toHaveLength(1);
    await stopLine(WS);
    expect(useBuilder.getState().selfCheck).toEqual({});
    await resumeLine(WS);
    await look(22_000); await look(23_000);
    expect(finishes).toHaveLength(2);
  });

  it("after a restart it is paused, and only facts of the card move it", async () => {
    line = run(["needsYou", "waiting"], { why: "quit" });
    put(built("c1", 1_000));
    session("c1", 3_000);
    noteLine(WS, state());
    for (const t of [20_000, 21_000, 22_000]) await look(t);
    expect([starts, finishes, steps]).toEqual([[], [], []]);
    put({ ...built("c1", 1_000), shipStatus: "shipped" });
    await look(23_000);
    expect(steps).toEqual(["c1 merged"]);
    await resumeLine(WS);
    await look();
    expect(starts.map((s) => s.id)).toEqual(["c2"]);
  });

  it("a card of no line is read as before: by its own terminal", () => {
    put(built("c1", 1_000));
    useBuilder.getState().attach("c1", WS, "pty-c1", "claude");
    session("c1", 3_000);
    expect(fixRoundSessionOf(board()[0]).turnIdle).toBe(false);
  });

  it("a followed card nobody opened is read off screen, until it is no longer followed", async () => {
    await begin(1);
    await look();
    session("c1", 3_000);
    const c = board().find((x) => x.id === "c1")!;
    expect(fixRoundSessionOf(c)).toMatchObject({ attached: true, turnIdle: true, turnIdleAt: 3_000 });
    await stopLine(WS);
    expect(fixRoundSessionOf(c)).toMatchObject({ attached: false, turnIdle: false });
  });

  it("the setting that makes findings wait is respected", async () => {
    useSettings.setState((s) => ({ settings: { ...s.settings, behavior: { ...s.settings.behavior, checkFixRoundsByItself: false } } }));
    await begin(1);
    await look();
    put({ ...built("c1", 1_000, { snapshots: [{ n: 1, sha: "a", at: 1 }], review: { snapshotN: 1, provider: "codex", degraded: false, status: "done", verdict: "changes_requested", at: 2 } }), verifyStatus: "passed" });
    await look(5_000);
    expect(stepOf("c1")).toBe("needsYou");
  });
});

describe("the row", () => {
  it("Stop, then Resume; paused it names the card", async () => {
    line = run(["working", "waiting"]);
    const r = renderUi(<CardRunRow ws={WS} state={state()} act={async () => true} />);
    expect(await screen.findByText("Cards: 1 working, 1 to start")).toBeTruthy();
    await r.user.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByText(/Paused: you stopped it/)).toBeTruthy();
    await r.user.click(screen.getByRole("button", { name: "Resume" }));
    expect(await screen.findByRole("button", { name: "Stop" })).toBeTruthy();
  });
  it("asks for hours when none are left, and never past twelve", async () => {
    line = run(["waiting"], { why: "time", hours: 11, ms: 11 * 3_600_000 });
    const { tauri: t, user } = renderUi(<CardRunRow ws={WS} state={state()} act={async () => true} />);
    await user.click(await screen.findByRole("button", { name: "Add 1 hour and resume" }));
    expect(t.callsOf("connect_control").pop()!.args).toMatchObject({ action: { op: "resumeCards", hours: 1 } });
  });
  it("over, it can only be closed", async () => {
    line = run(["ready", "merged"]);
    const { user } = renderUi(<CardRunRow ws={WS} state={state()} act={async () => true} />);
    expect(await screen.findByText("Cards: 1 ready, 1 merged")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByText(/Cards:/)).toBeNull());
  });
});

describe("a card or a Stop that came first", () => {
  it.each([
    ["merged by hand", { shipStatus: "shipped", archived: true, columnId: "done" }],
    ["with an open pull request", { prUrl: "u", pr: { state: "open" }, columnId: "in_review" }],
    ["built and approved by hand, session closed", { verifyStatus: "passed", columnId: "in_review" }],
  ])("a waiting card %s isn't started again", async (_, over) => {
    await begin(1);
    put({ ...built("c1", 5, { ptyId: null, snapshots: [{ n: 1, sha: "a", at: 1 }], review: { snapshotN: 1, provider: "codex", degraded: false, status: "done", verdict: "approve", at: 2 } }), ...over } as never);
    await look(); await look();
    expect(starts).toEqual([]);
  });
  it("Stop pressed while the grant is on its way starts nothing", async () => {
    await begin(1);
    const t = tauri();
    let stopped = false;
    t.fixture("connect_control", (args: Record<string, unknown>) => {
      const a = args.action as { op: string; step?: string };
      const out = backend(a as never);
      if (a.op === "cardStep" && a.step === "starting" && !stopped) { stopped = true; return backend({ op: "pauseCards", why: "person" }); }
      return out;
    });
    await look(); await look();
    expect(starts).toEqual([]);
  });
});
