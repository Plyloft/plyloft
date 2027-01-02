import type { ConnectState, Edge, Item, RunSlot, TeamRun } from "./connectIpc";
import { inHand } from "./connectRunView";
import { takersOf } from "./connectTeam";
import { durationWords } from "./terminalConversations";
import { CALM, NO_TASK, type TeamPageWords, type TeamRow } from "./teamPage";
import type { MapCard } from "./mapCards";
import type { WallState } from "../components/wall/wallState";

// The Wall's map of a team: who plans on the left, one lane for each task, who
// reviews on the right. What each one says is decided by the team's page
// (`teamPage`); here it only gets its place. Pure: `src/test/wallMap.test.tsx`.

/** What passes between two chats. `out`: to the reviewer, or down to the lane
 *  under it. `since` null: nothing is on its way. */
export interface MapWire {
  /** The exchange a press shows. Null: none to show. */
  item: string | null;
  way: "out" | "back" | null;
  say: string;
  since: number | null;
  /** It waits here for the person. */
  stopped: boolean;
}
export interface MapLane {
  id: string;
  name: string;
  full?: string;
  by: string;
  say: string;
  mark: WallState;
  chat: string | null;
  slot?: string;
  /** The rows that wait and are answered on this tile, by key. */
  asks: string[];
  /** Has the room for its buttons. */
  open: boolean;
  /** The lane it starts after, always the one above it. */
  after: string | null;
  /** The chat that reviews it, by its place. Null: nobody does. */
  check: string | null;
  wire: MapWire | null;
  /** Its own link to the lane right under it. */
  down: (MapWire & { link: string }) | null;
  /** Links to chats that aren't right under it: said, not drawn. */
  talks: { link: string; with: string }[];
  /** It went away while the pointer was here: nothing on it can be pressed. */
  gone?: boolean;
  /** A card, not a task of a chat: a press opens its page. */
  card?: boolean;
}
export interface MapSide { id: string; name: string; by: string; say: string; mark: WallState; chat: string | null; asks: string[] }
export interface WallMap { lead: MapSide | null; checks: MapSide[]; lanes: MapLane[]; /** Finished and fine, gathered in one line. */ done: MapLane[]; /** Chats of the project that aren't in this team. */ outside: string[] }

export interface WallMapInput {
  run: TeamRun | null;
  state: ConnectState;
  page: Pick<TeamPageWords, "rows" | "chats" | "presses">;
  /** Every chat of the project, by id. */
  chats: readonly string[];
  /** The cards made from what it proposed. */
  cards?: readonly MapCard[];
  /** Of a team made by hand: whose it is. */
  lead?: string;
}

/** With more lanes than this, the finished ones are one line. */
export const MANY_LANES = 8;

const quiet: MapWire = { item: null, way: null, say: "", since: null, stopped: false };
const sent = (item: Item | undefined) => item?.receivedAt ?? item?.created ?? null;

