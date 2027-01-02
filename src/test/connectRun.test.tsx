import { afterEach, describe, expect, it, vi } from "vitest";
import type { GraphNode } from "../components/connect/Graph";
import { ConnectPanel } from "../components/connect/Panel";
import { useTiles } from "../store/tileStore";
import { RunPage } from "../components/connect/RunPage";
import { forgetRunDrafts, RunHere, RunSheet } from "../components/connect/RunSheet";
import { EndTeamSheet, RunAfterRestart, RunStatus } from "../components/connect/RunStatus";
import { checkedWords } from "../components/connect/RunCopies";
import { agreeParts, agreeWords, moreFor, openTasks, reachWords, runLine, runNeeds, runNews, runNewsShort, runState, sizeOf, SIZES, taskWords, wakesReach, withSize } from "../lib/connectRunView";
import type { ConnectState, Item, KeptTask, Peer, RunAfter, RunLook, RunSlot, RunStill, RunWhy, SlotWhy, TeamRun } from "../lib/connectIpc";
import { afterWords, RUN_PAUSED, SLOT_WAITS } from "../lib/teamRunWords";
import { clock } from "../lib/connectListening";
import { connectRows } from "../store/connectAttention";
import { useChecksConsent } from "../store/checksConsentStore";
import { useCopies } from "../store/copiesStore";
import { resetModelCatalogForTests, useModelCatalogStore } from "../store/modelCatalogStore";
import { FALLBACK_CATALOG, type ModelCatalog } from "../lib/modelCatalog";
import { useUi } from "../store/uiStore";
import type { CopyView } from "../lib/copies";
import { act, renderHook } from "@testing-library/react";
import type { HeldWhy } from "../lib/connectWaking";
import { NO_PLAN, STILL, STILL_WORDS, useStill } from "../lib/connectStill";
import type { WakeHeld } from "../components/connect/Waking";
import { renderUi, screen, waitFor, within } from "./render";

const slot = (id: string, extra: Partial<RunSlot> = {}): RunSlot => ({
  slot: id, provider: "Claude", part: "worker", role: null, byLead: false, copyId: null, place: "copies",
  state: "on", why: null, pty: `pty-${id}`, chat: id, ...extra,
});
const claude = { provider: "Claude" as const }, codex = { provider: "Codex" as const };
const NONE: WakeHeld[] = [];
const slots = () => [slot("lead", { part: "lead", place: "project" }), slot("a"), slot("b"), slot("r", { part: "reviewer", provider: "Codex" })];
const after = (extra: Partial<RunAfter> = {}): RunAfter => ({
  task: "t1", slot: "a", round: 0, stage: "done", now: null, base: "b", commit: "c", checks: "passed", notRun: [],
  checksOk: null, review: "approve", resumed: false, told: true, ...extra,
});
const UNTIL = new Date(2026, 11, 29, 18, 40).getTime();
const run = (extra: Partial<TeamRun> = {}): TeamRun => ({
  id: "run-1", state: "on", why: null, goal: "Add a search box", startedAt: 1, until: UNTIL,
  limits: { extra: 2, wakes: 20, hours: 4, rounds: 2 }, used: { extra: 0, wakes: 6, ms: 40 * 60_000 },
  place: "copies", checks: true, trials: {}, slots: slots(), todo: [], after: [], ready: false, look: [], finishing: [], spent: false, ...extra,
});
const paused = (why: RunWhy, extra: Partial<TeamRun> = {}) => run({ state: "paused", why, until: null, ...extra });
const held = (why: SlotWhy, extra: Partial<RunSlot> = {}) => run({ slots: [slot("lead", { part: "lead" }), slot("a", { state: "held", why, chat: null, ...extra })] });
const OK = { Claude: { version: "2.1.358", state: "ok" }, Codex: { version: "0.180.0", state: "ok" } };
const checks = (extra = {}) => ({ needsOk: false, firstTime: true, approved: [], current: [{ claude: false, text: "scripts/check.sh" }], hash: "h1", who: null, changedAt: null, ...extra });
const consentView = (extra = {}) => ({ checks: checks(extra), install: { needsOk: false, approved: null, current: null, who: null, changedAt: null, waiting: null } });
const copy = (extra: Partial<CopyView> = {}): CopyView => ({
  id: "c1", name: "Search box", branch: "plyloft/copy-search", path: "/c/1", baseBranch: "main", baseCommit: "x", createdAt: 1, state: "active",
  changed: { count: 2, files: ["src/a.ts", "src/b.ts"] }, terminals: 1, present: true, restorable: false, saved: 1, unsaved: 0, ...extra,
});

afterEach(() => {
  forgetRunDrafts();
  resetModelCatalogForTests();
  useUi.setState({ settingsOverlayOpen: false });
  useChecksConsent.setState({ byWorkspace: {} });
  useCopies.setState({ byWorkspace: {} });
});

describe("the state of a team in one line", () => {
  const words = (r: TeamRun) => { const l = runLine(r); return `${l.head} | ${l.detail}`; };
  it("says how far opening is, and a copy being set up is still opening", () => {
    const four = slots();
    four[1] = slot("a", { state: "held", why: "settingUp", chat: null });
    four[2] = slot("b", { state: "toOpen", chat: null, pty: null });
    expect(words(run({ slots: four }))).toBe(`Opening the chats: 2 of 4 | Stops by itself at ${clock(UNTIL)}.`);
  });
  it("doesn't call it opening when a chat still open only gets its message again", () => {
    expect(runLine(run({ slots: [slot("lead", { part: "lead", state: "toMessage" }), slot("a")] })).head).toBe("Planning the work");
    expect(runLine(run({ after: [after(), after({ task: "t2", stage: "working" })] })).head).toBe("Working: 1 of 2 tasks done");
    expect(runLine(run({ used: { extra: 0, wakes: 18, ms: 0 } })).detail).toContain("2 turns left.");
  });
  it("keeps ready apart from finished with things to look at, and vouches for neither", () => {
    expect(words(run({ ready: true }))).toContain("Ready for you | Plyloft can’t tell whether the work is right");
    const look = [{ what: "blocked", task: "t1", slot: "a" }, { what: "checksNotRun", task: "t2", slot: "a" }] as TeamRun["look"];
    expect(runLine(run({ ready: true, look }))).toMatchObject({ head: "Finished, with 2 things to look at", tone: "look" });
    expect(runLine(run({ ready: true, look: look.slice(1) })).head).toBe("Finished, with 1 thing to look at");
  });
  it("says once at the end that the checks were left out, and only where that was chosen", () => {
    const two = [after({ checks: "notRun" }), after({ task: "t2", checks: "notRun" })];
    const ready = { ready: true, checks: false, after: two };
    expect(words(run(ready))).toBe("Ready for you | Plyloft can’t tell whether the work is right, so have a look. Checks not run, as you chose.");
    expect(words(run({ ...ready, look: [{ what: "notReviewed", task: "t1", slot: "a" }] }))).toBe("Finished, with 1 thing to look at | Checks not run, as you chose.");
    expect(runLine(run(ready)).tone).toBe("ok");
    for (const other of [run({ ...ready, checks: true }), run({ ...ready, place: "project" }), run({ ...ready, after: [after({ checks: "noneSet" })] })])
      expect(runLine(other).detail).not.toContain("as you chose");
  });
  it.each(Object.keys(RUN_PAUSED) as RunWhy[])("says why it is paused and what is left: %s", (why) => {
    expect(words(paused(why))).toBe(`${RUN_PAUSED[why]} | 14 turns and 3 hours 20 minutes left.`);
  });
  it("says that chats finish their turn after Stop, and that it still costs", () => {
    expect(runLine(paused("person", { finishing: ["a", "b"] })).detail).toContain("2 chats are finishing their turn, which still uses your plan");
    expect(runLine(paused("person", { finishing: ["a"] })).detail).toContain("1 chat is finishing its turn");
  });
  it("offers more only up to the most one team can have", () => {
    const used = { extra: 0, wakes: 20, ms: 0 };
    expect(words(paused("used", { spent: true, used }))).toContain("Nothing is left to use. Add 10 turns and 2 hours?");
    const top = { extra: 2, wakes: 40, hours: 4, rounds: 2 };
    expect(moreFor(paused("used", { spent: true, limits: top, used: { ...used, wakes: 40 } }))).toBeNull();
    expect(moreFor(paused("time", { spent: true, limits: { ...top, wakes: 40, hours: 11 }, used: { extra: 0, wakes: 1, ms: 11 * 3_600_000 } }))).toEqual({ wakes: 0, hours: 1 });
  });
  it("counts the wakes as they are spent", () => {
    const c = { workers: [claude, claude], reviewer: codex, limits: { extra: 2, wakes: 20, hours: 4, rounds: 2 } };
    expect(wakesReach(c)).toEqual({ opens: 4, left: 16, least: 2, most: 6, from: 2, to: 8 });
    expect(wakesReach({ ...c, reviewer: null })).toMatchObject({ opens: 3, least: 1, most: 3 });
  });
});

