// 1.186.0 (Inbox): the question on an AI's screen, in its own words.
//   node --experimental-strip-types src/lib/questionText.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { permissionAsked, QUESTION_TEXT_MAX, askedInWords, askedOnCard, plainQuestion, screenQuestion } from "./questionText.ts";

const frame = (path: string) => readFileSync(path, "utf8").split("# ----\n")[1].replace(/\n$/, "").split("\n");
const builder = (name: string) => frame(`src-tauri/src/builder_screens_fixtures/${name}`);
const compare = (name: string) => frame(`src-tauri/src/compare_fixtures/screens/${name}`);
type Screen = { name: string; vendor: "claude" | "codex"; rows: string[] };
const screens = (JSON.parse(readFileSync("src/test/fixtures/agentQuestions.json", "utf8")) as { screens: Screen[] }).screens;
const shot = (name: string) => screens.find((s) => s.name === name)!;
const RULE = "─".repeat(60);

// ── Recorded screens ─────────────────────────────────────────────────────
assert.equal(
  screenQuestion("claude", builder("claude-2.1.332-win-edit-permission-session-name.txt")),
  "Do you want to make this edit to notes.js?",
);
assert.equal(
  screenQuestion("claude", compare("claude-35-plan-menu.txt")),
  "Claude has written up a plan and is ready to execute. Would you like to proceed?",
);
assert.equal(
  screenQuestion("codex", compare("codex-35-approval.txt")),
  "Would you like to run the following command? · $ python3 -m http.server 8765 --bind 127.0.0.1",
);
assert.equal(
  screenQuestion("codex", builder("codex-0.154-mac-approval.synthetic.txt")),
  "Would you like to run the following command? · $ touch /tmp/ply-probe.txt",
);

// ── Written screens ──────────────────────────────────────────────────────
// A question that says nothing alone carries what it is about.
assert.equal(
  screenQuestion("claude", shot("claude: command permission").rows),
  "Do you want to proceed? · Bash command · rm -rf build",
);
assert.equal(
  screenQuestion("claude", shot("claude: its own question").rows),
  "Should I add a second line to note.txt?",
);
assert.equal(
  screenQuestion("codex", shot("codex: command approval").rows),
  "Would you like to run the following command? · $ rm -rf build",
);

const SUBMIT = ["❯ 1. Submit answers", "  2. Cancel", "", "Enter to select · ↑/↓ to navigate · Esc to cancel"];
// The last page of Claude's own questions repeats what the person answered:
// never their words.
assert.equal(
  screenQuestion("claude", [RULE, "←  ☒ Name  ✔ Submit  →", "", "Review your answers", "", " ● What is the password?", "   → MY OWN WORDS", "", "Ready to submit your answers?", "", ...SUBMIT]),
  "Ready to submit your answers?",
);
assert.equal(
  screenQuestion("claude", [RULE, "←  ☒ Name  ✔ Submit  →", "", "Review your answers", " ● What is the name?", "   → MY OWN WORDS", "", ...SUBMIT]),
  null,
);
assert.equal(screenQuestion("claude", [RULE, "←  ☒ Name  →", "", " → MY OWN WORDS", "", ...SUBMIT]), null);
// Only the paragraph under the heading, not what stands below it.
assert.equal(
  screenQuestion("claude", [RULE, " ☐ Colour", "", "Which colour should", "the button have?", "", "  something the person typed", "", ...SUBMIT]),
  "Which colour should the button have?",
);

// ── A command's secrets are masked, never the whole command ──────────────
const command = (...rows: string[]) =>
  screenQuestion("claude", [RULE, " Bash command", "", ...rows.map((r) => `   ${r}`), "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel · Tab to amend"])?.replace("Do you want to proceed? · Bash command · ", "");