export function wallMap(input: WallMapInput): WallMap {
  const { run, state, page } = input;
  const at = (id: string | null | undefined) => state.items.find((i) => i.id === id);
  const slotOf = (id: string | undefined): RunSlot | undefined => run?.slots.find((s) => s.slot === id);
  const reviewers = run?.slots.filter((s) => s.part === "reviewer" && page.chats.some((c) => c.id === s.slot)) ?? [];

  // A stopped team's time isn't one of waiting.
  const since = (item: Item | undefined) => (run?.state === "paused" ? null : sent(item));

  const lane = (row: TeamRow): MapLane => {
    const after = run?.after.find((a) => a.task === row.id);
    const item = at(row.id);
    const own = after ? slotOf(after.slot) : slotOf(row.id) ?? run?.slots.find((s) => s.chat && s.chat === item?.to[0]) ?? (row.slot?.part === "worker" ? row.slot : undefined);
    const base = { id: row.id, name: row.what, full: row.full, by: row.by, say: row.say, mark: row.mark, chat: row.chat, slot: own?.slot, asks: row.asks, after: null, down: null, talks: [], open: false };
    // A line about the whole team: nobody works on it.
    const known = own ?? (!run && (item || state.nodes.some((p) => p.id === row.id)));
    if (!known) return { ...base, check: null, wire: null };
    const now = at(after?.now);
    const reviewer = reviewers.find((s) => s.chat && s.chat === now?.to[0]) ?? reviewers[0];
    const reviewing = after?.stage === "reviewing";
    // Its review is held up by the reviewer: that tile says so, and is pressed.
    const elsewhere = reviewing && row.slot?.part === "reviewer";
    const worker = own && page.chats.find((c) => c.id === own.slot);
    const wire: MapWire | null = !reviewer ? null
      : reviewing ? { item: after.now, way: "out", say: "to review", since: since(now), stopped: elsewhere }
      // The project's checks send it back too: that isn't the reviewer's.
      : after?.stage === "fixing" && after.review === "changes" && after.checks !== "failed" ? { item: after.now, way: "back", say: "to fix", since: since(now), stopped: row.mark === "needs-you" }
      : after?.stage === "done" && after.review === "approve" ? { ...quiet, say: "approved" }
      : after?.taken ? quiet
      : after?.stage === "done" && after.review === "changes" ? { ...quiet, way: "back", say: "not right", stopped: row.mark === "needs-you" }
      : quiet;
    return {
      ...base, check: reviewer?.slot ?? null, wire,
      ...(elsewhere ? { by: worker?.by ?? base.by, say: "Being reviewed", mark: "quiet" as const, chat: own?.chat ?? null, asks: [] }
        // Whoever works is marked, and that is the reviewer now.
        : reviewing && row.mark === "working" ? { mark: "quiet" as const } : {}),
    };
  };

  const isSide = (id: string) => { const part = slotOf(id)?.part; return part === "lead" || part === "reviewer"; };
  const mine = (row: TeamRow) => {
    if (run) return !isSide(row.id);
    const item = at(row.id);
    return item ? item.from === input.lead : !!input.lead && row.id !== input.lead && takersOf(state, input.lead).some((p) => p.id === row.id);
  };
  const lanes = page.rows.filter(mine).map(lane);
  // A chat with no task yet has a lane too: none of them is out of sight.
  for (const c of page.chats) {
    if (!mine(c) || lanes.some((l) => l.id === c.id || (run ? l.slot === c.id : l.chat === c.chat))) continue;
    lanes.push(lane(c));
  }
  for (const l of lanes) l.open = l.mark === "needs-you" && l.asks.length > 0;
  // By where the task is, not by the words: a pause moves nothing.
  const stages = new Map(lanes.map((l) => {
    const after = run?.after.find((a) => a.task === l.id), status = at(l.id)?.status;
    const over = after ? after.stage === "done" : !!status && !["sent", "received", "accepted"].includes(status);
    return [l.id, over ? 3 : after || status === "received" || status === "accepted" ? 1 : 2];
  }));
  const turns = [...page.presses.keys()];
  startsAfter(input, lanes, (l) => stages.get(l.id)!);
  const placed = inOrder(lanes, reviewers.map((r) => r.slot), (l) => {
    if (l.mark !== "needs-you") return stages.get(l.id)!;
    // The one the sentence is about first, then as they are named there.
    const at = l.asks.length ? turns.indexOf(l.asks[0]) : -1;
    return at < 0 ? 0 : (at + 1 - turns.length) / turns.length;
  });
  link(state, placed);
  const cards = cardLanes(input.cards ?? []);
  // Chats first, but a card that waits for the person isn't under them.
  const waits = (all: MapLane[]) => all.some((l) => l.mark === "needs-you");
  const first = waits(placed) ? 0 : cards.map((l) => l.mark).lastIndexOf("needs-you") + 1;
  // With the ones that start after it.
  const until = first && cards.findIndex((l, i) => i >= first && !l.after);
  const up = cards.splice(0, until < 0 ? cards.length : until);
  placed.unshift(...up);
  placed.push(...cards);

  const fine = placed.filter((l) => l.mark === "ready" && !l.asks.length && !l.down && !l.talks.length && !placed.some((o) => o.after === l.id || (o.down && placed[placed.indexOf(o) + 1] === l)));
  const done = placed.length > MANY_LANES && fine.length > 1 ? fine : [];
  const side = (c: TeamRow): MapSide => ({ id: c.id, name: c.what, by: c.by, say: c.say, mark: c.mark, chat: c.chat, asks: c.asks });
  const lead = page.chats.find((c) => (run ? slotOf(c.id)?.part === "lead" : c.id === input.lead));
  const checks = page.chats.filter((c) => reviewers.some((r) => r.slot === c.id)).map((c) => {
    const reads = run!.after.some((a) => a.stage === "reviewing" && at(a.now)?.to[0] === c.chat && at(a.now)?.status !== "sent");
    return { ...side(c), ...(c.mark === "quiet" && reads && run!.state === "on" && { mark: "working" as const }) };
  });
  // "Working: 1 of 6 tasks done" is the team's: while others work, who plans
  // only follows.
  const others = [...placed, ...checks].some((x) => x.mark === "working");
  const plans = (c: TeamRow): MapSide => ({ ...side(c), ...(run && others && c.mark === "working" && { mark: "quiet" as const, say: c.say.replace(/^Working: /, "") }) });
  const team = new Set([...page.chats.map((c) => c.chat), ...(run ? run.slots.map((s) => s.chat) : [])]);
  return { lead: lead ? plans(lead) : null, checks, lanes: placed.filter((l) => !done.includes(l)), done, outside: input.chats.filter((id) => !team.has(id)) };
}

