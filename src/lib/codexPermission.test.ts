// Run with: node --experimental-strip-types src/lib/codexPermission.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onPermission, permissionMarked } from "./codexPermission.ts";
import { followDrawn } from "./ptyDrawn.ts";

// As a real Codex 0.180.0 drew it in Windows 11.
const real = (marked = 1) => [
  "• I’ll receive the message and check the sender.", "",
  "  Would you like to run the following command?", "", "  Environment: local", "",
  "  $ git status --short; Test-Path hello.txt; Get-Command sh -ErrorAction SilentlyContinue;", "  Get-Command git", "",
  ...["Yes, proceed (y)", "Yes, and don't ask again for commands that start with `git status --short` (p)", "No, and tell Codex what to do differently (esc)"]
    .map((c, i) => `${i + 1 === marked ? "›" : " "} ${i + 1}. ${c}`),
  "", "  Press enter to confirm or esc to cancel", "", "",
];
for (const n of [1, 2, 3]) assert.equal(permissionMarked(real(n)), n);
const asks = (question: string) => real().map((r) => r.replace("Would you like to run the following command?", question));
for (const q of ["Would you like to make the following edits?", "Would you like to grant these permissions?", 'Do you want to approve network access to "example.com"?']) {
  assert.equal(permissionMarked(asks(q)), 1, q);
}
// Wrapped by a narrow terminal.
const narrow = real().flatMap((row) => row.match(/.{1,30}(?:\s|$)|\S+/g) ?? [""]);
assert.equal(permissionMarked(narrow), 1);

// Anything else is no permission: other questions, the plan's menu (one of its
// choices clears the conversation), a picker, the prompt, more under it, a
// part of it, two marks.
for (const [what, rows] of Object.entries({
  plan: ["  Implement this plan?", "", "› 1. Yes, implement this plan", "  2. Yes, clear context and implement", "  3. No, stay in Plan mode", "", "  Press enter to confirm or esc to go back"],
  another: asks("Would you like to send input to the existing terminal?"),
  resume: ["  Resume a previous session", "", "› 1. Yes, that one", "", "  Press enter to confirm or esc to cancel"],
  answered: [...real(), "› Ask Codex to do anything", "", "  GPT-6.3 Astra low"],
  cut: real().slice(3),
  noEnd: real().slice(0, -3),
  noMark: real(9),
  twoMarks: real().map((r) => r.replace("  2.", "› 2.")),
  empty: [],
})) assert.equal(permissionMarked(rows), null, what);
const { screens } = JSON.parse(readFileSync(new URL("../test/fixtures/agentQuestions.json", import.meta.url), "utf8")) as { screens: { name: string; rows: string[] }[] };
assert.deepEqual(screens.filter((s) => permissionMarked(s.rows) !== null).map((s) => s.name), ["codex: command approval"]);

// Only on a screen with all that was printed, and only for the keys of it.
const stream = followDrawn("p", () => {});
stream.arrived(40, 100);
assert.equal(onPermission("p", "\r", () => real()), undefined, "something isn't drawn yet");
stream.drew(40);
for (const key of ["\r", "1", "3", "y", "p", "\x1b[A", "\x1bOB"]) assert.deepEqual(onPermission("p", key, () => real(2)), { drawn: 140, marked: 2 }, JSON.stringify(key));
for (const key of ["\x1b", "\t", "x", "0", "/new\r", "1\r", "\n", "\x03", "\x1b[C", "\x1b[200~y\x1b[201~", ""]) assert.equal(onPermission("p", key, () => real()), undefined, JSON.stringify(key));
assert.equal(onPermission("p", "\r", () => ["› Ask Codex to do anything"]), undefined);
assert.equal(onPermission("other", "\r", () => real()), undefined, "a terminal nobody follows");
console.log("codexPermission: ok");
