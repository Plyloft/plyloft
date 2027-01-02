import { accountWords, type AccountRows } from "./connectAccounts";
import type { ConnectState, Item, Provider, RunAfter, RunConsent, RunLook, RunPart, RunPick, RunSlot, RunTrials, SlotWhy, TeamRun } from "./connectIpc";
import type { RunTools } from "./connectRunIpc";
import { clock } from "./connectListening";
import { FIX_ROUND_CAP } from "./fixRoundCheck";
import { modelWords, samePick } from "./connectModels";
import { FALLBACK_CATALOG, type ModelCatalog } from "./modelCatalog";
import { STILL_WORDS } from "./connectStill";
import { waitsForPerson } from "./connectWaking";
import { TAKEN_AS_IS, CHECKS_LEFT_OUT, checksLeftOut, checksWords, RUN_LOOK, asksChecksWords, asksToRun, RUN_PAUSED, SLOT_WAITS, stepWoken, WOKEN } from "./teamRunWords";

// What a team's state says to the person, in words. Nothing here decides
// anything: the backend says what the state is.

export const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const PROGRAM: Record<Provider, string> = { Claude: "Claude Code", Codex: "Codex" };
/** Who receives what that chat reads. */
export const COMPANY: Record<Provider, string> = { Claude: "Anthropic", Codex: "OpenAI" };
export const PART: Record<RunPart, string> = { lead: "Plans the work", worker: "Does the work", reviewer: "Reviews it" };

// The same ceilings as `run.rs`, which has the last word.
export const MAX_CHATS = 12;
export const MAX_WORKERS = 5;
export const MAX_WAKES = 40;
export const MAX_HOURS = 12;
export const GOAL_BYTES = 4000;

export const wakesLeft = (run: TeamRun) => Math.max(0, run.limits.wakes - run.used.wakes);
export const msLeft = (run: TeamRun) => Math.max(0, run.limits.hours * 3_600_000 - run.used.ms);
export function lasts(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "less than a minute";
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return [h && n(h, "hour"), m && n(m, "minute")].filter(Boolean).join(" ");
}

/** Resume opens it again when it isn't here, as `resume_run` does: the chat
 *  that plans also when the person closed it. */
export const comesBack = (s: Pick<RunSlot, "closed" | "part">) => !s.closed || s.part === "lead";

/** What Resume can still add, and whether that is enough to go on. */
export function moreFor(run: TeamRun): { wakes: number; hours: number } | null {
  const more = { wakes: Math.min(10, MAX_WAKES - run.limits.wakes), hours: Math.min(2, MAX_HOURS - run.limits.hours) };
  if ((!wakesLeft(run) && more.wakes <= 0) || (msLeft(run) < 60_000 && more.hours <= 0)) return null;
  return { wakes: Math.max(0, more.wakes), hours: Math.max(0, more.hours) };
}
export const moreWords = (more: { wakes: number; hours: number }) =>
  [more.wakes && n(more.wakes, "turn"), more.hours && n(more.hours, "hour")].filter(Boolean).join(" and ");

/** Its own copy is still being made ready: nothing for the person to do. */
export const preparing = (s: RunSlot) => s.state === "toOpen" || s.state === "opening" ||
  (s.state === "held" && s.why === "settingUp") || ((s.state === "toMessage" || s.state === "messaging") && !s.chat);

export type RunTone = "work" | "ok" | "look" | "off";
export interface RunLine { tone: RunTone; head: string; detail: string }

/** The chats on screen, with what each asks the person, if anything. */
type Asks = readonly { id: string; attention?: string; chat?: string }[];
interface OnScreen { asks?: Asks; items?: readonly Item[]; before?: ConnectState["before"]; held?: readonly { to: string; why: unknown }[] }
/** Tasks the planner gave that Plyloft doesn't follow yet: not started, or
 *  not reported. A review or a fix belongs to its task. */
export function givenTasks(run: TeamRun, items: readonly Item[]): Item[] {
  const lead = run.slots.find((s) => s.part === "lead")?.chat;
  const chats = new Set(run.slots.map((s) => s.chat));
  const followed = new Set(run.after.flatMap((a) => [a.task, a.now]));
  return items.filter((i) => i.kind === "task" && (i.origin as string) !== "plyloft" && i.from === lead && chats.has(i.to[0]) && !followed.has(i.id));
}
/** Tasks given before a restart that wait for their chat: nobody has them in
 *  hand, and they aren't lost. */
export const keptTasks = (run: TeamRun | null | undefined, before: ConnectState["before"]) =>
  (before ?? []).filter((t) => t.state === "toResume" && !!t.slot && !!run?.slots.some((s) => s.slot === t.slot) && !afterOf(run, t.id));
/** Every task there is to do: a withdrawn one isn't. */
export const tasksIn = (run: TeamRun, { items = [], before }: OnScreen) => {
  const kept = keptTasks(run, before);
  return run.after.length + kept.length + givenTasks(run, items).filter((i) => i.status !== "cancelled" && !kept.some((k) => k.id === i.id)).length;
};
const needsPerson = (s: RunSlot) => s.state === "held" && !!s.why && !BY_ITSELF.includes(s.why);
/** Nobody plans while the chat that plans waits for the person. */
const planWaits = (run: TeamRun, now: OnScreen) => {
  const { asks = [], held = [] } = now;
  const lead = run.slots.find((s) => s.part === "lead");
  // Its goal comes once a chat that does the work is ready.
  const workers = run.slots.filter((s) => s.part === "worker" && s.state !== "gone");
  const nobody = lead?.state === "toMessage" && workers.length > 0 && workers.every(needsPerson);
  return !tasksIn(run, now) && !!lead && (nobody || needsPerson(lead) || asks.some((a) => a.id === lead.chat && !!a.attention) || held.some((h) => h.to === lead.chat && h.why === "still"));
};