/** The cards of a team, each under the one it starts after. */
function cardLanes(cards: readonly MapCard[]): MapLane[] {
  const rank = new Map(cards.map((c) => [c.id, c.mark === "needs-you" ? 0 : c.over ? 3 : c.mark === "working" ? 1 : 2]));
  return inOrder(cards.map((c) => ({ id: c.id, name: c.title, by: "Card", say: c.say, mark: c.mark, chat: null, asks: [], open: c.mark === "needs-you", after: c.after, check: null, wire: null, down: null, talks: [], card: true })), [], (l) => rank.get(l.id)!);
}

/** What the Map says first. A card that waits for the person comes before what
 *  the chats do, where nothing of theirs is to be pressed. */
export function mapSays(page: Pick<TeamPageWords, "head" | "sub" | "count" | "press">, map: Pick<WallMap, "lead">, lanes: readonly MapLane[]): { head: string; sub: string } {
  const sub = mapSub(page, map.lead);
  const waiting = page.press ? [] : lanes.filter((l) => l.card && !l.gone && l.mark === "needs-you");
  if (!waiting.length) {
    // Cards the person started themselves, with no line of them.
    const built = page.head === NO_TASK ? lanes.filter((l) => l.card && !l.gone && l.mark === "working").length : 0;
    return { head: built ? `Cards: ${built} working.` : page.head, sub };
  }
  const [one] = waiting, alone = waiting.length === 1;
  return {
    head: alone ? `“${one.name}” waits for you.` : `${waiting.length} cards wait for you.`,
    sub: [alone && (/[.!?]$/.test(one.say) ? one.say : `${one.say}.`), page.head, sub.replace(CALM, "").replace("  ", " ").trim()].filter(Boolean).join(" "),
  };
}

/** The line under the Map's title: how many tasks are done is said once, on
 *  who plans, which is always in sight. */
export const mapSub = ({ sub, count }: Pick<TeamPageWords, "sub" | "count">, lead: MapSide | null) =>
  count && / tasks? done$/.test(lead?.say ?? "") ? sub.replace(count, "").trim() : sub;

/** A chat does one task at a time: what it got next starts after that one.
 *  Only where the task before it is known and not over. */
function startsAfter({ run, state }: WallMapInput, lanes: MapLane[], stage: (l: MapLane) => number) {
  if (!run) return;
  const got = (l: MapLane) => state.items.find((i) => i.id === l.id)?.created ?? 0;
  for (const slot of new Set(lanes.map((l) => l.slot))) {
    const hand = slot && inHand(run, state, slot)?.task;
    // The one it took, which needn’t be the first it was given.
    let before = lanes.find((l) => l.slot === slot && stage(l) === 1) ?? lanes.find((l) => l.id === hand);
    if (!before) continue;
    for (const next of lanes.filter((l) => l.slot === slot && l !== before && stage(l) === 2).sort((a, b) => got(a) - got(b))) {
      next.after = before.id;
      next.say = `Starts after “${before.name}”`;
      before = next;
    }
  }
}

