// Where the person put the Wall's tiles: kept by names that last.
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { loadWallPlaces, noteWallPlaces, placeWallTile, PUT_BACK, putBackInOrder, resetWallPlacesForTest, useWallPlaces, useWallPutBack, wallOrder, wallPlaceOf, type PlacedItem } from "../store/wallPlaces";
import { useToasts } from "../store/toastStore";
import { tauri } from "./tauri";

const T = 1_800_000_000_000;
const card: PlacedItem = { id: "card:w:c", viewKey: "card:w:c", workspaceId: "w" };
const fresh: PlacedItem = { id: "tile:w:t", viewKey: "tile:w:t", workspaceId: "w" };
const named: PlacedItem = { ...fresh, id: "chat:w:claude:x" };
const place = (item: PlacedItem) => wallPlaceOf(useWallPlaces.getState().byWorkspace[item.workspaceId], item)?.place ?? null;
const written = () => tauri().callsOf("wall_order_change").map((c) => c.args.change as { set: object; free: string[]; there: string[] });
const flush = () => new Promise((r) => setTimeout(r, 5));

/** The file, as `wall_order.rs` keeps it. */
let disk: Record<string, Record<string, { place: number; at: number }>>;
beforeEach(() => {
  resetWallPlacesForTest();
  disk = {};
  tauri().fixture("wall_order_load", () => structuredClone(disk));
  tauri().fixture("wall_order_change", (a: unknown) => {
    const { workspaceId: ws, change } = a as { workspaceId: string; change: { set: (typeof disk)[string]; free: string[] } };
    disk[ws] = { ...disk[ws] };
    for (const key of change.free) delete disk[ws][key];
    Object.assign(disk[ws], change.set);
    return null;
  });
});
async function restart() {
  await flush();
  resetWallPlacesForTest();
  await loadWallPlaces();
}

it("keeps where a tile was put across a restart, until it is put back in order", async () => {
  await loadWallPlaces();
  placeWallTile(card, 3, T);
  await restart();
  expect([place(card), place({ ...card, workspaceId: "v" })]).toEqual([3, null]);
  putBackInOrder(card);
  expect(place(card)).toBeNull();
  await restart();
  expect(place(card)).toBeNull();
});

it("a new chat keeps its place when its conversation is known, and says nothing of it before", async () => {
  await loadWallPlaces();
  placeWallTile(fresh, 2, T);
  await flush();
  expect(written()).toEqual([]);
  expect(place(named)).toBe(2);
  noteWallPlaces("w", [named], T);
  await restart();
  expect(disk.w).toEqual({ "chat:w:claude:x": { place: 2, at: T } });
  // Paused after the restart, then resumed in another terminal.
  expect(place({ ...named, viewKey: named.id })).toBe(2);
  expect(place({ ...named, viewKey: "tile:w:new" })).toBe(2);
});

it("a chat cleared stays where it is, and the one before has no place any more", async () => {
  await loadWallPlaces();
  placeWallTile(named, 2, T);
  const cleared = { ...named, id: "chat:w:claude:y" };
  expect(place(cleared)).toBe(2);
  noteWallPlaces("w", [cleared], T);
  await restart();
  expect([place(cleared), place(named)]).toEqual([2, null]);
  // Put back, no name of it is left, nor its terminal's.
  noteWallPlaces("w", [cleared], T);
  putBackInOrder(cleared);
  expect([place(cleared), place({ ...cleared, id: "chat:w:claude:z" })]).toEqual([null, null]);
  await restart();
  expect(disk.w).toEqual({});
});

it("a conversation gone back to in the same terminal takes the terminal's place, not its own of before", async () => {
  disk = { w: { "chat:w:claude:y": { place: 5, at: T - 9 } } };
  await loadWallPlaces();
  placeWallTile(named, 2, T);
  expect(place({ ...named, id: "chat:w:claude:y" })).toBe(2);
});

it("put back at once after a clear, the name it was saved under goes too", async () => {
  await loadWallPlaces();
  placeWallTile(named, 2, T);
  await flush();
  putBackInOrder({ ...named, id: "chat:w:claude:y" });
  await flush();
  expect(disk.w).toEqual({});
});

