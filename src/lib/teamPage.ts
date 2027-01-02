import type { GraphNode } from "../components/connect/Graph";
import { STAGE, WAITS, type Waiting } from "../components/connect/Team";
import { wallStateLine, type WallState } from "../components/wall/wallState";
import type { ConnectState, Item, RunBlock, RunSlot, TeamRun } from "./connectIpc";
import { listeningWords, type TeamListening } from "./connectListening";
import { placeSays, type Call } from "./connectMapWords";
import { inHand, mapName, n, placeWords, preparing, runLine, tasksDone, tasksIn, wakesLeft, wokenOnly, type RunTone } from "./connectRunView";
import { STILL, STILL_ON } from "./connectStill";
import { isListening, openTasksOf, orchestrators, takersOf, taskOpen, teamOf } from "./connectTeam";
import { PROVE_IT, type HeldWhy } from "./connectWaking";
import { outcomeOf, teamTasks, type TeamTask } from "./teamTasks";
import { plyloftAsk } from "./teamAsks";
import { lineTitle } from "./cardRun";
import type { KanbanCard } from "../ipc";
import { asksToRun, PAUSED_SAYS, sayOf } from "./teamRunWords";

// The page of a team (the Wall): one sentence, one line under it, at most one
// button, and its tasks. What is going on and who waits is decided where the
// map and the Inbox read it (`runLine`, `taskWords`, `useTeamWaiting`); here
// it is only put into sentences.

/** What the one button does. `row`: the press of a row that waits. `answers`:
 *  a sheet with both answers, where one alone would lead the person on. */
export type TeamPress = { label: string } & (
  | { do: "row" | "answers"; key: string }
  /** A task that stopped (`run.blocks`), by its id. */
  | { do: "settle"; task: string }
  /** A chat or a link, by its id. */
  | { do: "unpause"; id: string }
  | { do: "open"; chat: string }
  | { do: "resume" | "end" | "stop" | "changes" | "lead" | "listen" | "start" | "links" });
export interface TeamRow { id: string; what: string; full?: string; who: string; /** Both halves of `who`. */ by: string; say: string; /** The rows that wait and are about it, by key. */ asks: string[]; mark: WallState; /** The chat a press opens. */ chat: string | null; slot?: RunSlot }
type Says = Pick<TeamPageWords, "head" | "sub" | "press" | "count">;
/** `chats`: every chat of the team, also one that isn't a row (the map).
 *  `presses`: what answers each row that waits, by its key, the first one
 *  first: on the map each has its button on its own tile. */
/** `count`: the part of `sub` that counts the tasks done. The Map says it on
 *  who plans instead. */
export interface TeamPageWords { head: string; sub: string; count?: string; press: TeamPress | null; rows: TeamRow[]; chats: TeamRow[]; presses: ReadonlyMap<string, TeamPress | null> }

export interface TeamPageInput {
  run: TeamRun | null;
  state: ConnectState;
  nodes: readonly GraphNode[];
  waiting: readonly Waiting[];
  calls: readonly Call[];
  held?: readonly { to: string; why: HeldWhy; item?: string }[];
  listening: TeamListening;
  now: number;
  /** Lines behind Details that the person should read. */
  toRead?: number;
  /** Copies of the team with changes in them. */
  changed: number;
  /** Whether they have changes isn't read yet. */
  reading?: boolean;
  /** The team Plyloft followed that ended here last, and when. */
  ended?: { at: number; lead: string | null } | null;
  /** The links made again from last time, by their id. */
  relinked?: ReadonlySet<string>;
  /** The cards of the project. */
  board?: readonly KanbanCard[];
  /** What Resume is called now. Null: it can't go on. */
  resume: string | null;
}

/** Where nothing of it is left to see. */
const END: TeamPress = { do: "end", label: "End team…" };
const CHANGES: TeamPress = { do: "changes", label: "See the changes" };
/** Of a team by hand, with nothing on its way. */
export const NO_TASK = "No task is open.";
export const CALM = "You don’t need to do anything.";
/** What closes the line while the team works: never calm over something that
 *  is marked or written further down. */
