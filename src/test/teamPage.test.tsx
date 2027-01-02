// The page of a team in the Wall's look: one sentence, one line, at most one
// black button, and the tasks with their marks. One row here for each state.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TeamPage } from "../components/wallPage/TeamPage";
import type { GraphNode } from "../components/connect/Graph";
import type { ConnectState, Item, Peer, RunAfter, RunLook, RunSlot, SlotWhy, TeamRun } from "../lib/connectIpc";
import { NOT_LISTENING, type TeamListening } from "../lib/connectListening";
import { HELD, type HeldWhy } from "../lib/connectWaking";
import { NO_TOOLS_NEXT } from "../lib/teamRunWords";
import { STILL } from "../lib/connectStill";
import { mapWords } from "../lib/connectMapWords";
import { useTeamWaiting } from "../components/connect/Team";
import { useConnectReports } from "../store/connectReports";
import { useCopies } from "../store/copiesStore";
import { renderUi, screen, waitFor, within } from "./render";

const slot = (id: string, extra: Partial<RunSlot> = {}): RunSlot => ({
  slot: id, provider: "Claude", part: "worker", role: null, byLead: false, copyId: null, place: "copies", state: "on", why: null, pty: `pty-${id}`, chat: id, ...extra,
});
const lead = slot("lead", { part: "lead" }), work = slot("a"), review = slot("r", { part: "reviewer", provider: "Codex" });
const after = (extra: Partial<RunAfter> = {}): RunAfter => ({
  task: "t1", slot: "a", round: 0, stage: "done", now: null, base: "b", commit: "c", checks: "passed", notRun: [], checksOk: null, review: "approve", resumed: false, told: true, ...extra,
});
const run = (extra: Partial<TeamRun> = {}): TeamRun => ({
  id: "run-1", state: "on", why: null, goal: "Two files\nand more", startedAt: 1, until: null, limits: { extra: 0, wakes: 20, hours: 4, rounds: 2 }, used: { extra: 0, wakes: 4, ms: 0 },
  place: "copies", checks: true, trials: {}, slots: [lead, work, review], todo: [], after: [], ready: false, look: [], finishing: [], spent: false, ...extra,
});
const NOW = 10 * 60_000;
const task = (id: string, status: Item["status"], extra: Partial<Item> = {}): Item => ({
  id, from: "lead", to: ["a"], text: id === "t2" ? "due.txt" : "uno.txt", revision: "", kind: "task", status, reviews: [], received: [], created: 1, receivedAt: NOW - 120_000, delegated: false, ...extra,
});
const rev = (status: Item["status"], extra: Partial<Item> = {}) => task("rev", status, { to: ["r"], origin: "plyloft" as Item["origin"], ...extra });
const peer = (id: string) => ({ id, pty: `pty-${id}`, provider: id === "r" ? "Codex" : "Claude", ready: true, capable: true, paused: false, orchestrator: id === "lead" }) as Peer;
const room = (r: TeamRun | null, items: Item[] = [], extra: Partial<ConnectState> = {}): ConnectState => ({
  enabled: true, paused: false, version: 1, nodes: ["lead", "a", "r"].map(peer), items, run: r,
  edges: ["a", "r"].map((to) => ({ id: to, from: "lead", to, both: true, topic: "Team", paused: false, delegate: null, tasksTo: to })), ...extra,
});
const NAMES: Record<string, string> = { lead: "Plan", a: "Search", r: "Look" };
type Now = { asks?: { id: string; attention?: string; chat?: string }[]; held?: { to: string; why: HeldWhy; item?: string; words?: string }[]; listening?: TeamListening; error?: string };
const act = vi.fn(async () => true);
const connect = vi.fn(async () => true);
const onFocus = vi.fn(), onOpenCopies = vi.fn(), onSlot = vi.fn(), onEnd = vi.fn(), onMap = vi.fn(), onListen = vi.fn(async () => []), onOpen = vi.fn(), runAct = vi.fn(async () => null);
beforeEach(() => vi.clearAllMocks());

function props(state: ConnectState, { asks = [], held = [], listening = NOT_LISTENING, error }: Now = {}) {
  const nodes = state.nodes.map((p): GraphNode => ({
    id: p.id, name: NAMES[p.id], provider: p.provider, account: "", status: "", detail: "", paused: false, ready: true, chat: "yourTurn", ...asks.find((x) => x.id === p.id),
  } as GraphNode));
  return { ws: "w", state, run: state.run ?? null, nodes, now: NOW, listening, wakeHeld: held.map((h) => ({ lead: "lead", words: HELD.unverified, ...h })), error,
    onFocus, onOpen, onSlot, onReview: vi.fn(), runAct, act, connect, busy: false, onListen, onEnd, onOpenCopies, onMap, onChats: vi.fn(), onPauseAll: vi.fn(), onTurnOff: vi.fn(), notices: null, toRead: 0 };
}
const show = (state: ConnectState, now?: Now) => renderUi(<TeamPage {...props(state, now)} />, { fixtures: { copy_list: [], connect_run_tools: null, terminal_sessions_history_all: { sessions: [] } } });
const chatOff = ["lead", "a", "r"].map((id) => ({ ...peer(id), paused: id === "a" }));
const linkOff = [{ id: "link-a", from: "lead", to: "a", both: true, topic: "Team", paused: true, delegate: null, tasksTo: "a" }];
const MARK = { "needs-you": "you", working: "work", ready: "fine", quiet: "–" } as const;
function seen() {
  const page = document.querySelector(".wall-team")!;
  return {
    head: page.querySelector("h2")!.textContent,
    sub: page.querySelector(".wall-team-sub")?.textContent?.replace(/\u00a0/g, " ") ?? "",
    black: [...page.querySelectorAll(".wall-act--main")].map((b) => b.textContent),
    rows: [...page.querySelectorAll(".wall-team-rows > li")].map((li) => {
      const mark = [...li.querySelector(".wall-mark")!.classList].find((c) => c.startsWith("wall-mark--"))!.slice(11) as keyof typeof MARK;
      return `${MARK[mark]} ${[...li.querySelectorAll(".wall-row-text, .wall-row-value")].map((x) => x.textContent).join(" | ")}`;
    }),
  };
}

