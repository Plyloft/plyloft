import { describe, expect, it, vi } from "vitest";
import { ConnectGraph, type GraphNode } from "../components/connect/Graph";
import { TeamView, useTeamWaiting } from "../components/connect/Team";
import { HELD, WAKE_SENTENCE, type HeldWhy } from "../lib/connectWaking";
import { NOT_LISTENING, type TeamListening } from "../lib/connectListening";
import { connectRows } from "../store/connectAttention";
import { inTeam, ownWakes, runLine, runNeeds, runNews } from "../lib/connectRunView";
import { NextStep } from "../components/connect/NextStep";
import { ConnectPanel } from "../components/connect/Panel";
import { RunPage } from "../components/connect/RunPage";
import { mapWords } from "../lib/connectMapWords";
import type { ConnectState, Item, Peer, RunAfter, RunLook, RunSlot, TeamRun } from "../lib/connectIpc";
import { exchangeWaits, nextStep, summarizeWaits } from "../lib/connectActivity";
import { pasteBodyBytes, pasteText, PASTE_END, PASTE_START } from "../lib/builderInject";
import { orchestratorInstructions, taskInstructions } from "../lib/connectTeam";
import { resumeMessage, runMessage } from "../lib/teamRunWords";
import { renderUi, screen, within } from "./render";

const slot = (id: string, extra: Partial<RunSlot> = {}): RunSlot => ({
  slot: id, provider: "Claude", part: "worker", role: null, byLead: false, copyId: null, place: "copies", state: "on", why: null, pty: `pty-${id}`, chat: id, ...extra,
});
const after = (extra: Partial<RunAfter> = {}): RunAfter => ({
  task: "t1", slot: "a", round: 0, stage: "done", now: null, base: "b", commit: "c", checks: "passed", notRun: [], checksOk: null, review: "approve", resumed: false, told: true, ...extra,
});
const run = (extra: Partial<TeamRun> = {}): TeamRun => ({
  id: "run-1", state: "on", why: null, goal: "Add a search box", startedAt: 1, until: null, limits: { extra: 0, wakes: 20, hours: 4, rounds: 2 }, used: { extra: 0, wakes: 4, ms: 0 },
  place: "copies", checks: true, trials: {}, slots: [slot("lead", { part: "lead" }), slot("a"), slot("r", { part: "reviewer" })], todo: [], after: [], ready: false, look: [], finishing: [], spent: false, ...extra,
});
const task = (id: string, status: Item["status"], extra: Partial<Item> = {}): Item => ({
  id, from: "lead", to: ["a"], text: `Do ${id}`, revision: "", kind: "task", status, reviews: [], received: [], created: 1, delegated: false, ...extra,
});
const peer = (id: string) => ({ id, pty: `pty-${id}`, provider: "Claude", ready: true, capable: true, paused: false, orchestrator: id === "lead" }) as Peer;
const room = (r: TeamRun | null, items: Item[] = []): ConnectState => ({
  enabled: true, paused: false, version: 1, nodes: ["lead", "a", "r"].map(peer), items, run: r,
  edges: ["a", "r"].map((to) => ({ id: to, from: "lead", to, both: true, topic: "Team", paused: false, delegate: null, tasksTo: to })),
});
type Now = { asks?: { id: string; attention?: string; chat?: string }[]; held?: { to: string; why: HeldWhy; item?: string; words?: string }[]; listening?: TeamListening };
const NAMES: Record<string, string> = { lead: "Plan", a: "Search", r: "Look" };
/** Every chat that is here, as the map, the panel and the page have it. */
function props(state: ConnectState, { asks = [], held = [], listening = NOT_LISTENING }: Now) {
  const nodes = state.nodes.map((p): GraphNode => {
    const seen = asks.find((x) => x.id === p.id);
    return { id: p.id, name: NAMES[p.id], provider: "Claude", account: "", status: "", detail: "", paused: false, ready: true, chat: "yourTurn", ...seen } as GraphNode;
  });
  return { ws: "w", state, nodes, now: 5, listening, wakeHeld: held.map((h) => ({ lead: "lead", words: HELD.unverified, ...h })), onFocus: () => {}, onOpen: () => {}, act: async () => true };
}
function seen(state: ConnectState, now: Now = {}) {
  const p = props(state, now);
  let got: Pick<ReturnType<typeof useTeamWaiting>, "calls" | "waiting"> = { calls: [], waiting: [] };
  const Probe = () => { got = useTeamWaiting(p); return null; };
  renderUi(<Probe />).unmount();
  const map = Object.fromEntries(state.nodes.map(({ id }) => {
    const ask = now.asks?.find((x) => x.id === id)?.attention;
    return [id, ask ? { words: ask, tone: "you" as const } : mapWords(state, id, { asks: p.nodes, held: p.wakeHeld, calls: got.calls })];
  }));
  return { ...got, map, p };
}
const all = (r: TeamRun, items: Item[] = [], now: Now = {}) => {
  const { map } = seen(room(r, items), now);
  return ["lead", "a", "r"].map((id) => `${map[id]!.words}${map[id]!.tone && ` [${map[id]!.tone}]`}`);
};