/** Over, and not done: nobody finished it. */
const UNDONE: readonly RunLook["what"][] = ["noAnswer", "lost", "blocked", "declined"];
export const tasksDone = (run: TeamRun) => run.after.filter((a) => a.stage === "done" && !run.look.some((l) => l.task === a.task && UNDONE.includes(l.what))).length;
/** No task is in anybody's hand, and a place waits for the person: the
 *  backend doesn't call that finished, and it isn't work either. */
const stands = (run: TeamRun, now: OnScreen) => {
  const lead = run.slots.find((s) => s.part === "lead")?.chat;
  return run.after.length > 0 && run.after.every((a) => a.stage === "done") && tasksIn(run, now) === run.after.length &&
    run.slots.some(needsPerson) &&
    !now.asks?.some((a) => a.id === lead && a.chat === "working");
};

/** Every chat that could go on asks the person something or is held for them:
 *  the others have nothing in hand, and Plyloft looks at no finished work. */
const allWait = (run: TeamRun, { asks = [], items = [], held = [] }: OnScreen) => {
  const chats = run.slots.filter((s) => s.state !== "gone");
  const seen = (s: RunSlot) => asks.find((a) => a.id === s.chat);
  const waits = (s: RunSlot) => needsPerson(s) || (!!s.chat && (!!seen(s)?.attention || held.some((h) => h.to === s.chat && waitsForPerson(h.why))));
  const workers = chats.filter((s) => s.part === "worker");
  const has = (s: RunSlot) => items.some((i) => i.kind === "task" && i.to[0] === s.chat && ["sent", "received", "accepted"].includes(i.status));
  const rests = (s: RunSlot) => s.state === "on" ? ["yourTurn", "background"].includes(seen(s)?.chat ?? "") && !has(s)
    // Its goal comes once a chat that does the work is ready.
    : s.part === "lead" && s.state === "toMessage" && workers.length > 0 && workers.every(waits);
  const goesOn = (a: RunAfter) => a.stage === "reported" || a.stage === "checking" ||
    ((a.stage === "working" || a.stage === "fixing") && !chats.some((s) => s.slot === a.slot && waits(s))) ||
    (a.stage === "reviewing" && !chats.some((s) => s.part === "reviewer" && waits(s)));
  return chats.some(waits) && chats.every((s) => waits(s) || rests(s)) && !run.after.some(goesOn);
};

/** What is going on, in one line, and what a person can want to know next. */
export function runLine(run: TeamRun, now: OnScreen = {}): RunLine {
  const left = wakesLeft(run);
  if (run.state === "paused") {
    const parts: string[] = [];
    if (run.finishing.length) parts.push(`${n(run.finishing.length, "chat is", "chats are")} finishing ${run.finishing.length === 1 ? "its" : "their"} turn, which still uses your plan.`);
    const more = run.spent && moreFor(run);
    if (run.spent) {
      parts.push(more ? `Nothing is left to use. Add ${moreWords(more)}?`
        : `It used all that one team can have: ${MAX_WAKES} turns or ${MAX_HOURS} hours. End it, then start another.`);
    } else parts.push(`${n(left, "turn")} and ${lasts(msLeft(run))} left.`);
    return { tone: run.why === "person" || run.why === "pausedAll" || run.why === "quit" ? "off" : "look", head: run.why ? RUN_PAUSED[run.why] : "Paused", detail: parts.join(" ") };
  }
  if (run.ready) {
    // Green says that something was looked at and went well.
    const taken = run.after.filter((a) => a.taken).length;
    const looked = !taken && run.after.some((a) => a.checks === "passed" || a.review === "approve");
    const chosen = run.after.some((a) => a.stage === "done" && checksLeftOut(run, a)) && `${CHECKS_LEFT_OUT}.`;
    return run.look.length
      ? { tone: "look", head: `Finished, with ${n(run.look.length, "thing")} to look at`, detail: chosen || "" }
      : { tone: looked ? "ok" : "off", head: "Ready for you", detail: ["Plyloft can’t tell whether the work is right, so have a look.", taken && `${n(taken, "task")} taken as ${taken === 1 ? "it is" : "they are"}, not approved.`, chosen].filter(Boolean).join(" ") };
  }
  // Three turns or fewer: worth knowing before it stops by itself.
  const detail = [left <= 3 && `${n(left, "turn")} left.`, run.until && `Stops by itself at ${clock(run.until)}.`].filter(Boolean).join(" ");
  const opening = run.slots.filter(preparing);
  if (opening.length) {
    const of = run.slots.filter((s) => s.state !== "gone").length;
    return { tone: "work", head: `Opening the chats: ${of - opening.length} of ${of}`, detail };
  }
  if (planWaits(run, now) || (allWait(run, now) && !tasksIn(run, now))) return { tone: "look", head: "Waiting for you", detail };
  const done = tasksDone(run);
  const all = tasksIn(run, now);
  if (stands(run, now) || allWait(run, now)) return { tone: "look", head: `Waiting for you: ${done} of ${n(all, "task")} done`, detail };
  return { tone: "work", head: all ? `Working: ${done} of ${n(all, "task")} done` : "Planning the work", detail };
}
export const runState = (run: TeamRun, now: OnScreen = {}) => run.state === "paused" ? "paused" : run.ready ? (run.look.length ? "look" : "ready") : run.slots.some(preparing) ? "opening" : planWaits(run, now) || stands(run, now) || allWait(run, now) ? "waits" : "working";