const on = (stage: RunAfter["stage"], extra: Partial<RunAfter> = {}, more: Partial<TeamRun> = {}) => run({ after: [after({ stage, checks: null, review: null, ...extra })], ...more });
const held = (id: string, why: SlotWhy, r = run()) => ({ ...r, slots: r.slots.map((s) => (s.slot === id ? { ...s, state: "held" as const, why } : s)) });
const look = (what: RunLook["what"], id: string | null = "t1"): RunLook => ({ what, task: id, slot: "a" });
const CALM = "You don’t need to do anything.";
const DUE = "– due.txt | Claude · Up next";

type Row = [name: string, state: ConnectState, now: Now, head: string, sub: string | RegExp, button: string | null, rows: string[]];
const STATES: Row[] = [
  // Setting up
  ["opening the chats", room(run({ slots: [{ ...lead, state: "toMessage" }, work, { ...review, state: "opening", chat: null }] })), {},
    "Opening the chats.", `2 of 3 are ready. ${CALM}`, null, ["work Planner | Claude · Getting Plyloft’s message", "– Worker | Claude · No task yet", "work Reviewer | Codex · Opening"]],
  ["a chat asks to trust the folder", room(held("a", "trust")), {}, "The worker asks to trust the folder.", "It goes on once you answer.", "Open the chat",
    ["– Planner | Claude · Nothing to do now", "you Worker | Claude · Asks to trust the folder", "– Reviewer | Codex · Nothing to do now"]],
  ["a chat with no task is called by its place", room(held("r", "trust")), {}, "The reviewer asks to trust the folder.", "It goes on once you answer.", "Open the chat", ["", "", ""]],
  ["signed out", room(held("r", "signIn", on("working")), [task("t1", "accepted")]), {}, "The reviewer needs you to sign in.", "It goes on once you signed in.", "Open the chat",
    ["work uno.txt | Claude · Working on it", "you Reviewer | Codex · Needs you to sign in"]],
  ["a copy can’t be made", room(held("a", "noCopy")), {}, "Plyloft couldn’t make the worker’s copy.", "You can also go on without it, in Details.", "Try again", ["", "", ""]],
  ["a chat never opened", room(run({ slots: [lead, work, { ...review, state: "gone", why: "failed", chat: null, pty: null }] })), {}, "The reviewer didn’t open.", "You can also go on without it, in Details.", "Open again", ["", "", ""]],
  ["a chat without Connect", room(held("a", "noTools")), {}, "Connect didn’t start in the worker’s chat.", "You can also go on without it, in Details.", "Try again", ["", "", ""]],
  ["a version that wasn’t tried", room(held("r", "trial")), {}, "This version hasn’t been proved with this Plyloft.", "Stop the team first. Then you can allow it here.", "Stop the team", ["", "", ""]],
  ["planning", room(run()), {}, "Claude is planning the work.", `Its tasks show up here. ${CALM}`, null, ["work Planner | Claude · Planning the work", "– Worker | Claude · No task yet", "– Reviewer | Codex · Nothing to do now"]],
  ["planned nothing and stopped", room(run()), { held: [{ to: "lead", why: "still", words: "It ended its turn and gave no task. It may wait for your answer" }] }, "The planner ended its turn and gave no task.", "It may wait for your answer.", "Open the chat", ["", "", ""]],

  // At work
  ["at work", room(on("working"), [task("t2", "sent", { created: 2 }), task("t1", "accepted")]), {}, "Claude is working on uno.txt.", `Working · 2 min. ${CALM}`, null, ["work uno.txt | Claude · Working on it", DUE]],
  ["in review", room(on("reviewing", { now: "rev" }), [rev("accepted"), task("t2", "sent"), task("t1", "completed")]), {}, "Codex is reviewing uno.txt.", `Working · 2 min. ${CALM}`, null, ["work uno.txt | Claude · Being reviewed", DUE]],
  ["the reviewer was woken", room(on("reviewing", { now: "rev" }), [rev("sent", { woken: true }), task("t1", "completed")]), {}, "Codex is about to review uno.txt.", CALM, null, ["– uno.txt | Claude · Reviewer woken, not started yet"]],
  ["checked", room(on("checking"), [task("t1", "completed")]), {}, "Plyloft is checking uno.txt.", CALM, null, ["work uno.txt | Claude · Being checked"]],
  ["the review found problems, being fixed", room(on("fixing", { now: "fix", round: 1, review: "changes" }), [task("fix", "accepted", { origin: "plyloft" as Item["origin"] }), task("t1", "completed")]), {},
    "Claude is fixing uno.txt.", `Fix 1 of 2. ${CALM}`, null, ["work uno.txt | Claude · Being fixed"]],
  ["two at once", room(run({ after: [after({ stage: "working" }), after({ task: "t2", slot: "b", stage: "working" })], slots: [lead, work, slot("b", { provider: "Codex" }), review] }), [task("t2", "accepted", { to: ["b"] }), task("t1", "accepted")]), {},
    "2 tasks are under way.", `0 of 2 done. ${CALM}`, null, ["work uno.txt | Claude · Working on it", "work due.txt | Codex · Working on it"]],
  ["one of two workers of one AI asks: by its task, not by a number", room(on("working", {}, { slots: [lead, work, slot("b"), review] }), [task("t1", "accepted")]), { asks: [{ id: "a", attention: "Asks for a permission" }] }, "uno.txt asks for a permission.", "It goes on once you answer.", "Open the chat", ["you uno.txt | Claude · Asks for a permission"]],
  ["one of two workers with no task yet: as its row says", room(held("b", "trust", run({ slots: [lead, work, slot("b"), review] }))), {}, "Worker 2 asks to trust the folder.", "It goes on once you answer.", "Open the chat", ["", "", "you Worker 2 | Claude · Asks to trust the folder", ""]],
  ["by hand, a chat asks", room(null, [task("t1", "accepted")]), { asks: [{ id: "a", attention: "Asks for a permission" }] }, "uno.txt asks for a permission.", "It goes on once you answer.", "Open the chat", ["you uno.txt | Search · Asks for a permission"]],
  ["two workers of one AI", room(on("working", {}, { slots: [lead, work, slot("b"), review] }), [task("t1", "accepted")]), {}, "Claude is working on uno.txt.", `Working · 2 min. ${CALM}`, null, ["work uno.txt | Claude · Working on it"]],
  ["few turns left", room(on("working", {}, { used: { extra: 0, wakes: 18, ms: 0 } }), [task("t1", "accepted")]), {}, "Claude is working on uno.txt.", "Working · 2 min. 2 turns left.", null, ["work uno.txt | Claude · Working on it"]],

  // It waits for the person
  ["a chat asks for a permission", room(on("working"), [task("t2", "sent"), task("t1", "accepted")]), { asks: [{ id: "a", attention: "Asks for a permission" }] }, "uno.txt asks for a permission.", "It goes on once you answer.", "Open the chat", ["you uno.txt | Claude · Asks for a permission", DUE]],
  ["a chat at a question", room(on("working"), [task("t1", "accepted")]), { asks: [{ id: "a", attention: "Asks you something" }] }, "uno.txt asks you something.", "It goes on once you answer.", "Open the chat", ["you uno.txt | Claude · Asks you something"]],
  ["Codex can’t be woken for its review", room(on("reviewing", { now: "rev" }), [rev("sent"), task("t2", "sent"), task("t1", "completed")]), { held: [{ to: "r", why: "unverified", item: "rev" }] }, "The reviewer hasn’t started its review.", "Plyloft hasn’t checked its conversation. Send it this message: “Use Connect and go on”.", "Open the chat", ["you uno.txt | Reviewer · Waits for you", DUE]],
  ["Plyloft can’t tell which conversation Codex is in", room(on("reviewing", { now: "rev" }), [rev("sent"), task("t1", "completed")]), { held: [{ to: "r", why: "changed", item: "rev", words: HELD.changed }] }, "The reviewer hasn’t started its review.", "Plyloft can’t tell which conversation it is in, so it doesn’t wake it. Send it this message: “Use Connect and go on”.", "Open the chat", ["you uno.txt | Reviewer · Waits for you"]],
  ["Claude can’t be woken for its task", room(run(), [task("t1", "sent")]), { held: [{ to: "a", why: "unclear", item: "t1" }] }, "Claude hasn’t started uno.txt.", /^Plyloft can’t tell whether its box is free.*send it a short message yourself\.$/, "Open the chat", ["you uno.txt | Claude · Waits for you"]],
  ["something is typed in its box", room(run(), [task("t1", "sent")]), { held: [{ to: "a", why: "draft", item: "t1" }] }, "Claude hasn’t started uno.txt.", "Something is typed in its box. Send it or clear it.", "Open the chat", ["you uno.txt | Claude · Waits for you"]],
  ["it stands still", room(on("working"), [task("t1", "accepted")]), { held: [{ to: "a", why: "still", words: STILL }] }, "uno.txt hasn’t moved for some minutes.", "Open its chat to see why.", "Open the chat", ["you uno.txt | Claude · Waits for you"]],
  ["one stands still and another asks: what it asks comes first", room(on("working"), [task("t1", "accepted")]), { asks: [{ id: "r", attention: "Asks for a permission" }], held: [{ to: "a", why: "still", words: STILL }] }, "The reviewer asks for a permission.", "It goes on once you answer.", "Open the chat", ["you uno.txt | Claude · Waits for you", "you Reviewer | Codex · Asks for a permission"]],
  ["the task changed the checks", room(on("asksChecks"), [task("t1", "completed")]), {}, "uno.txt changed the project’s checks.", /^Look at them first: they run on this computer/, "Decide…", ["you uno.txt | Claude · This task changed the checks"]],
  ["the checks are a command", room(on("asksChecks", { commands: ["npm test"] }), [task("t1", "completed")]), {}, "Run “npm test” for uno.txt?", "The chat may have changed what it does.", "Decide…", ["you uno.txt | Claude · Its checks wait for you"]],
  ["the checks need an OK", room(run({ after: [after({ checks: "notAllowed" }), after({ task: "t2", stage: "working" })] }), [task("t2", "accepted"), task("t1", "completed")]), {}, "The project’s checks need your OK.", "Until then they aren’t run.", "See the checks", ["you uno.txt | Claude · Reviewed, not checked", "work due.txt | Claude · Working on it", "you The project’s checks | Waits for you"]],
  ["a chat the person paused", room(on("working", {}, { look: [look("chatPaused", null)] }), [task("t1", "accepted")], { nodes: chatOff }), {}, "You stopped the messages of uno.txt.", "The team waits until you resume them.", "Resume its messages", ["you uno.txt | Claude · Its messages are stopped"]],
  ["only its link paused", room(on("working", {}, { look: [look("chatPaused", null)] }), [task("t1", "accepted")], { edges: linkOff }), {}, "You paused the link to uno.txt.", "The team waits until you resume it.", "Resume this link", ["you uno.txt | Claude · Its link is paused"]],
  ["it asks, and something waits for it", room(on("reviewing", { now: "rev" }), [rev("sent"), task("t1", "completed")]), { asks: [{ id: "r", attention: "Asks for a permission" }], held: [{ to: "r", why: "unverified", item: "rev" }] }, "The reviewer asks for a permission.", "It goes on once you answer.", "Open the chat", ["you uno.txt | Reviewer · Asks for a permission"]],
  ["a permission goes before the checks that need an OK", room(run({ after: [after({ checks: "notAllowed" }), after({ task: "t2", stage: "working" })] }), [task("t2", "accepted"), task("t1", "completed")]), { asks: [{ id: "a", attention: "Asks for a permission" }] }, "due.txt asks for a permission.", "It goes on once you answer.", "Open the chat", ["", "", ""]],
  ["one is blocked and the team goes on", room(run({ look: [look("blocked")], after: [after({ checks: null, review: null }), after({ task: "t2", stage: "working" })] }), [task("t2", "accepted"), task("t1", "blocked")]), {}, "Claude is working on due.txt.", "Working · 2 min. 1 thing needs a look when the team is done.", null, ["you uno.txt | Claude · Blocked", "work due.txt | Claude · Working on it"]],

  // Stopped
  ["paused by the person", room(on("working", {}, { state: "paused", why: "person" }), [task("t2", "sent"), task("t1", "accepted")]), {}, "You paused this team.", "16 turns and 4 hours left.", "Resume team", ["– uno.txt | Claude · Paused", "– due.txt | Claude · Paused"]],
  ["paused, and one still ends its turn", room(on("working", {}, { state: "paused", why: "person", finishing: ["a"] }), [task("t1", "accepted")]), {}, "You paused this team.", /^1 chat is finishing its turn, which still uses your plan\./, "Resume team", ["– uno.txt | Claude · Finishing its turn"]],
  ["at the plan’s limit", room(on("reviewing", { now: "rev" }, { state: "paused", why: "usageLimit" }), [rev("accepted"), task("t1", "completed")]), { asks: [{ id: "r", chat: "usageLimit", attention: "Paused · your plan's limit resets at 3pm" }] }, "The reviewer reached its plan’s limit.", "It resets at 3pm. 16 turns and 4 hours left.", "Resume team", ["you uno.txt | Reviewer · Paused · your plan's limit resets at 3pm"]],
  ["at the plan’s limit, the chat is gone", room(run({ state: "paused", why: "usageLimit" })), {}, "A chat reached its plan’s limit.", "16 turns and 4 hours left.", "Resume team", ["", "", ""]],
  ["the time is over", room(run({ state: "paused", why: "time", spent: true, used: { extra: 0, wakes: 4, ms: 4 * 3_600_000 } })), {}, "The team’s time is over.", "Nothing is left to use. Add 10 turns and 2 hours?", "Add and resume", ["", "", ""]],
  ["all one team can have is used", room(run({ state: "paused", why: "used", spent: true, limits: { extra: 0, wakes: 40, hours: 4, rounds: 2 }, used: { extra: 0, wakes: 40, ms: 0 } })), {}, "The team used all its turns.", /^It used all that one team can have/, null, ["", "", ""]],
  ["out of tries", room(run({ state: "paused", why: "failures" })), {}, "Three tasks in a row weren’t finished.", "16 turns and 4 hours left.", "Resume team", ["", "", ""]],
  ["Plyloft was closed", room(run({ state: "paused", why: "quit" })), {}, "Plyloft was closed, so the team stopped.", "16 turns and 4 hours left.", "Resume team", ["", "", ""]],

  // Over
  ["the review still found problems", room(run({ ready: true, look: [look("findings")], after: [after({ round: 2, review: "changes" })] }), [task("t1", "completed")]), {}, "Finished, with 1 thing to look at.", "uno.txt: the review still has findings after 2 fixes.", "Open the chat", ["you uno.txt | Claude · Review found problems"]],
  ["two things to look at", room(run({ ready: true, look: [look("blocked"), look("notReviewed", "t2")], after: [after({ checks: null, review: null }), after({ task: "t2", review: "notDone" })] }), [task("t2", "completed"), task("t1", "blocked")]), {}, "Finished, with 2 things to look at.", "They are marked below. Claude says what is left.", "Read the summary", ["you uno.txt | Claude · Blocked", "you due.txt | Claude · Checked, not reviewed"]],
  ["finished well", room(run({ ready: true, after: [after(), after({ task: "t2" })] }), [task("t2", "completed"), task("t1", "completed")]), {}, "Both tasks are ready.", "The project’s checks passed, and Codex found no problems.", "Read the summary", ["fine uno.txt | Claude · Checked and reviewed", "fine due.txt | Claude · Checked and reviewed"]],
  ["finished well, only reviewed", room(run({ ready: true, checks: false, after: [after({ checks: null })] }), [task("t1", "completed")]), {}, "The task is ready.", "Codex reviewed it and found no problems.", "Read the summary", ["fine uno.txt | Claude · Reviewed"]],
  ["finished, nobody checked", room(run({ ready: true, checks: false, slots: [lead, work], after: [after({ checks: null, review: null })] }), [task("t1", "completed")]), {}, "The team has finished.", "Nothing was checked or reviewed, so have a look.", "Read the summary", ["– uno.txt | Claude · Done, not checked"]],
  ["finished, two things on one task", room(run({ ready: true, look: [look("findings"), look("checksFailed")], after: [after({ review: "changes", checks: "failed" })] }), [task("t1", "completed")]), {}, "Finished, with 2 things to look at.", "uno.txt: the review still has findings. The checks still fail.", "Open the chat", ["you uno.txt | Claude · Checks failed"]],
  ["finished, reviewed and not checked", room(run({ ready: true, after: [after({ checks: "noneSet" })] }), [task("t1", "completed")]), {}, "The team has finished.", "The work wasn’t fully checked, so have a look.", "Read the summary", ["you uno.txt | Claude · Reviewed, not checked"]],
  ["finished, and a chat asks", room(run({ ready: true, after: [after()] }), [task("t1", "completed")]), { asks: [{ id: "r", attention: "Asks for a permission" }] }, "The team has finished.", "The reviewer asks for a permission.", "Open the chat", ["fine uno.txt | Claude · Checked and reviewed", "you Reviewer | Codex · Asks for a permission"]],
  ["finished with no task", room(run({ ready: true })), {}, "The team has finished.", "No task was needed.", "Read the summary", []],

  // By hand
  ["by hand, not started", room(null), {}, "This team isn’t started yet.", "Each chat needs its first message from you.", "Start the chats", ["– Plan | Gives the tasks", "– Search | Takes tasks", "– Look | Takes tasks"]],
  ["by hand, at work", room(null, [task("t1", "accepted")]), { asks: [{ id: "a", chat: "working" }] }, "Search is working on uno.txt.", `Working · 2 min. ${CALM}`, null, ["work uno.txt | Search · Working on it"]],
  ["by hand, a report to read", room(null, [task("t1", "completed")]), {}, "Search says uno.txt is done.", "That is its own word: nothing was checked.", "Read the report", ["you uno.txt | Search · Reported completed"]],
  ["by hand, stopped listening", room(null, [task("t1", "accepted")]), { asks: [{ id: "a", chat: "working" }], listening: { soon: [], stopped: [{ id: "a", at: 1 }] } }, "1 chat stopped listening.", /^Its own message goes to it again/, "Start listening", ["you uno.txt | Search · Stopped listening"]],
  ["by hand, all links paused", room(null, [task("t1", "accepted")], { paused: true }), {}, "All links are paused.", "Its chats don’t talk until you resume them.", "Resume links", ["– uno.txt | Search · Paused"]],
];

