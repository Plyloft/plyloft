/**
 * Where the person put the tiles they moved on a project's Wall, kept across a
 * restart (`wall_order.rs`, `projects/<ws>/wall_order.json`). Terminals' own
 * order (`tileStore.gridOrder`) is another one, of its live terminals alone.
 *
 * A place goes by `WallItem.id`. A chat's comes after its terminal, and is
 * another one after a `/clear`, so the place is held by the terminal too, in
 * memory, and passes to the conversation it has now.
 */
import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import type { WallItem } from "../lib/wallItems";
import { wallFlow, wallSort, type Place, type Sortable } from "../lib/wallSort";
import { pushToast } from "./toastStore";

export type PlacedItem = Pick<WallItem, "id" | "viewKey" | "workspaceId">;
/** `named`: a terminal's, the conversation it was last saved under. */
type Held = Place & { named?: string };
type Places = Readonly<Record<string, Held>>;

interface WallPlacesState {
  /** Read from the disk, once a run: until then no order is the right one. */
  loaded: boolean;
  byWorkspace: Readonly<Record<string, Places>>;
  /** How many were put back in order: the Wall sorts again at once, also under
   *  the mouse, because the person asked. */
  putBack: number;
}

export const useWallPlaces = create<WallPlacesState>(() => ({ loaded: false, byWorkspace: {}, putBack: 0 }));

/** A terminal's key is of this run alone, and never saved. */
const passing = (key: string) => key.startsWith("tile:");

/** Where it was put, or null: it goes with the others. */
export function wallPlaceOf(places: Places | undefined, item: PlacedItem): Held | null {
  const own = places?.[item.id] ?? null;
  const before = (passing(item.viewKey) && places?.[item.viewKey]) || null;
  return own && before ? (before.at >= own.at ? before : own) : (own ?? before);
}

/** The Wall's order as it is on the screen: the page's, the list's beside an
 *  open chat, the one the keys go by. `places` is `useWallPlaces`'s
 *  `byWorkspace`, `held` as `wallSort`'s. */
export function wallOrder<T extends Sortable & { item: PlacedItem }>(tiles: readonly T[], places: WallPlacesState["byWorkspace"], held: readonly string[] | null = null): T[] {
  return wallFlow(wallSort(tiles, held), ({ item }) => wallPlaceOf(places[item.workspaceId], item));
}

function put(ws: string, set: Record<string, Held>, free: readonly string[]): void {
  const places = { ...useWallPlaces.getState().byWorkspace[ws], ...set };
  for (const key of free) delete places[key];
  useWallPlaces.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [ws]: places } }));
}

/** The last one put somewhere is the last in time, whatever the clock says. */
const later = (places: Places | undefined, now: number) => Object.values(places ?? {}).reduce((at, p) => Math.max(at, p.at + 1), now);

/** `others`: the ones moved before that stand somewhere else for it
 *  (`wallDrop`). They were put there no later than they were. */
export function placeWallTile(item: PlacedItem, place: number, now: number = Date.now(), others: readonly { item: PlacedItem; place: number }[] = []): void {
  const ws = item.workspaceId;
  const places = useWallPlaces.getState().byWorkspace[ws];
  const set: Record<string, Held> = {};
  const lasting: Record<string, Place> = {};
  const goes = ({ id, viewKey }: PlacedItem, its: Place) => {
    set[id] = its;
    if (passing(viewKey)) set[viewKey] = { ...its, ...(passing(id) ? {} : { named: id }) };
    if (!passing(id)) lasting[id] = its;
  };
  for (const other of others) goes(other.item, { place: other.place, at: wallPlaceOf(places, other.item)?.at ?? 0 });
  goes(item, { place, at: later(places, now) });
  put(ws, set, []);
  if (Object.keys(lasting).length) save(ws, { set: lasting }, true);
}

export function putBackInOrder(item: PlacedItem): void {
  const { id, viewKey, workspaceId: ws } = item;
  const named = useWallPlaces.getState().byWorkspace[ws]?.[viewKey]?.named;
  const free = [...new Set([id, viewKey, ...(named ? [named] : [])])];
  put(ws, {}, free);
  useWallPlaces.setState((s) => ({ putBack: s.putBack + 1 }));
  const kept = free.filter((key) => !passing(key));
  if (kept.length) save(ws, { free: kept }, true);
}

/** The menu's entry for a tile (`WallTileActions`): null when it was never
 *  moved, and there is nothing to put back. */