/** The chat that has the next step of a task (the work, its review, a fix) was
 *  only woken for it so far. */
export const wokenOnly = (items: Item[], task: string | undefined, after?: RunAfter) => {
  const at = after?.now ?? task;
  return items.some((i) => i.id === at && i.status === "sent" && i.woken === true);
};

/** What a chat of a team has in hand: the item it works on, or whose work
 *  Plyloft looks at, then the next, and the task that belongs to. */
export function inHand(run: TeamRun, state: Pick<ConnectState, "items" | "before">, slot: string): { item: string; task: string } | null {
  const place = run.slots.find((s) => s.slot === slot);
  const mine = (id: string | null | undefined) => !!place?.chat && state.items.some((i) => i.id === id && i.to[0] === place.chat);
  if (!place || place.part === "lead") return null;
  if (place.part === "reviewer") {
    const a = run.after.find((x) => x.stage === "reviewing" && mine(x.now));
    return a ? { item: a.now!, task: a.task } : null;
  }
  // One work at a time: the one not over, then the next.
  const going = run.after.find((a) => a.slot === slot && a.stage !== "done");
  if (going) return { item: mine(going.now) ? going.now! : going.task, task: going.task };
  const next = givenTasks(run, state.items).filter((i) => ["sent", "received", "accepted"].includes(i.status) && i.to[0] === place.chat).pop()?.id ??
    keptTasks(run, state.before).find((t) => t.slot === slot)?.id;
  return next ? { item: next, task: next } : null;
}

/** What a chat of a stopped team does, whatever it had in hand. Null: the team
 *  goes on. */
export const pausedWords = (run: TeamRun, chat: string | null | undefined): string | null =>
  run.state !== "paused" ? null : chat && run.finishing.includes(chat) ? "Finishing its turn" : "Paused";

/** A wake is tried a second time only in a team that works to the end, so only
 *  there the word for the first one is true until it is over. */
export function ownWakes(state: ConnectState): ConnectState {
  const lead = state.run?.slots.find((s) => s.part === "lead")?.chat;
  const own = (i: Item) => !!lead && (i.kind === "task" ? i.from : i.to[0]) === lead;
  return state.items.some((i) => i.woken && !own(i)) ? { ...state, items: state.items.map((i) => (i.woken && !own(i) ? { ...i, woken: false } : i)) } : state;
}
/** It goes between the chats of a team, and is the team's to pass on. */
export const inTeam = (run: TeamRun | null | undefined, item: Pick<Item, "status" | "from" | "to">) =>
  !!run && item.status !== "manual" && [item.from, ...item.to].every((id) => run.slots.some((s) => s.chat === id));

/** Where one task is, in a word or two, and its colour: the only place that
 *  decides them. Green says that all the person asked for was done and went
 *  well. With nothing asked there is nothing to call right: no colour.
 *  `waits`: what its chat needs the person for. `woken`: `wokenOnly`. */
export function taskWords(run: Pick<TeamRun, "checks" | "slots" | "look">, task: string, status: Item["status"] | undefined, after: RunAfter | undefined, waits: string | null = null, woken = false): { words: string; tone: RunTone } {
  const looks = run.look.filter((l) => l.task === task).map((l) => l.what);
  const look = (words: string) => ({ words, tone: "look" as const });
  const at = taskState(run, looks, status, after, waits, woken);
  // Its colour is never the person's over words that say all is well.
  return looks.length && at.tone !== "look" ? look(RUN_LOOK[looks[0]].split(". ")[0]) : at;
}
function taskState(run: Pick<TeamRun, "checks" | "slots">, looks: RunLook["what"][], status: Item["status"] | undefined, after: RunAfter | undefined, waits: string | null, woken: boolean): { words: string; tone: RunTone } {
  const look = (words: string) => ({ words, tone: "look" as const });
  if (looks.includes("noAnswer")) return look("No answer");
  if (looks.includes("lost")) return look("Maybe half done");
  if (status === "blocked") return look("Blocked");
  if (status === "declined") return look("Turned down");
  // Closed with its chat, and kept: it goes on when the chat is back.
  if (status === "cancelled" && after && after.stage !== "done") status = undefined;
  if (status === "cancelled") return { words: "Cancelled", tone: "off" };
  if (status === "expired") return look("No answer");
  if (waits) return look(waits);
  if (after?.stage === "asksChecks") return look(asksChecksWords(after));
  if (looks.includes("chatEnded")) return look("Its chat ended");
  switch (after?.stage) {
    case "reported": case "checking": return { words: "Being checked", tone: "work" };
    case "reviewing": return woken ? { words: stepWoken("reviewing"), tone: "off" } : { words: "Being reviewed", tone: "work" };
    case "fixing": return woken ? { words: stepWoken("fixing"), tone: "off" } : { words: "Being fixed", tone: "work" };
  }
  if (after?.stage !== "done" && status !== "completed")
    return status === "accepted" || status === "received" ? { words: "Working on it", tone: "work" } : { words: woken ? WOKEN : "Up next", tone: "off" };
  if (after?.taken) return { words: TAKEN_AS_IS, tone: "off" };
  if (after?.checks === "failed") return look("Checks failed");
  if (after?.review === "changes") return look("Review found problems");
  const checked = after?.checks === "passed", reviewed = after?.review === "approve";
  const noCheck = run.checks && !checked, noReview = !reviewed && run.slots.some((s) => s.part === "reviewer");
  const words = checked && reviewed ? "Checked and reviewed"
    : checked ? (noReview ? "Checked, not reviewed" : "Checked")
    : reviewed ? (noCheck ? "Reviewed, not checked" : "Reviewed")
    : noReview ? (noCheck ? "Not checked or reviewed" : "Not reviewed") : "Done, not checked";
  if (looks.includes("noChange")) return look("No changes made");
  return { words, tone: noCheck || noReview ? "look" : checked || reviewed ? "ok" : "off" };
}

