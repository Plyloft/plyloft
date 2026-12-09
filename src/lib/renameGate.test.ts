// 1.181.0 (review S1-2, S2-1): when Plyloft may type `/rename <name>` into a
// CLI's input row, and what of a name it types. Run by
// scripts/ppvp-pure-contracts.sh.
import assert from "node:assert/strict";
import { renameMayType, typableName, type RowCell } from "./renameGate.ts";

/** The chevron, a space, then `text`, each cell drawn as `how` says. */
const row = (text: string, how: { plain?: boolean; inverseAt?: number } = {}): RowCell[] => [
  { ch: "❯", plain: true },
  { ch: " ", plain: true },
  ...[...text].map((ch, i) => {
    const inverse = how.inverseAt === i;
    return { ch, plain: !inverse && how.plain === true, inverse };
  }),
];

// Accepted: only the two cases recognised.
assert.equal(renameMayType(true, null), true, "an empty row, as the text reads it");
assert.equal(renameMayType(false, row("run the tests")), true, "Claude's grey suggestion only");
assert.equal(renameMayType(false, [...row("run the tests"), { ch: " ", plain: false, inverse: true }]), true, "the cursor block on a blank cell");
assert.equal(renameMayType(false, row('Try "fix lint errors"')), true, "Claude's grey placeholder");

// Refused: anything that could be the member's.
assert.equal(renameMayType(false, null), false, "cells unreadable and the text isn't empty");
assert.equal(renameMayType(false, row("my draft", { plain: true })), false, "typed text, drawn plain");
assert.equal(renameMayType(false, row("[Pasted text #1 +40 lines]")), false, "a paste's placeholder, even grey");
assert.equal(renameMayType(false, row("[Pasted text #1 +40 lines]", { plain: true })), false, "a paste's placeholder, plain");
assert.equal(renameMayType(false, row("[Image #1]")), false, "an image's placeholder, even grey");
assert.equal(renameMayType(false, row("see [File #2]")), false, "another bracketed attachment");
assert.equal(renameMayType(false, row("x", { inverseAt: 0 })), false, "one character under the cursor block");
assert.equal(renameMayType(false, row("run the tests", { inverseAt: 0 })), false, "a character under the cursor, grey text after: in doubt");
assert.equal(renameMayType(false, [{ ch: " ", plain: true }]), false, "no chevron in the row");
assert.equal(renameMayType(false, row("")), false, "nothing visible, yet the text said not empty");

// Names: no control character reaches the PTY.
assert.equal(typableName("Lyra PPC"), "Lyra PPC");
assert.equal(typableName("\u001b[31mRed\u001b[0m work"), "Red work", "colour sequences gone");
assert.equal(typableName("stop\u0003 here\u007f"), "stop here", "Ctrl-C and DEL gone");
assert.equal(typableName("a\tb\r\nc"), "a b c", "tabs and line ends are spaces");
assert.equal(typableName("\u001b]0;title\u0007Name"), "Name", "an OSC sequence gone");
assert.equal(typableName("x\u009b31my"), "x 31my", "a C1 control is a space");
assert.equal(typableName("\u001b\u0003 \u001b[2J"), "", "nothing left: nothing to type");
