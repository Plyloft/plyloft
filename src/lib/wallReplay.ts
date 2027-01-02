/**
 * The Wall goes over the person's absence again (card 4.3): from the events of
 * "While you were away" to the few steps it shows. Only what is recorded, each
 * at its time: what a tile did before its first news isn't known, so until then
 * it stays as it is now.
 *
 * Pure: `wallReplay.test.ts`.
 */
import type { WallState } from "../components/wall/wallState.ts";
import type { WallItem } from "./wallItems.ts";
import { AWAY_FIRST, AWAY_WORDS, type AwayEvent, type AwayKind } from "./whileAway.ts";

/** The whole of it, at most. */
export const REPLAY_MS = 10_000;
/** More than these couldn't be read in that time. */
export const STEPS_MAX = 12;
const CALM_MS = 1_400;
const DAY_MS = 24 * 60 * 60_000;

export type ReplayNews = { at: number; words: string; mark: WallState };
export type ReplayStep = {
  /** The clock: when the last thing of this step happened. */
  at: number;
  /** What each tile says by now, by its `viewKey`. */
  tiles: Readonly<Record<string, ReplayNews>>;
  /** The ones that have just changed. */
  changed: readonly string[];
  /** What happened to something that isn't on the Wall. */
  elsewhere: { words: string; more: number } | null;
};

const FINE = new Set<AwayKind>(["checksPassed", "approved", "merged"]);
const markOf = (what: AwayKind): WallState => (AWAY_FIRST.has(what) ? "needs-you" : FINE.has(what) ? "ready" : "quiet");

const inFull = (e: AwayEvent) => `${e.title}: ${AWAY_WORDS[e.what]}`;

/** The tile an event is about, or null: gone since, or never on the Wall. */
export function tileOfEvent(items: readonly Pick<WallItem, "viewKey" | "cards" | "members">[], { target }: Pick<AwayEvent, "target">): string | null {
  if (target.kind === "run") return null;
  const its = items.find((i) =>
    target.kind === "tile" ? i.members.some((m) => m.tileId === target.tileId) : i.cards.some((c) => c.id === target.cardId) || i.members.some((m) => m.cardId === target.cardId),
  );
  return its?.viewKey ?? null;
}

/** Whether something of it is still to be looked at. `left`: what came after
 *  the last look at its place (`newSinceLooked`). A tile that was answered, or
 *  set to work after the return, needs no look. What isn't on the Wall can't
 *  be looked at there: it counts only when there is nothing else. */
export function toSee(events: readonly AwayEvent[], left: ReadonlySet<AwayEvent>, items: readonly WallItem[], back: number): boolean {
  const here = events.flatMap((e) => items.find((i) => i.viewKey === tileOfEvent(items, e)) ? [{ e, state: stateOf(items, e) }] : []);
  if (!here.length) return events.length > 0;
  return here.some(({ e, state }) => {
    const answered = e.what === "asked" && (state.kind === "working" || state.kind === "starting" || state.kind === "yourTurn" || state.kind === "idle");
    return left.has(e) && !answered && !(state.kind === "working" && state.since !== null && state.since > back);
  });
}

function stateOf(items: readonly WallItem[], e: AwayEvent): WallItem["state"] | WallItem["members"][number]["state"] {
  const { target } = e;
  const its = items.find((i) => i.viewKey === tileOfEvent(items, e))!;
  return its.members.find((m) => (target.kind === "tile" ? m.tileId === target.tileId : target.kind === "card" && m.cardId === target.cardId))?.state ?? its.state;
}

/** One step an event; past `STEPS_MAX`, as many events in each. The hours
 *  between two steps take no time. `titled`: the tiles that hold more than one
 *  thing, whose words say which. */
export function replaySteps(events: readonly AwayEvent[], keyOf: (e: AwayEvent) => string | null, titled: ReadonlySet<string> = new Set()): ReplayStep[] {
  const all = [...events].sort((a, b) => a.at - b.at);
  const n = Math.min(all.length, STEPS_MAX);
  const steps: ReplayStep[] = [];
  let tiles: Record<string, ReplayNews> = {};
  for (let i = 0; i < n; i++) {
    const its = all.slice(Math.round((i * all.length) / n), Math.round(((i + 1) * all.length) / n));
    tiles = { ...tiles };
    const changed = new Set<string>();
    const gone: AwayEvent[] = [];
    for (const e of its) {
      const key = keyOf(e);
      if (key === null) {
        gone.push(e);
        continue;
      }
      tiles[key] = { at: e.at, words: titled.has(key) ? inFull(e) : AWAY_WORDS[e.what], mark: markOf(e.what) };
      changed.add(key);
    }
    const last = gone[gone.length - 1] as AwayEvent | undefined;
    steps.push({ at: its[its.length - 1].at, tiles, changed: [...changed], elsewhere: last ? { words: inFull(last), more: gone.length - 1 } : null });
  }
  return steps;
}

/** The long empty hours are said. Shorter ones would be on every other line. */
const NOTHING_MS = 3 * 60 * 60_000;
export type ReplayRow = { event: AwayEvent; at: number; day: string | null; title: string; words: string } | { nothingFor: number };
/** The same as a plain list, for who asks for less motion. `day`: after more
 *  than a day away, where it changes. */
export function listOf(events: readonly AwayEvent[], since: number, now: number): ReplayRow[] {
  const all = [...events].sort((a, b) => a.at - b.at);
  return all.flatMap((e, i) => {
    const nothingFor = i ? e.at - all[i - 1].at : 0;
    const day = dayWords(e.at, now);
    const said = now - since <= DAY_MS || (i > 0 && dayWords(all[i - 1].at, now) === day);
    const row = { event: e, at: e.at, day: said ? null : day, title: e.title, words: AWAY_WORDS[e.what] };
    return nothingFor >= NOTHING_MS ? [{ nothingFor }, row] : [row];
  });
}

/** How long each step stays, and the wait before the first. */
export const replayMs = (steps: number): number => Math.min(CALM_MS, Math.floor(REPLAY_MS / (steps + 1)));

/** "23:10"; "Tuesday 23:10" more than a day later; after a week its date. */
export function momentWords(at: number, now: number, locale?: string): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  const ago = now - at;
  if (ago <= DAY_MS) return time;
  return `${dayWords(at, now)} ${time}`;
}

/** A word of an English sentence, whatever the computer speaks. */
function dayWords(at: number, now: number): string {
  return new Date(at).toLocaleDateString("en-GB", now - at < 7 * DAY_MS ? { weekday: "long" } : { day: "numeric", month: "long" });
}

/** Looking at chats this long after the return is work, not a glance. */
export const WORKED_MS = 5 * 60_000;
/** Whether the person has worked in this project since they came back: its
 *  marks (`wallSeen.ts`) are written only while somebody is there. */
export const workedHere = (marks: Readonly<Record<string, number>> | undefined, back: number): boolean =>
  Object.values(marks ?? {}).some((at) => at - back >= WORKED_MS);