/** Tasks of the team that aren't over: also one reported and still being
 *  checked, reviewed or fixed. Each once. */
export function openTasks(run: TeamRun, state: Pick<ConnectState, "items" | "before">): number {
  const going = new Set(run.after.filter((a) => a.stage !== "done").map((a) => a.task));
  // A fix or a review counts as its task, and so does one just given out.
  const lead = run.slots.find((s) => s.part === "lead")?.chat;
  for (const i of state.items) {
    if (i.kind !== "task" || !["sent", "received", "accepted"].includes(i.status)) continue;
    const after = afterOf(run, i.id);
    if (after || (lead && i.from === lead)) going.add(after?.task ?? i.id);
  }
  // Not those of teams before this one, which the project keeps too.
  for (const t of keptTasks(run, state.before)) going.add(t.id);
  for (const t of state.before ?? []) {
    const after = t.state === "toResume" ? afterOf(run, t.id) : undefined;
    if (after) going.add(after.task);
  }
  return going.size;
}

/** Plyloft closed it because its chat never answered: the chat reported nothing. */
export const unanswered = (run: TeamRun | null | undefined, task: string) => !!run?.look.some((l) => l.what === "noAnswer" && l.task === task);

/** A name for a place whose chat isn't on the canvas (yet). */
export function placeName(run: TeamRun, slot: RunSlot): string {
  if (slot.part !== "worker") return `${slot.provider}, ${slot.part === "lead" ? "planner" : "reviewer"}`;
  // "Claude 2" would read as another terminal's own name.
  return `${slot.provider}, worker ${run.slots.filter((s) => s.part === "worker").indexOf(slot) + 1}`;
}
/** The person's name for a chat, else its place: what it is called where it has no task: on its row, on its tile
 *  on the Map and, with the Wall on, everywhere else (`store/teamNames.ts`). */
export function mapName(run: TeamRun, slot: RunSlot): string {
  if (slot.called) return slot.called;
  if (slot.part !== "worker") return slot.part === "lead" ? "Planner" : "Reviewer";
  const workers = run.slots.filter((s) => s.part === "worker");
  return workers.length > 1 ? `Worker ${workers.indexOf(slot) + 1}` : "Worker";
}
export function placeWords(slot: RunSlot): string {
  switch (slot.state) {
    case "toOpen": return "Waits for its turn to open";
    case "opening": return "Opening";
    case "toMessage": case "messaging": return "Getting Plyloft’s message";
    case "held": case "gone": return slot.why ? SLOT_WAITS[slot.why] : "Not open";
    case "on": return "Open";
  }
}

/** Plyloft's work on a task, found by the task or by its fix or review. */
export const afterOf = (run: TeamRun | null | undefined, task: string | undefined): RunAfter | undefined =>
  task ? run?.after.find((a) => a.task === task || a.now === task) : undefined;

/** The reports of a run go to its orchestrator. The person reads the result. */
export const runReports = (run: TeamRun | null | undefined, items: readonly Item[]) => {
  const chats = new Set((run?.slots ?? []).map((s) => s.chat).filter(Boolean));
  return items.filter((i) => i.kind === "task" && ["completed", "blocked", "declined"].includes(i.status) &&
    (chats.has(i.from) || chats.has(i.to[0]) || !!afterOf(run, i.id))).map((i) => i.id);
};

export type NeedPress = "open" | "again" | "skip" | "runChecks" | "skipChecks" | "seeChecks" | "read" | "bring";
export interface RunNeed {
  key: string;
  slot: string | null;
  task: string | null;
  what: string;
  /** The first is the way on. */
  press: { do: NeedPress; label: string }[];
  /** The terminal's own row in the Inbox already says it. */
  inTerminal: boolean;
}
const IN_TERMINAL: readonly SlotWhy[] = ["trust", "signIn", "permission", "question"];
/** Over with nothing to do for the person. */
const BY_ITSELF: readonly SlotWhy[] = ["settingUp", "busy"];
/** It went away without the person having asked for that. */
const LOST: readonly SlotWhy[] = ["ended", "left", "failed", "noAnswer"];
const OPEN = { do: "open", label: "Open chat" } as const;
const AGAIN = { do: "again", label: "Try again" } as const;