/** Lanes of one reviewer together: what waits for the person first, then what
 *  goes on, what is next and what is over (`rank`, up to 0, then 1 to 3).
 *  Only a change of state moves a lane: the rest is the order it was given in. */
function inOrder(lanes: MapLane[], reviewers: string[], rank: (l: MapLane) => number): MapLane[] {
  const heads = lanes.filter((l) => !l.after);
  const groups = [...new Set(heads.map((l) => l.check))].map((check) => ({ check, lanes: heads.filter((l) => l.check === check).map((l, i) => ({ l, i })).sort((a, b) => rank(a.l) - rank(b.l) || a.i - b.i).map((x) => x.l) }));
  groups.sort((a, b) => Number(rank(b.lanes[0]) <= 0) - Number(rank(a.lanes[0]) <= 0) || reviewers.indexOf(a.check ?? "") - reviewers.indexOf(b.check ?? ""));
  const then = (l: MapLane): MapLane[] => [l, ...lanes.filter((x) => x.after === l.id).flatMap(then)];
  return groups.flatMap((g) => g.lanes.flatMap(then));
}

/** Its answer goes back now: nobody waits for one any more. */
const answered = (item: Item) => item.kind === "ask" && item.status === "approved";

/** What passes on a link made by hand, seen from one of its chats. */
export function linkWire(state: Pick<ConnectState, "items">, e: Edge, from: string | null): MapWire {
  if (e.paused) return { ...quiet, say: "paused" };
  // Connect keeps the newest first.
  const item = state.items.find((i) => i.kind !== "task" && ["waiting", "manual", "approved", "sent", "read", "received"].includes(i.status) &&
    ((i.from === e.from && i.to.includes(e.to)) || (i.from === e.to && i.to.includes(e.from))));
  return !item ? quiet : { item: item.id, way: (item.from === from) !== answered(item) ? "out" : "back", say: answered(item) ? "answer" : item.kind === "ask" ? "question" : "message", since: item.created, stopped: item.status === "manual" };
}

/** A link between two chats that do the work: drawn where one is right under
 *  the other, else said on both. It moves no lane. */
function link(state: ConnectState, lanes: MapLane[]) {
  const laneOf = (chat: string) => lanes.find((l) => l.chat === chat && l.mark !== "ready" && !l.after) ?? lanes.find((l) => l.chat === chat);
  const drawn = (e: Edge, upper: MapLane): MapLane["down"] => ({ link: e.id, ...linkWire(state, e, upper.chat) });
  for (const e of state.edges) {
    const [a, b] = [laneOf(e.from), laneOf(e.to)];
    if (!a || !b || a === b) continue;
    const [upper, lower] = lanes.indexOf(a) < lanes.indexOf(b) ? [a, b] : [b, a];
    if (lanes.indexOf(lower) === lanes.indexOf(upper) + 1 && !upper.down) upper.down = drawn(e, upper);
    else {
      a.talks.push({ link: e.id, with: b.name });
      b.talks.push({ link: e.id, with: a.name });
    }
  }
}

/** While the pointer or the keyboard is on a tile, a button or a line, nothing
 *  changes place under it: every lane stays where it was and as tall as it was,
 *  and only its words are new. What came meanwhile goes to the end. */
export function heldMap(shown: WallMap | null, next: WallMap, held: boolean): WallMap {
  if (!shown || !held) return next;
  const all = [...next.lanes, ...next.done];
  const find = (id: string) => all.find((l) => l.id === id);
  const keep = (was: MapLane): MapLane => {
    const now = find(was.id);
    // Its place among the others is the old one, so its lines to them are too.
    return now ? { ...now, open: was.open, after: was.after, check: was.check, down: was.down, talks: was.talks } : { ...was, asks: [], gone: true };
  };
  const known = new Set([...shown.lanes, ...shown.done].map((l) => l.id));
  // Counted as done and waiting for the person again: a lane of its own.
  const back = shown.done.filter((d) => find(d.id)?.mark === "needs-you").map((d) => d.id);
  const checks = shown.checks.map((c) => next.checks.find((x) => x.id === c.id) ?? c);
  return {
    ...next, lead: next.lead ?? shown.lead,
    checks: [...checks, ...next.checks.filter((c) => !checks.some((x) => x.id === c.id))],
    lanes: [...shown.lanes.map(keep), ...all.filter((l) => !known.has(l.id) || back.includes(l.id)).map((l) => ({ ...l, open: false }))],
    done: shown.done.filter((d) => !back.includes(d.id)).map(keep),
  };
}

