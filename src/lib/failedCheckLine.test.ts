// What failed, in one line, and nothing where that isn't sure.
//   node --experimental-strip-types src/lib/failedCheckLine.test.ts
// The outputs of vitest 4.1.12, rustc 1.98.1's test harness, tsc and pytest 9.2
// are real, shortened; go's and jest's are written from their known form.
import assert from "node:assert/strict";
import type { VerifyEntry, VerifyStepResult } from "../ipc.ts";
import { failedCheckLine, failureLine } from "./failedCheckLine.ts";

const E = "\x1b";
const LONG = "“A long note prints on two pages” didn’t pass";
const LONG_IN = "“printing > A long note prints on two pages” didn’t pass";
const SNAKE = "“a long note prints on two pages” didn’t pass";

// ── What each tool prints ──────────────────────────────────────────────
const VITEST = `
 RUN  v4.1.12 /Users/ada/notes

 ${E}[31m❯${E}[39m notes.test.ts ${E}[2m(${E}[22m3 tests | 2 failed) 4ms
     ${E}[31m×${E}[39m A long note prints on two pages${E}[32m 3ms${E}[39m
   × a > b, and (1) done 0ms

⎯⎯⎯⎯⎯⎯⎯ Failed Tests 2 ⎯⎯⎯⎯⎯⎯⎯

 ${E}[41m FAIL ${E}[49m notes.test.ts > printing > A long note prints on two pages
AssertionError: expected 1 to be 2 // Object.is equality
`;
const CARGO = `
running 3 tests
test notes::fine ... ok
test notes::a_long_note_prints_on_two_pages ... FAILED
test notes::two ... FAILED

failures:

---- notes::a_long_note_prints_on_two_pages stdout ----

thread 'notes::a_long_note_prints_on_two_pages' (132176886) panicked at /Users/ada/notes/lib.rs:2:48:
assertion \`left == right\` failed: pages

failures:
    notes::a_long_note_prints_on_two_pages
    notes::two

test result: FAILED. 1 passed; 2 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
`;
const PYTEST = `
rootdir: /Users/ada/notes
test_notes.py ${E}[31mF${E}[0m${E}[31mE${E}[0m [100%]
E   assert 1 == 2
${E}[36m${E}[1m=========== short test summary info ===========${E}[0m
${E}[31mFAILED${E}[0m test_notes.py::${E}[1mtest_a_long_note_prints_on_two_pages${E}[0m - assert 1 == 2
${E}[31mERROR${E}[0m test_notes.py::${E}[1mtest_err${E}[0m
`;
const RUSTC = `error[E0425]: cannot find function \`print_note\` in this scope
 --> /Users/ada/notes/bad.rs:1:30
error: aborting due to 1 previous error
`;
for (const [name, output, want] of [
  ["vitest", VITEST, LONG],
  ["vitest, verbose", " × src/notes.test.ts > printing > A long note prints on two pages 6ms\n FAIL  src/notes.test.ts > printing > A long note prints on two pages", LONG_IN],
  // Without its list, where the name begins can't be told: it is whole.
  ["vitest, the end alone", VITEST.slice(VITEST.indexOf("⎯")), LONG_IN],
  ["vitest, > in a name", "   × shows a > b 0ms\n FAIL  n.test.ts > list > shows a > b", "“shows a > b” didn’t pass"],
  ["jest", "FAIL src/notes.test.js\n  ● printing › A long note prints on two pages\n\n    expect(received).toBe(expected)", LONG],
  ["cargo", CARGO, SNAKE],
  ["cargo, with what passed", `successes:\n\n---- notes::passes_fine stdout ----\nok\n\nsuccesses:\n    notes::passes_fine\n\n${CARGO.slice(CARGO.indexOf("failures:"))}`, SNAKE],
  ["cargo, the end alone", CARGO.slice(CARGO.lastIndexOf("---- ")), SNAKE],
  ["pytest", PYTEST, SNAKE],
  ["pytest, with values", "FAILED tests/test_n.py::TestA::test_page[/etc/x] - AssertionError: assert '/etc/x' == 'z'", "“page” didn’t pass"],
  ["go", "=== RUN   TestLongNote\n    notes_test.go:9: got 1\n--- FAIL: TestLongNote (0.00s)\n    --- FAIL: TestLongNote/two_pages (0.00s)\nFAIL\n", "“TestLongNote” didn’t pass"],
  ["tsc", "src/a.ts(1,7): error TS2322: Type 'string' is not assignable to type 'number'.\nsrc/a.ts(2,1): error TS2304: Cannot find name 'x'.", "Type 'string' is not assignable to type 'number'"],
  ["tsc, in colour", `${E}[96msrc/a.ts${E}[0m:${E}[93m1${E}[0m:${E}[93m7${E}[0m - ${E}[91merror${E}[0m${E}[90m TS2322: ${E}[0mType 'string' is not assignable to type 'number'.`, "Type 'string' is not assignable to type 'number'"],
  ["rustc", RUSTC, "Cannot find function “print_note” in this scope"],
  ["Windows", "src\\a.ts(1,7): error TS2304: Cannot find name 'x'.\r\n", "Cannot find name 'x'"],
] as const)
  assert.equal(failureLine(output), want, name);