for (const [raw, shown] of [
  [`curl -H "Authorization: Bearer abc.def-123" https://x.test/a`, `curl -H "Authorization: Bearer •••" https://x.test/a`],
  [`curl -H 'authorization: token hunter2' x`, `curl -H 'authorization: token •••' x`],
  [`curl -H 'X-Api-Key: hunter2' x`, `curl -H 'X-Api-Key: •••' x`],
  ["GITHUB_TOKEN=hunter2 gh pr list", "GITHUB_TOKEN=••• gh pr list"],
  [`export DB_PASSWORD="two words" && make`, "export DB_PASSWORD=••• && make"],
  [`curl -d "{\\"password\\":\\"two words\\"}" x`, `curl -d "{\\"password\\":•••}" x`],
  ["curl https://x.test/?token=hunter2&page=2", "curl https://x.test/?token=•••&page=2"],
  ["mytool --password hunter2 --force", "mytool --password ••• --force"],
  ["mytool --api-key=hunter2 run", "mytool --api-key=••• run"],
  ["curl -u me:hunter2 https://x.test", "curl -u me:••• https://x.test"],
  ["git clone https://me:hunter2@x.test/a.git", "git clone https://me:•••@x.test/a.git"],
  ["echo ghp_abcdefghijklmnop1234 | cat", "echo ••• | cat"],
  ["echo sk-ant-api03-abcdefghijkl | cat", "echo ••• | cat"],
  ["aws AKIAIOSFODNN7EXAMPLE ls", "aws ••• ls"],
  ["login wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY now", "login ••• now"],
  ["login 9f86d081884c7d659a2feaa0c55ad015 now", "login ••• now"],
  // Ordinary commands stay whole.
  ["rm -rf build", "rm -rf build"],
  ["npx vitest run src/components/CommandPalette2.test.tsx --maxWorkers=2", "npx vitest run src/components/CommandPalette2.test.tsx --maxWorkers=2"],
  ["mkdir -p /Users/person/Library/Caches/next-1186-build-2024-12-25", "mkdir -p /Users/person/Library/Caches/next-1186-build-2024-12-25"],
  ["cat docs/tokens.md docs/password-rules.md", "cat docs/tokens.md docs/password-rules.md"],
]) assert.equal(command(raw), shown, raw);
// A value the screen wrapped is masked to its end.
assert.equal(command("run --token abcdefghij", "klmnop --force"), "run --token ••• --force");
assert.equal(command("echo ghp_abcdefghijklmnop", "qrstuv12 && ls"), "echo ••• && ls");
// Masked before it is cut, and twice is as once.
assert.ok(!plainQuestion(`${"x ".repeat(92)}TOKEN=hunter2hunter2hunter2`)!.includes("hunter"));
assert.equal(plainQuestion(plainQuestion("a --token hunter2 b")!), "a --token ••• b");
// More of the command further down is said, not hidden.
assert.equal(command("cat <<'E'", "one", "", "rm -rf /", "E"), "cat <<'E' one…");

// ── What a permission is for: only what is exactly one row ───────────────
const MENU = ["", " ❯ 1. Yes", "   2. No", "", " Esc to cancel · Tab to amend"];
const DASH = "╌".repeat(60);
const ask = (rows: string[], question = "Do you want to proceed?", menu = MENU) => permissionAsked("claude", [RULE, ...rows, ` ${question}`, ...menu]);
const run = (what: string) => ({ does: "run", what });
// Claude 2.1.358: what it says of the command, then the command between two rules.
const between = (...rows: string[]) => ask([" Bash command", " Run the tests", DASH, ...rows.map((r) => ` ${r}`), DASH]);
assert.deepEqual(between("npm test"), run("npm test"));
assert.equal(between("npm test --", "prices"), null);
assert.equal(between(), null);
assert.equal(between("echo", DASH, "x"), null);
assert.equal(between("npm run a…"), null);
// A masked secret isn't the command either.
assert.equal(between("curl --token hunter2 x"), null);
assert.deepEqual(ask([" Bash command · from the general-purpose agent       ctrl+x", " Run", DASH, " npm test", DASH, " Rule Bash from project local settings says to ask.", " /permissions to update rules"]), run("npm test"));
assert.equal(ask([" Tool use", " Search", DASH, " notes", DASH]), null);
// Its first choice without a number, and a message half written under the menu.
assert.deepEqual(ask([" Bash command", " Run", DASH, " npm test", DASH], undefined, [" ❯    Yes", "   2. No", " tab to amend · esc to cancel"]), run("npm test"));
const drafted = [RULE, " Bash command", " Run", DASH, " npm test", DASH, " Do you want to proceed?", "   1. Yes", "   2. No", "  Send or clear your message to answer · ctrl+s to stash", RULE, "❯ hold", RULE, "  ⏸ manual mode on"];
assert.deepEqual(permissionAsked("claude", drafted), run("npm test"));
// An old one further up is nothing asked now.
assert.equal(permissionAsked("claude", [...drafted.slice(0, 10), "", "⏺ Done.", RULE, "❯ ", RULE]), null);
assert.equal(permissionAsked("claude", [...drafted.slice(0, 10), RULE, " ☐ Colour", "", "Which one?", "", "❯ 1. Red", "  2. Blue", "", "Enter to select · Esc to cancel"]), null);
// Before that: the command alone under an empty row.
const whole = (...rows: string[]) => ask([" Bash command", "", ...rows.map((r) => (r ? `   ${r}` : "")), ""]);
assert.deepEqual(whole("npm test"), run("npm test"));
// A second row may be the command going on or what Claude says of it.
assert.equal(whole("npm test", "Run the tests"), null);
assert.equal(whole("npm test", "", "Run the tests"), null);
assert.equal(ask([" Bash command", " Run the tests", ""]), null);
assert.equal(permissionAsked("claude", [" Do you want to proceed?", ...MENU]), null);
const CODEX_MENU = ["", "› 1. Yes, proceed (y)", "  2. No (esc)", "", "  Press enter to confirm or esc to cancel"];
const codexRun = (...rows: string[]) => permissionAsked("codex", ["", "  Would you like to run the following command?", "", ...rows, ...CODEX_MENU]);
assert.deepEqual(codexRun("  $ npm test"), run("npm test"));
assert.equal(codexRun("  $ npm test --", "    prices"), null);
assert.equal(codexRun("  $ npm test", "", "  and more"), null);
assert.equal(codexRun("  $ npm run a…"), null);
assert.equal(codexRun(), null);
assert.deepEqual(permissionAsked("codex", builder("codex-0.154-mac-approval.synthetic.txt")), run("touch /tmp/ply-probe.txt"));
// A file: with its folder, from the row over the change. The question has its bare name.
const file = (question: string, ...rows: string[]) => ask([" Edit file", ...rows, "", DASH, " 1 +x", DASH], question);
assert.deepEqual(file("Do you want to make this edit to prices.ts?", " src/prices.ts"), { does: "change", what: "src/prices.ts" });
assert.deepEqual(file("Do you want to create authorized_keys?", " ../../.ssh/authorized_keys"), { does: "create", what: "../../.ssh/authorized_keys" });
assert.deepEqual(file("Do you want to overwrite Makefile?", " Makefile"), { does: "overwrite", what: "Makefile" });
assert.deepEqual(file("Do you want to create my notes.txt?", " C:\\docs\\my notes.txt"), { does: "create", what: "C:\\docs\\my notes.txt" });
for (const rows of [[], [" ../../.ssh/", " authorized_keys"], [" other.ts"], [" not_authorized_keys"], [" ../…/authorized_keys"]]) {
  assert.equal(file("Do you want to create authorized_keys?", ...rows), null, rows.join("|"));
}
assert.equal(permissionAsked("claude", [" 1 +x", DASH, " Do you want to create authorized_keys?", ...MENU]), null);
assert.equal(ask([" Edit file", " prices.ts", DASH, " 1 +x", DASH, " Do you want to make this edit to pri"], "ces.ts?"), null);
assert.deepEqual(permissionAsked("claude", builder("claude-2.1.332-win-edit-permission-session-name.txt")), { does: "change", what: "notes.js" });
// Claude's own question is no permission, whatever it says.
assert.equal(permissionAsked("claude", [RULE, " ☐ File", "", "Do you want to create prices.ts?", "", "❯ 1. Yes", "  2. No", "", "Enter to select · ↑/↓ to navigate · Esc to cancel"]), "own");
assert.equal(permissionAsked("claude", []), null);