it("a chat in a team has no place there, and finds its own when it leaves", async () => {
  await loadWallPlaces();
  placeWallTile(named, 2, T);
  const team = { id: "run:w:r", viewKey: "run:w:r", workspaceId: "w" };
  noteWallPlaces("w", [team], T);
  expect([place(team), place(named)]).toEqual([null, 2]);
});

it("the last move wins, also with the clock set back, and is written last", async () => {
  await loadWallPlaces();
  const other = { ...card, id: "card:w:d", viewKey: "card:w:d" };
  placeWallTile(card, 1, T);
  placeWallTile(other, 1, T - 9_000);
  placeWallTile(card, 4, T - 9_000);
  placeWallTile(card, 5, T - 9_000);
  await flush();
  const { [card.id]: a, [other.id]: b } = disk.w;
  expect([a.place, b.place, a.at > b.at, b.at > T]).toEqual([5, 1, true, true]);
});

it("says once a day which moved ones are there, and nothing when none was moved", async () => {
  disk = { w: { [card.id]: { place: 1, at: T } } };
  await loadWallPlaces();
  noteWallPlaces("w", [card, named], T);
  await flush();
  noteWallPlaces("w", [card], T + 1);
  noteWallPlaces("v", [{ ...card, workspaceId: "v" }], T);
  await flush();
  expect(written()).toEqual([{ set: {}, free: [], there: [card.id] }]);
  noteWallPlaces("w", [card], T + 86_400_000);
  await flush();
  expect(written()).toHaveLength(2);
});

it("one moved later the same day is said to be there too", async () => {
  await loadWallPlaces();
  placeWallTile(card, 1, T);
  noteWallPlaces("w", [card], T);
  placeWallTile(named, 2, T);
  noteWallPlaces("w", [card, named], T + 5);
  noteWallPlaces("w", [card, named], T + 6);
  await flush();
  expect(written().flatMap((c) => c.there)).toEqual([card.id, named.id]);
});

it("the order on the screen is the one of the page, of the list beside a chat and of the keys", () => {
  const its = (id: string, startedAt: number) => {
    const item = { ...card, id, viewKey: id, startedAt, state: { kind: "idle", since: null, by: null } };
    return { item, spoken: item, tile: { state: "quiet" } } as never as Parameters<typeof wallOrder>[0][number];
  };
  const all = [its("card:w:a", 1), its("card:w:b", 2), its("card:w:c", 3)];
  const ids = (x: readonly { item: PlacedItem }[]) => x.map((t) => t.item.id.slice(-1)).join("");
  expect(ids(wallOrder(all, {}))).toBe("abc");
  expect(ids(wallOrder(all, { w: { "card:w:c": { place: 0, at: 1 } } }))).toBe("cab");
  expect(ids(wallOrder(all, { w: { "card:w:c": { place: 0, at: 1 } } }, ["card:w:c", "card:w:b", "card:w:a"]))).toBe("cba");
});

it("a move that can't be written is said once, stays for this run and goes with the next", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  tauri().fixture("wall_order_load", () => Promise.reject("no"));
  tauri().fixture("wall_order_change", () => Promise.reject("saved by a newer Plyloft"));
  await loadWallPlaces();
  expect(useWallPlaces.getState().loaded).toBe(true);
  placeWallTile(card, 3, T);
  await flush();
  placeWallTile(fresh, 1, T);
  placeWallTile(named, 1, T);
  await flush();
  expect(place(card)).toBe(3);
  const said = useToasts.getState().toasts.filter((t) => t.title.startsWith("The new order"));
  expect(said.map((t) => t.details)).toEqual(["saved by a newer Plyloft"]);
  useToasts.setState({ toasts: [] });
  placeWallTile(card, 2, T);
  await flush();
  expect(useToasts.getState().toasts).toEqual([]);
  tauri().fixture("wall_order_change", null);
  putBackInOrder(card);
  await flush();
  expect(written().slice(-1)[0]).toEqual({ set: { [named.id]: { place: 1, at: T + 2 } }, free: [card.id], there: [] });
  warn.mockRestore();
});

it("the menu has its entry only for a tile that was moved", async () => {
  await loadWallPlaces();
  const { result } = renderHook(() => useWallPutBack(card));
  expect([PUT_BACK, result.current]).toEqual(["Put back in order", null]);
  act(() => placeWallTile(card, 0, T));
  act(() => result.current!());
  expect([result.current, place(card)]).toEqual([null, null]);
});