describe("the line's buttons", () => {
  const show = (r: TeamRun, tools: unknown = OK) => {
    const p = { act: vi.fn(async (_: unknown) => true), onOpenChats: vi.fn(), onEnd: vi.fn() };
    return { p, ...renderUi(<RunStatus run={r} {...p} />, { fixtures: { connect_run_tools: tools } }) };
  };
  const names = () => screen.getAllByRole("button").map((b) => b.textContent);
  it("has Stop while it works, by keyboard too", async () => {
    const { p, user } = show(run());
    expect(names()).toEqual(["Stop"]);
    await user.tab();
    await user.keyboard("{Enter}");
    expect(p.act).toHaveBeenCalledWith({ op: "pauseRun" });
  });
  it("leads to the orchestrator once it is over", async () => {
    const { p, user } = show(run({ ready: true }));
    expect(names()).toEqual(["End team…", "Open chat"]);
    await user.click(screen.getByRole("button", { name: "Open chat" }));
    expect(p.onOpenChats).toHaveBeenCalledWith(["lead"]);
  });
  it("resumes with what is left, or with more on the same press", async () => {
    const one = show(paused("person", { finishing: ["a"] }));
    expect(names()).toEqual(["Open chat", "End team…", "Resume team"]);
    await one.user.click(screen.getByRole("button", { name: "Resume team" }));
    expect(one.p.act).toHaveBeenCalledWith({ op: "resumeRun" });
    one.unmount();
    const two = show(paused("used", { spent: true, used: { extra: 0, wakes: 20, ms: 0 } }));
    await two.user.click(screen.getByRole("button", { name: "Add and resume" }));
    expect(two.p.act).toHaveBeenCalledWith({ op: "resumeRun", more: { wakes: 10, hours: 2 } });
  });
  it("can only end when nothing more can be added", () => {
    show(paused("used", { spent: true, limits: { extra: 0, wakes: 40, hours: 12, rounds: 1 }, used: { extra: 0, wakes: 40, ms: 0 } }));
    expect(names()).toEqual(["End team…"]);
    expect(screen.getByText(/all that one team can have/)).toBeTruthy();
  });
  it("asks for a version that changed meanwhile before it resumes", async () => {
    const { p, user } = show(paused("quit"), { ...OK, Claude: { version: "2.1.360", state: "trial" } });
    const tick = await screen.findByRole("checkbox", { name: "Use Claude Code 2.1.360 in this team" });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Resume team" }).disabled).toBe(true);
    await user.click(tick);
    await user.click(screen.getByRole("checkbox", { name: "Also newer versions of Claude Code during this team" }));
    await user.click(screen.getByRole("button", { name: "Resume team" }));
    expect(p.act).toHaveBeenCalledWith({ op: "resumeRun", trials: { Claude: { version: "2.1.360", newer: true } } });
  });
  it("says before Resume that a chat's model isn't there any more, and takes another of the same AI", async () => {
    const at = paused("quit");
    const slots = at.slots.map((s) => (s.part === "lead" ? { ...s, chat: null, pty: null, model: "claude-gone-5", effort: "high" } : s));
    const act = vi.fn(async (_: unknown) => true);
    const models = { ...FALLBACK_CATALOG, claude: { ...FALLBACK_CATALOG.claude, models: [{ id: "claude-opus-5-6", label: "Opus 5.6" }] }, codex: { ...FALLBACK_CATALOG.codex, models: [{ id: "gpt-6-sol", label: "GPT-6-Sol" }] } };
    const { user } = renderUi(<RunStatus run={{ ...at, slots }} act={act} onOpenChats={vi.fn()} onEnd={vi.fn()} />, { fixtures: { connect_run_tools: OK, model_catalog_get: models } });
    expect(await screen.findByText("claude-gone-5 isn’t available now. Choose another model for the chat that plans the work.")).toBeTruthy();
    const resume = screen.getByRole<HTMLButtonElement>("button", { name: "Resume team" });
    expect(resume.disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: /^The chat that plans the work: / }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "GPT-6-Sol" }).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Opus 5.6" }));
    await user.keyboard("{Escape}");
    await user.click(resume);
    const lead = slots.find((s) => s.part === "lead")!.slot;
    expect(act).toHaveBeenCalledWith({ op: "resumeRun", chosen: { [lead]: { provider: "Claude", model: "claude-opus-5-6" } } });
  });
  const GONE = { ...FALLBACK_CATALOG, claude: { ...FALLBACK_CATALOG.claude, models: [{ id: "claude-opus-5-6", label: "Opus 5.6" }] } };
  const closedOne = (part: RunSlot["part"], extra: Partial<RunSlot>) => {
    const at = paused("quit");
    let done = false;
    const slots = at.slots.map((s) => (s.part !== part || done ? { ...s, chat: null, pty: null } : (done = true, { ...s, chat: null, pty: null, closed: true, model: "claude-gone-5", ...extra })));
    return { ...at, slots };
  };
  it("asks for the chat that plans also when the person closed it: Resume opens it again", async () => {
    renderUi(<RunStatus run={closedOne("lead", { why: "closed" })} act={vi.fn(async () => true)} onOpenChats={vi.fn()} onEnd={vi.fn()} />, { fixtures: { connect_run_tools: OK, model_catalog_get: GONE } });
    expect(await screen.findByText(/^claude-gone-5 isn’t available now\./)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Resume team" }).disabled).toBe(true);
  });
  it("asks nothing after a restart for a chat that stays closed", async () => {
    renderUi(<RunStatus run={closedOne("worker", { why: null })} act={vi.fn(async () => true)} onOpenChats={vi.fn()} onEnd={vi.fn()} />, { fixtures: { connect_run_tools: OK, model_catalog_get: GONE } });
    await waitFor(() => expect(useModelCatalogStore.getState().catalog.claude.models).toHaveLength(1));
    expect(screen.queryByText(/isn’t available now/)).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Resume team" }).disabled).toBe(false);
  });
  it("counts the chats that Resume opens again", () => {
    const count = (r: TeamRun) => {
      const page = renderUi(<RunAfterRestart run={r} tasks={0} act={vi.fn(async () => true)} onLater={vi.fn()} />, { fixtures: { connect_run_tools: OK } });
      const words = screen.getByText(/^.*Resume opens its/).textContent;
      page.unmount();
      return /opens its (\d+) chats/.exec(words ?? "")?.[1];
    };
    expect(count(closedOne("worker", { why: null, model: null }))).toBe("3");
    expect(count(closedOne("lead", { why: "closed", model: null }))).toBe("4");
  });
  it("doesn't ask again for what the team already allows", async () => {
    show(paused("quit", { trials: { Claude: { version: "2.1.359", newer: true } } }), { ...OK, Claude: { version: "2.1.360", state: "trial" } });
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Resume team" }).disabled).toBe(false));
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});

describe("what waits for the person", () => {
  it.each((Object.keys(SLOT_WAITS) as SlotWhy[]).map((why) => [why] as const))("names a held place once, or leaves it to Plyloft: %s", (why) => {
    const rows = runNeeds(held(why));
    if (why === "settingUp" || (why as string) === "busy") return expect(rows).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(rows[0].what).toContain(SLOT_WAITS[why]);
    const labels = rows[0].press.map((x) => x.label);
    if (["trust", "signIn", "permission", "question"].includes(why)) expect(labels).toEqual(["Open chat"]);
    if (["disk", "noCopy", "setupFailed", "failed"].includes(why)) expect(labels).toEqual(["Try again", "Go without it"]);
  });
  it("never names a step that wasn't run as passed or failed", () => {
    const not = { notRun: ["/ppvp"], review: null };
    expect(afterWords(after(not), run())).toBe("Checks passed, /ppvp not run");
    expect(afterWords(after({ ...not, checks: "failed" }), run())).toBe("Checks failed, /ppvp not run");
    expect(afterWords(after({ ...not, checks: "notRun" }), run())).toBe("Checks not run: /ppvp");
    const rows = runNeeds(run({ ready: true, after: [after(not)], look: [{ what: "checksNotRun", task: "t1", slot: "a" }] }));
    expect(rows.map((r) => r.what)).toEqual(["Checks passed, /ppvp not run"]);
    expect(afterWords(after({ base: "c", checks: null, review: null }), run())).toBe("No changes in its copy");
  });
  it("says of checks left out that it was the person's choice, never of others", () => {
    const none = after({ checks: "notRun" });
    expect(afterWords(none, run({ checks: false }))).toBe("Checks not run, as you chose · Review approved");
    expect(afterWords(none, run())).toBe("Checks not run · Review approved");
    expect(afterWords({ ...none, notRun: ["/ppvp"] }, run({ checks: false }))).toBe("Checks not run: /ppvp · Review approved");
    expect(afterWords({ ...none, checks: "sharedFolder" }, run({ checks: false, place: "project" }))).toBe("Not checked: the folder is shared · Review approved");
    expect(checkedWords([none], run({ checks: false }))).toBe("Checks not run, as you chose · Review approved");
  });
  it("never goes on without the orchestrator, and offers a lost chat again", () => {
    expect(runNeeds(run({ slots: [slot("lead", { part: "lead", state: "held", why: "failed", chat: null })] }))[0].press.map((x) => x.do)).toEqual(["again"]);
    const gone = (why: SlotWhy) => runNeeds(run({ slots: [slot("a", { state: "gone", why, chat: null })] }));
    expect(gone("ended")[0].press[0].label).toBe("Open again");
    expect(gone("closed")).toEqual([]);
    expect(gone("skipped")).toEqual([]);
  });
  it("says what is left at the end with its reason", () => {
    const rows = runNeeds(run({ ready: true, after: [after({ review: "changes", round: 2 }), after({ task: "t2", checks: "notRun", notRun: ["/ppvp"] })],
      look: [{ what: "findings", task: "t1", slot: "a" }, { what: "checksNotRun", task: "t2", slot: "a" }] }));
    expect(rows.map((r) => r.what)).toEqual(["The review still has findings after 2 fixes", "Checks not run: /ppvp"]);
  });
  it("is one Inbox row for each thing, with no goal and none where the terminal has its own", () => {
    const peers = new Map([["lead", { tileId: "t", label: "Lead", provider: "Claude" }]]);
    const rows = (r: TeamRun) => connectRows("w", [], peers, 5, new Set(), [], [], undefined, r).map((x) => x.connect.label);
    expect(rows(run())).toEqual([]);
    expect(rows(held("trust"))).toEqual([]);
    expect(rows(held("disk"))).toEqual(["Not enough disk space for another copy"]);
    expect(rows(run({ ready: true }))).toEqual(["Team ready for you"]);
    expect(rows(run({ ready: true, look: [{ what: "blocked", task: "t1", slot: "a" }] }))).toEqual(["Team finished, with 1 thing to look at"]);
    expect(rows(paused("person"))).toEqual([]);
    expect(rows(paused("usageLimit"))).toEqual(["Team paused: a chat reached its usage limit"]);
    expect(JSON.stringify(connectRows("w", [], peers, 5, new Set(), [], [], undefined, run({ ready: true })))).not.toContain("search box");
    expect(runNews(paused("quit"))).toBeNull();
    expect([run(), paused("person"), paused("time"), run({ ready: true }), run({ ready: true, look: [{ what: "blocked", task: "t1", slot: "a" }] })].map(runNewsShort))
      .toEqual(["", "", "Team paused", "Team ready", "Team: 1 to look at"]);
  });
});

describe("the first view of a team", () => {
  const node = (id: string, name: string): GraphNode => ({ id, name, provider: "Claude", account: "", status: "", detail: "", paused: false, ready: true, chat: "working" });
  const task = (id: string, status: Item["status"], extra: Partial<Item> = {}): Item => ({ id, from: "lead", to: ["a"], text: `Do ${id}`, revision: "", kind: "task", status, reviews: [], received: ["a"], created: 1, delegated: false, ...extra });
  const show = (r: TeamRun, items: Item[] = []) => {
    const state: ConnectState = { enabled: true, paused: false, version: 1, nodes: [], edges: [], items, run: r };
    const p = { act: vi.fn(async () => true), runAct: vi.fn(async () => null), onEnd: vi.fn(), onSlot: vi.fn(), onOpenCopies: vi.fn(), onFocus: vi.fn(), onOpen: vi.fn() };
    return { p, ...renderUi(<RunPage ws="w" run={r} now={5} state={state} nodes={[node("lead", "Lead"), node("a", "Search")]} {...p} />, { fixtures: { copy_list: [copy()], connect_run_tools: OK } }) };
  };
  it("is the tasks, who does each and where it is, and Stop", async () => {
    const { p, user } = show(run({ after: [after({ stage: "reviewing", now: "review" })] }), [task("t1", "completed"), task("review", "accepted"), task("t2", "sent")]);
    const rows = within(screen.getByRole("region", { name: "Tasks" })).getAllByRole("button");
    // The review of a task is its state, not a task of its own.
    expect(rows.map((b) => b.textContent)).toEqual(["Do t1SearchBeing reviewed", "Do t2SearchUp next"]);
    await user.click(rows[0]);
    expect(p.onFocus).toHaveBeenCalledWith(["a"]);
    expect(screen.queryByRole("region", { name: "Waits for you" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(p.act).toHaveBeenCalledWith({ op: "pauseRun" });
  });
  it("says quietly on the task, and once at the end, that the checks were left out", () => {
    const none = after({ checks: "notRun" });
    show(run({ ready: true, checks: false, after: [none] }), [task("t1", "completed")]);
    const row = screen.getByRole("button", { name: /Do t1/ });
    expect(row.querySelector("small")?.textContent).toContain("Checks not run, as you chose");
    expect(row.querySelector("[data-tone]")?.getAttribute("data-tone")).toBe("ok");
    expect(screen.getByText(/have a look\. Checks not run, as you chose\.$/)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Ready for you");
    expect(screen.queryByRole("region", { name: "Waits for you" })).toBeNull();
  });
  it("doesn't say it plans while the chat that plans waits for the person, and calls one question by one name", () => {
    const r = run({ slots: [slot("lead", { part: "lead" }), slot("a", { state: "held", why: "trust" })] });
    const peer = (id: string): Peer => ({ id, pty: `pty-${id}`, provider: "Claude", ready: true, capable: true, paused: false, orchestrator: id === "lead" } as Peer);
    const state: ConnectState = { enabled: true, paused: false, version: 1, nodes: [peer("lead"), peer("a")], edges: [{ id: "e", from: "lead", to: "a", both: true, topic: "Team", paused: false, delegate: null, tasksTo: "a" } as ConnectState["edges"][number]], items: [], run: r };
    const nodes = [{ ...node("lead", "Lead"), attention: "Claude asks to trust the folder" }, node("a", "Search")];
    renderUi(<RunPage ws="w" run={r} now={5} state={state} nodes={nodes} act={async () => true} onEnd={() => {}} onOpenCopies={() => {}} onFocus={() => {}} onOpen={() => {}} />, { fixtures: { copy_list: [], connect_run_tools: OK } });
    expect(screen.getByText("Waiting for you")).toBeTruthy();
    expect(screen.queryByText("Planning the work")).toBeNull();
    expect(document.querySelector("[data-run-state]")?.getAttribute("data-run-state")).toBe("waits");
    const rows = [...screen.getByRole("region", { name: "Waits for you" }).querySelectorAll<HTMLElement>("[data-run-need]")];
    expect(rows.map((x) => [x.querySelector("b")?.textContent, x.dataset.runWhy])).toEqual([["Asks to trust the folder", "trust"], ["Asks to trust the folder", "trust"]]);
  });
  it("says the same of a planner held at its first message, and goes back to work with a task", () => {
    const lead = slot("lead", { part: "lead", state: "held", why: "trust" });
    expect(runLine(run({ slots: [lead, slot("a")] }))).toMatchObject({ head: "Waiting for you", tone: "look" });
    expect(runLine(run({ slots: [{ ...lead, why: "busy" }, slot("a")] })).head).toBe("Planning the work");
    expect(runLine(run({ slots: [lead, slot("a")], after: [after({ stage: "working" })] })).head).toBe("Working: 0 of 1 task done");
  });
  it("counts every task it lists, also one that hasn't started", () => {
    show(run({ after: [after()] }), [task("t1", "completed"), task("t2", "sent"), task("t3", "cancelled")]);
    expect(screen.getByText("Working: 1 of 2 tasks done")).toBeTruthy();
  });
  it("lists a task that waits for its chat after a restart, once, and counts it", () => {
    const r = run({ after: [after({ stage: "done" })] });
    const end = (id: string | null) => ({ id, name: null, provider: "Codex" });
    const kept = (id: string, at: string | null): KeptTask => ({ id, from: end("lead"), to: end(null), text: `Do ${id}`, state: "toResume", received: false, created: 1, at: 1, report: null, facts: null, needs: "chats", slot: at });
    const before = [kept("t2", r.slots[r.slots.length - 1].slot), kept("t3", null), kept("t4", "not-here")];
    // It was closed here with its chat, and is kept.
    const state: ConnectState = { enabled: true, paused: false, version: 1, nodes: [], edges: [], items: [task("t1", "completed"), task("t2", "cancelled")], before, run: r };
    renderUi(<RunPage ws="w" run={r} now={5} state={state} nodes={[node("lead", "Lead"), node("a", "Search")]} act={async () => true} onEnd={() => {}} onOpenCopies={() => {}} onFocus={() => {}} onOpen={() => {}} />, { fixtures: { copy_list: [], connect_run_tools: OK } });
    const rows = within(screen.getByRole("region", { name: "Tasks" })).getAllByRole("button").map((b) => b.textContent);
    expect(rows.length).toBe(2);
    expect(rows[1]).toMatch(/^Do t2.*Up next$/);
    expect(screen.getByText("Working: 1 of 2 tasks done")).toBeTruthy();
  });
  it("puts what waits for the person first, with what to press", async () => {
    const { p, user } = show(held("trust", { chat: "a" }));
    const waits = screen.getByRole("region", { name: "Waits for you" });
    expect(waits.compareDocumentPosition(screen.getByRole("region", { name: "Tasks" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(waits.querySelector("[data-run-need]")?.getAttribute("data-run-why")).toBe("trust");
    await user.click(within(waits).getByRole("button"));
    expect(p.onSlot).toHaveBeenCalledWith(expect.objectContaining({ slot: "a" }));
  });
  it("says that the person's text in a box holds the team, and nothing of a chat that works", async () => {
    const r = run({ after: [after()] });
    const state: ConnectState = { enabled: true, paused: false, version: 1, nodes: [], edges: [], items: [task("t1", "completed")], run: r };
    const onFocus = vi.fn();
    const page = (why: "draft" | "busy") => renderUi(<RunPage ws="w" run={r} now={5} state={state} nodes={[node("lead", "Lead"), node("a", "Search")]} wakeHeld={[{ lead: "lead", to: "lead", why, words: "x" }]}
      act={async () => true} onEnd={() => {}} onOpenCopies={() => {}} onFocus={onFocus} onOpen={() => {}} />, { fixtures: { copy_list: [], connect_run_tools: OK } });
    const busy = page("busy");
    expect(screen.queryByRole("region", { name: "Waits for you" })).toBeNull();
    busy.unmount();
    const { user } = page("draft");
    const row = screen.getByRole("region", { name: "Waits for you" }).querySelector<HTMLElement>("[data-run-need]")!;
    expect([row.querySelector("b")?.textContent, row.dataset.runWhy]).toEqual(["Something is typed in its box. Send it or clear it", "text"]);
    await user.click(within(row).getByRole("button"));
    expect(onFocus).toHaveBeenCalledWith(["lead"]);
  });
  it("says of a task nobody picked up why, on the chat's row and on the task", async () => {
    const r = run({ slots: [slot("lead", { part: "lead" }), slot("a")] });
    const state: ConnectState = { enabled: true, paused: false, version: 1, items: [task("t1", "sent")], run: r,
      nodes: ["lead", "a"].map((id) => ({ id, pty: `pty-${id}`, provider: "Claude", ready: true, capable: true, paused: false, orchestrator: id === "lead" }) as Peer),
      edges: [{ id: "e", from: "lead", to: "a", both: true, topic: "Team", paused: false, delegate: null, tasksTo: "a" } as ConnectState["edges"][number]] };
    const onFocus = vi.fn();
    const page = (why: HeldWhy, attention?: string) => renderUi(<RunPage ws="w" run={r} now={5} state={state} nodes={[{ ...node("lead", "Lead"), chat: "yourTurn" }, { ...node("a", "Search"), attention }]}
      wakeHeld={[{ lead: "lead", to: "a", item: "t1", why, words: "x" }]} act={async () => true} onEnd={() => {}} onOpenCopies={() => {}} onFocus={onFocus} onOpen={() => {}} />, { fixtures: { copy_list: [], connect_run_tools: OK } });
    const tasks = () => within(screen.getByRole("region", { name: "Tasks" })).getByRole("button").textContent;
    const soon = page(null);
    expect(screen.queryByRole("region", { name: "Waits for you" })).toBeNull();
    expect(tasks()).toBe("Do t1SearchUp next");
    expect(screen.getByText("Working: 0 of 1 task done")).toBeTruthy();
    soon.unmount();
    const { user, unmount } = page("unclear");
    const row = screen.getByRole("region", { name: "Waits for you" }).querySelector<HTMLElement>("[data-run-need]")!;
    expect(row.querySelector("span")?.textContent).toBe("Something waits for it. Plyloft can’t tell whether its box is free, so it writes nothing there. Open the chat: answer what it asks, or send it a short message yourselfSearch · Do t1");
    expect(tasks()).toBe("Do t1SearchWaits for you");
    expect(screen.getByText("Waiting for you: 0 of 1 task done")).toBeTruthy();
    await user.click(within(row).getByRole("button", { name: "Open chat: Search" }));
    expect(onFocus).toHaveBeenCalledWith(["a"]);
    unmount();
    // What it asks is said once.
    page("unclear", "Asks for a permission");
    expect(document.querySelectorAll("[data-run-need]")).toHaveLength(1);
  });
  it("names what the backend finds standing still, whatever the reason, and once", () => {
    const state = (status: Item["status"], what?: RunStill["what"], slot = "a"): ConnectState =>
      ({ enabled: true, paused: false, version: 1, nodes: [], edges: [], items: [task("t1", status)], run: run({ still: what ? [{ slot, what }] : [] }) });
    const said = (s: ConnectState, held: WakeHeld[] = []) => renderHook(() => useStill(held, s)).result.current.map((h) => [h.to, h.why, h.words]);
    for (const what of Object.keys(STILL_WORDS) as RunStill["what"][]) expect(said(state("accepted", what))).toEqual([["a", "still", STILL_WORDS[what]]]);
    expect(said(state("accepted"))).toEqual([]);
    expect(said({ ...state("accepted", "open"), run: run({ state: "paused", still: [{ slot: "a", what: "open" }] }) })).toEqual([]);
    // Every reason a wake can be held for: the two that say what to do stay, the others give way.
    const reasons: Record<Exclude<HeldWhy, null>, boolean> = { closed: false, unverified: true, question: false, review: false, changed: true, busy: false, unknown: false, unsent: true, draft: true, unclear: true, still: false };
    for (const [why, stays] of [...Object.entries(reasons), [null, false]] as [HeldWhy, boolean][]) {
      expect(said(state("sent", "open"), [{ lead: "lead", to: "a", why, words: "x" }])).toEqual([["a", stays ? why : "still", stays ? "x" : STILL]]);
    }
  });
  it("gives each a row with its chat to open, also a place whose chat never got its message", async () => {
    const onSlot = vi.fn();
    for (const [what, words] of Object.entries(STILL_WORDS) as [RunStill["what"], string][]) {
      const r = run({ slots: [slot("lead", { part: "lead" }), slot("a", what === "start" ? { state: "toMessage" } : {})], still: [{ slot: "a", what }] });
      const s: ConnectState = { enabled: true, paused: false, version: 1, nodes: [], edges: [], items: [], run: r };
      const held = renderHook(() => useStill(NONE, s)).result.current;
      const view = renderUi(<RunPage ws="w" run={r} now={5} state={s} nodes={[node("lead", "Lead"), node("a", "Search")]} wakeHeld={held} onSlot={onSlot}
        act={async () => true} onEnd={() => {}} onOpenCopies={() => {}} onFocus={onSlot} onOpen={() => {}} />, { fixtures: { copy_list: [], connect_run_tools: OK } });
      const waits = within(screen.getByRole("region", { name: "Waits for you" }));
      expect(waits.getAllByText(new RegExp(words.slice(0, 30)))).toHaveLength(1);
      onSlot.mockClear();
      await view.user.click(waits.getByRole("button", { name: /^Open chat/ }));
      expect(onSlot).toHaveBeenCalledTimes(1);
      view.unmount();
    }
  });
  it("shows it on the page", () => {
    const state = (status: Item["status"]): ConnectState => ({ enabled: true, paused: false, version: 1, nodes: [], edges: [], items: [task("t1", status)], run: run() });
    const s = state("accepted");
    renderUi(<RunPage ws="w" run={s.run!} now={5} state={s} nodes={[node("lead", "Lead"), node("a", "Search")]} wakeHeld={[{ lead: "lead", to: "a", why: "still", words: STILL }]}
      act={async () => true} onEnd={() => {}} onOpenCopies={() => {}} onFocus={() => {}} onOpen={() => {}} />, { fixtures: { copy_list: [], connect_run_tools: OK } });
    expect(within(screen.getByRole("region", { name: "Waits for you" })).getByText(STILL)).toBeTruthy();
  });
  it("waits for the person, and doesn't plan, while the only chats that work are held and the goal isn't given", () => {
    const lead = slot("lead", { part: "lead", state: "toMessage" });
    const says = (...slots: RunSlot[]) => [runLine(run({ slots: [lead, ...slots] })).head, runState(run({ slots: [lead, ...slots] }))];
    expect(says(slot("a", { state: "held", why: "text" }))).toEqual(["Waiting for you", "waits"]);
    expect(says(slot("a", { state: "held", why: "text" }), slot("b", { state: "gone" }), slot("r", { part: "reviewer" }))[1]).toBe("waits");
    expect(says(slot("a", { state: "held", why: "text" }), slot("b"))[1]).toBe("working");
    expect(says(slot("a", { state: "held", why: "busy" }))[1]).toBe("working");
    expect(runState(run({ slots: [slot("lead", { part: "lead" }), slot("a", { state: "held", why: "text" })] }))).toBe("working");
  });
  it("doesn't call a task nobody finished done, nor a team that only waits for the person working", () => {
    const over = [after(), after({ task: "t2" })];
    const gaveUp: RunLook[] = [{ what: "noAnswer", task: "t1", slot: "a" }, { what: "noAnswer", task: "t2", slot: "a" }];
    const stuck = [slot("lead", { part: "lead" }), slot("a"), slot("b", { state: "held", why: "unclear" })];
    const says = (r: TeamRun, asks?: { id: string; chat?: string }[]) => [runLine(r, { asks }).head, runLine(r, { asks }).tone, runState(r, { asks })];
    expect(says(run({ slots: stuck, after: over, look: gaveUp }))).toEqual(["Waiting for you: 0 of 2 tasks done", "look", "waits"]);
    expect(says(run({ slots: stuck, after: over, look: gaveUp.slice(1) }))[0]).toBe("Waiting for you: 1 of 2 tasks done");
    // The chat that plans may still give more, and a task may still be going on.
    expect(says(run({ slots: stuck, after: over, look: gaveUp }), [{ id: "lead", chat: "working" }])).toEqual(["Working: 0 of 2 tasks done", "work", "working"]);
    expect(says(run({ slots: stuck, after: [after(), after({ task: "t2", stage: "working" })] }))).toEqual(["Working: 1 of 2 tasks done", "work", "working"]);
    // A place that goes on by itself, or none: not the person's.
    expect(says(run({ slots: [stuck[0], slot("b", { state: "held", why: "busy" })], after: over }))[2]).toBe("working");
    expect(says(run({ after: over, look: gaveUp }))).toEqual(["Working: 0 of 2 tasks done", "work", "working"]);
  });
  it("doesn't call it planning when the chat that plans ended its turn and gave no task", () => {
    const state = (): ConnectState => ({ enabled: true, paused: false, version: 1, nodes: [], edges: [], items: [], run: run() });
    const s = state();
    renderUi(<RunPage ws="w" run={s.run!} now={5} state={s} nodes={[node("lead", "Lead"), node("a", "Search")]} wakeHeld={[{ lead: "lead", to: "lead", why: "still", words: NO_PLAN }]}
      act={async () => true} onEnd={() => {}} onOpenCopies={() => {}} onFocus={() => {}} onOpen={() => {}} />, { fixtures: { copy_list: [], connect_run_tools: OK } });
    expect(within(screen.getByRole("region", { name: "Waits for you" })).getByText(NO_PLAN)).toBeTruthy();
    expect(screen.getByText("Waiting for you")).toBeTruthy();
    expect(screen.queryByText("Planning the work")).toBeNull();
  });
  it("says for which task a chat waits, also a reviewer’s", () => {
    show(run({ slots: [slot("lead", { part: "lead" }), slot("a"), slot("r", { part: "reviewer", state: "held", why: "permission" })], after: [after({ stage: "reviewing", now: "review" })] }),
      [task("t1", "completed"), task("review", "accepted", { to: ["r"] })]);
    expect(document.querySelector('[data-run-need="place-r"]')?.textContent).toContain("Do t1");
    expect(within(screen.getByRole("region", { name: "Tasks" })).getByRole("button").textContent).toBe("Do t1SearchWaits for you");
  });
  it("never says that a silent chat reported, and calls a chat as its tile is called", () => {
    useTiles.setState({ byWorkspace: {} });
    const tile = useTiles.getState().addClaudeTile("w", "/p", { pty: "pty-new" });
    show(run({ slots: [slot("lead", { part: "lead" }), slot("a"), slot("n", { chat: null, pty: "pty-new", state: "held", why: "trial" })],
      after: [after({ checks: null, review: null })], look: [{ what: "noAnswer", task: "t1", slot: "a" }] }), [task("t1", "blocked")]);
    expect(within(screen.getByRole("region", { name: "Tasks" })).getByRole("button").textContent).toBe("Do t1SearchNo answer");
    expect(document.querySelector('[data-run-need="place-n"] small')?.textContent).toBe(tile.label);
    useTiles.setState({ byWorkspace: {} });
  });
  it("says at the end what was done, where it is, and one next step", async () => {
    const r = run({ ready: true, slots: [slot("lead", { part: "lead" }), slot("a", { copyId: "c1" })], after: [after()] });
    const { p, user } = show(r, [task("t1", "completed")]);
    expect(await screen.findByText("The work is in a copy of the project. Nothing is merged yet.")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Tasks" })).getByRole("button").textContent).toBe("Do t1Search · 2 files changedChecked and reviewed");
    await user.click(screen.getByRole("button", { name: "Read the summary" }));
    expect(p.onSlot).toHaveBeenCalledWith(expect.objectContaining({ part: "lead" }));
    await user.click(screen.getByRole("button", { name: "See the copies" }));
    expect(p.onOpenCopies).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });
});

describe("the Team tab of a run", () => {
  const peer = (id: string, extra: Partial<Peer> = {}): Peer => ({ id, pty: `pty-${id}`, provider: "Claude", account: null, cwd: "/p", ready: true, capable: true, paused: false, ...extra });
  const node = (id: string, name: string): GraphNode => ({ id, name, provider: "Claude", account: "", status: "", detail: "", paused: false, ready: true, chat: "working" });
  const task = (id: string, status: Item["status"]): Item => ({ id, from: "lead", to: ["a"], text: `Do ${id}`, revision: "", kind: "task", status, reviews: [], received: ["a"], created: 1, delegated: false });
  const show = async (r: TeamRun | null, items: Item[] = [], extra: Partial<ConnectState> = {}) => {
    const state: ConnectState = {
      enabled: true, paused: false, version: 1, nodes: r ? [peer("lead", { orchestrator: true }), peer("a")] : [peer("a")], items, run: r,
      edges: r ? [{ id: "e", from: "lead", to: "a", both: true, topic: "Team", paused: false, delegate: null, tasksTo: "a" }] : [], ...extra,
    };
    const p = { act: vi.fn(async () => true), runAct: vi.fn(async () => null), said: { b: "The disk is full." }, onStartTeam: vi.fn(), onSlot: vi.fn(), onOpenCopies: vi.fn(), onFocus: vi.fn() };
    const ui = renderUi(<ConnectPanel ws="w" shown state={state} nodes={[node("lead", "Lead"), node("a", "Search")]} selected={null} selectedEdge={null} draft={null}
      busy onSelect={vi.fn()} onEdge={vi.fn()} onDraft={vi.fn()} {...p} />, {
      fixtures: { connect_team_facts: { chats: {}, tasks: {} }, copy_list: [copy()], checks_consent_view: consentView({ needsOk: true }) },
    });
    await ui.user.click(screen.getByRole("button", { name: /^Team/ }));
    return { p, ...ui };
  };
  it("starts from its empty tab", async () => {
    const { p, user } = await show(null);
    await user.click(screen.getByRole("button", { name: "Start a team…" }));
    expect(p.onStartTeam).toHaveBeenCalled();
  });
  it("says beside the task what Plyloft does with it, and asks for no message by hand", async () => {
    const a = after({ stage: "fixing", round: 1 });
    await show(run({ after: [a] }), [task("t1", "accepted")]);
    expect(screen.getByText(`Plyloft · ${afterWords(a, run())}`)).toBeTruthy();
    expect(screen.queryByText("Wake stopped chats")).toBeNull();
    expect(screen.queryByText(/Start or restart the chats/)).toBeNull();
    expect(screen.getByText("Codex, reviewer")).toBeTruthy();
  });
  it("doesn't ask to read each report of the run", async () => {
    await show(run({ after: [after()] }), [task("t1", "completed")]);
    expect(screen.getByText("Nothing waits for you in this team.")).toBeTruthy();
  });
  it("asks before it runs checks a task changed, also while something else runs", async () => {
    const { p, user } = await show(run({ after: [after({ stage: "asksChecks" })] }), [task("t1", "completed")]);
    expect(screen.getByText(/This task changed the project’s checks\. Look at them first/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Don’t run: Search" }));
    expect(p.runAct).toHaveBeenCalledWith({ op: "checksOk", task: "t1", ok: false });
  });
  it("asks before it runs a command, with its name", async () => {
    const { p, user } = await show(run({ after: [after({ stage: "asksChecks", commands: ["npm run lint", "npm test"] })] }), [task("t1", "completed")]);
    expect(screen.getByText("Run “npm run lint” and “npm test” for this task? The chat may have changed what they do.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Run them: Search" }));
    expect(p.runAct).toHaveBeenCalledWith({ op: "checksOk", task: "t1", ok: true });
  });
  it("tries a place again from the right step, or goes without it", async () => {
    const { p, user } = await show(run({ slots: [slot("lead", { part: "lead" }), slot("a", { state: "held", why: "noAnswer" }), slot("b", { state: "held", why: "disk", chat: null, pty: null })] }));
    expect(screen.getByText("Not enough disk space for another copy. The disk is full.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try again: Search" }));
    expect(p.runAct).toHaveBeenLastCalledWith({ op: "slotState", slot: "a", state: "toMessage" });
    await user.click(screen.getByRole("button", { name: "Try again: Claude, worker 2" }));
    expect(p.runAct).toHaveBeenLastCalledWith({ op: "slotState", slot: "b", state: "toOpen" });
    await user.click(screen.getByRole("button", { name: "Go without it: Claude, worker 2" }));
    expect(p.runAct).toHaveBeenLastCalledWith({ op: "slotState", slot: "b", state: "gone", why: "skipped" });
  });
  it("lists each copy with its branch, files, checks and where to act", async () => {
    const { p, user } = await show(run({ slots: [slot("lead", { part: "lead" }), slot("a", { copyId: "c1" })], after: [after()] }));
    const where = within(screen.getByRole("region", { name: "Where the work is" }));
    expect(await where.findByText("Branch plyloft/copy-search")).toBeTruthy();
    expect(where.getByText("2 files changed: a.ts, b.ts")).toBeTruthy();
    expect(where.getByText("Checks passed · Review approved")).toBeTruthy();
    expect(where.getByRole("button", { name: "Open a pull request: Search box" })).toBeTruthy();
    await user.click(where.getByRole("button", { name: "Open Copies" }));
    expect(p.onOpenCopies).toHaveBeenCalled();
  });
  it("shows the worst of a copy's tasks, never the best", () => {
    expect(checkedWords([after(), after({ checks: "failed", review: "changes" })], run())).toBe("Checks failed · Review found something to fix");
    expect(checkedWords([after({ checks: null, review: null })], run())).toBe("Checks not run · Not reviewed");
    expect(checkedWords([after(), after({ stage: "checking" })], run())).toBe("A task there isn’t over yet");
    expect(checkedWords([], run())).toBe("No finished task there");
  });
});

describe("a size, in place of four numbers", () => {
  const base = { workers: [claude, claude], reviewer: codex, limits: SIZES.normal.limits };
  it("says about how many tasks and at most how long", () => {
    const words = (["small", "normal", "large"] as const).map((k) => reachWords(withSize(base, k)));
    expect(words).toEqual(["About 1 to 3 tasks. Stops after 2 hours.", "About 2 to 8 tasks. Stops after 4 hours.", "About 5 to 17 tasks. Stops after 8 hours."]);
  });
  it("keeps the AIs that were chosen, and knows when a number was changed by hand", () => {
    expect(withSize({ ...base, workers: [codex, codex] }, "large").workers).toEqual([codex, codex, codex]);
    expect(withSize({ ...base, workers: [claude, codex] }, "large").workers).toEqual([claude, codex, claude]);
    expect(sizeOf(base)).toBe("normal");
    expect(sizeOf({ limits: { ...base.limits, hours: 8 } })).toBeNull();
  });
  it("names only what is the case in the consent", () => {
    const c = { lead: claude, workers: [claude, claude], reviewer: codex, checks: true, place: "copies" as const };
    expect(agreeWords(c)).toBe("Uses your plan. Each chat commits its work in its own copy. After each task the project’s checks run on this computer, on code the chats wrote, without asking you again. If one fails, the end of what it printed goes to the chat that did the task. Anthropic receives the goal, every task and every report. OpenAI receives every task and its changes, to review. Each also receives what its chats read in the project. Claude and Codex still ask you for permissions. Claude reads the team’s messages, reports and gives tasks with Plyloft’s tools without asking, in the chats this team opens. Nothing is merged or published.");
    expect(agreeWords({ ...c, reviewer: claude, checks: false, place: "project" })).toBe("Uses your plan. Anthropic receives the goal, every task with its changes, and every report. It also receives what the chats read in the project. Claude and Codex still ask you for permissions. Claude reads the team’s messages, reports and gives tasks with Plyloft’s tools without asking, in the chats this team opens. Nothing is merged or published.");
    expect(agreeWords({ lead: codex, workers: [codex, codex], reviewer: codex, checks: false, place: "project" })).toBe("Uses your plan. OpenAI receives the goal, every task with its changes, and every report. It also receives what the chats read in the project. Claude and Codex still ask you for permissions. Nothing is merged or published.");
  });
  const A = "Anthropic receives ", O = "OpenAI receives ";
  const PLANS = "the goal, every task and every report.", REVIEWS = "every task and its changes, to review.", BOTH = "the goal, every task with its changes, and every report.", WORKS = "the tasks of its chats.", FOUND = "the tasks of its chats and what the reviewer found in them.";
  /** Who plans, who works, who reviews: C is Claude, X is Codex. */
  it.each([
    ["C", "C", "", [A + PLANS]], ["C", "C", "C", [A + BOTH]], ["C", "C", "X", [A + PLANS, O + REVIEWS]],
    ["C", "X", "", [A + PLANS, O + WORKS]], ["C", "X", "C", [A + BOTH, O + FOUND]], ["C", "X", "X", [A + PLANS, O + REVIEWS]],
    ["C", "CX", "", [A + PLANS, O + WORKS]], ["C", "CX", "C", [A + BOTH, O + FOUND]], ["C", "CX", "X", [A + PLANS, O + REVIEWS]],
    ["X", "X", "", [O + PLANS]], ["X", "X", "X", [O + BOTH]], ["X", "X", "C", [O + PLANS, A + REVIEWS]],
    ["X", "C", "", [O + PLANS, A + WORKS]], ["X", "C", "X", [O + BOTH, A + FOUND]], ["X", "C", "C", [O + PLANS, A + REVIEWS]],
    ["X", "CX", "", [O + PLANS, A + WORKS]], ["X", "CX", "X", [O + BOTH, A + FOUND]], ["X", "CX", "C", [O + PLANS, A + REVIEWS]],
  ])("says who receives what: %s plans, %s works, “%s” reviews", (lead, workers, reviewer, says) => {
    const on = (c: string) => (c === "C" ? claude : codex);
    const agreed = (checks: boolean) => agreeWords({ lead: on(lead), workers: [...workers].map(on), reviewer: reviewer ? on(reviewer) : null, checks, place: "copies" });
    const words = agreed(true);
    // What a failed check printed goes to whoever did the task, on any AI.
    expect(words).toContain("If one fails, the end of what it printed goes to the chat that did the task.");
    expect(agreed(false)).not.toMatch(/checks|printed/);
    expect(words.match(/[A-Z]\w+ receives [^.]*\./g)).toEqual(says);
    // New team's rows: a company each, with all of the same.
    for (const checks of [true, false]) {
      const { receives, says: seen } = agreeParts({ lead: on(lead), workers: [...workers].map(on), reviewer: reviewer ? on(reviewer) : null, checks, place: "copies" });
      const all = receives.map((r) => `${r.who} ${r.what}`);
      expect(receives.map((r) => r.who)).toEqual([...says.map((s) => s.split(" ")[0]), ...(says.length > 1 ? ["Both"] : [])]);
      expect(all[all.length - 1]).toContain("the team’s messages, what ");
      expect(all[all.length - 1]).toContain("chats read in the project");
      says.forEach((s, i) => {
        for (const [told, short] of [["the goal", "the goal"], ["every task", "every task"], ["changes", "changes"], ["every report", "every report"], ["tasks of its chats", "tasks of its chats"], ["reviewer found", "review found"]]) expect([told, all[i].includes(short)]).toEqual([told, s.includes(told)]);
        expect(all[i].includes("failed check")).toBe(checks && [...workers].some((w) => (w === "C" ? "Anthropic" : "OpenAI") === receives[i].who));
      });
      expect(seen.join(" ").includes("without asking you again")).toBe(checks);
    }
    expect(words).toContain(says.length === 1 ? "It also receives what the chats read in the project." : "Each also receives what its chats read in the project.");
    const sentences = words.split(". ");
    expect(new Set(sentences).size).toBe(sentences.length);
  });
  it("says what a Codex that works in a copy can write, and only then", () => {
    const words = "Each chat commits its work in its own copy. Codex can commit there without asking, so it can write to the project’s Git data and to every branch Plyloft made here, your cards’ too, but not to your own branches.";
    const c = { lead: claude, workers: [claude, codex], reviewer: null, checks: false, place: "copies" as const };
    expect(agreeWords(c)).toContain(words);
    // On New team too, and never only under Details.
    const seen = words.split(". ")[1].replace("there", "in its copy");
    expect(agreeParts(c).says).toContain(seen);
    for (const other of [{ ...c, place: "project" as const }, { ...c, lead: codex, workers: [claude], reviewer: codex }]) {
      expect(agreeWords(other)).not.toContain("without asking, so");
      expect(agreeParts(other).says.join(" ")).not.toContain("without asking, so");
    }
  });
  it("waits for you when every chat that could go on asks something", () => {
    const team = (lead: Partial<RunSlot> = {}) => [slot("lead", { part: "lead", ...lead }), slot("a"), slot("r", { part: "reviewer" })];
    const chat = (id: string, how: string, attention = "") => ({ id, chat: how, attention });
    const line = (r: TeamRun, asks: ReturnType<typeof chat>[], items: Item[] = []) => [runLine(r, { asks, items }).head, runState(r, { asks, items })];
    // The goal waits for a worker, and every Claude asks at its first call.
    const start = run({ slots: team({ state: "toMessage", chat: "lead" }) });
    const both = [chat("lead", "yourTurn"), chat("a", "asksPerson", "It asks"), chat("r", "asksPerson", "It asks")];
    expect(line(start, both)).toEqual(["Waiting for you", "waits"]);
    // One worker is free: the goal goes.
    expect(line(start, [both[0], chat("a", "yourTurn"), both[2]])).toEqual(["Planning the work", "working"]);
    const on = run({ slots: team() });
    const item = { id: "t1", from: "lead", to: ["a"], text: "Do t1", kind: "task", status: "accepted", received: ["a"] } as unknown as Item;
    expect(line(on, both, [item])).toEqual(["Waiting for you: 0 of 1 task done", "waits"]);
    // The planner is at work, or another chat has something in hand.
    expect(line(on, [chat("lead", "working"), both[1], both[2]], [item])[1]).toBe("working");
    expect(line(on, [both[0], chat("a", "yourTurn"), both[2]], [item])[1]).toBe("working");
    // Plyloft itself looks at finished work.
    expect(line(run({ slots: team(), after: [after({ stage: "checking" })] }), both)[1]).toBe("working");
    expect(line(run({ slots: team(), after: [after({ stage: "working" })] }), [both[0], chat("a", "yourTurn"), both[2]])[1]).toBe("working");
    expect(line(run({ slots: team(), after: [after({ stage: "reviewing" })] }), [both[0], chat("a", "yourTurn"), both[2]])[1]).toBe("waits");
    // Nobody asks anything.
    expect(line(on, both.map((c) => ({ ...c, attention: "" })))[1]).toBe("working");
  });
});

describe("one task in a word or two", () => {
  const words = (status: Item["status"] | undefined, a?: RunAfter, extra: Partial<TeamRun> = {}, waits = false) => taskWords(run({ checks: true, ...extra }), "t1", status, a, waits ? "Waits for you" : null);
  const team = (reviewer: boolean) => [slot("lead", { part: "lead" }), slot("a"), ...(reviewer ? [slot("r", { part: "reviewer" })] : [])];
  it("isn't called cancelled while the team keeps it for a chat that is coming back", () => {
    expect(words("cancelled", after({ stage: "working" })).words).toBe("Up next");
    expect(words("cancelled").words).toBe("Cancelled");
    expect(words("cancelled", after({ stage: "done" })).words).toBe("Cancelled");
  });
  it("is green only when all that was asked for was done and went well", () => {
    const checks: RunAfter["checks"][] = ["passed", "failed", "sharedFolder", "notAllowed", "noneSet", "noDisk", "notRun", null];
    const reviews: RunAfter["review"][] = ["approve", "changes", "notDone", null];
    const kinds: RunLook["what"][] = ["blocked", "declined", "noAnswer", "findings", "checksFailed", "checksNotRun", "notReviewed", "chatEnded", "noChange", "lost", "chatPaused"];
    for (const askChecks of [true, false]) for (const askReview of [true, false]) for (const c of checks) for (const v of reviews) {
      const asked = { checks: askChecks, slots: team(askReview) };
      const a = after({ checks: c, review: v });
      const got = words("completed", a, asked);
      const bad = c === "failed" || v === "changes" || (askChecks && c !== "passed") || (askReview && v !== "approve");
      const name = JSON.stringify([askChecks, askReview, c, v, got.words]);
      expect(got.tone, name).toBe(bad ? "look" : c === "passed" || v === "approve" ? "ok" : "off");
      // The words never claim what the colour doesn't, nor miss what is missing.
      if (got.tone === "ok") expect(got.words, name).not.toMatch(/not|No /i);
      for (const what of kinds) expect(words("completed", a, { ...asked, look: [{ what, task: "t1", slot: "a" }] }).tone, `${name} ${what}`).toBe("look");
      // Another task's trouble is not this one's.
      expect(words("completed", a, { ...asked, look: [{ what: "blocked", task: "t2", slot: "a" }] }), name).toEqual(got);
    }
  });
  it("is never green before it is over, whatever its chat says", () => {
    const states: (Item["status"] | undefined)[] = [undefined, "sent", "received", "accepted", "completed", "blocked", "declined", "cancelled", "expired"];
    const stages: RunAfter["stage"][] = ["working", "reported", "asksChecks", "checking", "reviewing", "fixing"];
    for (const status of states) for (const stage of stages) if (!(status === "completed" && stage === "working"))
      expect(words(status, after({ stage })).tone, `${status} ${stage}`).not.toBe("ok");
    for (const status of states) expect(words(status, undefined).tone, String(status)).not.toBe("ok");
  });
  it("says it in everyday words", () => {
    const say = (c: RunAfter["checks"], v: RunAfter["review"], reviewer = true, checks = true) => words("completed", after({ checks: c, review: v }), { checks, slots: team(reviewer) }).words;
    expect(say("passed", "approve")).toBe("Checked and reviewed");
    expect(say("notRun", "approve")).toBe("Reviewed, not checked");
    expect(say("passed", "notDone")).toBe("Checked, not reviewed");
    expect(say("passed", null, false)).toBe("Checked");
    expect(say(null, "approve", true, false)).toBe("Reviewed");
    expect(say("noDisk", "notDone")).toBe("Not checked or reviewed");
    expect(say(null, null, false, false)).toBe("Done, not checked");
    expect(words("accepted", after({ stage: "working" })).words).toBe("Working on it");
    expect(words("accepted", after({ stage: "working" }), {}, true)).toEqual({ words: "Waits for you", tone: "look" });
    expect(words("sent").words).toBe("Up next");
  });
});

describe("the sheet", () => {
  const show = (extra: Record<string, unknown> = {}, onStart = vi.fn(async (_: unknown): Promise<string | null> => null)) => {
    const onClose = vi.fn();
    const r = renderUi(<RunSheet ws="w" onStart={onStart} onClose={onClose} />, {
      fixtures: { connect_run_tools: OK, copy_start_point: { target: "main", fromGitHub: true }, checks_consent_view: consentView(), areas_view: null, ...extra },
    });
    r.tauri.allowUnhandled();
    return { onStart, onClose, ...r };
  };
  /** The sheet puts the caret there by itself, a moment after it opens. */
  const typing = () => waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("What do you want done?")));
  const start = () => screen.getByRole<HTMLButtonElement>("button", { name: "Start team" });
  const question = () => document.querySelector<HTMLElement>("[data-run-question]")?.dataset.runQuestion ?? null;
  it("keeps what is agreed beside Start, out of what scrolls", async () => {
    show();
    const said = await screen.findByText(/^Uses your plan.*OpenAI receives/);
    expect([said.closest(".ux-sheet-body"), said.closest(".ux-sheet-agree")?.nextElementSibling?.contains(start())]).toEqual([null, true]);
  });
  it("starts from the goal alone, and says in words who does it and what is agreed", async () => {
    const r = show();
    await screen.findByText(/made from main/);
    await typing();
    expect(start().disabled).toBe(true);
    expect(screen.getByText(/Claude plans the work, 2 Claude chats do it and Codex reviews it\. Up to 2 more chats can join\. Each works in its own copy/)).toBeTruthy();
    expect(screen.getByText("About 2 to 8 tasks. Stops after 4 hours.")).toBeTruthy();
    await screen.findByText(/the project’s checks run on this computer.*OpenAI receives.*Nothing is merged/);
    // At first sight: a box, a size, who does it. No other choice.
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    await r.user.keyboard("  Add a search box  ");
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith({
      goal: "Add a search box", lead: claude, workers: [claude, claude], reviewer: codex, place: "copies",
      limits: { extra: 2, wakes: 20, hours: 4, rounds: 2 }, checks: true,
    });
    expect(r.onClose).toHaveBeenCalled();
  });
  it("changes size in one press, and everything else one press away", async () => {
    const r = show();
    await typing();
    await r.user.keyboard("Go");
    await r.user.click(screen.getByRole("button", { name: "Large" }));
    await r.user.click(screen.getByRole("button", { name: "Change the team" }));
    const help = screen.getByRole("button", { name: "About: Stops after" });
    expect(screen.queryByText(/A turn is one time/)).toBeNull();
    await r.user.click(help);
    expect(screen.getByText(/A turn is one time/)).toBeTruthy();
    await r.user.click(screen.getByRole("button", { name: "Remove the reviewer" }));
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ workers: [claude, claude, claude], reviewer: null, limits: SIZES.large.limits }));
  });
  const CATALOG: ModelCatalog = {
    ...FALLBACK_CATALOG,
    claude: { ...FALLBACK_CATALOG.claude, models: [{ id: "claude-opus-5-5", label: "Opus 5.5" }, { id: "claude-opus-5", label: "Opus 5" }, { id: "claude-haiku-5-5", label: "Haiku 5.5", efforts: ["low"] }] },
    codex: { ...FALLBACK_CATALOG.codex, models: [{ id: "gpt-6-astra", label: "GPT-6-Astra", efforts: ["low", "ultra"] }] },
    claudeEffort: true,
  };
  const menuOf = async (r: ReturnType<typeof show>, name: RegExp) => {
    await r.user.click(await screen.findByRole("button", { name }));
    return within(screen.getByRole("dialog", { name: /AI, model and effort/ }));
  };
  const change = async (catalog: unknown = CATALOG) => {
    const r = show({ model_catalog_get: catalog });
    await typing();
    await r.user.keyboard("Go");
    await r.user.click(screen.getByRole("button", { name: "Change the team" }));
    return r;
  };
  it("still says what the reviewer receives when its AI works too", async () => {
    const r = await change();
    const menu = await menuOf(r, /^Chat 2 that does the work: /);
    await r.user.click(await menu.findByRole("button", { name: "GPT-6-Astra" }));
    expect(screen.getByText(/Anthropic receives the goal, every task and every report\. OpenAI receives every task and its changes, to review\. Each also/)).toBeTruthy();
  });
  it("gives each chat its AI, model and effort in one menu, from the cards’ catalog", async () => {
    const r = await change();
    let menu = await menuOf(r, /^Plans the work: Claude, as you set it/);
    // The newest of each family, and no effort where no model was chosen.
    expect(menu.queryByRole("button", { name: "Opus 5" })).toBeNull();
    expect(menu.queryByRole("combobox")).toBeNull();
    await r.user.click(await menu.findByRole("button", { name: "Opus 5.5" }));
    await r.user.selectOptions(menu.getByRole("combobox"), "xhigh");
    // One that takes other levels never keeps a level it doesn’t take.
    await r.user.click(menu.getByRole("button", { name: "Haiku 5.5" }));
    expect(Array.from(menu.getByRole<HTMLSelectElement>("combobox").options, (o) => o.value)).toEqual(["", "low"]);
    await r.user.click(menu.getByRole("button", { name: "Opus 5.5" }));
    await r.user.selectOptions(menu.getByRole("combobox"), "high");
    await r.user.keyboard("{Escape}");
    expect(r.onClose).not.toHaveBeenCalled();
    menu = await menuOf(r, /^Chat 2 that does the work: /);
    await r.user.click(await menu.findByRole("button", { name: "GPT-6-Astra" }));
    await r.user.keyboard("{Escape}");
    expect(screen.getByText(/^Claude \(Opus 5\.5, high effort\) plans the work, 1 Claude chat and 1 Codex chat \(GPT-6-Astra\) do it and Codex reviews it\./)).toBeTruthy();
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({
      lead: { provider: "Claude", model: "claude-opus-5-5", effort: "high" }, workers: [claude, { provider: "Codex", model: "gpt-6-astra" }], reviewer: codex, codexCommits: true,
    }));
  });
  it("leaves the page also where focus answers with a promise", () => {
    const was = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (o) { was.call(this, o); return Promise.resolve() as never; };
    try {
      const r = renderUi(<RunHere ws="w" onStart={async () => null} />, { fixtures: { connect_run_tools: OK, copy_start_point: { target: "main", fromGitHub: true }, checks_consent_view: consentView(), areas_view: null } });
      expect(document.activeElement?.tagName).toBe("TEXTAREA");
      expect(() => r.unmount()).not.toThrow();
    } finally {
      HTMLElement.prototype.focus = was;
    }
  });
  it("closes the menu also where scrolling answers with a promise, as in Edge 159", async () => {
    const was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = (() => Promise.resolve()) as unknown as typeof was;
    try {
      const r = await change();
      const menu = await menuOf(r, /^Plans the work: /);
      await r.user.click(await menu.findByRole("button", { name: "Opus 5.5" }));
      await r.user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog", { name: /AI, model and effort/ })).toBeNull();
      expect(screen.getByRole("button", { name: /^Plans the work: Claude Opus 5\.5/ })).toBeTruthy();
    } finally {
      Element.prototype.scrollIntoView = was;
    }
  });
  it("copies one choice to every chat that does the work, and to one that is added", async () => {
    const r = await change();
    const menu = await menuOf(r, /^Chat 1 that does the work: /);
    expect(menu.queryByRole("button", { name: /Use it for every/ })).toBeNull();
    await r.user.click(await menu.findByRole("button", { name: "Haiku 5.5" }));
    await r.user.click(menu.getByRole("button", { name: "Use it for every chat that does the work" }));
    expect(screen.queryByRole("dialog", { name: /AI, model and effort/ })).toBeNull();
    await r.user.click(screen.getByRole("button", { name: "Add a chat" }));
    await r.user.click(start());
    const haiku = { provider: "Claude", model: "claude-haiku-5-5" };
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ workers: [haiku, haiku, haiku], lead: claude, reviewer: codex }));
  });
  it("says before Start that a model isn’t there any more, with the menu to change it", async () => {
    let catalog = CATALOG;
    const r = await change(() => catalog);
    let menu = await menuOf(r, /^Plans the work: /);
    await r.user.click(await menu.findByRole("button", { name: "Opus 5.5" }));
    await r.user.keyboard("{Escape}");
    expect(question()).toBeNull();
    catalog = { ...CATALOG, claude: { ...CATALOG.claude, models: CATALOG.claude.models.slice(2) } };
    await act(() => useModelCatalogStore.getState().refresh());
    expect(question()).toBe("model");
    expect(start().disabled).toBe(true);
    const asked = within(document.querySelector<HTMLElement>("[data-run-question]")!);
    expect(asked.getByText("claude-opus-5-5 isn’t available now. Choose another model for the chat that plans the work.")).toBeTruthy();
    await r.user.click(asked.getByRole("button", { name: /^Plans the work: / }));
    menu = within(screen.getByRole("dialog", { name: /AI, model and effort/ }));
    await r.user.click(menu.getByRole("button", { name: "Haiku 5.5" }));
    // The menu stays for the effort, with the reason it is there.
    await r.user.selectOptions(menu.getByRole("combobox"), "low");
    expect(question()).toBe("model");
    expect(asked.getByText(/^claude-opus-5-5 isn’t available now/)).toBeTruthy();
    await r.user.keyboard("{Escape}");
    expect(question()).toBeNull();
    expect(start().disabled).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(start()));
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ lead: { provider: "Claude", model: "claude-haiku-5-5", effort: "low" } }));
  });
  it("asks about two chats one after the other, never both in the same menu", async () => {
    let catalog = CATALOG;
    const r = await change(() => catalog);
    const first = await menuOf(r, /^Chat 1 that does the work: /);
    await r.user.click(await first.findByRole("button", { name: "Opus 5.5" }));
    await r.user.click(first.getByRole("button", { name: /^Use it for every/ }));
    catalog = { ...CATALOG, claude: { ...CATALOG.claude, models: CATALOG.claude.models.slice(2) } };
    await act(() => useModelCatalogStore.getState().refresh());
    const asked = within(document.querySelector<HTMLElement>("[data-run-question]")!);
    await r.user.click(asked.getByRole("button", { name: /^Chat 1 that does the work: / }));
    await r.user.click(within(screen.getByRole("dialog", { name: /^Chat 1/ })).getByRole("button", { name: "Haiku 5.5" }));
    expect(screen.getByRole("dialog", { name: /^Chat 1/ })).toBeTruthy();
    await r.user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: /AI, model/ })).toBeNull();
    expect(asked.getByText(/Choose another model for chat 2\.$/)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(asked.getByRole("button", { name: /^Chat 2/ })));
  });
  it("keeps one chosen before while a newer one is offered in its place", async () => {
    let catalog = CATALOG;
    const r = await change(() => catalog);
    const menu = await menuOf(r, /^Plans the work: /);
    await r.user.click(await menu.findByRole("button", { name: "Opus 5.5" }));
    await r.user.keyboard("{Escape}");
    catalog = { ...CATALOG, claude: { ...CATALOG.claude, models: [{ id: "claude-opus-5-6", label: "Opus 5.6" }, ...CATALOG.claude.models.map((m) => ({ ...m, hidden: m.id.includes("opus") }))] } };
    await act(() => useModelCatalogStore.getState().refresh());
    expect(question()).toBeNull();
    const now = await menuOf(r, /^Plans the work: Claude Opus 5\.5/);
    expect(now.getByRole("button", { name: "Opus 5.6" })).toBeTruthy();
    expect(now.queryByRole("button", { name: "Opus 5.5" })).toBeNull();
    await r.user.keyboard("{Escape}");
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ lead: { provider: "Claude", model: "claude-opus-5-5" } }));
  });
  it("asks for another one once Codex itself doesn't list it any more", async () => {
    let catalog: ModelCatalog = CATALOG;
    const r = await change(() => catalog);
    const menu = await menuOf(r, /^Plans the work: /);
    await r.user.click(await menu.findByRole("button", { name: "GPT-6-Astra" }));
    await r.user.keyboard("{Escape}");
    const now = async (unlisted: boolean) => {
      const old = { ...CATALOG.codex.models[0], hidden: true, ...(unlisted ? { unlisted } : {}) };
      catalog = { ...CATALOG, codexFromCli: true, codex: { ...CATALOG.codex, models: [{ id: "gpt-6.3-astra", label: "GPT-6.3-Astra" }, old] } };
      await act(() => useModelCatalogStore.getState().refresh());
    };
    await now(false);
    expect(question()).toBeNull();
    await now(true);
    expect(question()).toBe("model");
    expect(screen.getByText("GPT-6-Astra isn’t available now. Choose another model for the chat that plans the work.")).toBeTruthy();
  });
  it("gives back what a smaller size took away, and not what the person removed", async () => {
    const r = await change();
    const menu = await menuOf(r, /^Chat 2 that does the work: /);
    await r.user.click(await menu.findByRole("button", { name: "Haiku 5.5" }));
    await r.user.keyboard("{Escape}");
    const size = (name: string) => r.user.click(screen.getByRole("button", { name }));
    const chat = (at: number) => screen.queryByRole("button", { name: new RegExp(`^Chat ${at} that does the work: `) })?.getAttribute("aria-label");
    await size("Small");
    expect(chat(2)).toBeUndefined();
    await size("Large");
    expect([chat(1), chat(2), chat(3)].map((l) => l?.split(": ")[1])).toEqual(["Claude, as you set it", "Claude Haiku 5.5", "Claude, as you set it"]);
    await r.user.click(screen.getByRole("button", { name: "Remove chat 2" }));
    await size("Small");
    await size("Normal");
    expect(chat(2)).toMatch(/as you set it/);
  });
  it("goes on from the next thing when what was pressed is gone", async () => {
    const r = await change();
    const on = (name: RegExp) => waitFor(() => expect(document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent).toMatch(name));
    await r.user.click(screen.getByRole("button", { name: "Remove chat 2" }));
    await on(/^Chat 1 that does the work/);
    await r.user.click(screen.getByRole("button", { name: "Remove the reviewer" }));
    await on(/^Add a reviewer$/);
    await r.user.click(screen.getByRole("button", { name: "Add a reviewer" }));
    await on(/^Reviews it: /);
  });
  it("keeps what was written when it is closed or refused", async () => {
    const r = show({}, vi.fn(async () => "Connect changed."));
    await typing();
    await r.user.keyboard("Tidy up");
    await r.user.click(start());
    expect((await screen.findByRole("alert")).textContent).toBe("Connect changed.");
    expect(r.onClose).not.toHaveBeenCalled();
    r.unmount();
    show();
    expect(screen.getByLabelText<HTMLTextAreaElement>("What do you want done?").value).toBe("Tidy up");
  });
  it("asks one thing at a time, and only when it is the case", async () => {
    const r = show({ connect_run_tools: { ...OK, Codex: { version: "0.181.0", state: "trial" } }, checks_consent_view: consentView({ needsOk: true }) });
    await typing();
    await r.user.keyboard("Go");
    await waitFor(() => expect(question()).toBe("trial"));
    expect(start().disabled).toBe(true);
    await r.user.click(screen.getByRole("button", { name: "Use it in this team" }));
    expect(question()).toBe("checks");
    expect(start().disabled).toBe(true);
    await r.user.click(screen.getByRole("button", { name: "Go without checks" }));
    expect(question()).toBeNull();
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ checks: false, trials: { Codex: { version: "0.181.0", newer: false } } }));
  });
  it("reads the versions again at the press, and starts nothing with one it didn’t ask about", async () => {
    let claudeNow: unknown = OK.Claude;
    const r = show({ connect_run_tools: () => ({ ...OK, Claude: claudeNow }) });
    await typing();
    await r.user.keyboard("Go");
    const allow = async (version: string) => {
      claudeNow = { version, state: "trial" };
      await r.user.click(start());
      await waitFor(() => expect(question()).toBe("trial"));
      expect(screen.getByText(new RegExp(`Claude Code ${version} is newer`))).toBeTruthy();
      expect(start().disabled).toBe(true);
      expect(r.onStart).not.toHaveBeenCalled();
      await r.user.click(screen.getByRole("button", { name: "Use it in this team" }));
    };
    await allow("2.1.360");
    // The yes was for that one.
    await allow("2.1.361");
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ trials: { Claude: { version: "2.1.361", newer: false } } }));
  });
  it("starts nothing while a version can’t be read, and the next press can", async () => {
    let now: unknown = { ...OK, Codex: { version: null, state: "unread" } };
    const r = show({ connect_run_tools: () => { if (!now) throw "no"; return now; } });
    await typing();
    await r.user.keyboard("Go");
    await r.user.click(start());
    expect((await screen.findByRole("alert")).textContent).toBe("Plyloft couldn’t read the version of Codex, so the team didn’t start. Try again.");
    now = null;
    await r.user.click(start());
    await screen.findByText(/the version of Claude Code and Codex, so/);
    expect(r.onStart).not.toHaveBeenCalled();
    now = OK;
    await r.user.click(start());
    await waitFor(() => expect(r.onStart).toHaveBeenCalledTimes(1));
  });
  it("says why one that a script starts can’t be in it, before Start", async () => {
    const Codex = { version: null, state: "launcher" };
    const r = show({ connect_run_tools: { ...OK, Codex } });
    await typing();
    await screen.findByText(/Claude reviews it/);
    expect(screen.getByText("Codex starts from a script here, so a team can’t use it. Reinstall Codex, then try again.").title).toBe("Plyloft can’t tell which version runs.");
    expect(question()).toBeNull();
    r.unmount();
    show({ connect_run_tools: { Claude: Codex, Codex } });
    await waitFor(() => expect(question()).toBe("missing"));
    expect(screen.getByText(/^Claude Code starts from a script here/)).toBeTruthy();
    expect(start().disabled).toBe(true);
  });
  it("starts nothing once its page is gone", async () => {
    let answer: (v: unknown) => void = () => {};
    let asked = 0;
    const r = show({ connect_run_tools: () => (asked++ ? new Promise((done) => { answer = done; }) : OK) });
    await typing();
    await r.user.keyboard("Go");
    await r.user.click(start());
    await waitFor(() => expect(asked).toBe(2));
    // What starts is what was there at the press: nothing in it changes now.
    for (const name of ["Small", "Normal", "Large"]) expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled, name).toBe(true);
    r.unmount();
    answer(OK);
    await new Promise((done) => setTimeout(done, 20));
    expect(r.onStart).not.toHaveBeenCalled();
  });
  it("works with one of the two AIs", async () => {
    const r = show({ connect_run_tools: { ...OK, Claude: { version: null, state: "missing" } } });
    await typing();
    await r.user.keyboard("Go");
    await screen.findByText(/Codex plans the work/);
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ lead: codex, reviewer: codex, workers: [codex, codex] }));
  });
  it("offers a way on where no copy can be made, and says what a shared folder means", async () => {
    const r = show({ copy_start_point: { target: "", fromGitHub: false } });
    await typing();
    await r.user.keyboard("Go");
    expect(await screen.findByRole("button", { name: "Set up the project" })).toBeTruthy();
    expect(start().disabled).toBe(true);
    await r.user.click(screen.getByRole("button", { name: "Use the project folder" }));
    expect(screen.getByText(/can overwrite each other’s changes and yours\. Nothing is checked or reviewed/)).toBeTruthy();
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ place: "project", reviewer: null, checks: false }));
  });
  const setUpFixtures = (branches: string[], branch: string) => {
    let saved = false;
    return {
      copy_start_point: () => ({ target: saved ? branch : "", fromGitHub: false }),
      checks_consent_view: () => consentView(saved ? { needsOk: true } : { current: [] }),
      workspace_definition_get: null,
      project_detect_for_setup: { state: "proposal", config: { schemaVersion: 2, targetBranch: branch, versionFiles: [], installScript: null, verifyPipeline: null, createdAt: 1, updatedAt: 1 },
        branches, suggestedBranch: null, branchFrom: "head", head: "branch", headBranch: branch, detectedVerify: null, version: null, readOnly: false },
      project_local_origin: { hasOrigin: false, defaultBranch: null },
      project_config_set: () => { saved = true; return null; },
      project_config_list: [],
    };
  };
  it("sets the project up in one press, then asks about the checks it found", async () => {
    const r = show(setUpFixtures(["main"], "main"));
    await typing();
    await r.user.keyboard("Go");
    await r.user.click(await screen.findByRole("button", { name: "Set up the project" }));
    await waitFor(() => expect(question()).toBe("checks"));
    expect(r.tauri.callsOf("project_config_set")).toHaveLength(1);
    expect(useUi.getState().settingsOverlayOpen).toBe(false);
    expect(r.onClose).not.toHaveBeenCalled();
    await r.user.click(screen.getByRole("button", { name: "Go without checks" }));
    expect(start().disabled).toBe(false);
  });
  it("names the button to press where it can't choose the branch by itself", async () => {
    const r = show(setUpFixtures(["main", "feature"], "feature"));
    await r.user.click(await screen.findByRole("button", { name: "Set up the project" }));
    await screen.findByText(/press Re-detect next to/);
    expect(r.tauri.callsOf("project_config_set")).toHaveLength(0);
    await r.user.click(screen.getByRole("button", { name: "Open Settings" }));
    expect(useUi.getState().settingsOverlayOpen).toBe(true);
  });
  it("lets the person read and allow the checks here", async () => {
    let allowed = false;
    const r = show({ checks_consent_view: () => consentView({ needsOk: !allowed }), connect_run_checks_allow: () => { allowed = true; return null; } });
    await r.user.click(await screen.findByRole("button", { name: "Allow these checks" }));
    expect(r.tauri.callsOf("connect_run_checks_allow")[0].args).toEqual({ workspaceId: "w", hash: "h1" });
    await waitFor(() => expect(question()).toBeNull());
  });
});