const HIDDEN = "Its terminal isn’t shown since Plyloft’s window was loaded again. Opening it again ends the turn it is in";

/** Everything in a team that goes on only with the person, once each.
 *  `accounts`: to name the one that needs a sign-in, where there are several. */
export function runNeeds(run: TeamRun, accounts: AccountRows = null): RunNeed[] {
  const waits = (s: RunSlot, why: SlotWhy) => {
    const name = why === "signIn" && s.provider === "Claude" && s.account ? accountWords(accounts, s) : null;
    return SLOT_WAITS[why] + (name ? ` to ${name}` : "");
  };
  const rows: RunNeed[] = [];
  const row = (key: string, slot: string | null, task: string | null, what: string, press: RunNeed["press"], inTerminal = false) =>
    rows.push({ key, slot, task, what, press, inTerminal });
  const hidden = run.slots.filter((s) => s.hidden && s.chat);
  for (const s of hidden) row("place-" + s.slot, s.slot, null, HIDDEN, [{ do: "bring", label: "Open again" }]);
  if (run.state === "on") {
    for (const s of run.slots.filter((x) => !hidden.includes(x))) {
      const skip = s.part === "lead" ? [] : [{ do: "skip", label: "Go without it" } as const];
      const key = "place-" + s.slot;
      if (s.state === "gone" && s.why && LOST.includes(s.why) && !s.chat) row(key, s.slot, null, SLOT_WAITS[s.why], [{ do: "again", label: "Open again" }, ...skip]);
      if (s.state !== "held" || !s.why || BY_ITSELF.includes(s.why)) continue;
      if (IN_TERMINAL.includes(s.why)) row(key, s.slot, null, waits(s, s.why), [OPEN], true);
      else if (s.why === "text" || s.why === "sentence" || s.why === "noAnswer") row(key, s.slot, null, SLOT_WAITS[s.why], [OPEN, AGAIN]);
      // Plyloft looks again by itself: a press of the same adds nothing.
      else if (s.why === "unclear") row(key, s.slot, null, SLOT_WAITS[s.why], [OPEN, ...skip]);
      else if (s.why === "trial") row(key, s.slot, null, `${SLOT_WAITS.trial}. Press Stop: you can allow it there`, skip);
      else row(key, s.slot, null, SLOT_WAITS[s.why], [AGAIN, ...skip]);
    }
  }
  // Whatever the reason, nothing stands still in silence.
  for (const s of run.state === "on" ? run.still ?? [] : []) {
    const slot = run.slots.find((x) => x.slot === s.slot);
    if (!slot || slot.state === "on" || rows.some((r) => r.slot === s.slot)) continue;
    row("still-" + s.slot, s.slot, null, STILL_WORDS[s.what], [OPEN, ...(slot.part === "lead" ? [] : [{ do: "skip", label: "Go without it" } as const])]);
  }
  for (const a of run.after) {
    if (a.stage !== "asksChecks") continue;
    const own = asksToRun(a);
    if (own) {
      row("checks-" + a.task, a.slot, a.task, `${own.head} ${own.rest}`, [{ do: "runChecks", label: own.yes }, { do: "skipChecks", label: "Don’t run" }]);
      continue;
    }
    row("checks-" + a.task, a.slot, a.task, "This task changed the project’s checks. Look at them first: they run on this computer, without the chat’s own prompts",
      [{ do: "runChecks", label: "Run them" }, { do: "skipChecks", label: "Don’t run" }]);
  }
  if (run.checks && run.after.some((a) => a.checks === "notAllowed")) {
    row("allow", null, null, "The project’s checks need your OK. Until then they aren’t run", [{ do: "seeChecks", label: "Look" }]);
  }
  run.look.forEach((l, i) => {
    const after = l.task ? run.after.find((a) => a.task === l.task) : undefined;
    row(`look-${i}-${l.what}-${l.task ?? l.slot}`, l.slot, l.task, lookWords(l, after, run), [l.task ? { do: "read", label: "Read" } : OPEN]);
  });
  return rows;
}
function lookWords(look: RunLook, after: RunAfter | undefined, run: TeamRun): string {
  if (look.what === "checksNotRun" && after?.checks) return checksWords(after, run);
  if ((look.what === "findings" || look.what === "checksFailed") && after?.round) return `${RUN_LOOK[look.what]} after ${n(after.round, "fix", "fixes")}`;
  return RUN_LOOK[look.what];
}

/** The one Inbox row of a team, and nothing while it works. */
export function runNews(run: TeamRun): string | null {
  if (run.state === "paused") {
    return run.why && !["person", "pausedAll", "quit"].includes(run.why) ? `Team ${RUN_PAUSED[run.why].replace(/^P/, "p")}` : null;
  }
  if (!run.ready) return null;
  return run.look.length ? `Team finished, with ${n(run.look.length, "thing")} to look at` : "Team ready for you";
}

