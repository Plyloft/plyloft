// 1.184.2: which screens take a message of Plyloft's. Run with:
//
//     node --experimental-strip-types src/lib/promptBoxState.test.ts
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { mayEnterAfterPaste, promptBoxState } from "./promptBoxState.ts";
import { boxFree } from "./writeAtFreeBox.ts";

const root = new URL("../../", import.meta.url);
/** Not proof enough, so nothing is typed. */
const UNKNOWN = new Set([
  "claude-2.1-spinner-outside-scan.synthetic.txt",
  "codex-0.171-narrow-working.synthetic.txt",
  "codex-0.171-mac-trust-2-splash.txt",
]);
let read = 0;
for (const dir of ["src-tauri/src/builder_screens_fixtures/", "src-tauri/src/compare_fixtures/screens/"]) {
  for (const name of readdirSync(new URL(dir, root))) {
    const [head, body] = readFileSync(new URL(dir + name, root), "utf8").split(/^# ----\r?\n/m);
    const vendor = /^# vendor: (\w+)/m.exec(head)![1];
    const label = (/^# screen: (.*)$/m.exec(head) ?? /^# verdict: (.*)$/m.exec(head))![1].trim();
    const state = promptBoxState(vendor, body.replace(/\r?\n$/, "").split(/\r?\n/));
    read += 1;
    if (label === "idle" || label === "ready") assert.equal(state, UNKNOWN.has(name) ? "unknown" : "free", name);
    else if (label === "asking") assert.equal(state, "asking", name);
    else if (label !== "draft") assert.equal(state, "unknown", name);
  }
}
assert.ok(read > 80);

type Screen = { name: string; vendor: string; rows: string[] };
const questions: Screen[] = JSON.parse(readFileSync(new URL("src/test/fixtures/agentQuestions.json", root), "utf8")).screens;
for (const q of questions) {
  assert.notEqual(promptBoxState(q.vendor, q.rows), "free", q.name);
  assert.equal(mayEnterAfterPaste(q.rows, "Checks passed"), false, q.name);
}

const RULE = "─".repeat(40);
const claude = (input: string, footer: string, above: string[] = []) => promptBoxState("claude", [...above, RULE, input, RULE, footer]);
// An answer that quotes a running turn's or a question's words holds nothing.
const quoted = ["⏺ The hint reads (esc to interrupt), then Enter to confirm · Esc to cancel.", "", "✻ Worked for 3s · done 9:20 AM", ""];
assert.equal(claude("❯", "  ⏵⏵ auto mode on (shift+tab to cycle)", quoted), "free");
// A custom status line: only with nothing in the box.
assert.equal(claude("❯", "  main · 42% context"), "free");
assert.equal(claude("❯ my own words", "  main · 42% context"), "unknown");
// Text after `!` or `/` would run.
assert.equal(claude("❯ !ls", "  ? for shortcuts"), "unknown");
assert.equal(promptBoxState("claude", ["Something new", "> "]), "unknown");
assert.equal(promptBoxState("bash", ["$ "]), "unknown");

// The backend's screen and the card's own terminal: either one asking says no;
// the terminal may prove a box the backend can't read once all is quiet.
const free = [RULE, "❯", RULE, "  ? for shortcuts"];
const trust = questions[1].rows;
const seen = (rows: string[], lastOutputAt: number | null = 0) => ({ vendor: "claude", rows, lastOutputAt });
assert.equal(boxFree(seen(free), null, 5_000), true);
assert.equal(boxFree(seen(free), trust.join("\n"), 5_000), false);
assert.equal(boxFree(seen(trust), free.join("\n"), 5_000), false);
assert.equal(boxFree(seen(["garbled"]), free.join("\n"), 5_000), true);
assert.equal(boxFree(seen(["garbled"], 4_500), free.join("\n"), 5_000), false);
assert.equal(boxFree(seen(["garbled"]), null, 5_000), false);
console.log("promptBoxState: ok");
