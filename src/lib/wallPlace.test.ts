import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { arrowTo, chatsThatFit, inFront, inView, isUnder, LEAST_COLUMNS, LEAST_ROWS, nextChat, panelPlace, placeIn, sideThatFits, sideWithPanel, wallFront, wallPanelAt } from "./wallPlace.ts";

const open = ["b"];
const front = (shown: boolean, own: boolean, active: boolean) => wallFront({ shown, own, active, open });
// Nobody on the Wall: Terminals' grid, whatever was left open.
assert.equal(front(false, false, true), null);
assert.equal(placeIn(front(false, false, true), "b"), null);
assert.deepEqual(front(true, true, true), open);
// Another project's grid parks while the Wall is on screen, and while this
// project, left on its Wall, isn't.
assert.deepEqual(front(true, false, false), []);
assert.deepEqual(front(false, true, false), []);
assert.equal(placeIn(open, "b"), "front");
assert.equal(placeIn(open, "a"), "parked");

const items = [["a"], [], ["b", "b2"], ["c"]];
assert.equal(nextChat(items, "a", 1), "b", "a card or a paused chat has no terminal: passed over");
assert.equal(nextChat(items, "b2", 1), "c", "from another chat of the same tile");
assert.equal(nextChat(items, "a", -1), "c");
assert.equal(nextChat(items, "gone", 1), "a");
assert.equal(nextChat([["a"]], "a", 1), null);
assert.equal(nextChat([], "a", 1), null);

assert.deepEqual(["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End", "x"].map((k) => arrowTo(k, 1, 5, 3)), [2, 0, 4, null, 0, 4, null]);
assert.equal(arrowTo("ArrowRight", 4, 5, 3), null);
assert.equal(arrowTo("Home", 0, 5, 3), null);
// 58 columns each, at the size the text has: 58 * 7.5 + 30 = 465.
const room = (width: number, height = 900, w = 7.5, h = 16) => chatsThatFit({ width, height }, { width: w, height: h });
assert.equal(room(240 + 465 * 2 + 1), 4);
assert.equal(room(240 + 465 * 2), 1);
assert.equal(room(1200, 900, 9), 1, "larger text");
// Two rows only where each has 22 lines under its own row: 1 + 2 * (50 + 22 * 16).
assert.deepEqual([room(1300, 805), room(1300, 804), room(1300, 804, 7.5, 15)], [4, 2, 4]);
// What those lines are for: a real question of Claude's about a file, whole,
// from its rule down, at 58 columns.
const questions = JSON.parse(readFileSync(new URL("../test/fixtures/agentQuestions.json", import.meta.url), "utf8")) as { screens: { name: string; rows: string[] }[] };
const asked = questions.screens.find((s) => s.name === "claude: file question over a box with a draft (2.1.358)")!.rows;
const from = asked.findIndex((r) => r.startsWith("───"));
const lines = asked.slice(from).reduce((n, r) => n + (/^[─╌]+$/.test(r) ? 1 : Math.max(1, Math.ceil(r.length / LEAST_COLUMNS))), 0);
assert.ok(lines <= LEAST_ROWS && lines > 14, `${lines} lines`);
// One alone keeps its columns too: a window of 1000 with the sidebar, and the least.
assert.deepEqual([288 + 465, 288 + 464, 240 + 465, 240 + 464].map((w) => sideThatFits(w, 7.5)), ["whole", "narrow", "narrow", "none"]);
assert.deepEqual(inFront(["a", "b"], ["a", "b"], 4), ["a", "b"]);
assert.deepEqual(inFront(["a", "b"], ["a", "b"], 1), ["b"], "no room: the one with the keyboard");
assert.deepEqual(inFront(["a", "b", "c", "d"], ["b", "c", "d", "a"], 2), ["a", "d"], "the last two used, in their places");
assert.deepEqual(inFront([], [], 1), []);
// A file beside one chat: 465 for the chat, 5, and 360 for the file, 480 with the whole list.
assert.deepEqual([950 + 288, 950 + 287, 830 + 240, 830 + 239, 830, 829].map((w) => sideWithPanel(w, 7.5)), ["whole", "narrow", "narrow", "none", "none", null]);
assert.deepEqual([panelPlace(["a"], "a", true), panelPlace(["a"], "a", false)], [{ kind: "beside" }, { kind: "whole" }]);
// Beside others: over the half its chat isn't in, and only that.
const four = ["a", "b", "c", "d"];
const over = (n: number, of: string) => {
  const place = panelPlace(four.slice(0, n), of, true);
  return [place.kind === "half" && place.side, four.slice(0, n).filter((id) => isUnder(four.slice(0, n), place, id)).join("")];
};
assert.deepEqual([over(2, "a"), over(2, "b")], [["right", "b"], ["left", "a"]]);
assert.deepEqual([over(3, "a"), over(3, "b"), over(3, "c")], [["right", "bc"], ["left", "a"], ["left", "a"]]);
assert.deepEqual([over(4, "a"), over(4, "d"), over(4, "b"), over(4, "c")], [["right", "bc"], ["right", "bc"], ["left", "ad"], ["left", "ad"]]);
assert.deepEqual(panelPlace(["a", "b"], "gone", true), { kind: "whole" });
assert.equal(isUnder(["a", "b"], { kind: "whole" }, "a"), false);
// Which can be seen: not those under it; a panel whose chat isn't in front waits.
const see = (n: number, target: { filesOf?: string; changesOf?: string } | null, current: string, fits = true) =>
  inView(four.slice(0, n), wallPanelAt(target, four.slice(0, n), current, fits)).join("");
assert.deepEqual([see(2, null, "a"), see(1, { filesOf: "a" }, "a"), see(1, { filesOf: "a" }, "a", false)], ["ab", "a", ""]);
assert.deepEqual([see(2, { filesOf: "b" }, "a"), see(2, { changesOf: "a" }, "b"), see(4, {}, "c")], ["b", "a", "bc"], "a file only to read is of the current chat");
assert.deepEqual([see(2, { filesOf: "c" }, "a"), wallPanelAt({ filesOf: "c" }, ["a"], "a", true)], ["ab", null]);
console.log("wallPlace: ok");
