// Run with Node 22+: node --experimental-strip-types src/lib/turnOver.test.ts
import assert from "node:assert/strict";
import { nextTurnOver, stillOver, turnOverAt, type TurnOver } from "./turnOver.ts";

const MIN = 60_000;
type Scan = [at: number, over?: object];
/** Sent at 1 s. What its end is after these scans. */
const after = (kind: "claude" | "codex", ...scans: Scan[]) =>
  scans.reduce<TurnOver | undefined>((was, [lastOutputAt, over]) => nextTurnOver(kind, was, 1_000, { lastOutputAt, matcherIdle: true, leftReadyAt: 0, ...over }), undefined)?.at ?? null;
const RUNS = { running: true, matcherIdle: false };

// The first look after a message can still see the free box.
assert.equal(after("claude", [1_300]), null);
for (const works of [RUNS, { matcherIdle: false }, { matcherIdle: null }, { background: true }]) {
  assert.equal(after("claude", [1_300], [2_000, works], [5 * MIN]), 5 * MIN);
}
// What it writes by itself three minutes after; and its answer's last lines.
assert.equal(after("claude", [2_000, RUNS], [5 * MIN], [8 * MIN]), 5 * MIN);
assert.equal(after("claude", [2_000, RUNS], [5 * MIN], [5 * MIN + 900]), 5 * MIN + 900);
// At work again by itself: its end is another.
for (const works of [RUNS, { background: true }]) {
  assert.equal(after("claude", [2_000, RUNS], [5 * MIN], [8 * MIN, works]), null);
  assert.equal(after("claude", [2_000, RUNS], [5 * MIN], [8 * MIN, works], [9 * MIN]), 9 * MIN);
}
// Over, a screen drawn in part says nothing.
assert.equal(after("claude", [2_000, RUNS], [5 * MIN], [8 * MIN, { matcherIdle: false }]), 5 * MIN);
// Codex goes by what it wrote last.
assert.equal(after("codex", [2_000, RUNS], [5 * MIN]), null);

const over: TurnOver = { sent: 1_000, worked: true, at: 5 * MIN };
assert.equal(nextTurnOver("claude", over, 1_000, { lastOutputAt: 8 * MIN, matcherIdle: true, leftReadyAt: 0 }), over);
assert.equal(nextTurnOver("claude", over, undefined, { lastOutputAt: 8 * MIN, matcherIdle: true, leftReadyAt: 0 }), undefined);
assert.equal(turnOverAt({ submittedAt: 1_000, turnOver: over }), 5 * MIN);
// Sent something else since.
assert.equal(turnOverAt({ submittedAt: 1_001, turnOver: over }), null);
assert.deepEqual([1_000, 2_000].map((ms) => stillOver({ submittedAt: 1_000, turnOver: over }, 5 * MIN + ms, 2_000)), [false, true]);
console.log("turnOver: ok");