describe("what a chat of a team does, on the map", () => {
  it("says who works, who checks and what comes next, and calls nobody", () => {
    expect(all(run())).toEqual(["Planning the work", "No task yet", "Nothing to do now"]);
    expect(all(run(), [task("t1", "sent")])).toEqual(["Working: 0 of 1 task done", "Up next", "Waits for work to review"]);
    expect(all(run({ after: [after({ stage: "working" })] }), [task("t1", "accepted")])[1]).toBe("Working on it");
    const review = task("rev", "accepted", { to: ["r"], origin: "plyloft" as Item["origin"] });
    expect(all(run({ after: [after({ stage: "reviewing", now: "rev" })] }), [review, task("t1", "completed")])).toEqual(["Working: 0 of 1 task done", "Being reviewed", "Reviewing"]);
    // The next task waits behind the one still being checked.
    expect(all(run({ after: [after({ stage: "checking" })] }), [task("t2", "sent"), task("t1", "completed")])[1]).toBe("Being checked");
  });
  it("is green only for work that is done and went well", () => {
    expect(all(run({ ready: true, after: [after()] }), [task("t1", "completed")])).toEqual(["Ready for you [ok]", "Checked and reviewed [ok]", "Nothing to do now"]);
    expect(all(run({ checks: false, slots: [slot("lead", { part: "lead" }), slot("a"), slot("r")], after: [after({ checks: null, review: null })] }), [task("t1", "completed")])[1]).toBe("Done, not checked");
  });
  it("marks for the person only the chat that asks, not the one that plans beside it", () => {
    const held = run({ slots: [slot("lead", { part: "lead" }), slot("a", { state: "held", why: "text" }), slot("r", { part: "reviewer" })] });
    const [lead, a, r] = all(held, [task("t1", "accepted")]);
    expect([lead.includes("[you]"), a.endsWith("[you]"), r.includes("[you]")]).toEqual([false, true, false]);
    expect(all(run(), [task("t1", "sent")], { held: [{ to: "a", why: "unclear" }] })[1]).toBe("Waits for you [you]");
    expect(all(run(), [task("t1", "sent")], { held: [{ to: "a", why: "busy" }] })[1]).toBe("Up next");
    expect(all(run({ ready: true, look: [{ what: "blocked", task: "t1", slot: "a" }], after: [after()] }), [task("t1", "blocked")]).slice(0, 2)).toEqual(["1 thing to look at [you]", "Blocked [you]"]);
  });
  it("says that a stopped team is paused, and nothing of a chat outside one", () => {
    expect(all(run({ state: "paused", why: "person", finishing: ["r"] }), [task("t1", "accepted")])).toEqual(["Paused by you", "Paused", "Finishing its turn"]);
    expect(all(run({ state: "paused", why: "time" }))[0]).toBe("Paused: the time is over [you]");
    expect([mapWords(room(null), "a", { calls: [] }), mapWords(room(run()), "other", { calls: [] })]).toEqual([null, null]);
  });
});