describe("the same form as the first page of Connect", () => {
  it("knows the project is set up as soon as Settings closes", async () => {
    let target = "";
    const r = renderUi(<RunHere ws="w" onStart={async () => null} />, { fixtures: { connect_run_tools: OK, copy_start_point: () => ({ target, fromGitHub: false }), checks_consent_view: consentView(), areas_view: null } });
    r.tauri.allowUnhandled();
    await r.user.type(screen.getByLabelText("What do you want done?"), "Go");
    await screen.findByRole("button", { name: "Set up the project" });
    act(() => useUi.setState({ settingsOverlayOpen: true }));
    target = "main";
    act(() => useUi.setState({ settingsOverlayOpen: false }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Set up the project" })).toBeNull());
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Start team" }).disabled).toBe(false);
  });
  const show = (onStart = vi.fn(async (_: unknown): Promise<string | null> => null)) => {
    const r = renderUi(<RunHere ws="w" onStart={onStart} />, { fixtures: { connect_run_tools: OK, copy_start_point: { target: "main", fromGitHub: true }, checks_consent_view: consentView(), areas_view: null } });
    r.tauri.allowUnhandled();
    return { onStart, ...r };
  };
  it("is ready to write in, keeps the text on Escape and on leaving, and starts with the keyboard alone", async () => {
    const r = show();
    const box = () => screen.getByLabelText<HTMLTextAreaElement>("What do you want done?");
    expect(document.activeElement).toBe(box());
    expect(screen.queryByRole("dialog")).toBeNull();
    await r.user.keyboard("Tidy up{Escape}");
    expect(box().value).toBe("Tidy up");
    r.unmount();
    const again = show();
    expect(box().value).toBe("Tidy up");
    // The consent is on the page before Start can be pressed.
    await screen.findByText(/the project’s checks run on this computer.*OpenAI receives.*Nothing is merged/);
    for (let i = 0; i < 12 && document.activeElement?.textContent !== "Start team"; i++) await again.user.tab();
    await again.user.keyboard("{Enter}");
    expect(again.onStart).toHaveBeenCalledWith(expect.objectContaining({ goal: "Tidy up", reviewer: codex, checks: true }));
  });
  it("stays with the reason when the team can’t start", async () => {
    const r = show(vi.fn(async () => "Connect changed."));
    await r.user.keyboard("Go");
    await r.user.click(screen.getByRole("button", { name: "Start team" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Connect changed.");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Start team" }).disabled).toBe(false);
  });
});

describe("after a restart, and at the end", () => {
  it("counts its own open tasks, never those of teams before it", () => {
    const end = { id: null, name: null, provider: "Codex" };
    const kept = (id: string, at: string | null, state: KeptTask["state"] = "toResume"): KeptTask => ({ id, from: end, to: end, text: `Do ${id}`, state, received: false, created: 1, at: 1, report: null, facts: null, needs: "chats", slot: at });
    // As on Windows, 2026-12-30: two of this team, five of teams that ended.
    const old = ["o1", "o2", "o3", "o4", "o5"].map((id) => kept(id, null));
    const own = [kept("t1", "a"), kept("t2", "a")];
    const r = run({ state: "paused", why: "quit", slots: [slot("lead", { part: "lead", chat: null }), slot("a", { chat: null })] });
    const open = (extra: Partial<TeamRun>, before: KeptTask[]) => openTasks({ ...r, ...extra }, { items: [], before });
    expect(open({}, [...old, ...own])).toBe(2);
    expect(open({}, old)).toBe(0);
    // One it follows counts wherever its chat is, and its fix is the same task.
    const fixing = after({ task: "t1", stage: "fixing", now: "f1" });
    expect(open({ after: [fixing] }, [kept("f1", null), kept("t2", "a"), kept("t3", "a", "completed")])).toBe(2);
  });
  it("says what one press does, and that nothing began", async () => {
    const act = vi.fn(async () => true), later = vi.fn();
    const { user } = renderUi(<RunAfterRestart run={paused("quit", { goal: `${"x".repeat(200)}\nmore` })} tasks={3} act={act} onLater={later} />, { fixtures: { connect_run_tools: OK } });
    expect(screen.getByText(/3 tasks are open\./).textContent).toContain("x…”");
    expect(screen.getByText(/sends each a message, which uses 4 turns\./)).toBeTruthy();
    expect(act).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Not now" }));
    expect(later).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Resume team" }));
    expect(act).toHaveBeenCalledWith({ op: "resumeRun" });
  });
  it("shows where the work is before the team ends, with the focus on keeping it", async () => {
    const act = vi.fn(async () => true), close = vi.fn();
    const { user } = renderUi(<EndTeamSheet ws="w" run={run({ slots: [slot("a", { copyId: "c1" })] })} name={() => "Worker 1 · ALPHA.md"} open={2} act={act} onClose={close} onOpenCopies={vi.fn()} />, { fixtures: { copy_list: [copy({ name: "Team eeb153 Claude 2" })] } });
    expect(await screen.findByText("Worker 1 · ALPHA.md")).toBeTruthy();
    expect(document.body.innerHTML).not.toContain("eeb153");
    expect(screen.getByText(/2 open tasks are cancelled\./)).toBeTruthy();
    expect(await screen.findByText("Branch plyloft/copy-search")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep team" })));
    await user.click(screen.getByRole("button", { name: "End team" }));
    expect(act).toHaveBeenCalledWith({ op: "endRun" });
    expect(close).toHaveBeenCalled();
  });
});