function ending(marked: number, toRead = 0): string {
  const said = join(marked > 0 && `${n(marked, "thing needs", "things need")} a look when the team is done.`, toRead > 0 && "There is something to read in Details.");
  return said || CALM;
}
const MARK: Record<RunTone, WallState> = { work: "working", ok: "ready", look: "needs-you", off: "quiet" };
const PRESS: Record<string, string> = { "Open chat": "Open the chat", Read: "Read the report", Review: "Review the cards", Look: "See the checks" };

const firstLine = (text: string) => text.trim().split("\n")[0].trim();
const LONG = 44;
/** A task inside a sentence: a file by its name, anything else quoted. */
export function taskName(text: string): string {
  const line = firstLine(text).replace(/\.$/, "");
  if (/^[\w./-]+\.\w{1,8}$/.test(line) && line.length <= LONG) return line;
  const letters = [...line];
  return `“${letters.length > LONG ? `${letters.slice(0, LONG).join("").replace(/\s+\S*$/, "")}…` : line}”`;
}

const parts = (run: TeamRun) => run.slots.filter((s) => s.state !== "gone");
/** Which AI works. Beside a task's name, which says which chat it is. */
const doer = (slot: RunSlot | undefined) => slot?.provider ?? "Claude";
export { mapName as placeName };
/** The same chat in a sentence: by the task it is on, as its row and its tile
 *  are, so the sentence never names somebody who isn't there. */
function named(run: TeamRun, slot: RunSlot, task: TeamTask | undefined): string {
  if (slot.part === "worker" && task) return taskName(task.text);
  if (slot.called) return taskName(slot.called);
  const at = mapName(run, slot);
  return /\d$/.test(at) ? at : `The ${at.toLowerCase()}`;
}

const join = (...all: (string | false | null | undefined)[]) => all.filter(Boolean).join(" ");
const working = (at: number | null | undefined, now: number) => (at ? `${wallStateLine({ state: "working", time: { forMs: now - at } })}.` : "");
/** The task it is about can have an answer now. */
const settles = (run: TeamRun, w: Pick<Waiting, "key" | "task" | "why">): TeamPress | null =>
  run.blocks?.some((b) => b.task === w.task && b.what === w.why) && isLook(w) ? { do: "settle", task: w.task!, label: "Decide…" } : null;
const isLook = (w: Pick<Waiting, "key">) => w.key.startsWith("look-");

const rowPress = (w: Pick<Waiting, "key" | "button">): TeamPress | null => (w.button ? { do: "row", key: w.key, label: PRESS[w.button] ?? w.button } : null);
/** Where that is read: findings with the reviewer, the rest where the task was
 *  done. In a team that goes on by itself that is a chat, not a report. */
function placeOf(w: Waiting, run: TeamRun, nodes: readonly GraphNode[]): TeamPress | null {
  const reviewer = w.why === "findings" ? run.slots.find((s) => s.part === "reviewer")?.chat : null;
  const chat = [reviewer, w.chat].find((id) => id && nodes.some((x) => x.id === id));
  if (chat) return { do: "open", chat, label: "Open the chat" };
  return w.why === "blocked" || w.why === "declined" ? { do: "row", key: w.key, label: "Read the report" } : null;
}

export function teamPage(input: TeamPageInput): TeamPageWords {
  return input.run ? ofRun(input, input.run) : byHand(input);
}

// ── A team that works to the end ───────────────────────────────────────