export const PUT_BACK = "Put back in order";
export function useWallPutBack(item: PlacedItem): (() => void) | null {
  const moved = useWallPlaces((s) => wallPlaceOf(s.byWorkspace[item.workspaceId], item) !== null);
  return moved ? () => putBackInOrder(item) : null;
}

/** The tiles that were said to be there, this run. */
const said = new Map<string, number>();
const DAY_MS = 86_400_000;

/** To be called with everything on a project's Wall, when that changes: a
 *  place passes to the conversation its terminal has now, and the moved ones
 *  that are there are kept for good. */
export function noteWallPlaces(ws: string, items: readonly PlacedItem[], now: number = Date.now()): void {
  const places = useWallPlaces.getState().byWorkspace[ws];
  if (!places) return;
  const here = new Set(items.map((i) => i.id));
  const set: Record<string, Held> = {};
  const free: string[] = [];
  for (const item of items) {
    const { id, viewKey } = item;
    const its = wallPlaceOf(places, item);
    if (!its || !passing(viewKey)) continue;
    const { place, at } = its;
    const named = places[viewKey]?.named;
    if (!passing(id) && places[id]?.at !== at) set[id] = { place, at };
    // Cleared: the conversation before is in History, with no place.
    if (named && named !== id && !passing(id) && !here.has(named)) free.push(named);
    if (places[viewKey]?.at !== at || (!passing(id) && named !== id)) set[viewKey] = { place, at, ...(passing(id) ? (named ? { named } : {}) : { named: id }) };
  }
  if (Object.keys(set).length || free.length) put(ws, set, free);
  const lasting = Object.fromEntries(Object.entries(set).flatMap(([key, { place, at }]) => (passing(key) ? [] : [[key, { place, at }]])));
  const key = (id: string) => `${ws}\0${id}`;
  const there = items.map((i) => i.id).filter((id) => !passing(id) && places[id] && now - (said.get(key(id)) ?? 0) >= DAY_MS);
  for (const id of there) said.set(key(id), now);
  if (Object.keys(lasting).length || free.length || there.length) save(ws, { set: lasting, free, there }, false);
}

export const NOT_KEPT = { title: "The new order won’t be kept after a restart", body: "The tile stays where you put it until you close Plyloft." };

// ── On disk ────────────────────────────────────────────────────────────

type Change = { set?: Record<string, Place>; free?: string[]; there?: string[] };
/** What isn't on the disk yet, by project. A change that couldn't be written
 *  goes with the next one. */
const owed = new Map<string, Change>();
const writing = new Map<string, Promise<void>>();
const told = new Set<string>();

const both = (first: Change = {}, then: Change = {}): Change => {
  const gone = new Set(then.free);
  const set = { ...Object.fromEntries(Object.entries(first.set ?? {}).filter(([key]) => !gone.has(key))), ...then.set };
  return { set, free: [...new Set([...(first.free ?? []), ...gone])].filter((key) => !(key in set)), there: [...new Set([...(first.there ?? []), ...(then.there ?? [])])] };
};

/** One write at a time, in the order the changes were made. */
function save(ws: string, change: Change, moved: boolean): void {
  owed.set(ws, both(owed.get(ws), change));
  const write = async () => {
    const its = owed.get(ws);
    if (!its) return;
    owed.delete(ws);
    try {
      await invoke("wall_order_change", { workspaceId: ws, change: its });
    } catch (e) {
      owed.set(ws, both(its, owed.get(ws)));
      console.warn("wall order: not kept:", e);
      if (!moved || told.has(ws)) return;
      told.add(ws);
      pushToast({ kind: "error", ...NOT_KEPT, details: String(e) });
    }
  };
  writing.set(ws, (writing.get(ws) ?? Promise.resolve()).then(write));
}

let reading: Promise<void> | null = null;
/** What was moved before: read when a Wall is first shown. */
export function loadWallPlaces(): Promise<void> {
  if (useWallPlaces.getState().loaded) return Promise.resolve();
  return (reading ??= invoke<Record<string, Places> | null>("wall_order_load")
    .catch((e) => (console.warn("wall order: not read:", e), null))
    .then((saved) => {
      reading = null;
      useWallPlaces.setState({ loaded: true, byWorkspace: { ...saved } });
    }));
}

/** Tests: as after a restart. */
export function resetWallPlacesForTest(): void {
  reading = null;
  for (const all of [said, owed, writing, told]) all.clear();
  useWallPlaces.setState({ loaded: false, byWorkspace: {}, putBack: 0 });
}
