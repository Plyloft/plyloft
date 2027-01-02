/**
 * The order of a project's Wall: who waits for the person first, the longest
 * wait first and those with no known time after them; then the others by when
 * they began. A tile that starts or stops working stays where it is. One the
 * person moved stays where they put it, also when it waits for them, and the
 * others flow around it.
 *
 * Pure: `wallSort.test.ts`.
 */
import type { WallState } from "../components/wall/wallState.ts";
import type { WallItem } from "./wallItems.ts";

export type Sortable = { spoken: Pick<WallItem, "id" | "viewKey" | "startedAt" | "state">; tile: { state: WallState } };

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** `held`: the order on the screen, by `viewKey`, while the person points at
 *  the Wall or has the keyboard in it: nothing moves under them, and what is
 *  new comes last. Null: put in order. */
export function wallSort<T extends Sortable>(all: readonly T[], held: readonly string[] | null = null): T[] {
  const waits = (x: T) => x.tile.state === "needs-you";
  const timed = (x: T) => waits(x) && x.spoken.state.since !== null;
  const since = (x: T) => (timed(x) ? x.spoken.state.since! : x.spoken.startedAt);
  const inOrder = [...all].sort((a, b) => Number(waits(b)) - Number(waits(a)) || Number(timed(b)) - Number(timed(a)) || since(a) - since(b) || byText(a.spoken.viewKey, b.spoken.viewKey));
  if (!held) return inOrder;
  const at = new Map(held.map((key, i) => [key, i]));
  // A paused chat is there by its `id` alone: resumed, it stays where it was.
  const place = (x: T) => at.get(x.spoken.viewKey) ?? at.get(x.spoken.id) ?? held.length;
  return inOrder.sort((a, b) => place(a) - place(b));
}

/** Where the person put a tile, from 0, and when. */
export type Place = { place: number; at: number };

/** `inOrder` with the moved ones in their places. Of two in one place the last
 *  that was put there has it, and the other the next that nobody has. A place
 *  past the end is the end, for as long as there are fewer tiles. */
export function wallFlow<T>(inOrder: readonly T[], placeOf: (x: T) => Place | null): T[] {
  const moved = inOrder.flatMap((x) => {
    const its = placeOf(x);
    return its ? [{ x, ...its }] : [];
  }).sort((a, b) => b.place - a.place || b.at - a.at);
  let end = inOrder.length - 1;
  for (const m of moved) if (m.place >= inOrder.length) m.place = Math.max(0, end--);
  const all = new Array<T | undefined>(inOrder.length).fill(undefined);
  const second = moved.filter(({ x, place }) => {
    if (all[place] !== undefined) return true;
    all[place] = x;
    return false;
  });
  for (const { x, place } of second) {
    const next = all.findIndex((there, i) => i > place && there === undefined);
    all[next < 0 ? all.lastIndexOf(undefined) : next] = x;
  }
  const taken = new Set(moved.map((m) => m.x));
  const others = inOrder.filter((x) => !taken.has(x));
  return all.map((x) => x ?? others.shift()!);
}

/** `shown` with the tile at `from` taken out and put in again at `to`. */
export function wallMoved<T>(shown: readonly T[], from: number, to: number): T[] {
  const all = [...shown];
  all.splice(to, 0, ...all.splice(from, 1));
  return all;
}

/** What is kept so that `wallFlow` gives `wallMoved` back: the new place of the
 *  one that was dropped, first, and of each one moved before that isn't where
 *  it was. The ones past the end that are still there go on being past it. */
export function wallDrop<T>(shown: readonly T[], from: number, to: number, placeOf: (x: T) => Place | null): { x: T; place: number }[] {
  const next = wallMoved(shown, from, to);
  const past = (x: T) => (placeOf(x)?.place ?? 0) >= next.length;
  let end = next.length;
  while (end > 0 && next[end - 1] === shown[end - 1] && past(next[end - 1])) end--;
  const others = next.slice(0, end).flatMap((x, place) => (x !== shown[from] && (placeOf(x)?.place ?? place) !== place ? [{ x, place }] : []));
  return [{ x: shown[from], place: to }, ...others];
}