describe("the map, the panel and the page of one team", () => {
  const plyloft = "plyloft" as Item["origin"];
  const lead = slot("lead", { part: "lead" }), reviewer = slot("r", { part: "reviewer" });
  const t1 = (s: Item["status"], extra: Partial<Item> = {}) => task("t1", s, extra);
  const rev = (extra: Partial<Item> = {}) => task("rev", "sent", { to: ["r"], origin: plyloft, ...extra });
  const fix = (extra: Partial<Item> = {}) => task("fix", "sent", { origin: plyloft, ...extra });
  const on = (stage: RunAfter["stage"], extra: Partial<RunAfter> = {}) => run({ after: [after({ stage, ...extra })] });
  const looks = (what: RunLook["what"], a: Partial<RunAfter> = {}) => run({ look: [{ what, task: "t1", slot: "a" }], after: [after(a)] });
  type State = [name: string, run: TeamRun | null, items: Item[], now?: Now];
  const work: State[] = [
    ["nothing given", run(), []],
    ["given", run(), [t1("sent")]],
    ["given two, the first woken", run(), [task("t2", "sent", { created: 2 }), t1("sent", { woken: true })]],
    ["received", run(), [t1("received")]],
    ["at work", on("working"), [t1("accepted")]],
    ["at work with one more queued", on("working"), [task("t2", "sent", { created: 2 }), t1("accepted")]],
    ["reported", on("reported"), [t1("completed")]],
    ["checked, with one more queued", on("checking"), [task("t2", "sent"), t1("completed")]],
    ["its checks changed", on("asksChecks"), [t1("completed")]],
    ["to be reviewed", on("reviewing", { now: "rev" }), [rev(), t1("completed")]],
    ["reviewer woken", on("reviewing", { now: "rev" }), [rev({ woken: true }), t1("completed")]],
    ["reviewed now", on("reviewing", { now: "rev" }), [rev({ status: "accepted" }), t1("completed")]],
    ["to be fixed", on("fixing", { now: "fix", round: 1 }), [fix(), t1("completed")]],
    ["woken for a fix", on("fixing", { now: "fix", round: 1 }), [fix({ woken: true }), t1("completed")]],
    ["fixed now", on("fixing", { now: "fix", round: 1 }), [fix({ status: "accepted" }), t1("completed")]],
    ["done well", on("done"), [t1("completed")]],
    ["one more after a blocked one", run({ look: [{ what: "blocked", task: "t1", slot: "a" }], after: [after({ checks: null, review: null }), after({ task: "t2", stage: "working" })] }), [task("t2", "accepted"), t1("blocked")]],
    ...(["noAnswer", "lost", "blocked", "declined", "findings", "checksFailed", "checksNotRun", "notReviewed", "chatEnded", "chatPaused", "noChange"] as const)
      .flatMap((what): State[] => [[`look ${what}`, looks(what), [t1("completed")]], [`${what} at the end`, { ...looks(what), ready: true }, [t1("completed")]]]),
    ["its chat paused at work", { ...on("working"), look: [{ what: "chatPaused", task: "t1", slot: "a" }] }, [t1("accepted")]],
    ["the checks need an OK", { ...on("done", { checks: "notAllowed" }) }, [t1("completed")]],
    ["a chat that never opened", { ...on("working"), slots: [lead, slot("a"), slot("x", { state: "gone", why: "failed", chat: null, pty: null })] }, [t1("accepted")]],
    ["paused at work", { ...on("working"), state: "paused", why: "person" }, [t1("accepted")]],
    ["paused, and it still ends its turn", { ...on("working"), state: "paused", why: "person", finishing: ["a"] }, [t1("accepted")]],
    ["paused with one queued", run({ state: "paused", why: "person" }), [t1("sent")]],
    ["paused while checked", { ...on("checking"), state: "paused", why: "person" }, [t1("completed")]],
    ["paused in a review", { ...on("reviewing", { now: "rev" }), state: "paused", why: "person" }, [rev({ status: "accepted" }), t1("completed")]],
    ["paused, and the review still ends", { ...on("reviewing", { now: "rev" }), state: "paused", why: "person", finishing: ["r"] }, [rev({ status: "accepted" }), t1("completed")]],
    ...(["time", "usageLimit", "quit"] as const).flatMap((why): State[] => [
      [`paused by ${why} at work`, { ...on("working"), state: "paused", why }, [t1("accepted")]],
      [`paused by ${why} with two queued`, run({ state: "paused", why }), [task("t2", "sent", { created: 2 }), t1("sent")]],
      [`paused by ${why} in a review`, { ...on("reviewing", { now: "rev" }), state: "paused", why }, [rev({ status: "accepted" }), t1("completed")]],
    ]),
    ["ready", run({ ready: true, after: [after()] }), [t1("completed")]],
    ["by hand, nothing", null, []],
    ["by hand, queued", null, [t1("sent")]],
    ["by hand, woken", null, [t1("sent", { woken: true })]],
    ["by hand, at work", null, [t1("accepted")], { asks: [{ id: "a", chat: "working" }] }],
    ["by hand, reported", null, [t1("completed")]],
    ["by hand, a report on its way", null, [task("n", "sent", { kind: "note", from: "a", to: ["lead"], report: { task: "t1", status: "completed" } as unknown as Item["report"] })]],
    ["by hand, stopped listening", null, [], { listening: { soon: [], stopped: [{ id: "a", at: 1 }] } }],
    ["by hand, stops soon", null, [], { listening: { stopped: [], soon: [{ id: "a", at: 9 }] } }],
  ];
  const states = work.flatMap(([name, r, items, now = {}]): State[] => [
    [name, r, items, now],
    ...["lead", "a", "r"].flatMap((id): State[] => [
      ...(r ? (["draft", "unsent", "unclear", "changed", "unverified", "still"] as const).map((why): State => [`${name}; ${id} ${why}`, r, items, { ...now, held: [{ to: id, why }] }]) : []),
      ...(r ? [[`${name}; ${id} hidden`, { ...r, slots: r.slots.map((s) => (s.slot === id ? { ...s, hidden: true } : s)) }, items, now] as State] : []),
      ...(r && id !== "lead" ? (["trust", "text", "noAnswer", "unclear", "busy"] as const).map((why): State => [`${name}; ${id} held ${why}`, { ...r, slots: r.slots.map((s) => (s.slot === id ? { ...s, state: "held", why } : s)) }, items, now]) : []),
      [`${name}; ${id} asks`, r, items, { ...now, asks: [...(now.asks ?? []).filter((x) => x.id !== id), { id, attention: "Asks for a permission" }] }],
    ]),
  ]);
  const well = /^(Checked|Reviewed|Checked and reviewed|Working on it|Up next|Being .*|Woken.*|Reviewer woken.*|Reviewing|Nothing to do now|No task yet|Working: .*|Ready for you|Planning the work|Paused|Open)$/;

  it.each(states)("agree: %s", (_name, r, items, now = {}) => {
    const state = ownWakes(room(r && { ...r, slots: r.slots }, items));
    const { map, waiting, calls, p } = seen(state, now);
    // A row is orange on the map, on its own chat where that is there; and
    // nothing else is, but the team's own last word on the one that plans.
    for (const w of waiting) {
      const at = w.chat && map[w.chat] !== undefined ? w.chat : r ? "lead" : null;
      if (at) expect(map[at]?.tone, `${w.key} on ${at}`).toBe("you");
    }
    for (const id of [...(now.listening?.stopped ?? []), ...(now.listening?.soon ?? [])].map((x) => x.id)) expect(map[id]?.tone).toBe("you");
    for (const [id, at] of Object.entries(map)) {
      if (at?.tone === "you") {
        expect(at.words, id).not.toMatch(well);
        // Cut in a box it still says that the person is needed.
        if (id !== "lead") expect(at.words.length <= 20 || /^(Asks|Needs) /.test(at.words), at.words).toBe(true);
        if (!(id === "lead" && (r?.ready || r?.state === "paused"))) expect(calls.some((c) => c.chat === id), `${id} has no row`).toBe(true);
      } else expect(calls.some((c) => c.chat === id), `${id} has a row`).toBe(false);
    }

    // The Inbox, long after: a row exactly when something waits. A question in
    // a terminal has the terminal's own; what is left to look at is counted in
    // the team's once that is there.
    const late = 60 * 60_000;
    const peers = new Map(state.nodes.map((n) => [n.id, { tileId: n.id, label: NAMES[n.id], provider: "Claude" }]));
    if (r) {
      const inbox = connectRows("w", items.map((i) => ({ ...i, deadline: 9 * late })), peers, late, new Set(), [], [], now.listening, state.run, waiting).map((x) => x.connect.request);
      const news = runNews(state.run!), own = new Set(runNeeds(state.run!).filter((x) => x.inTerminal).map((x) => x.key));
      expect(inbox.sort()).toEqual([...(news ? ["run:team"] : []),
        ...waiting.filter((w) => !w.key.startsWith("ask-") && !own.has(w.key) && !(news && w.key.startsWith("look-"))).map((w) => `run:${w.key}`)].sort());
    }

    const panel = renderUi(<TeamView {...p} />, { fixtures: { connect_team_facts: { chats: {}, tasks: {} }, copy_list: [] } });
    const team = within(screen.getByRole("region", { name: "Team" }));
    const inPanel = (id: string) => team.getByText(NAMES[id]).closest("li")!.textContent!;
    for (const [id, at] of Object.entries(map)) {
      if (at?.tone === "you" && !(id === "lead" && (r?.ready || r?.state === "paused"))) expect(inPanel(id), `panel, ${id}`).toContain(at.words);
      else if (at && id !== "lead" && /^(Working on it|Up next|Being|Woken|Reviewing|Finishing|Paused$)/.test(at.words)) expect(inPanel(id), `panel, ${id}`).toContain(at.words);
    }
    panel.unmount();
    if (!r) return;

    const page = renderUi(<RunPage {...p} run={state.run!} onEnd={() => {}} onOpenCopies={() => {}} />, { fixtures: { copy_list: [], connect_run_tools: null } });
    const line = (id: string) => screen.getByRole("region", { name: "Tasks" }).querySelector(`[title="Do ${id}"] .ux-connect-page-state`)?.textContent;
    const a = map.a!, open = state.run!.after.find((x) => x.stage !== "done");
    const at = open?.task ?? items.find((i) => i.kind === "task" && i.origin !== plyloft && ["sent", "received", "accepted"].includes(i.status) && (i.id === "t1" || !items.some((x) => x.id === "t1" && x.status === "sent")))?.id;
    const reviews = open?.stage === "reviewing";
    const about = calls.find((c) => c.chat === "a")?.task;
    // One Plyloft can't write to yet, by itself: the map says that of the chat.
    if (state.run!.slots.some((s) => s.state === "held" && s.why === "busy")) { page.unmount(); return; }
    // The review waits: the line names the chat that worked, so it says no more.
    if (at && reviews && map.r!.tone === "you") expect(line(at), "page").toBe("Waits for you");
    else if (at && !(reviews && a.tone === "you") && (!about || about === at)) expect(line(at), "page").toBe(a.words);
    // And what is left of one that is over.
    for (const w of waiting) if (w.task && w.key.startsWith("look-")) expect(w.say === "Waits for you" || waiting.some((x) => x.say === line(w.task!)), `${w.key}: ${line(w.task)}`).toBe(true);
    page.unmount();
  });

  // By hand, state by state: which chats must have a row. The table above only
  // shows that the three agree.
  const held = (why: RunSlot["why"]) => ({ ...on("working"), slots: [lead, slot("a", { state: "held", why }), reviewer] });
  const card = { id: "p1", from: "a", at: 1, stage: "open", cleaned: false, cards: [{ id: "c", title: "x", text: "", area: null, created: false }] } as const;
  it.each<[string, ConnectState, Now, string[]]>([
    ["nothing", room(on("working"), [t1("accepted")]), {}, []],
    ["a paused team", room({ ...on("working"), state: "paused", why: "person" }, [t1("accepted")]), {}, []],
    ["changed checks", room(on("asksChecks"), [t1("completed")]), {}, ["a"]],
    ["checks to allow", room(on("done", { checks: "notAllowed" }), [t1("completed")]), {}, ["lead"]],
    ...(["trust", "signIn", "permission", "question", "text", "sentence", "noAnswer", "unclear", "trial", "disk"] as const).map((why): [string, ConnectState, Now, string[]] => [`held: ${why}`, room(held(why), [t1("accepted")]), {}, ["a"]]),
    ["held: busy", room(held("busy"), [t1("accepted")]), {}, []],
    ["held: its copy is made", room(held("settingUp"), [t1("accepted")]), {}, []],
    ...["lead", "a", "r"].flatMap((id): [string, ConnectState, Now, string[]][] => [
      [`${id} stands still`, room(on("working"), [t1("accepted")]), { held: [{ to: id, why: "still" }] }, [id]],
      [`${id} has a draft`, room(on("working"), [t1("accepted")]), { held: [{ to: id, why: "draft" }] }, [id]],
      [`${id} is only busy`, room(on("working"), [t1("accepted")]), { held: [{ to: id, why: "busy" }] }, []],
      [`${id} is hidden`, room({ ...on("working"), slots: [lead, slot("a"), reviewer].map((s) => (s.slot === id ? { ...s, hidden: true } : s)) }, [t1("accepted")]), {}, [id]],
    ]),
    ["a place that never opened", room({ ...on("working"), slots: [lead, slot("a"), slot("x", { state: "gone", why: "failed", chat: null, pty: null })] }, [t1("accepted")]), {}, ["lead"]],
    ["a place that stands still", room({ ...on("working"), slots: [lead, slot("a"), slot("x", { state: "opening", chat: null })], still: [{ slot: "x", what: "start" }] }, [t1("accepted")]), {}, ["lead"]],
    ...(["noAnswer", "lost", "blocked", "declined", "findings", "checksFailed", "checksNotRun", "notReviewed", "chatEnded", "chatPaused", "noChange"] as const)
      .map((what): [string, ConnectState, Now, string[]] => [`look: ${what}`, room(looks(what), [t1("completed")]), {}, ["a"]]),
    ["a decision", room(run(), [task("q", "manual", { kind: "ask", from: "a", to: ["r"] })]), {}, ["a"]],
    ["a proposal", { ...room(run()), proposals: [{ ...card, from: "lead", cards: [...card.cards] }] }, {}, ["lead"]],
    ["by hand: a report to read", room(null, [t1("completed")]), {}, ["a"]],
    ["by hand: a task nobody hears", room(null, [t1("sent")]), {}, ["a"]],
    ["by hand: at work", room(null, [t1("accepted")]), { asks: [{ id: "a", chat: "working" }] }, []],
    ["by hand: a proposal", { ...room(null), proposals: [{ ...card, cards: [...card.cards] }] }, {}, ["a"]],
  ])("must have a row: %s", (_name, state, now, chats) => {
    const { calls, map, waiting } = seen(state, now);
    expect(calls.map((c) => c.chat).sort()).toEqual([...chats].sort());
    expect(Object.keys(map).filter((id) => map[id]?.tone === "you").sort()).toEqual([...chats].sort());
    expect(waiting).toHaveLength(chats.length);
  });

  it("marks the chat that plans too, whatever the others do", () => {
    const going = on("working");
    for (const why of ["draft", "unclear", "still"] as const) expect(all(going, [t1("accepted")], { held: [{ to: "lead", why }] })).toEqual(["Waits for you [you]", "Working on it", "Waits for work to review"]);
    const opening = { ...going, slots: [lead, slot("a"), slot("x", { state: "opening", chat: null }), reviewer] };
    expect(all(opening, [t1("accepted")], { held: [{ to: "lead", why: "unclear" }] })[0]).toBe("Waits for you [you]");
    expect(all({ ...going, slots: [{ ...lead, hidden: true }, slot("a"), reviewer] }, [t1("accepted")])[0]).toBe("Waits for you [you]");
  });
  it("says who, why and one press when a review waits for a chat Plyloft can't place", () => {
    for (const why of ["changed", "unverified"] as const) {
      const state = room(on("reviewing", { now: "rev" }), [rev(), t1("completed")]);
      const now: Now = { held: [{ to: "r", why }] };
      const { map, waiting, p } = seen(state, { held: now.held!.map((h) => ({ ...h, words: HELD[why] })) });
      expect([map.r, map.lead!.tone]).toEqual([{ words: "Waits for you", tone: "you" }, ""]);
      expect(waiting).toHaveLength(1);
      expect(waiting[0]).toMatchObject({ who: "Look", button: "Open chat", what: `Something waits for it. ${HELD[why]}` });
      const onFocus = vi.fn();
      renderUi(<RunPage {...p} run={state.run!} onFocus={onFocus} onEnd={() => {}} onOpenCopies={() => {}} />, { fixtures: { copy_list: [], connect_run_tools: null } });
      const row = within(screen.getByRole("region", { name: "Waits for you" }));
      expect(row.getByText(/^Something waits for it\./)).toBeTruthy();
      row.getByRole("button", { name: "Open chat: Look" }).click();
      expect(onFocus).toHaveBeenCalledWith(["r"]);
      const [inbox] = connectRows("w", state.items, new Map([["r", { tileId: "r", label: "Look", provider: "Codex" }]]), 5, new Set(), [], [], NOT_LISTENING, state.run, waiting);
      expect(JSON.stringify(inbox)).toMatch(/Look/);
      expect(JSON.stringify(inbox)).toContain(HELD[why].split(/[.]/)[0]);
      document.body.innerHTML = "";
    }
  });
  it("isn't green when nothing was checked or reviewed", () => {
    const r = run({ ready: true, checks: false, slots: [lead, slot("a")], after: [after({ checks: null, review: null })] });
    expect([seen(room(r, [t1("completed")])).map.lead, runLine(r).tone]).toEqual([{ words: "Ready for you", tone: "" }, "off"]);
    expect(runLine({ ...r, after: [after({ review: null })] }).tone).toBe("ok");
  });
  it("calls nothing late that waits its turn in a team", () => {
    const old = t1("sent"), at = 60 * 60_000;
    expect([inTeam(run(), old), inTeam(null, old), inTeam(run(), { ...old, status: "manual" })]).toEqual([true, false, false]);
    expect(summarizeWaits(exchangeWaits(old, true), at)!.long).toBe(false);
    expect(summarizeWaits(exchangeWaits(old), at)!.long).toBe(true);
  });
  it("keeps Woken for a team that wakes a second time", () => {
    const woken = t1("sent", { woken: true });
    expect(ownWakes(room(null, [woken])).items[0].woken).toBe(false);
    expect(ownWakes(room(run(), [woken])).items[0].woken).toBe(true);
    expect(ownWakes(room(run(), [{ ...woken, from: "other" }])).items[0].woken).toBe(false);
  });
});