function ofRun(input: TeamPageInput, run: TeamRun): TeamPageWords {
  const { state, nodes, calls: told, held = [], now } = input;
  const asksNow = (chat: string | null) => !!chat && !!nodes.find((x) => x.id === chat)?.attention;
  /** What of it the person paused: the chat, or only the link to it. */
  const pausedAt = (chat: string | null) => state.nodes.find((p) => p.id === chat && p.paused) ? { id: chat!, link: false }
    : state.edges.filter((e) => e.paused && e.tasksTo === chat).map((e) => ({ id: e.id, link: true }))[0];
  // A question first: a message meant for the chat would answer it. The
  // checks that need an OK stop no chat, so they come after what does.
  const waiting = input.waiting.filter((w) => !(w.key.startsWith("wake-") && asksNow(w.chat)))
    .map((w) => (w.why === "chatPaused" ? { ...w, say: pausedAt(w.chat)?.link ? "Its link is paused" : "Its messages are stopped" } : w))
    .sort((a, b) => Number(a.key === "allow") - Number(b.key === "allow"));
  const calls = told.filter((c) => !waiting.some((w) => w.why === "chatPaused" && w.chat === c.chat));
  // What is left to look at, and changed checks, have fuller words of their own.
  const own = waiting.filter((w) => (isLook(w) && w.why !== "chatPaused") || w.key.startsWith("checks-"));
  const asks = waiting.filter((w) => !own.includes(w));
  const { tasks, taskAt } = teamTasks(run, state, asks, calls.filter((c) => !own.some((w) => w.chat === c.chat && w.say === c.say)), WAITS);
  const screen = { asks: nodes, items: state.items, before: state.before, held };
  const line = runLine(run, screen);
  const slotOf = (w: Waiting) => run.slots.find((s) => w.key === `place-${s.slot}` || w.key === `still-${s.slot}` || (!!w.chat && s.chat === w.chat));

  const chatRow = (s: RunSlot): TeamRow => {
    const w = waiting.find((x) => slotOf(x) === s);
    const at = (s.state === "on" && s.chat) || run.state === "finished" ? placeSays(state, s, { asks: nodes, held, calls }) : null;
    // Another chat waits for the person: this one has nothing to do.
    const idle = s.part === "lead" && line.tone === "look" && run.state === "on";
    const words = w ? w.say : run.state === "paused" ? "Paused" : at ? (idle ? "Nothing to do now" : at.words) : placeWords(s);
    const moves = s.state === "messaging" || s.state === "toMessage" || s.state === "opening" || (s.state === "held" && s.why === "settingUp") || (s.part === "lead" && line.tone === "work" && s.state === "on");
    return { id: s.slot, what: mapName(run, s), who: `${s.provider} · ${words}`, by: s.provider, say: words, asks: waiting.filter((x) => slotOf(x) === s).map((x) => x.key), mark: w ? "needs-you" : moves && run.state === "on" ? "working" : "quiet", chat: s.chat, slot: s };
  };
  const rows: TeamRow[] = tasks.map((t) => {
    // Held up by another chat, its reviewer: that one is named, and opened.
    const about = asks.filter((w) => taskAt(w) === t);
    const other = about.some((w) => w.chat === t.chat) || t.words !== WAITS ? undefined : about[0];
    const at = other && slotOf(other);
    const by = at ?? t.slot;
    const who = at ? mapName(run, at) : doer(t.slot);
    return { id: t.id, what: firstLine(t.text), full: t.text, who: `${who} · ${at ? other!.say : t.words}`, by: who, say: at ? other!.say : t.words, asks: waiting.filter((w) => taskAt(w) === t).map((w) => w.key), mark: MARK[t.tone], chat: (at ? at.chat : t.chat) ?? null, slot: by };
  });
  if (!tasks.length && !run.ready) rows.push(...run.slots.filter((s) => s.state !== "gone" || waiting.some((w) => slotOf(w) === s)).map(chatRow));
  // Whatever waits is marked somewhere: on its task, else on a line of its own.
  for (const w of waiting) {
    const s = slotOf(w);
    if (taskAt(w) || (s && rows.some((r) => r.id === s.slot))) continue;
    if (s) rows.push(chatRow(s));
    else rows.push({ id: w.key, what: w.key === "allow" ? "The project’s checks" : name(w.who), who: w.say, by: "", say: w.say, asks: [w.key], mark: "needs-you", chat: w.chat });
  }
  return { ...says(), rows, chats: run.slots.filter((s) => s.state !== "gone" || waiting.some((w) => slotOf(w) === s)).map(chatRow),
    presses: new Map(waiting.map((w) => [w.key, settles(run, w) ?? (run.ready && isLook(w) && w.why !== "chatPaused" ? placeOf(w, run, nodes) ?? rowPress(w) : waits(w).press)])) };

  function whoIs(slot: RunSlot, task = taskAt({ chat: slot.chat, say: "" })): string {
    return named(run, slot, task);
  }

  function says(): Says {
    if (run.state === "paused") return paused(input, run, line.detail, whoIs);
    if (run.ready) return over({ ...input, waiting }, run, tasks, (w) => { const s = slotOf(w); return s ? whoIs(s, taskAt(w)) : name(w.who); });
    // A thing to look at is for the end, unless the team waits for it.
    const now = waiting.filter((w) => !isLook(w) || w.why === "chatPaused");
    // What a chat asks comes before one that only stands still.
    const first = now[0] && standsStill(now[0]) ? (now.find(isQuestion) ?? now[0]) : now[0];
    if (first) return waits(first);
    if (line.tone === "look") return { head: "The team waits for you.", sub: "The chat that plans says what for.", press: { do: "lead", label: "Open the chat" } };
    return run.blocks?.length ? stopped(run.blocks, atWork()) : atWork();
  }

  function isQuestion(w: Waiting): boolean {
    const slot = slotOf(w);
    return w.key.startsWith("ask-") || (slot?.state === "held" && ["trust", "permission", "question"].includes(slot.why ?? ""));
  }

  function standsStill(w: Waiting): boolean {
    return w.key.startsWith("still-") || held.some((h) => h.why === "still" && w.key === `wake-${h.to}`);
  }

  function waits(w: Waiting): Says {
    const slot = slotOf(w);
    const task = taskAt(w);
    const who = slot ? whoIs(slot, task) : name(w.who);
    const press = rowPress(w);
    const { head, rest } = sayOf(who, w.what);
    const own = w.key.startsWith("checks-") ? asksToRun(run.after.find((a) => w.key === `checks-${a.task}`)) : null;
    if (own) return { head: task ? own.head.replace(/this task\?$/, `${taskName(task.text)}?`) : own.head, sub: own.rest, press: { do: "answers", key: w.key, label: "Decide…" } };
    if (w.key.startsWith("checks-")) return { head: head.replace(/^This task/, task ? taskName(task.text) : "A task"), sub: rest, press: { do: "answers", key: w.key, label: "Decide…" } };
    if (slot?.state === "held" && slot.why === "trial") return { head, sub: "Stop the team first. Then you can allow it here.", press: { do: "stop", label: "Stop the team" } };
    const stopped = w.why === "chatPaused" ? pausedAt(w.chat) : undefined;
    if (stopped) {
      const it = who.replace(/^The /, "the ");
      return { head: stopped.link ? `You paused the link to ${it}.` : `You stopped the messages of ${it}.`, sub: `The team waits until you resume ${stopped.link ? "it" : "them"}.`,
        press: { do: "unpause", id: stopped.id, label: stopped.link ? "Resume this link" : "Resume its messages" } };
    }
    const why = held.find((h) => h.to === w.chat && w.key === `wake-${w.chat}`)?.why;
    if (why && slot) {
      const hand = slot.part === "lead" ? null : inHand(run, state, slot.slot);
      const sent = hand && state.items.some((i) => i.id === hand.item && i.status === "sent");
      const its = task ?? tasks.find((t) => t.id === hand?.task);
      const reason = w.what.replace(/^Something waits for it\. /, "");
      const message = helps(input, w.chat);
      if (why === "still" && [STILL, STILL_ON].includes(w.what)) {
        const still = w.what === STILL_ON ? "Only something in the background still runs." : its && slot.part === "worker" ? "" : its ? `It still has ${taskName(its.text)}.` : "It has something open.";
        return { head: `${whoIs(slot, its)} hasn’t moved for some minutes.`, sub: join(still, "Open its chat to see why."), press };
      }
      if (sent && its) {
        const step = slot.part === "reviewer" ? "its review" : hand.item === its.id ? taskName(its.text) : `the fix of ${taskName(its.text)}`;
        return { head: `${slot.part === "reviewer" ? who : doer(slot)} hasn’t started ${step}.`, sub: join(/[.!?]$/.test(reason) ? reason : `${reason}.`, message), press };
      }
      return { head, sub: join(rest, message), press };
    }
    const answers = isQuestion(w);
    const limit = LIMIT.exec(w.what);
    if (limit) return { head: `${who} reached its plan’s limit.`, sub: resets(limit), press };
    // The head names the task already.
    const then = slot?.state === "held" && slot.why === "signIn" ? "It goes on once you signed in." : answers ? "It goes on once you answer."
      : w.second?.button === "Go without it" ? "You can also go on without it, in Details." : task && slot?.part !== "worker" && !w.key.startsWith("place-") ? firstLine(task.text) : "";
    return { head, sub: rest || then, press };
  }

  /** The others go on meanwhile: that comes after what waits for an answer. */
  function stopped(blocks: readonly RunBlock[], meanwhile: Says): Says {
    const [first] = blocks;
    const name = taskName(state.items.find((i) => i.id === first.task)?.text ?? "A task");
    const head = blocks.length > 1 ? `${blocks.length} tasks wait for your answer.` : `${name} waits for your answer.`;
    return { ...meanwhile, head, sub: join(meanwhile.head, meanwhile.sub === CALM ? "" : meanwhile.sub.replace(` ${CALM}`, "")), press: { do: "settle", task: first.task, label: "Decide…" } };
  }

  function atWork(): Says {
    const left = wakesLeft(run);
    const last = ending(rows.filter((r) => r.mark === "needs-you").length - (run.blocks?.length ?? 0), input.toRead);
    const calm = left <= 3 ? join(`${n(left, "turn")} left.`, last !== CALM && last) : last;
    const say = (head: string, ...sub: (string | false | null | undefined)[]) => ({ head, sub: join(...sub, calm), press: null });
    if (run.slots.some(preparing)) {
      const of = parts(run).length, ready = of - run.slots.filter(preparing).length;
      return say("Opening the chats.", `${ready} of ${of} ${ready === 1 ? "is" : "are"} ready.`);
    }
    const all = tasksIn(run, screen);
    const planner = doer(run.slots.find((s) => s.part === "lead"));
    if (!all) return say(`${planner} is planning the work.`, "Its tasks show up here.");
    const reviewer = doer(run.slots.find((s) => s.part === "reviewer" && s.state !== "gone") ?? run.slots.find((s) => s.part === "reviewer"));
    const going = tasks.filter((t) => t.after ? t.after.stage !== "done" && (t.after.stage !== "working" || t.tone === "work") : t.tone === "work");
    const counted = (head: string, count: string): Says => ({ ...say(head, count), count });
    if (going.length > 1) return counted(`${going.length} tasks are under way.`, `${tasksDone(run)} of ${all} done.`);
    const [one] = going;
    if (!one) {
      const next = tasks.find((t) => t.tone === "off" && !t.after && t.item?.status !== "cancelled");
      if (next) return say(wokenOnly(state.items, next.id) ? `${doer(next.slot)} is about to start ${taskName(next.text)}.` : `${taskName(next.text)} is next.`);
      return counted(`${planner} is looking at what was done.`, `${tasksDone(run)} of ${n(all, "task")} done.`);
    }
    const task = taskName(one.text), at = state.items.find((i) => i.id === (one.after?.now ?? one.id));
    const taken = !!at && at.status !== "sent";
    const time = taken && working(at.receivedAt, now);
    switch (one.after?.stage) {
      case "reported": case "checking": case "asksChecks": return say(`Plyloft is checking ${task}.`);
      case "reviewing": return taken ? say(`${reviewer} is reviewing ${task}.`, time) : say(`${reviewer} is about to review ${task}.`);
      case "fixing": return say(`${doer(one.slot)} is ${taken ? "" : "about to start "}fixing ${task}.`, `Fix ${one.after.round} of ${run.limits.rounds + (one.after.more ?? 0)}.`);
      default: return say(`${doer(one.slot)} is working on ${task}.`, time);
    }
  }
}