/** Under a minute a time says nothing yet. */
export const ago = (since: number | null, now: number) => (since !== null && now - since >= 60_000 ? durationWords(now - since) : "");
/** What is drawn on a line: "question · 2 min". */
export const wireSays = (wire: MapWire, now: number) => [wire.say, ago(wire.since, now)].filter(Boolean).join(" · ");
/** What a task's tile says is about its review: then it has the time of it,
 *  and opens it. Any other words are the chat's own, as a question is. */
export const ofReview = ({ say, wire }: Pick<MapLane, "say" | "wire">) => !!wire?.item && /^Being /.test(say);
/** What a task's tile says: "Being reviewed · 2 min". */
export const laneSays = (lane: Pick<MapLane, "say" | "wire">, now: number) =>
  [lane.say, ofReview(lane) ? ago(lane.wire!.since, now) : ""].filter(Boolean).join(" · ");
const spoken = (words: string) => words.replace(/ min\b/g, (_, i: number, all: string) => (/(^|\D)1$/.test(all.slice(0, i)) ? " minute" : " minutes")).replace(/ h\b/g, (_, i: number, all: string) => (/(^|\D)1$/.test(all.slice(0, i)) ? " hour" : " hours"));

/** The same for who can't see where it goes: who sent what to whom, and who
 *  waits. `to` null: the reviewer. */
export function wireWords(wire: MapWire, from: string, to: string | null, now: number): string {
  const [a, b] = [`“${from}”`, to === null ? "the reviewer" : `“${to}”`];
  const when = ago(wire.since, now);
  const time = when ? ` ${spoken(when)} ago` : "";
  if (to === null) {
    switch (wire.say) {
      case "to review": return wire.stopped ? `${a} went to the reviewer${time}. The reviewer waits for you.` : `${a} went to the reviewer${time} and waits for the review.`;
      case "to fix": return `The reviewer sent ${a} back${time}, to be fixed.`;
      case "approved": return `The reviewer approved ${a}.`;
      case "not right": return `The reviewer still found something in ${a}.`;
      default: return "";
    }
  }
  const [by, other] = wire.way === "back" ? [b, a] : [a, b];
  const ok = wire.stopped ? " It waits for your OK first." : "";
  switch (wire.say) {
    case "question": return `${by} asked ${other} a question${time} and waits for the answer.${ok}`;
    case "answer": return `${by} answered ${other}.`;
    case "message": return `${by} sent ${other} a message${time}.${ok}`;
    case "paused": return `The link between ${a} and ${b} is paused.`;
    default: return `${a} and ${b} are linked. Nothing is on its way.`;
  }
}

/** One place of the map the keyboard can stand on. */
export interface MapSpot { row: number; col: number }
/** Where an arrow goes from `at`: along a lane, or to the nearest lane that
 *  has something. Null: nowhere. */
export function mapStep<T extends MapSpot>(spots: readonly T[], at: T, key: string): T | null {
  const near = (all: T[]) => all.sort((a, b) => Math.abs(a.row - at.row) - Math.abs(b.row - at.row) || Math.abs(a.col - at.col) - Math.abs(b.col - at.col))[0] ?? null;
  const way = { ArrowRight: 1, ArrowLeft: -1 }[key];
  if (way) {
    const beyond = spots.filter((s) => (s.col - at.col) * way > 0);
    // Who plans and who reviews stand beside every lane.
    const next = Math.min(...beyond.map((s) => (s.col - at.col) * way).filter((_, i) => beyond[i].row === at.row || beyond[i].col === 0 || beyond[i].col === 3 || at.col === 0 || at.col === 3));
    return near(beyond.filter((s) => (s.col - at.col) * way === next));
  }
  const down = { ArrowDown: 1, ArrowUp: -1 }[key];
  if (!down) return null;
  const beyond = spots.filter((s) => (s.row - at.row) * down > 0);
  const same = beyond.filter((s) => s.col === at.col);
  return near(same.length ? same : at.col === 2 ? beyond.filter((s) => s.col === 1) : []);
}