/** The same in the few words the Connect button has room for. */
export const runNewsShort = (run: TeamRun) => !runNews(run) ? ""
  : run.state === "paused" ? "Team paused" : run.look.length ? `Team: ${run.look.length} to look at` : "Team ready";

/** Why an AI that is here can't be in a team, or null. */
export const launcherWords = (tools: RunTools | null, provider: Provider) => tools?.[provider].state !== "launcher" ? null
  : `${PROGRAM[provider]} starts from a script here, so a team can’t use it. Reinstall ${PROGRAM[provider]}, then try again.`;
export const LAUNCHER_TIP = "Plyloft can’t tell which version runs.";

/** The versions Resume or Start has to ask about, and can't do anything with. */
export function trialsToAsk(tools: RunTools | null, providers: readonly Provider[], given: RunTrials = {}) {
  const ask: { provider: Provider; version: string }[] = [];
  const no: Provider[] = [];
  for (const provider of new Set(providers)) {
    const tool = tools?.[provider];
    if (tool && ["no", "missing", "launcher"].includes(tool.state)) no.push(provider);
    if (tool?.state === "trial" && tool.version && !given[provider]?.newer && given[provider]?.version !== tool.version) ask.push({ provider, version: tool.version });
  }
  return { ask, no };
}

export const chatsOf = (c: Pick<RunConsent, "workers" | "reviewer">) => 1 + c.workers.length + (c.reviewer ? 1 : 0);
/** What the wakes chosen are good for, counted as the backend counts them. */
export function wakesReach(c: Pick<RunConsent, "workers" | "reviewer" | "limits">) {
  const opens = chatsOf(c);
  const left = Math.max(0, c.limits.wakes - opens);
  const least = c.reviewer ? 2 : 1;
  const most = least + c.limits.rounds * least;
  return { opens, left, least, most, from: Math.floor(left / most), to: Math.floor(left / least) };
}
export function reachWords(c: Pick<RunConsent, "workers" | "reviewer" | "limits">): string {
  const r = wakesReach(c);
  const from = Math.max(1, r.from);
  return r.to < 1 ? "Too few turns for one task" : `About ${from === r.to ? n(r.to, "task") : `${from} to ${r.to} tasks`}. Stops after ${n(c.limits.hours, "hour")}.`;
}

/** Three sizes in place of four numbers. */
export type RunSize = "small" | "normal" | "large";
export const SIZES: Record<RunSize, { workers: number; limits: RunConsent["limits"] }> = {
  small: { workers: 1, limits: { extra: 0, wakes: 10, hours: 2, rounds: 2 } },
  normal: { workers: 2, limits: { extra: 2, wakes: 20, hours: 4, rounds: 2 } },
  large: { workers: 3, limits: { extra: 3, wakes: 40, hours: 8, rounds: 2 } },
};
export function sizeOf(c: Pick<RunConsent, "limits">): RunSize | null {
  const same = (l: RunConsent["limits"]) => (Object.keys(l) as (keyof typeof l)[]).every((k) => l[k] === c.limits[k]);
  return (Object.keys(SIZES) as RunSize[]).find((k) => same(SIZES[k].limits)) ?? null;
}
/** As many chats as that size has: the ones there, then those a smaller size
 *  had taken away (`before`, by place), then like the ones already chosen. */
export function withSize<T extends Pick<RunConsent, "workers" | "limits">>(c: T, size: RunSize, before: readonly RunPick[] = []): T {
  const { workers, limits } = SIZES[size];
  return { ...c, limits, workers: Array.from({ length: workers }, (_, i) => c.workers[i] ?? before[i] ?? c.workers[i % c.workers.length]) };
}

const listed = (all: string[]) => (all.length > 2 ? `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}` : all.join(" and "));
/** Who does what, as one says it. A model is named only where one was chosen,
 *  and the accounts where the chats aren’t all on the one new chats use. */
export function teamSentence(c: Pick<RunConsent, "lead" | "workers" | "reviewer" | "place" | "limits">, branch?: string, catalog: ModelCatalog = FALLBACK_CATALOG, rows: AccountRows = null): string {
  const mixed = [c.lead, ...c.workers, ...(c.reviewer ? [c.reviewer] : [])].some((p) => p.account);
  const on = (pick: RunPick) => {
    const words = [mixed && accountWords(rows, pick), modelWords(catalog, pick)].filter(Boolean).join(", ");
    return words ? ` (${words})` : "";
  };
  const kinds = c.workers.filter((w, i) => c.workers.findIndex((o) => samePick(o, w)) === i);
  const chats = listed(kinds.map((k) => n(c.workers.filter((w) => samePick(w, k)).length, `${k.provider} chat`) + on(k)));
  const does = `${chats} ${c.workers.length === 1 ? "does" : "do"} it`;
  const lead = `${c.lead.provider}${on(c.lead)} plans the work`;
  const who = c.reviewer ? `${lead}, ${does} and ${c.reviewer.provider}${on(c.reviewer)} reviews it.` : `${lead} and ${does}.`;
  const extra = c.limits.extra ? ` Up to ${n(c.limits.extra, "more chat")} can join.` : "";
  return `${who}${extra} ${c.place === "copies" ? `Each works in its own copy of the project${branch ? `, made from ${branch}` : ""}.` : "They all work in the project folder."}`;
}
/** What no list of texts says, after who receives them. */
const alsoReads = (one: boolean, who: string) => (one ? `It also receives what the ${who} read in the project.` : `Each also receives what its ${who} read in the project.`);
/** Who receives what, one sentence for each company, in the order of the work.
 *  A chat that joins later is on an AI that is here already (`open_chats`),
 *  and Resume keeps each chat's AI, so this stays true while the team runs. */
