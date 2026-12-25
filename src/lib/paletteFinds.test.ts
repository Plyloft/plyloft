// 1.186.0: what the palette finds beside commands and files.
//   node --experimental-strip-types src/lib/paletteFinds.test.ts
import assert from "node:assert/strict";
import { EXACT, findCards, findSessions, type FoundCard, type FoundSession } from "./paletteFinds.ts";

const card = (id: string, title: string, issue: number | null = null): FoundCard => ({ workspaceId: "a", id, title, issue });
const cards = [card("1", "Dark mode", 42), card("2", "Dark mode for the site"), card("3", "Export"), card("4", "Fix 42 warnings")];
assert.deepEqual(findCards("dark mode", cards, 5).map((f) => f.item.id), ["1", "2"]);
assert.equal(findCards("Dark Mode", cards, 5)[0].score, EXACT, "a name typed in full");
assert.deepEqual(findCards("#42", cards, 5).map((f) => f.item.id), ["1"]);
assert.deepEqual(findCards("42", cards, 5).map((f) => f.item.id), ["1", "4"], "the issue first");
assert.equal(findCards("d", cards, 1).length, 1);
const session: FoundSession = { id: "tile:t", workspaceId: "a", name: "Walk rename", agent: "Claude", target: { kind: "tile", tileId: "t" } };
assert.equal(findSessions("rename", [session], 5)[0].item.id, "tile:t");
assert.equal(findSessions("zzz", [session], 5).length, 0);

// 15 projects of 400 cards: a key press stays far under a frame's worth of
// seconds even on a busy computer (measured at a few milliseconds).
const many = Array.from({ length: 6000 }, (_, i) => card(String(i), `Card number ${i} about the settings page and its search`, i));
const from = performance.now();
for (const q of ["s", "se", "sea", "sear", "searc", "search", "search p", "search pa", "search pag", "search page"]) findCards(q, many, 5);
const each = (performance.now() - from) / 10;
assert.ok(each < 200, `each key took ${each} ms`);

console.log(`paletteFinds: ok (${each.toFixed(1)} ms a key over 6000 cards)`);