describe("a chat that was woken and hasn't taken its task", () => {
  const words = "Woken, not started yet";
  it("says so on the map, calmly", () => {
    expect(all(run(), [task("t1", "sent", { woken: true })])[1]).toBe(words);
    expect(all(run(), [task("rev", "sent", { to: ["r"], woken: true, origin: "plyloft" as Item["origin"] })])[2]).toBe(words);
    // Once it took it, or gave up, that is over.
    expect(all(run({ after: [after({ stage: "working" })] }), [task("t1", "accepted", { woken: true })])[1]).toBe("Working on it");
    expect(all(run({ look: [{ what: "noAnswer", task: "t1", slot: "a" }], after: [after()] }), [task("t1", "blocked", { woken: true })])[1]).toBe("No answer [you]");
  });
  it("says so of a review and of a fix too, on the page, in the panel and on the map", () => {
    const plyloft = "plyloft" as Item["origin"];
    const review = (extra: Partial<Item>) => [task("rev", "sent", { to: ["r"], origin: plyloft, ...extra }), task("t1", "completed")];
    const fix = (extra: Partial<Item>) => [task("fix", "sent", { origin: plyloft, ...extra }), task("t1", "completed")];
    const reviewing = after({ stage: "reviewing", now: "rev" }), fixing = after({ stage: "fixing", now: "fix", round: 1 });
    const page = (a: RunAfter, items: Item[]) => {
      const r = run({ after: [a] });
      const shown = renderUi(<RunPage ws="w" run={r} now={5} state={room(r, items)} nodes={[]} act={async () => true} onEnd={() => {}} onOpenCopies={() => {}} onFocus={() => {}} onOpen={() => {}} />,
        { fixtures: { copy_list: [], connect_run_tools: null } });
      const said = document.querySelector(".ux-connect-page-state")!.textContent;
      shown.unmount();
      return said;
    };
    const panel = (a: RunAfter, items: Item[]) => {
      const shown = renderUi(<NextStep state={room(run({ after: [a] }), items)} item={items[1]} review={() => null} />);
      const said = document.querySelector(".ux-connect-panel-hint")!.textContent;
      shown.unmount();
      return said;
    };
    for (const [a, items, say] of [[reviewing, review, "Reviewer woken, not started yet"], [fixing, fix, words]] as const) {
      expect([all(run({ after: [a] }), items({ woken: true }))[1], page(a, items({ woken: true })), panel(a, items({ woken: true }))])
        .toEqual([say, say, `Plyloft, for your team · ${say}`]);
      // It took it.
      const goes = a === reviewing ? "Being reviewed" : "Being fixed";
      expect(all(run({ after: [a] }), items({ woken: true, status: "accepted" }))[1]).toBe(goes);
      expect(page(a, items({ woken: true, status: "accepted" }))).toBe(goes);
      expect(panel(a, items({ woken: true, status: "accepted" }))).toContain(goes);
    }
    expect(all(run({ after: [reviewing] }), review({ woken: true }))[2]).toBe(words);
  });
  it("isn't called queued on its link, its terminal or in Messages", () => {
    const woken = task("t1", "sent", { woken: true });
    expect(summarizeWaits(exchangeWaits(woken), 5)).toMatchObject({ label: words, shortLabel: "unstarted task", detail: "1 unstarted task" });
    expect(nextStep(woken, (id) => id)).toBe("a was woken, not started yet");
    expect(summarizeWaits(exchangeWaits(task("t1", "sent")), 5)!.label).toBe("Task queued");
    const status = (item: Item) => {
      const r = room(null, [item]);
      const shown = renderUi(<ConnectPanel state={r} nodes={[]} selected={null} selectedEdge={null} draft={null} now={5} busy={false} messageSelection={1} act={async () => true}
        onFocus={() => {}} onSelect={() => {}} onEdge={() => {}} onDraft={() => {}} />);
      const said = document.querySelector(".ux-connect-item-status")?.textContent;
      shown.unmount();
      return said;
    };
    expect([status(woken), status(task("t1", "sent"))]).toEqual([words, "Queued for receipt"]);
  });
  it("says so on the team's page, without a row for the person", () => {
    const r = run();
    renderUi(<RunPage ws="w" run={r} now={5} state={room(r, [task("t1", "sent", { woken: true })])} nodes={[]} act={async () => true} onEnd={() => {}} onOpenCopies={() => {}} onFocus={() => {}} onOpen={() => {}} />,
      { fixtures: { copy_list: [], connect_run_tools: null } });
    expect(within(screen.getByRole("region", { name: "Tasks" })).getByRole("button").textContent).toContain(words);
    expect(screen.queryByRole("region", { name: "Waits for you" })).toBeNull();
  });
});