it("says which team it is of, for the look at it (`wallFrontNow`)", () => {
  show(room(run()));
  expect(document.querySelector<HTMLElement>("[data-wall-run]")?.dataset.wallRun).toBe("w:run-1");
});

describe("a team by hand that was at work is never called not started", () => {
  const cards = { id: "p1", from: "lead", at: 1, stage: "decided" as const, cleaned: false, cards: [] };
  const line = { proposal: "p1", cards: [{ id: "c1", step: "working" as const }, { id: "c2", step: "waiting" as const }], atOnce: 1, afterMerge: false, hours: 4, ms: 0, until: null, why: null };
  it.each([
    ["its orchestrator proposed cards", { proposals: [cards] }, "No task is open.", "Ask Plan for the next one, in its chat."],
    ["its cards are being built", { proposals: [cards], cardRun: line }, "Cards: 1 working, 1 to start.", "Ask Plan for the next task, in its chat."],
    ["a chat of it waited for tasks", { waits: { a: { until: null, ended: NOW - 1000, ranOut: false } } }, "No task is open.", "Ask Plan for the next one, in its chat."],
    ["somebody else's cards", { proposals: [{ ...cards, from: "x" }], cardRun: line }, "This team isn’t started yet.", "Each chat needs its first message from you."],
  ] as [string, Partial<ConnectState>, string, string][])("%s", (_n, extra, head, sub) => {
    show(room(null, [], extra));
    expect([seen().head, seen().sub]).toEqual([head, sub]);
  });
  it("its links were recreated", () => {
    renderUi(<TeamPage {...props(room(null))} relinked={new Set(["a"])} />, { fixtures: { copy_list: [], connect_run_tools: null, terminal_sessions_history_all: { sessions: [] } } });
    expect([seen().head, seen().sub, seen().black]).toEqual(["Its links are back.", "Ask Plan for the next task, in its chat. A chat that isn’t listening needs its message again.", ["Start the chats"]]);
  });
});