function receiveWords({ lead, workers, reviewer }: Pick<RunConsent, "lead" | "workers" | "reviewer">): string[] {
  const all = [lead, ...workers, ...(reviewer ? [reviewer] : [])].map((p) => p.provider);
  return [
    ...all.filter((p, i) => all.indexOf(p) === i).map((p) => {
      const plans = p === lead.provider, reviews = p === reviewer?.provider;
      const what = plans && reviews ? "the goal, every task with its changes, and every report" : plans ? "the goal, every task and every report" : reviews ? "every task and its changes, to review" : `the tasks of its chats${reviewer ? " and what the reviewer found in them" : ""}`;
      return `${COMPANY[p]} receives ${what}.`;
    }),
    alsoReads(all.every((p) => p === all[0]), "chats"),
  ];
}
type Checks = readonly { claude: boolean; text: string }[] | null;
const claudeChecks = (checks: Checks) => (checks ?? []).filter((c) => c.claude).map((c) => c.text);
/** A check that is a Claude command is a Claude session, whatever AI builds
 *  (`verify.rs`); a team leaves those out. `checks`: null while they can't be
 *  read. "" without one. */
export function claudeChecksWords(where: string, checks: Checks): string {
  if (!checks) return `If a check is a Claude command, ${COMPANY.Claude} receives what it reads in ${where}.`;
  const own = claudeChecks(checks);
  if (!own.length) return "";
  return `${COMPANY.Claude} receives what ${own.join(" and ")} ${own.length === 1 ? "reads" : "read"} in ${where}: ${own.length === 1 ? "that check is a Claude session" : "those checks are Claude sessions"}.`;
}
/** A company, or both, and all it receives: a row each, never behind Details. */
export type Receives = { who: string; what: string };
const row = (who: string, what: (string | false)[]): Receives => ({ who, what: what.filter(Boolean).join(", ") });
const companiesOf = (all: Provider[]) => all.filter((p, i) => all.indexOf(p) === i);
const LAST_LINES = "the last lines of a failed check";

/** Cards started together: who builds and who reviews each one. */
export type CardSides = { builds: Provider; reviews: Provider };
export function cardsReceive(cards: readonly CardSides[], checks: Checks): Receives[] {
  const companies = companiesOf(cards.flatMap((c) => [c.builds, c.reviews])), two = companies.length > 1;
  const own = claudeChecks(checks);
  const where = cards.length === 1 ? "the card’s copy" : "each card’s copy";
  const reads = !checks ? "what a check reads, if it is a Claude command" : own.length > 0 && `what ${listed(own)} ${own.length === 1 ? "reads" : "read"} in ${where}`;
  // Who builds gets a failed check's last lines (`checksDelivery.ts`), and
  // who reviews that work too (`review_context.rs`).
  const common = [`what ${two ? "their" : "its"} chats read in the project`, (!checks || checks.length > 0) && LAST_LINES];
  const rows = companies.map((p) => {
    const has = cards.filter((c) => c.builds === p || c.reviews === p).length, reviewed = cards.filter((c) => c.reviews === p).length;
    const texts = `the text of ${n(has, "card")}`, its = has === 1 ? "its" : "their";
    const mine = !reviewed ? [texts, `${its} review`]
      : reviewed === has ? [`${texts} and ${its} changes`]
      : [texts, `the changes of ${reviewed}`, `the review of the other${has - reviewed === 1 ? "" : ` ${has - reviewed}`}`];
    return row(COMPANY[p], [...mine, ...(two ? [] : common), p === "Claude" && reads]);
  });
  if (two) rows.push(row("Both", common));
  if (reads && !companies.includes("Claude")) rows.push(row(COMPANY.Claude, [reads]));
  return rows;
}
/** Who reviews them, when the card's own AI may be the only one here. */
function reviewerOf(cards: readonly CardSides[]): string {
  const reviewers = companiesOf(cards.map((c) => c.reviews)), [one] = reviewers;
  if (!cards.some((c) => c.builds === c.reviews)) return reviewers.length === 1 ? one : "the other AI";
  return companiesOf(cards.flatMap((c) => [c.builds, c.reviews])).length === 1 ? `another ${one} chat` : "another chat";
}
/** What Create and start opens, in one line. */
export function cardsStartWords(cards: readonly CardSides[], atOnce: number): string {
  const many = cards.length, by = companiesOf(cards.map((c) => c.builds));
  const chats = listed(by.map((p) => n(cards.filter((c) => c.builds === p).length, `${p} chat`)));
  const pace = atOnce >= many ? " now" : atOnce === 1 ? ", one at a time," : `, ${atOnce} at a time,`;
  return `${chats} ${many === 1 ? "builds it" : "build them"}${pace} and ${reviewerOf(cards)} reviews ${many === 1 ? "it" : "them"}, with your plans. Nothing is shipped.`;
}
/** The rest of what Create and start does, for who wants to read it. */
export function cardsMoreWords(cards: readonly CardSides[], checks: Checks, byItself: boolean): string[] {
  const own = claudeChecks(checks), any = !checks || checks.length > 0;
  return [
    `When a chat finishes, Plyloft presses Finish and check once: ${any ? "your checks run and " : ""}${reviewerOf(cards)} reviews the changes.`,
    byItself ? `If the review asks for changes, the chat gets up to ${FIX_ROUND_CAP} more rounds, each with another review.` : "If the review asks for changes, the card waits for you, as you set.",
    any && "If a check fails, the end of what it printed goes to the chat that built the card, and to the one that reviews it if it reviews that work.",
    !checks ? "A check that is a Claude command runs as a Claude chat." : own.length > 0 && `${listed(own)} ${own.length === 1 ? "runs as a Claude chat" : "run as Claude chats"}.`,
    "Claude and Codex still ask you for permissions.",
  ].filter((w) => w !== false);
}

