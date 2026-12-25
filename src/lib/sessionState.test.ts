// node --experimental-strip-types src/lib/sessionState.test.ts
import assert from "node:assert/strict";
import { hiddenBuilderState, runtimeAs, shownBuilderState } from "./sessionState.ts";
import { deriveTileAttention } from "./attention.ts";

const NOW = 1_000_000;
const live = { ptyId: "p", vendor: "claude" as const, startedAt: NOW - 100_000, lastOutputAt: NOW - 60_000 };
const over = { ...live, promptBoxIdle: true, turnIdle: true, turnIdleSettled: true, turnIdleAt: NOW - 59_000, lastSettledScanAt: NOW - 59_000 };

// On screen.
assert.equal(shownBuilderState({ ...live, lastOutputAt: NOW - 500 }, {}, NOW).kind, "working");
assert.deepEqual(shownBuilderState(over, {}, NOW), { kind: "yourTurn", since: NOW - 59_000 });
assert.equal(shownBuilderState(over, { saved: true }, NOW).kind, "idle");
assert.equal(shownBuilderState({ ...over, resumedAt: NOW - 70_000 }, {}, NOW).kind, "idle");
assert.deepEqual(shownBuilderState({ ...over, questionInView: true }, {}, NOW), { kind: "asks", since: NOW - 60_000, question: "choice" });
assert.equal(shownBuilderState(live, {}, NOW).kind, "unknown");
assert.equal(shownBuilderState(over, { block: "bypass" }, NOW).question, "bypass");

// Off screen: a named question whatever is drawn; an ended one is nobody's.
const screen = { vendor: "claude", exited: false, lastOutputAt: NOW - 60_000, contentChangedAt: NOW - 60_000, rows: [] };
assert.equal(hiddenBuilderState(screen as never, live, { block: "usageLimit" }, NOW)?.question, "usageLimit");
assert.equal(hiddenBuilderState({ ...screen, exited: true } as never, live, {}, NOW), null);
assert.equal(hiddenBuilderState(null, live, {}, NOW)?.kind, "unknown");

// The runtime's shape says the same to the code that reads it.
const attention = (kind: "working" | "asks" | "yourTurn") =>
  deriveTileAttention({ ...runtimeAs(live, { kind, since: NOW - 60_000 }, NOW)!, kind: "claude", status: "running" }, NOW);
assert.equal(attention("working"), "working");
assert.equal(attention("asks"), "asking-you");
assert.equal(attention("yourTurn"), "asking-you");
assert.equal(runtimeAs(live, { kind: "unknown", since: null }, NOW), null);
console.log("sessionState: ok");
