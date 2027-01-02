// Run with Node 22+: node --experimental-strip-types src/lib/wallSort.test.ts
import assert from "node:assert/strict";
import { wallDrop, wallFlow, wallMoved, wallSort, type Place, type Sortable } from "./wallSort.ts";

const t = (viewKey: string, state: Sortable["tile"]["state"], startedAt: number, since: number | null = null): Sortable =>
  ({ spoken: { id: viewKey, viewKey, startedAt, state: { kind: "idle", since, by: null } }, tile: { state } });
const keys = (all: Sortable[]) => all.map((x) => x.spoken.viewKey).join(" ");

const all = [t("new", "working", 40), t("asks-late", "needs-you", 1, 90), t("old", "quiet", 10), t("asks-early", "needs-you", 50, 60), t("fine", "ready", 20)];
assert.equal(keys(wallSort(all)), "asks-early asks-late old fine new");
// The same whatever the order they come in, and the list given isn't touched.
assert.equal(keys(wallSort([...all].reverse())), "asks-early asks-late old fine new");
assert.equal(keys([...all]), "new asks-late old asks-early fine");
// Since when it waits isn't known (a card, a team): after the ones that say it.
assert.equal(keys(wallSort([t("b", "needs-you", 9), t("a", "needs-you", 30, 12)])), "a b");
assert.equal(keys(wallSort([t("b", "needs-you", 9), t("a", "needs-you", 3)])), "a b");
assert.equal(keys(wallSort([t("b", "quiet", 1), t("a", "quiet", 1)])), "a b");
// Held: who starts to wait, or stops, stays there; one that is new comes last.
const held = ["old", "fine", "gone", "new", "asks-late"];
assert.equal(keys(wallSort(all, held)), "old fine new asks-late asks-early");
// Resumed, a paused chat is drawn anew but is the same chat.
const again = t("tile", "quiet", 99);
again.spoken.id = "old";
assert.equal(keys(wallSort([...all.filter((x) => x.spoken.viewKey !== "old"), again], held)), "tile fine new asks-late asks-early");

// ── The ones the person moved ─────────────────────────────────────────────
const flow = (order: string, moved: Record<string, number | Place>) =>
  wallFlow(order.split(" "), (x) => (x in moved ? (typeof moved[x] === "number" ? { place: moved[x], at: 1 } : moved[x]) : null)).join(" ");
assert.equal(flow("a b c d", {}), "a b c d");
assert.equal(flow("a b c d", { d: 1 }), "a d b c");
assert.equal(flow("a b c d", { a: 2 }), "b c a d");
assert.equal(flow("a b c d", { a: 3, d: 0 }), "d b c a");
// Who starts to wait goes first among the others, and the moved one stays.
assert.equal(flow("c a b d", { b: 1 }), "c b a d");
assert.equal(flow("b a c d", { b: 2 }), "a c b d");
// One place for two: the last put there has it, the other the next free one.
assert.equal(flow("a b c d e", { d: { place: 1, at: 1 }, e: { place: 1, at: 2 } }), "a e d b c");
assert.equal(flow("a b c d", { a: { place: 3, at: 2 }, d: { place: 3, at: 1 } }), "b c d a");
// And it takes nobody else's.
assert.equal(flow("a b c d e", { d: { place: 1, at: 1 }, e: { place: 1, at: 2 }, a: 2 }), "b e a d c");
// Fewer tiles than when it was put there: at the end, and in their order.
assert.equal(flow("a b c", { a: 9 }), "b c a");
assert.equal(flow("a b c", { a: 9, b: 7 }), "c b a");
// With all of them moved, too, the last one gets where it was put.
assert.equal(flow("a b", { a: { place: 1, at: 2 }, b: { place: 1, at: 1 } }), "b a");
assert.equal(flow("a b c", { a: { place: 2, at: 9 }, b: 1, c: 2 }), "c b a");
assert.equal(flow("a", { a: 4 }), "a");

// ── A drop ────────────────────────────────────────────────────────────────
// The tile leaves its place and comes in at the new one: nobody else jumps,
// however many were moved before.
const drop = (order: string, from: number, to: number, moved: Record<string, number>) => {
  const placeOf = (x: string) => (x in moved ? { place: moved[x], at: 1 } : null);
  const its = wallDrop(wallFlow(order.split(" "), placeOf), from, to, placeOf);
  return Object.fromEntries(its.map(({ x, place }) => [x, place]));
};
assert.equal(wallMoved([..."abcde"], 4, 0).join(""), "eabcd");
assert.equal(wallMoved([..."abcde"], 1, 3).join(""), "acdbe");
assert.deepEqual(drop("a b c d e", 4, 0, { a: 0, b: 1, c: 2, d: 3, e: 4 }), { e: 0, a: 1, b: 2, c: 3, d: 4 });
// Only the moved ones are said, and only those that changed place.
assert.deepEqual(drop("a b c d e", 4, 2, { a: 0, d: 3 }), { e: 2, d: 4 });
assert.deepEqual(drop("a b c", 0, 1, {}), { a: 1 });
// One past the end that didn't move stays at the end when more tiles come.
assert.deepEqual(drop("a b c", 0, 1, { c: 9 }), { a: 1 });
// What is kept gives back the order that was shown, whatever it was.
let seed = 7;
const roll = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
for (let run = 0; run < 3000; run++) {
  const n = 1 + roll(7);
  const all = [..."abcdefg"].slice(0, n);
  const at = new Map<string, Place>();
  for (const x of all) if (roll(2)) at.set(x, { place: roll(n + 3), at: roll(5) });
  const placeOf = (x: string) => at.get(x) ?? null;
  const shown = wallFlow(all, placeOf);
  const [from, to] = [roll(n), roll(n)];
  if (from === to) continue;
  for (const { x, place } of wallDrop(shown, from, to, placeOf)) at.set(x, { place, at: x === shown[from] ? 99 : (at.get(x)?.at ?? 0) });
  assert.deepEqual(wallFlow(all, placeOf), wallMoved(shown, from, to), JSON.stringify([shown, from, to]));
}
console.log("wallSort: ok");
