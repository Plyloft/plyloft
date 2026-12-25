// 1.186.0 (Inbox): the question on an AI's screen, in its own words.
//   node --experimental-strip-types src/lib/questionText.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { QUESTION_TEXT_MAX, askedInWords, askedOnCard, plainQuestion, screenQuestion } from "./questionText.ts";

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