/** Build with both: who reads the two builds. `run_compare` asks the AI that
 *  isn't the card's Builder, then the Builder's own; when neither can, or one
 *  build has no result, the person is left with them. */
export function bothReceiveWords(builder: Provider): string {
  const first: Provider = builder === "Codex" ? "Claude" : "Codex";
  return `${COMPANY[first]} receives both builds, to compare them; ${COMPANY[builder]} does if ${first} can’t. With no comparison, you read them yourself.`;
}

/** Both texts below say it, in sight, before Start. */
const codexCommits = (c: Pick<RunConsent, "workers" | "place">) => c.place === "copies" && c.workers.some((w) => w.provider === "Codex");
const CODEX_WRITES = "without asking, so it can write to the project’s Git data and to every branch Plyloft made here, your cards’ too, but not to your own branches.";

/** What a page adds to its Start, from the words it has on screen. Without it
 *  Codex asks before it commits: `codexCommits` is never set from the team. */
export const readOn = (shown: string): Pick<RunConsent, "codexCommits"> => (shown.includes(CODEX_WRITES) ? { codexCommits: true } : {});

/** What the person agrees to with Start, and nothing that isn't the case. */
export function agreeWords(c: Pick<RunConsent, "lead" | "workers" | "reviewer" | "checks" | "place">): string {
  const all = [c.lead, ...c.workers, ...(c.reviewer ? [c.reviewer] : [])];
  return [
    "Uses your plan.",
    c.place === "copies" && "Each chat commits its work in its own copy.",
    codexCommits(c) && `Codex can commit there ${CODEX_WRITES}`,
    c.checks && "After each task the project’s checks run on this computer, on code the chats wrote, without asking you again. If one fails, the end of what it printed goes to the chat that did the task.",
    ...receiveWords(c),
    "Claude and Codex still ask you for permissions.",
    all.some((w) => w.provider === "Claude") && "Claude reads the team’s messages, reports and gives tasks with Plyloft’s tools without asking, in the chats this team opens.",
    "Nothing is merged or published.",
  ].filter(Boolean).join(" ");
}
/** The same, apart: what stays in sight, who receives what, and the rest. */
export function agreeParts(c: Pick<RunConsent, "lead" | "workers" | "reviewer" | "checks" | "place">): { says: string[]; receives: Receives[]; more: string[] } {
  const { lead, workers, reviewer } = c;
  const all = [lead, ...workers, ...(reviewer ? [reviewer] : [])].map((p) => p.provider);
  const companies = companiesOf(all), two = companies.length > 1, claude = companies.includes("Claude");
  // Every chat of a team reads its messages, on any AI.
  const common = ["the team’s messages", `what ${two ? "their" : "its"} chats read in the project`];
  const receives = companies.map((p) => {
    const plans = p === lead.provider, reviews = p === reviewer?.provider, works = workers.some((w) => w.provider === p);
    return row(COMPANY[p], [
      ...(plans && reviews ? ["the goal", "every task with its changes", "every report"] : plans ? ["the goal", "every task", "every report"]
        : reviews ? ["every task and its changes"] : ["the tasks of its chats", !!reviewer && "what the review found in them"]),
      works && c.checks && LAST_LINES,
      ...(two ? [] : common),
    ]);
  });
  if (two) receives.push(row("Both", common));
  return {
    says: [
      "Uses your plans. Nothing is merged or published.",
      c.checks && "After each task the project’s checks run on this computer, on code the chats wrote, without asking you again.",
      codexCommits(c) && `Codex can commit in its copy ${CODEX_WRITES}`,
      claude && "Claude uses Plyloft’s tools for the team without asking.",
    ].filter((w) => w !== false),
    receives,
    more: [
      c.place === "copies" && "Each chat commits its work in its own copy.",
      c.checks && "If a check fails, the end of what it printed goes to the chat that did the task.",
      "Claude and Codex still ask you for permissions.",
      claude && "With Plyloft’s tools Claude reads the team’s messages, reports and gives tasks, in the chats this team opens.",
    ].filter((w) => w !== false),
  };
}
/** What a number of turns is good for. */
export function wakesWords(c: Pick<RunConsent, "workers" | "reviewer" | "limits">): string {
  const r = wakesReach(c);
  return `A turn is one time Plyloft gives a chat something to do. Opening the chats uses ${r.opens}, and a task uses ${r.least === r.most ? r.least : `${r.least} to ${r.most}`}.`;
}
