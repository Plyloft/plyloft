import assert from "node:assert/strict";
import { barSlot, goWords } from "./wallGo.ts";

const at = (working: Record<string, number>, unsure = false) => ({ working, unsure });

// One quiet thing at a time, in this order.
assert.equal(barSlot(true, "offered"), "waiting");
assert.equal(barSlot(true, null), "waiting");
assert.equal(barSlot(false, "offered"), "replay");
assert.equal(barSlot(false, null), "calm");
// Its Stop doesn't go away under the hand.
assert.equal(barSlot(true, "playing"), "replay");

assert.equal(goWords(0, at({ a: 3 })), "Nothing needs you. 3 chats are working.");
assert.equal(goWords(0, at({ a: 1 })), "Nothing needs you. 1 chat is working.");
assert.equal(goWords(0, at({ a: 1, b: 2 })), "Nothing needs you. 3 chats are working in 2 projects.");
assert.equal(goWords(0, at({ a: 2, b: 0 })), "Nothing needs you. 2 chats are working.");
// Something waits, nobody works, or it isn't known.
assert.equal(goWords(1, at({ a: 3 })), null);
assert.equal(goWords(0, at({})), null);
assert.equal(goWords(null, at({ a: 3 })), null);
assert.equal(goWords(0, at({ a: 3 }, true)), null);

console.log("wallGo: ok");