describe("the mark of a chat on the map", () => {
  const show = (extra: Partial<GraphNode>) => {
    const node: GraphNode = { id: "a", name: "Search", provider: "Claude", account: "", status: "At its prompt", detail: "", paused: false, ready: true, ...extra };
    const r = renderUi(<ConnectGraph nodes={[node]} edges={[]} selected={null} selectedEdge={null} onSelect={vi.fn()} onEdge={vi.fn()} onLink={vi.fn()} onFocus={vi.fn()} />);
    const at = document.querySelector<HTMLElement>(".ux-connect-graph-node-status")!;
    const seen = [at.dataset.tone, at.querySelector("span")!.textContent];
    r.unmount();
    return seen;
  };
  const activity = (item: Item) => ({ activity: summarizeWaits(exchangeWaits(item), 5), direction: "In" });
  it("isn't green for being linked, nor the person's for something on its way", () => {
    expect(show({})).toEqual(["", "At its prompt"]);
    expect(show(activity(task("t1", "sent")))[0]).toBe("");
    expect(show(activity(task("q", "manual", { kind: "ask" })))[0]).toBe("attention");
    expect(show({ attention: "Asks for a permission" })[0]).toBe("attention");
  });
  it("says what a chat of a team does in place of the queue", () => {
    expect(show({ ...activity(task("t1", "sent")), team: true, status: "Up next", tone: "" })).toEqual(["", "Up next"]);
    expect(show({ team: true, status: "Checked", tone: "ok" })).toEqual(["ok", "Checked"]);
    expect(show({ team: true, status: "Waits for you", tone: "you" })).toEqual(["attention", "Waits for you"]);
  });
});

