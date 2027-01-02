// Run with: node --experimental-strip-types src/lib/codexPermission.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { keySeen, permissionMarked } from "./codexPermission.ts";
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
for (const [q, first] of [["Would you like to make the following edits?", "Yes, proceed (y)"], ["Would you like to grant these permissions?", "Yes, grant these permissions for this turn (y)"],
  ['Do you want to approve network access to "example.com"?', "Yes, just this once (y)"]]) {
  assert.equal(permissionMarked(asks(q).map((r) => r.replace("Yes, proceed (y)", first))), 1, q);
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
  // The words of one in the chat, above another question.
  quoted: ["• Codex will ask you:", "  Would you like to run the following command? Answer as you prefer.", "", "  Allow the server to open this page?", "",
    "› 1. Yes, open it", "  2. No", "", "  Press enter to confirm or esc to cancel"],
})) assert.equal(permissionMarked(rows), null, what);
const { screens } = JSON.parse(readFileSync(new URL("../test/fixtures/agentQuestions.json", import.meta.url), "utf8")) as { screens: { name: string; vendor: string; rows: string[] }[] };
assert.deepEqual(screens.filter((s) => permissionMarked(s.rows) !== null).map((s) => s.name), ["codex: command approval"]);

// With how much of the output that screen shows, and only for the question's keys.
const stream = followDrawn("p", () => {});
stream.arrived(40, 100);
assert.deepEqual(keySeen("p", "\r", () => real()), { drawn: 100, marked: 1 }, "the rest isn't drawn yet, and it is said");
stream.drew(40);
for (const key of ["\r", "1", "3", "y", "p", "\x1b[A", "\x1bOB"]) assert.deepEqual(keySeen("p", key, () => real(2)), { drawn: 140, marked: 2 }, JSON.stringify(key));
for (const key of ["\x1b", "\t", "x", "0", "/new\r", "1\r", "\n", "\x03", "\x1b[C", "\x1b[200~y\x1b[201~", ""]) assert.equal(keySeen("p", key, () => real()), undefined, JSON.stringify(key));
// At Codex's own box an Enter sends what is in it, and it is said so: not on a
// question it doesn't know, nor of another key.
const box = (text: string) => ["• Done.", "", `› ${text}`, "", "  GPT-6.3 Astra low · C:\\ply-test"];
for (const text of ["Ask Codex to do anything", "fix the header"]) assert.deepEqual(keySeen("p", "\r", () => box(text)), { drawn: 140, marked: 0 }, text);
assert.equal(keySeen("p", "y", () => box("fix it")), undefined);
const plan = ["  Implement this plan?", "", "› 1. Yes, implement this plan", "  2. Yes, clear context and implement", "", "  Press enter to confirm or esc to go back"];
for (const rows of [plan, ...screens.filter((s) => !["codex: command approval", "codex: trust this folder"].includes(s.name) && s.vendor === "codex").map((s) => s.rows)]) assert.equal(keySeen("p", "\r", () => rows), undefined, rows.join("\n"));
// The question about the folder, as Codex starts: only on its first choice, which
// goes on to the conversation the terminal was opened for.
const trusts = (last = "Quit", mark = 1) => ["  Folder access", "  /Users/person/my-site", "", "  Trust this folder? Codex can read, edit, and run files here, subject to your",
  "  permission settings. Your trust decision will be saved.", "", `${mark === 1 ? "›" : " "} 1. Trust and continue`, `${mark === 2 ? "›" : " "} 2. ${last}`, "", "  enter continue · esc back", "", ""];
const trust = { drawn: 140, marked: 1, starts: true };
// Codex 0.180.0 follows the mouse from its start, and a click is how a person
// gets to that terminal. A move, the wheel and the release are none.
for (const press of ["\x1b[<0;35;33M", "\x1b[<2;1;1M"]) {
  assert.deepEqual(keySeen("p", press, () => trusts()), trust);
  for (const rows of [box(""), trusts("Quit", 2), real()]) assert.equal(keySeen("p", press, () => rows), undefined);
}
for (const other of ["\x1b[<35;35;33M", "\x1b[<64;35;33M", "\x1b[<0;35;33m"]) assert.equal(keySeen("p", other, () => trusts()), undefined);
const captured = readFileSync(new URL("../../src-tauri/src/builder_screens_fixtures/codex-0.171-mac-trust-3-question.txt", import.meta.url), "utf8").split("# ----\n")[1].split("\n");
for (const rows of [trusts(), trusts("Back to Agent Command Center"), captured, screens.find((s) => s.name === "codex: trust this folder")!.rows,
  trusts().flatMap((row) => row.match(/.{1,30}(?:\s|$)|\S+/g) ?? [""])]) assert.deepEqual(keySeen("p", "\r", () => rows), trust, rows.join("\n"));
for (const rows of [trusts("Quit", 2), trusts("Quit", 0), trusts("Choose another folder"), trusts().slice(4), trusts().slice(0, -3), [...trusts(), "› Ask Codex to do anything", "", "  GPT-6.3 Astra low"]])
  assert.notEqual(keySeen("p", "\r", () => rows)?.starts, true, rows.join("\n"));
assert.equal(keySeen("other", "\r", () => real()), undefined, "a terminal nobody follows");
console.log("codexPermission: ok");