// ── Not sure: nothing ──────────────────────────────────────────────────
for (const output of [
  "",
  "npm error code ELIFECYCLE",
  "step `script:test.sh` timed out after 600s",
  "Something failed at the end",
  "test result: FAILED. 1 passed; 2 failed",
  "test src/lib.rs - Notes::print (line 12) ... FAILED",
  "error: could not compile `notes` (lib) due to 1 previous error",
  " FAIL  notes.test.ts [ notes.test.ts ]",
  "  ● Test suite failed to run",
  "  ● Console",
  "× Failed to fetch",
  "× Build failed in 532ms",
  "✕ Compiled with errors 3s",
  "× Request timed out after 300ms",
  "---- notes::passes_fine stdout ----",
  "successes:\n    notes::passes_fine",
  "2 tests FAILED in the last run",
  // The line it begins with was cut.
  "…: error TS2304: Cannot find name 'x'.",
])
  assert.equal(failureLine(output), null, output);

// ── Not to be shown: nothing, not the next one either ──────────────────
const after = "\nsrc/b.ts(1,1): error TS2304: Cannot find name 'fine'.";
for (const message of [
  "Cannot find module '/Users/ada/other/x'",
  "Cannot find module '../../other/x'",
  "Cannot find module '~/other/x'",
  "Cannot find module 'C:\\Users\\ada\\x'",
  "Cannot find module '\\\\server\\share\\x'",
  "Cannot find module 'file:///x'",
  "Cannot read https://example.com/a",
  "Cannot reach www.example.com",
  "Unknown person ada@example.com",
  "Type '\"sk-live-abcdefghijklmnop\"' is not assignable",
  "Type '\"ghp_abcdefghijklmnop1234\"' is not assignable",
  "The password is hunter2",
  "The passWord is wrong",
  "Cannot open x/Users/ada/notes",
  "token: abc123",
])
  assert.equal(failureLine(`src/a.ts(1,7): error TS1: ${message}.${after}`), null, message);
assert.equal(failureLine("--- FAIL: TestPasswordHunter2 (0.00s)"), null);
assert.equal(failureLine("test api::api_key_is_abc123 ... FAILED"), null);
for (const output of [
  "test parses_ghp_abcdefghijklmnop1234 ... FAILED",
  "FAILED t.py::test_sk_live_abcdefghijklmnop - x",
  // What tells it is in the group's name, or grown together with another word.
  " FAIL  a.test.ts > the password is > hunter2",
  "  ● token › abc123def",
  "  ● signs in › with Bearer abcdefgh12345",
  "--- FAIL: TestPin1234 (0.00s)",
  "--- FAIL: TestPin12 (0.00s)",
  "--- FAIL: TestTokenIsSwordfish (0.00s)",
  "--- FAIL: TestHTTPTokenIsSwordfish (0.00s)",
  "  ● signs in › pass\u200Bword swordfish",
  "  ● pass\u200Bword is › swordfish",
  "  ● reads › from local\u200Bhost",
  "  ● signs in › token ab1",
  "  ● signs in › with bearer abcdefghijk",
  "  ● signs in › with abc123def",
  "--- FAIL: TestHTTPTokenAbc123 (0.00s)",
  "--- FAIL: TestAPIKEYAbc123 (0.00s)",
  "test userpassword_hunter2 ... FAILED",
  ...["db.internal.corp:5432", "10.0.0.5", "localhost:3000", "$HOME/.ssh/id_rsa", "%USERPROFILE%", "example.com", "+39 333 1234567", "IT60X0542811101000000123456"].map((x) => `  ● reads › from ${x}`),
  "a.ts(1,1): error TS2322: Type '\"hunter2\"' is not assignable to type 'number'.",
])
  assert.equal(failureLine(output), null, output);

// No direction or invisible characters, and never more than one line's worth.
assert.equal(failureLine("  ● a › one\u202E two\u200B"), "“one two” didn’t pass");
const long = failureLine(`  ● a › ${"a word ".repeat(60)}`)!;
assert.ok(long.length < 120 && long.endsWith("…” didn’t pass"), long);

// Whatever it holds, in no time.
for (const odd of ["× ", "test ", "error", " > ", "● › ", "FAILED ::", "a.ts > ", "a.ts(1,1): "]) {
  const from = performance.now();
  failureLine(odd.repeat(100_000 / odd.length));
  assert.ok(performance.now() - from < 200, odd);
}

// ── Of a card ──────────────────────────────────────────────────────────
const step = (kind: string, passed: boolean, reason?: string): VerifyStepResult => ({ kind, passed, elapsedMs: 1, reason });
const run = (status: VerifyEntry["status"], ...steps: VerifyStepResult[]): VerifyEntry => ({ verifyRunId: "r", status, endedAt: 1, steps });
const failed = run("failed", step("script:a.sh", true, RUSTC), step("script:b.sh", false, CARGO));
assert.equal(failedCheckLine({ verifyStatus: "failed", verifyHistory: [failed] }), SNAKE);
// An older run, or one asked for again, says nothing of now.
assert.equal(failedCheckLine({ verifyStatus: "failed", verifyHistory: [failed, run("passed")] }), null);
assert.equal(failedCheckLine({ verifyStatus: "queued", verifyHistory: [failed] }), null);
assert.equal(failedCheckLine({}), null);
// The first that failed decides; what an AI wrote is no tool's output.
assert.equal(failedCheckLine({ verifyStatus: "failed", verifyHistory: [run("failed", step("script:a", false, "?"), step("script:b", false, CARGO))] }), null);
for (const kind of ["slash:check (step 2)", "claude-qa"])
  assert.equal(failedCheckLine({ verifyStatus: "failed", verifyHistory: [run("failed", step(kind, false, CARGO))] }), null, kind);
console.log("failedCheckLine: ok");