describe("what Plyloft types into a chat by itself", () => {
  // At the very start of the box `!` runs a command, `/` opens the commands and
  // `#` was a note to memory. A goal always comes after Plyloft's own words,
  // in the same paste.
  it.each(["! ls", "/clear", "# note", "  !rm x", "Look\n! ls"])("sends the goal %j as words, after its own", (goal) => {
    const text = runMessage("lead", goal);
    for (const typed of [pasteText(text), new TextDecoder().decode(pasteBodyBytes(text))]) {
      expect(typed.startsWith(`${PASTE_START}You are the orchestrator`)).toBe(true);
      expect(typed.replace(/\r$/, "").endsWith(`\n\n${goal.trim()}${PASTE_END}`)).toBe(true);
      expect(typed.replace(/\r$/, "")).not.toContain("\r");
      expect(typed.split(PASTE_END)).toHaveLength(2);
    }
    for (const part of ["worker", "reviewer"] as const) expect(runMessage(part, goal)).not.toContain(goal.trim());
  });
  it("starts every message with a letter", () => {
    const fixed = [...(["lead", "worker", "reviewer"] as const).flatMap((p) => [runMessage(p, "! ls"), resumeMessage(p)]), WAKE_SENTENCE, orchestratorInstructions, taskInstructions];
    for (const text of fixed) expect(text).toMatch(/^[A-Z]/);
  });
});
