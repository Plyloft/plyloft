// What is typed into a tile before its terminal is there.
// Run: node --experimental-strip-types src/lib/earlyTyping.test.ts
import { strict as assert } from "node:assert";
import { EARLY_MAX_CHARS, earlyTyping } from "./earlyTyping.ts";

// A shell gets everything, in order, once.
const shell = earlyTyping(true);
for (const c of "echo hi\r") shell.add(c);
assert.equal(shell.take(), "echo hi\r");
assert.equal(shell.take(), "");

// Too much: none of it, never the first half, nor the Enter after it.
const long = earlyTyping(true);
long.add("a".repeat(EARLY_MAX_CHARS));
long.add("b");
long.add("\r");
assert.equal(long.take(), "");

// Closed, or the start failed.
const closed = earlyTyping(true);
closed.add("ls\r");
closed.drop();
assert.equal(closed.take(), "");

// Claude, Codex, a card's Try it.
const other = earlyTyping(false);
other.add("y\r");
assert.equal(other.take(), "");
console.log("earlyTyping: ok");
