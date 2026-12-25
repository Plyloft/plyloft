// node --experimental-strip-types src/lib/freshClaude.test.ts
// The screens are synthetic: no capture of 2.1.358's welcome was at hand.
import assert from "node:assert/strict";
import { welcomeOnly } from "./freshClaude.ts";
import { foldScan, FRESH_SCAN_MEMORY, readinessProbe, tileHeaderStatus } from "./tileHeaderStatus.ts";

const RULE = "─".repeat(60);
const BOX = [RULE, "❯", RULE, "  ⏵⏵ auto mode on (shift+tab to cycle)"];
/** Snow falling over words, so the text above the box changes every frame. */
const snow = (n: number) => [
  "Welcome back".padStart(16 + (n % 3)) + (n % 2 ? " *" : "  o"),
  "  Claude Code v2.1.358" + " ".repeat(n % 5) + "o",
  "",
  ...BOX,
];
const fresh = { kind: "claude", resumed: false, sent: false, cells: null };

assert.equal(welcomeOnly({ ...fresh, rows: snow(1) }), true);
assert.equal(welcomeOnly({ ...fresh, sent: true, rows: snow(1) }), false);
assert.equal(welcomeOnly({ ...fresh, resumed: true, rows: snow(1) }), false);
assert.equal(welcomeOnly({ ...fresh, kind: "codex", rows: snow(1) }), false);
// A draft, a running turn, a question, no box: the ordinary rules.
const boxed = (above: string[], input = "❯") => [...above, RULE, input, RULE, BOX[3]];
assert.equal(welcomeOnly({ ...fresh, rows: boxed(["Welcome"], "❯ fix it") }), false);
assert.equal(welcomeOnly({ ...fresh, rows: boxed(["✻ Working… (3s · esc to interrupt)", ""]) }), false);
assert.equal(welcomeOnly({ ...fresh, rows: ["Do you want to proceed?", "❯ 1. Yes", "  2. No"] }), false);
assert.equal(welcomeOnly({ ...fresh, rows: ["Welcome", "loading"] }), false);

// Claude's own suggestion in the box: faint, so no draft (with no cells to
// tell, it isn't known, and the ordinary rules hold).
const TRY = '❯ Try "fix lint errors"';
const cells = (plain: boolean) => Array.from(TRY).map((ch, i) => ({ ch, plain: i < 2 || plain }));
assert.equal(welcomeOnly({ ...fresh, rows: boxed(["Welcome"], TRY), cells: cells(false) }), true);
assert.equal(welcomeOnly({ ...fresh, rows: boxed(["Welcome"], TRY), cells: cells(true) }), false);
assert.equal(welcomeOnly({ ...fresh, rows: boxed(["Welcome"], TRY) }), false);

/** The header over twenty seconds of snow. */
function readyAfterSnow(sent: boolean): boolean {
  let memory = { ...FRESH_SCAN_MEMORY, activityAt: 1_000 };
  let now = 1_000;
  for (let n = 0; n < 60; n++) {
    now += 330;
    const rows = snow(n);
    const { idle, status, signature, running } = readinessProbe("claude", rows);
    memory = foldScan(memory, {
      idle, status, signature, running,
      sawData: true, dataAt: now, rebaselining: false, now, screen: true,
      welcome: welcomeOnly({ ...fresh, sent, rows }),
    });
  }
  return tileHeaderStatus("claude", memory.activityAt, memory.lastVerdict ?? null, 1_000, now).ready;
}
assert.equal(readyAfterSnow(true), false, "as it was");
assert.equal(readyAfterSnow(false), true);
console.log("freshClaude: ok");