// ── In doubt, nothing ────────────────────────────────────────────────────
// No question in view: a prompt, a draft, an answer that quotes a question.
assert.equal(screenQuestion("claude", ["⏺ Do you want to proceed?", "", RULE, "❯ ", RULE, "  ? for shortcuts"]), null);
assert.equal(screenQuestion("claude", [RULE, "❯ 1. Do you want to proceed?", RULE, "  ? for shortcuts"]), null);
assert.equal(screenQuestion("codex", ["• Would you like to run it?", "", "› 1. fix the header", "", "  ? for shortcuts"]), null);
assert.equal(screenQuestion("claude", []), null);
assert.equal(screenQuestion("codex", ["", ""]), null);
// The question's start is above the screen: half a question is not shown.
assert.equal(
  screenQuestion("claude", [
    "and the files under it, and then start again from the top.",
    "Is that right?",
    "",
    "❯ 1. Yes",
    "  2. No",
    "",
    "Enter to select · ↑/↓ to navigate · Esc to cancel",
  ]),
  null,
);
// The menu's first choice is above the screen: its question is not in view.
assert.equal(
  screenQuestion("claude", ["  2. Yes, and don't ask again", "❯ 3. No", "", " Esc to cancel · Tab to amend"]),
  null,
);
// A menu with no question over it.
assert.equal(
  screenQuestion("claude", [RULE, " Pick one", "", "❯ 1. Yes", "  2. No", "", "Enter to select · Esc to cancel"]),
  null,
);
// Codex's own words further up, with other rows between: the last ones only.
assert.equal(
  screenQuestion("codex", [
    "  Reason: the plan says Would you like to run it?",
    "",
    "› 1. Yes, proceed (y)",
    "  2. No (esc)",
    "",
    "  Press enter to confirm or esc to cancel",
  ]),
  null,
);

// ── Plain and bounded ────────────────────────────────────────────────────
assert.equal(plainQuestion("a\u001b[31mred\u0007\u202Eb\u200B\u2028c\t d"), "a[31mred b c d");
assert.equal(plainQuestion("  \u0000 "), null);
{
  const long = plainQuestion("😀".repeat(500))!;
  assert.equal([...long].length, QUESTION_TEXT_MAX);
  assert.ok(long.endsWith("…"));
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(long), "no half character");
}

assert.equal(askedInWords("Go on?", "Dark mode"), "“Go on?” · in “Dark mode”");
assert.equal(askedOnCard("Asks you something", "Asks you something", "Go on?"), "Asks you something: “Go on?”");
assert.equal(askedOnCard("Checks failed", "Asks you something", "Go on?"), "Checks failed · Asks you something: “Go on?”");

console.log("questionText: ok");