/** What the person can send a chat Plyloft can't place. Nothing while it asks
 *  something: the message would answer that. Nothing either for one whose
 *  version is what keeps it out (`changed` is said only past that). */
export function helps({ held = [], state, nodes, run }: Pick<TeamPageInput, "held" | "state" | "nodes" | "run">, chat: string | null): string {
  const why = held.find((h) => h.to === chat)?.why, peer = state.nodes.find((p) => p.id === chat);
  if (!peer || nodes.find((x) => x.id === chat)?.attention) return "";
  const given = run?.trials[peer.provider as keyof TeamRun["trials"]];
  const allowed = !peer.trial || (!!given && (given.newer || given.version === peer.version));
  return why === "changed" || (why === "unverified" && peer.capable && allowed) ? PROVE_IT : "";
}

/** "Paused · your plan's limit resets at 3pm": when, in the AI's own words. */
const LIMIT = /^Paused · your plan['’]s limit resets (.+)$/;
const resets = (limit: RegExpExecArray) => `It resets ${limit[1]}.`;

function paused({ nodes, resume, changed, reading }: TeamPageInput, run: TeamRun, detail: string, whoIs: (s: RunSlot) => string): Says {
  const full = run.why === "usageLimit" ? run.slots.find((s) => nodes.some((x) => x.id === s.chat && (x.chat === "usageLimit" || LIMIT.test(x.attention ?? "")))) : undefined;
  const limit = full && LIMIT.exec(nodes.find((x) => x.id === full.chat)?.attention ?? "");
  return {
    head: full ? `${whoIs(full)} reached its plan’s limit.` : run.why ? PAUSED_SAYS[run.why] : "This team is paused.",
    sub: join(limit && resets(limit), detail),
    press: resume ? { do: "resume", label: resume } : changed ? CHANGES : reading ? null : END,
  };
}

function over({ waiting, changed, nodes, reading }: TeamPageInput, run: TeamRun, tasks: readonly TeamTask[], whoOf: (w: Waiting) => string): Says {
  const lead = run.slots.find((s) => s.part === "lead");
  const summary: TeamPress | null = lead?.chat || lead?.pty ? { do: "lead", label: "Read the summary" } : null;
  const result: TeamPress | null = changed ? CHANGES : summary;
  // What was done comes first; to end it is in its menu as well.
  const main = result ?? (reading ? null : END);
  const first = waiting[0];
  if (first) {
    const head = run.look.length ? `${runLine(run).head}.` : "The team has finished.";
    const about = tasks.find((t) => t.id === first.task);
    if (waiting.length > 1 && !(about && waiting.every((w) => w.task === about.id))) return { head, sub: join("They are marked below.", summary && `${lead?.provider ?? "Claude"} says what is left.`), press: summary ?? main };
    if (!isLook(first)) {
      const { head: asks, rest } = sayOf(whoOf(first), first.what);
      return { head, sub: join(asks, rest), press: rowPress(first) ?? main };
    }
    const said = waiting.map((w) => `${w.what.replace(/\.$/, "")}.`).join(" ");
    return { head, sub: about ? `${taskName(about.text)}: ${said[0].toLowerCase()}${said.slice(1)}` : said, press: settles(run, first) ?? placeOf(first, run, nodes) ?? main };
  }
  if (!tasks.length) return { head: "The team has finished.", sub: "No task was needed.", press: main };
  const { done, fine, reviewed, checked } = outcomeOf(tasks);
  const taken = done.filter((t) => t.after?.taken).length;
  if (taken && taken + fine.length === done.length) return { head: "The team has finished.", sub: done.length === 1 ? "You took the task as it is. It wasn’t approved." : `You took ${taken} of ${done.length} tasks as ${taken === 1 ? "it is" : "they are"}, not approved. The others went well.`, press: main };
  if (!done.length || fine.length < done.length) {
    const look = result ? ", so have a look." : ".";
    return { head: "The team has finished.", sub: taken ? `You took ${taken} of ${done.length} tasks as ${taken === 1 ? "it is" : "they are"}, not approved. ${done.length - fine.length - taken} of the others ${done.length - fine.length - taken === 1 ? "wasn’t" : "weren’t"} fully checked${look}` : fine.length ? `${done.length - fine.length} of ${n(done.length, "task")} ${done.length - fine.length === 1 ? "wasn’t" : "weren’t"} fully checked${look}`
      : done.some((t) => t.after?.checks === "passed" || t.after?.review === "approve") ? `The work wasn’t fully checked${look}` : `Nothing was checked or reviewed${look}`, press: main };
  }
  const who = run.slots.find((s) => s.part === "reviewer")?.provider ?? "The reviewer";
  return {
    head: done.length === 1 ? "The task is ready." : done.length === 2 ? "Both tasks are ready." : `All ${done.length} tasks are ready.`,
    sub: reviewed && checked ? `The project’s checks passed, and ${who} found no problems.`
      : reviewed ? `${who} reviewed ${done.length === 1 ? "it" : "them"} and found no problems.`
      : checked ? "The project’s checks passed. Nobody reviewed the changes." : "Each was checked or reviewed, and went well.",
    press: main,
  };
}

// ── A team made by hand ────────────────────────────────────────────────

/** The map numbers its chats, this page has no numbers. */
const name = (who: string) => who.replace(/^#\d+ /, "");

/** Whoever gives tasks and has chats that take them. */
export const handLeads = (state: ConnectState) => orchestrators(state).filter((p) => takersOf(state, p.id).length > 0);

function byHand({ state, nodes, waiting, calls, listening, now, toRead, ended, relinked, board }: TeamPageInput): TeamPageWords {
  const calm = ending(0, toRead);
  const leads = orchestrators(state), team = teamOf(state);
  const called = (id: string) => nodes.find((x) => x.id === id)?.name ?? "A closed chat";
  const given = state.items.filter((i) => i.kind === "task" && leads.some((p) => p.id === i.from)).reverse();
  const askOf = (i: Item) => plyloftAsk(i, state.items);
  const textOf = (i: Item) => askOf(i)?.about ?? i.text;
  // Nothing waits while all links are paused, as on the map.
  const callOf = (i: Item) => state.paused ? undefined : calls.find((c) => c.chat === i.to[0] && (c.task ? c.task === i.id : taskOpen(i)));
  const asked = (c: Call) => waiting.filter((w) => w.chat === c.chat && (w.task ?? null) === (c.task ?? null)).map((w) => w.key);
  // A review or a fix that is over is part of its task, as while a team works.
  const tasks = given.filter((i) => taskOpen(i) || callOf(i) || !askOf(i));
  const rows: TeamRow[] = tasks.map((i) => {
    const going = i.status === "received" || i.status === "accepted", step = going ? askOf(i)?.step : undefined;
    const call = callOf(i), stops = state.paused && taskOpen(i);
    const by = called(i.to[0]), say = call ? call.say : stops ? "Paused" : step ? (step === "review" ? "Being reviewed" : "Being fixed") : STAGE[i.status] ?? "Over";
    return { id: i.id, what: firstLine(textOf(i)), full: textOf(i), who: `${by} · ${say}`, by, say, asks: call ? asked(call) : [], chat: i.to[0],
      mark: call ? "needs-you" : !stops && going ? "working" : "quiet" };
  });
  /** At work, also between two messages; else what it waits for. */
  const doing = (id: string): { works?: true; say: string } | null => {
    const chat = nodes.find((x) => x.id === id)?.chat;
    if (chat === "working" || chat === "background" || openTasksOf(state, id).some((i) => i.status !== "sent")) return { works: true, say: "Working" };
    const open = state.items.filter((i) => i.kind === "task" && i.from === id && taskOpen(i));
    if (open.length) return { say: open.length === 1 ? `Waits for ${taskName(textOf(open[0]))}` : `Waits for ${open.length} tasks` };
    return isListening(state, id) && !leads.some((p) => p.id === id) ? { say: "Waits for a task" } : null;
  };
  const chatRow = (id: string): TeamRow => {
    const call = state.paused ? undefined : calls.find((c) => c.chat === id);
    const by = leads.some((p) => p.id === id) ? "Gives the tasks" : "Takes tasks";
    const does = call || state.paused ? null : doing(id);
    const say = call?.say ?? does?.say ?? "";
    return { id, what: called(id), who: [by, say].filter(Boolean).join(" · "), by, say, asks: call ? asked(call) : [], chat: id, mark: call ? "needs-you" : does?.works ? "working" : "quiet" };
  };
  for (const p of team) if (!tasks.length || (!state.paused && calls.some((c) => c.chat === p.id) && !tasks.some((i) => i.to[0] === p.id && callOf(i)))) rows.push(chatRow(p.id));
  return { ...says(), rows, chats: team.map((p) => chatRow(p.id)), presses: new Map(waiting.map((w) => [w.key, rowPress(w)])) };

  function says(): Says {
    if (state.paused) return { head: "All links are paused.", sub: "Its chats don’t talk until you resume them.", press: { do: "links", label: "Resume links" } };
    const [first] = waiting;
    if (first) {
      const chat = name(first.who), task = state.items.find((i) => i.id === (first.task ?? first.item) && i.kind === "task");
      const press = rowPress(first);
      if (task && first.key === task.id && askOf(task)?.step !== "review") {
        const said = { completed: `says ${taskName(textOf(task))} is done`, blocked: `says it can’t go on with ${taskName(textOf(task))}`, declined: `turned down ${taskName(textOf(task))}` }[task.status as "completed"];
        if (said) return { head: `${chat} ${said}.`, sub: "That is its own word: nothing was checked.", press };
      }
      const limit = LIMIT.exec(first.what);
      // By its task where it has one, as its row and its tile are.
      const on = tasks.find((i) => i.to[0] === first.chat && (task ? i === task : i.status === "received" || i.status === "accepted"));
      const who = on ? taskName(textOf(on)) : chat;
      if (limit) return { head: `${who} reached its plan’s limit.`, sub: resets(limit), press };
      const { head, rest } = sayOf(who, first.what);
      return { head, sub: rest || (first.key.startsWith("ask-") ? "It goes on once you answer." : task && !on ? firstLine(textOf(task)) : ""), press };
    }
    if (listening.stopped.length) return { head: `${listeningWords({ stopped: listening.stopped, soon: [] })}.`, sub: `${listening.stopped.length > 1 ? "Each chat’s" : "Its"} own message goes to it again, only where the prompt is empty. It uses your plan.`, press: { do: "listen", label: "Start listening" } };
    const soon = listening.soon.filter((s) => !s.timed);
    if (soon.length) return { head: `${listeningWords({ stopped: [], soon })}.`, sub: "One press keeps it going, with nothing typed.", press: { do: "listen", label: "Keep listening" } };
    const going = tasks.filter((i) => i.status === "received" || i.status === "accepted");
    if (going.length > 1) return { head: `${going.length} tasks are under way.`, sub: calm, press: null };
    if (going.length) return { head: `${called(going[0].to[0])} is ${{ review: "reviewing", fix: "fixing", task: "working on" }[askOf(going[0])?.step ?? "task"]} ${taskName(textOf(going[0]))}.`, sub: join(working(going[0].receivedAt, now), calm), press: null };
    const next = tasks.find((i) => i.status === "sent");
    if (next) return { head: `${taskName(textOf(next))} is next.`, sub: `${called(next.to[0])} has it. ${calm}`, press: null };
    const quiet = team.some((p) => {
      const chat = nodes.find((x) => x.id === p.id)?.chat;
      return chat !== "working" && chat !== "background" && !isListening(state, p.id) && !openTasksOf(state, p.id).length;
    });
    const asked = called(leads[0]?.id ?? ""), askNext = `Ask ${asked} for the next task, in its chat.`;
    if (ended && leads.some((p) => p.id === ended.lead) && !given.some((i) => i.created > ended.at)) return { head: "The team has ended.", sub: `Its chats are still open and linked. ${askNext}`, press: null };
    const cards = (state.proposals ?? []).filter((p) => leads.some((x) => x.id === p.from));
    const line = cards.some((p) => p.id === state.cardRun?.proposal) ? lineTitle(state.cardRun, now, board) : null;
    // A chat that waited for tasks, or proposed cards, had its first message.
    const begun = given.length > 0 || cards.length > 0 || team.some((p) => state.waits?.[p.id]);
    if (!begun && quiet && state.edges.some((e) => relinked?.has(e.id))) return { head: "Its links are back.", sub: `${askNext} A chat that isn’t listening needs its message again.`, press: { do: "start", label: "Start the chats" } };
    if (!begun && quiet) return { head: "This team isn’t started yet.", sub: "Each chat needs its first message from you.", press: { do: "start", label: "Start the chats" } };
    if (line) return { head: line.head, sub: [line.sub, askNext].filter(Boolean).join(" "), press: null };
    return { head: NO_TASK, sub: `Ask ${asked} for the next one, in its chat.`, press: null };
  }
}