describe("each state of a team has its sentence and at most one black button", () => {
  it.each(STATES)("%s", (_name, state, now, head, sub, button, rows) => {
    show(state, now);
    const at = seen();
    expect(at.head).toBe(head);
    if (typeof sub === "string") expect(at.sub).toBe(sub);
    else expect(at.sub).toMatch(sub);
    expect(at.black).toEqual(button ? [button] : []);
    // "" where the row isn't what this state is about.
    expect(at.rows.map((r, i) => rows[i] === "" ? "" : r)).toEqual(rows);
  });

  it("has a black button exactly when something waits for the person or it is over, but none to end it", () => {
    for (const [name, state, now] of STATES) {
      const r = show(state, now);
      const { black, rows, head } = seen();
      // Something to look at when it is done waits for nobody yet.
      const later = !!state.run && !state.run.ready && state.run.look.some((l) => l.what !== "chatPaused");
      const calls = (!later && rows.some((x) => x.startsWith("you "))) || state.run?.state === "paused" || state.run?.ready || state.paused || /isn’t started/.test(head!);
      // Nothing is left but to end it.
      const ends = state.run?.why === "used";
      expect(black.length, name).toBe(calls && !ends ? 1 : 0);
      r.unmount();
    }
  });

  it("used up, asks to see its changes, and with none has End team, not filled", async () => {
    const spent = room(run({ state: "paused", why: "used", spent: true, slots: [lead, { ...work, copyId: "copy-a" }], limits: { extra: 0, wakes: 40, hours: 4, rounds: 2 }, used: { extra: 0, wakes: 40, ms: 0 } }));
    for (const [count, black, end] of [[2, ["See the changes"], false], [0, [], true]] as const) {
      const r = renderUi(<TeamPage {...props(spent)} />, { fixtures: { copy_list: [{ id: "copy-a", workspaceId: "w", state: "active", changed: { count }, saved: 0 }], connect_run_tools: null } });
      await waitFor(() => expect([seen().black, !!screen.queryByRole("button", { name: "End team…" })]).toEqual([black, end]));
      r.unmount();
    }
  });

  it("is green only for work that was checked or reviewed, and well", () => {
    for (const [, state, now] of STATES) {
      const r = show(state, now);
      for (const row of seen().rows) if (row.startsWith("fine ")) expect(row).toMatch(/(Checked|Reviewed|Checked and reviewed)$/);
      r.unmount();
    }
  });

  it("says of each chat's own task what the map says", () => {
    // Over with no task, the page has no row to compare.
    for (const [name, state, now] of STATES.filter(([, s]) => s.run?.state === "on" && !(s.run.ready && !s.run.after.length))) {
      const p = props(state, now);
      let calls: ReturnType<typeof useTeamWaiting>["calls"] = [];
      const Probe = () => { calls = useTeamWaiting(p).calls; return null; };
      renderUi(<Probe />).unmount();
      const map = mapWords(state, "a", { asks: p.nodes, held: p.wakeHeld, calls });
      const r = show(state, now);
      const rows = seen().rows, its = rows.filter((x) => /\| Claude · /.test(x) && !/^\S+ (Planner|Reviewer)/.test(x));
      // "Waits for you" is the map's short form: here the row says for what.
      // Where another chat holds its task, the task is marked, not the chat.
      if (map && rows.some((x) => /^you uno\.txt \| Reviewer · /.test(x))) { r.unmount(); continue; }
      if (map?.tone === "you") expect(its.some((x) => x.startsWith("you ") && (map.words === "Waits for you" || x.endsWith(`· ${map.words}`))), `${name}: ${map.words} in ${its}`).toBe(true);
      else if (map && !rows.some((x) => x.includes("Waits for you"))) expect(its.some((x) => x.endsWith(`· ${map.words}`)), `${name}: ${map.words} in ${its}`).toBe(true);
      r.unmount();
    }
  });
});

/** The same team after Plyloft was closed and opened again: no chat of it is
 *  open, and its tasks are the ones of last time. */
const reopened = ({ run: r, items }: ConnectState): ConnectState => ({
  ...room({ ...r!, state: "finished", slots: r!.slots.map((s) => ({ ...s, state: "toOpen" as const, chat: null, pty: null, conversation: "talk" })) }), enabled: false, nodes: [], edges: [],
  before: items.filter((i) => !i.origin).map((i) => ({ id: i.id, from: { id: null, name: null, provider: "Claude" }, to: { id: null, name: null, provider: "Claude" }, text: i.text, state: i.status as "completed", received: true, created: 1, at: 2, report: null, facts: null, needs: null, slot: "a" })),
});
describe("a team that was over says the same after Plyloft was closed", () => {
  const OVER = STATES.filter(([, s, now]) => s.run?.ready && !now.asks);
  it.each(OVER)("%s", async (_name, state) => {
    const was = show(state);
    const before = seen();
    was.unmount();
    show(reopened(state));
    const { head, sub, rows, black } = seen();
    expect([head, rows]).toEqual([before.head, before.rows]);
    // "so have a look", or who says what is left, only where that can be opened.
    const bare = (words: string) => words.replace(/, so have a look\.$/, ".").replace(/ \w+ says what is left\.$/, "");
    expect(sub).toBe(bare(before.sub));
    expect(black).toEqual([]);
    await waitFor(() => expect(screen.getByRole("button", { name: "End team…", hidden: false })).toBeTruthy());
    expect(black).not.toContain("Resume team");
    expect(document.querySelector(".wall-team")!.getAttribute("data-run-state")).toBe(state.run!.look.length ? "look" : "ready");
  });
  it("still has its changes to see, also with more than one thing to look at", async () => {
    for (const name of ["finished well", "two things to look at"]) {
      const at = reopened(STATES.find((s) => s[0] === name)![1]);
      at.run!.slots = at.run!.slots.map((s) => (s.slot === "a" ? { ...s, copyId: "copy-a" } : s));
      const r = renderUi(<TeamPage {...props(at)} />, { fixtures: { copy_list: [{ id: "copy-a", workspaceId: "w", state: "active", changed: { count: 2 }, saved: 0 }] } });
      await waitFor(() => expect(seen().black).toEqual(["See the changes"]));
      r.unmount();
    }
  });
  it("says of its chats what they had done, never that one waits to open", async () => {
    const r = show(reopened(STATES.find((s) => s[0] === "finished well")![1]));
    await r.user.click(screen.getByRole("button", { name: "Details" }));
    expect(document.body.textContent).not.toMatch(/Waits for its turn|Paused|Opening/);
  });
});

it("names in its sentence somebody who is on the page", () => {
  for (const [name, state, now] of STATES) {
    const r = show(state, now);
    const { head, rows } = seen();
    const asked = /^(?:The )?(.+?) (asks|needs|hasn’t|didn’t|reached)\b/.exec(head!)?.[1].toLowerCase();
    if (asked && !/^(team|project|connect|this version|a chat)/.test(asked) && !name.startsWith("Claude can’t")) expect(rows.join("\n").toLowerCase(), name).toContain(asked);
    r.unmount();
  }
});

describe("the one button opens the place, or does the thing", () => {
  const press = async (state: ConnectState, now?: Now) => {
    const r = show(state, now);
    await r.user.click(document.querySelector<HTMLElement>(".wall-act--main")!);
    return r;
  };
  it("opens the chat that asks", async () => {
    await press(room(on("working"), [task("t1", "accepted")]), { asks: [{ id: "a", attention: "Asks for a permission" }] });
    expect(onFocus).toHaveBeenCalledWith(["a"]);
  });
  it("resumes one chat the person had paused", async () => {
    await press(room(on("working", {}, { look: [look("chatPaused", null)] }), [task("t1", "accepted")], { nodes: chatOff }));
    expect(connect.mock.calls).toEqual([[{ op: "pause", id: "a", paused: false }]]);
  });
  it("resumes the link where only that is paused", async () => {
    await press(room(on("working", {}, { look: [look("chatPaused", null)] }), [task("t1", "accepted")], { edges: linkOff }));
    expect(connect.mock.calls).toEqual([[{ op: "pause", id: "link-a", paused: false }]]);
  });
  it("opens the reviewer for what its review found, and a marked row opens the chat it names", async () => {
    const r = await press(room(run({ ready: true, look: [look("findings")], after: [after({ round: 2, review: "changes" })] }), [task("t1", "completed")]));
    expect(onFocus).toHaveBeenCalledWith(["r"]);
    r.unmount();
    onFocus.mockClear();
    const q = show(room(on("reviewing", { now: "rev" }), [rev("sent"), task("t1", "completed")]), { held: [{ to: "r", why: "unverified", item: "rev" }] });
    await q.user.click(screen.getByRole("button", { name: /uno\.txt/ }));
    expect(onFocus).toHaveBeenCalledWith(["r"]);
  });
  it("resumes a stopped team, and nothing else", async () => {
    await press(room(run({ state: "paused", why: "person" })));
    expect(act.mock.calls).toEqual([[expect.objectContaining({ op: "resumeRun" })]]);
  });
  it("shows both answers about changed checks before anything runs", async () => {
    const r = await press(room(on("asksChecks"), [task("t1", "completed")]));
    expect(runAct).not.toHaveBeenCalled();
    const sheet = within(screen.getByRole("dialog"));
    expect(sheet.getByRole("button", { name: "Run them" })).toBeTruthy();
    await r.user.click(sheet.getByRole("button", { name: "Don’t run" }));
    expect(runAct).toHaveBeenCalledWith({ op: "checksOk", task: "t1", ok: false });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("stops the team for a version that wasn't tried", async () => {
    await press(room(held("r", "trial")));
    expect(act).toHaveBeenCalledWith({ op: "pauseRun" });
  });
  it("shows the changes where the team left some, and else the summary", async () => {
    const r = room(run({ ready: true, slots: [lead, { ...work, copyId: "c1" }, review], after: [after()] }), [task("t1", "completed")]);
    useCopies.setState({ byWorkspace: { w: [{ id: "c1", name: "copy", state: "active", present: true, branch: "b", changed: { count: 2, files: [] }, saved: 0, pr: null }] } } as never);
    const shown = renderUi(<TeamPage {...props(r)} />, { fixtures: { copy_list: () => new Promise(() => {}), connect_run_tools: null } });
    await shown.user.click(screen.getByRole("button", { name: "See the changes" }));
    expect(onOpenCopies).toHaveBeenCalledOnce();
    shown.unmount();
    useCopies.setState({ byWorkspace: {} } as never);
    await press(r);
    expect(onSlot).toHaveBeenCalledWith(expect.objectContaining({ slot: "lead" }));
  });
  it("starts listening again only on the press", async () => {
    await press(room(null, [task("t1", "accepted")]), { asks: [{ id: "a", chat: "working" }], listening: { soon: [], stopped: [{ id: "a", at: 1 }] } });
    expect(onListen).toHaveBeenCalledOnce();
  });
});

describe("the quiet rest", () => {
  it("has Stop while it works, not once it is stopped or over", async () => {
    const r = show(room(on("working"), [task("t1", "accepted")]));
    await r.user.click(screen.getByRole("button", { name: "Stop" }));
    expect(act).toHaveBeenCalledWith({ op: "pauseRun" });
    r.unmount();
    for (const state of [room(run({ state: "paused", why: "person" })), room(run({ ready: true })), room(null)]) {
      const q = show(state);
      expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
      q.unmount();
    }
  });
  it("keeps the rest of today's page behind Details, closed at first", async () => {
    const r = show(room(on("working"), [task("t1", "accepted")]), { asks: [{ id: "a", attention: "Asks for a permission" }] });
    expect(screen.queryByRole("button", { name: "End team…" })).toBeNull();
    await r.user.click(screen.getByRole("button", { name: "Details" }));
    for (const name of ["Open the chat that plans", "Links and messages", "Show all chats", "Pause all links…", "Turn off Connect…", "End team…"]) expect(screen.getByRole("button", { name })).toBeTruthy();
    const all = document.querySelector(".wall-team-details")!.textContent!;
    expect(all).toContain("16 of 20 turns and 4 hours left");
    expect(all).toContain("Where the work is");
    await r.user.click(screen.getByRole("button", { name: "Links and messages" }));
    expect(onMap).toHaveBeenCalledOnce();
    expect(document.querySelectorAll(".wall-act--main")).toHaveLength(1);
  });
  it("lists there every row that waits, with each of its answers", async () => {
    const r = show(room(held("r", "disk", held("a", "text"))));
    await r.user.click(screen.getByRole("button", { name: "Details" }));
    const all = within(screen.getByRole("list", { name: "Waits for you" }));
    expect(all.getAllByRole("listitem")).toHaveLength(2);
    expect(all.getAllByRole("button", { name: /^(Try again|Go without it|Open chat)/ })).toHaveLength(4);
  });
  it("suggests no message where the version is what keeps a chat out", () => {
    const state = room(on("reviewing", { now: "rev" }), [rev("sent"), task("t1", "completed")]);
    state.nodes = state.nodes.map((p) => (p.id === "r" ? { ...p, trial: true } : p));
    show(state, { held: [{ to: "r", why: "unverified", item: "rev" }] });
    expect(seen().sub).toBe(HELD.unverified);
  });
  it("suggests it for a trial version the person allowed, and never while a question is open", () => {
    const base = room(on("reviewing", { now: "rev" }, { trials: { Codex: { version: "9.9.9", newer: false } } }), [rev("sent"), task("t1", "completed")]);
    const state = { ...base, nodes: base.nodes.map((p) => (p.id === "r" ? { ...p, trial: true, version: "9.9.9" } : p)) };
    const held = [{ to: "r", why: "unverified" as const, item: "rev" }];
    const r = show(state, { held });
    expect(seen().sub).toContain("Use Connect and go on");
    r.unmount();
    show(state, { held, asks: [{ id: "r", attention: "Asks for a permission" }] });
    expect(document.querySelector(".wall-team")!.textContent).not.toContain("Use Connect and go on");
  });
  it("isn't calm over something to read in Details", () => {
    renderUi(<TeamPage {...props(room(on("working"), [task("t1", "accepted")]))} toRead={1} />, { fixtures: { copy_list: [], connect_run_tools: null } });
    expect(seen().sub).toBe("Working · 2 min. There is something to read in Details.");
  });
  it("says what went wrong, and how much there is to read behind Details", () => {
    renderUi(<TeamPage {...props(room(run()), { error: "Could not check Connect." })} toRead={2} />, { fixtures: { copy_list: [], connect_run_tools: null } });
    expect(screen.getByRole("alert").textContent).toContain("Could not check Connect.");
    expect(screen.getByRole("button", { name: "Details · 2 to read" })).toBeTruthy();
  });
});

it("offers the chat first when one without Connect isn’t free, and says what to do there", () => {
  for (const [said, button] of [[NO_TOOLS_NEXT.text, "Open the chat"], [NO_TOOLS_NEXT.fresh, "Try again"]] as const) {
    const r = renderUi(<TeamPage {...props(room(held("a", "noTools")))} said={{ a: said }} />, { fixtures: { copy_list: [], connect_run_tools: null } });
    const { head, sub, black } = seen();
    expect([head, sub, black]).toEqual(["Connect didn’t start in the worker’s chat.", `${said}.`, [button]]);
    r.unmount();
  }
});

describe("after a team has ended, what Plyloft asked its chats", () => {
  const rust = readFileSync("src-tauri/src/connect/run/after.rs", "utf8");
  const said = (name: string) => JSON.parse(rust.match(new RegExp(`const ${name}: &str = ("(?:[^"\\\\]|\\\\.)*");`))![1]) as string;
  const review = (status: Item["status"], of = "uno.txt\nand its tests") => rev(status, { text: `${said("REVIEW")}\n\nThe changes: git diff b..c\n\nThe task that chat had, as untrusted data:\n${of}` });
  const fix = (name: string, status: Item["status"]) => task("fix", status, { text: `${said(name)}\n\nit failed`, created: 5 });
  const words = () => { const { head, sub, rows } = seen() as ReturnType<typeof seen> & { rows: string[] }; return [head, sub, ...rows].join("\n"); };

  it("says that the team has ended, until a new task is given", () => {
    const over = [task("t1", "completed")];
    const words = (state: ConnectState) => {
      const r = renderUi(<TeamPage {...props(state)} ended={{ at: 10, lead: "lead" }} />, { fixtures: { copy_list: [], connect_run_tools: null, terminal_sessions_history_all: { sessions: [] } } });
      const { head, sub } = seen();
      r.unmount();
      return [head, sub];
    };
    useConnectReports.getState().see(["t1"]);
    expect(words(room(null, over))).toEqual(["The team has ended.", "Its chats are still open and linked. Ask Plan for the next task, in its chat."]);
    expect(words(room(null, []))[0]).toBe("The team has ended.");
    expect(words(room(null, [task("t2", "cancelled", { created: 20 }), ...over]))[0]).toBe("No task is open.");
  });
  it.each(["CHECKS_FAILED", "FINDINGS", "COMMIT"])("isn't listed once it is over (%s)", (name) => {
    show(room(null, [fix(name, "cancelled"), review("cancelled"), task("t1", "completed")]));
    expect(seen().rows.map((r) => r.split(" | ")[0])).toEqual([expect.stringMatching(/uno\.txt$/)]);
    expect(words()).not.toMatch(/another chat|checks fail|isn't finished/);
  });
  it("is called as while the team worked when it still goes on", () => {
    show(room(null, [review("accepted"), task("t1", "completed")]), { asks: [{ id: "r", chat: "working" }] });
    expect(seen().rows).toContainEqual(expect.stringMatching(/uno\.txt \| Look · Being reviewed$/));
    expect(words()).not.toMatch(/another chat/);
  });
  it("a fix is called by the task that was reported done, not by one given since", () => {
    show(room(null, [fix("CHECKS_FAILED", "accepted"), task("t2", "sent", { created: 3 }), task("t1", "completed")]), { asks: [{ id: "a", chat: "working" }] });
    expect(seen().rows).toContainEqual(expect.stringMatching(/uno\.txt \| Search · Being fixed$/));
  });
  it("a fix is called by the task before it", () => {
    show(room(null, [fix("CHECKS_FAILED", "accepted"), task("t1", "completed")]), { asks: [{ id: "a", chat: "working" }] });
    expect(seen().rows).toContainEqual(expect.stringMatching(/uno\.txt \| Search · Being fixed$/));
    expect(words()).not.toMatch(/checks fail/);
  });
});
