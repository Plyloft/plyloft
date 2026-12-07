// 1.180.0 (E5): Continue on {name} — the menu's lines, the sheets a press
// asks, and the approved words (STRINGS-1180 S1–S18). Run with:
//
//     node --experimental-strip-types src/lib/continueOn.test.ts

import assert from "node:assert/strict";
import type { ClaudeAccountRow } from "../ipc.ts";
import {
  CONTINUE_ON_HINT,
  NO_CONVERSATION_YET,
  accountIdOf,
  aloneSentence,
  closingWords,
  continueOnChoices,
  continueOnLabel,
  didNotOpenWords,
  draftKnown,
  draftSheet,
  firstTimeSheet,
  notClosedWords,
  notSharedWords,
  nowOnToast,
  openingWords,
  refusalWords,
  sheetsFor,
  tryAgainLabel,
  workingSheet,
} from "./continueOn.ts";

const main: ClaudeAccountRow = { id: null, name: "Main", signedIn: "unknown", isCurrent: true, folder: null };
const work: ClaudeAccountRow = { id: "acct0001", name: "Work", signedIn: "yes", isCurrent: false, folder: "/w" };
const max: ClaudeAccountRow = { id: "acct0002", name: "Second Max", signedIn: "no", isCurrent: false, folder: "/m" };

// ── The menu ──────────────────────────────────────────────────────────

// One account: no chip, no menu.
assert.deepEqual(continueOnChoices([main], null, true), []);
assert.deepEqual(continueOnChoices(null, null, true), []);

// On Main: every other account, in the list's order. Not signed in is off (S3).
assert.deepEqual(continueOnChoices([main, work, max], null, true), [
  { label: "Continue on Work", account: "acct0001", name: "Work", disabled: false },
  { label: "Continue on Second Max", account: "acct0002", name: "Second Max", disabled: true, hint: "Second Max isn't signed in." },
]);
// "main" is Main too (the id the window sends for it).
assert.equal(continueOnChoices([main, work, max], "main", true).length, 2);

// On Work: Main is offered by its id for a press ("main"); Main's "can't tell"
// is not "not signed in".
assert.deepEqual(continueOnChoices([main, work], "acct0001", true), [
  { label: "Continue on Main", account: "main", name: "Main", disabled: false },
]);

// No conversation yet: every line off with S4 (S3 where it is also true).
assert.deepEqual(
  continueOnChoices([main, work, max], null, false).map((c) => [c.disabled, c.hint]),
  [
    [true, "This session has no conversation yet."],
    [true, "Second Max isn't signed in."],
  ],
);

// While a press is under way, every line is off.
assert.ok(continueOnChoices([main, work], null, true, true).every((c) => c.disabled));

assert.equal(accountIdOf("main"), null);
assert.equal(accountIdOf(undefined), null);
assert.equal(accountIdOf("acct0001"), "acct0001");

// ── The sheets ────────────────────────────────────────────────────────

assert.deepEqual(sheetsFor({ firstTime: false, live: true, asks: false }), [], "one click");
assert.deepEqual(sheetsFor({ firstTime: true, live: true, asks: false }), ["first"]);
assert.deepEqual(sheetsFor({ firstTime: false, live: true, asks: true }), ["working"]);
assert.deepEqual(sheetsFor({ firstTime: true, live: true, asks: true }), ["first", "working"]);
assert.deepEqual(sheetsFor({ firstTime: false, live: false, asks: true }), [], "an ended tile is never working");

// S5–S8 and the sentence STRINGS-1180 §4 adds.
assert.deepEqual(firstTimeSheet("Work", "Main", "Work"), {
  title: "Continue this conversation on Work?",
  body: "Plyloft closes this session and opens the same conversation on Work, here. From then on it uses Work's subscription.",
  hint:
    "For this, Main and Work share the conversations of each project you continue this way: they are kept in Main's folder. Sign-ins stay separate, and Plyloft never reads or copies a login. While you work on Work, Claude writes this project's memory and plans in Main's folder, as it would on Main. Plyloft keeps a safety copy before each switch.",
  confirmLabel: "Continue on Work",
  cancelLabel: "Cancel",
});
// Back to Main: S7's {name} is the secondary, the source.
assert.ok(firstTimeSheet("Main", "Main", "Work").hint!.startsWith("For this, Main and Work share"));
// S56 (1.180.1): the target has other sessions open; one sentence more,
// only then.
assert.equal(
  aloneSentence("Work"),
  "Work has other sessions open, so only this conversation is shared for now; until they are closed, it uses Work's own memory for this project.",
);
assert.equal(
  firstTimeSheet("Work", "Main", "Work", true).hint,
  `${firstTimeSheet("Work", "Main", "Work").hint} ${aloneSentence("Work")}`,
);
assert.ok(!firstTimeSheet("Work", "Main", "Work", false).hint!.includes("only this conversation"));

// S9–S12; S11 only with typed text.
assert.deepEqual(workingSheet("Work", false), {
  title: "Claude is still working. Continue on Work now?",
  body: "The answer it is writing stops, and a command it is running is interrupted. On Work, Claude knows it didn't finish.",
  confirmLabel: "Continue on Work",
  cancelLabel: "Not now",
  cautious: true,
});
assert.equal(workingSheet("Work", true).hint, "What you typed in the box isn't sent.");
// W2 (owner 2026-12-03): Claude finished, only typed text asks: S5's
// title, S11 alone as the body, S9–S12's buttons.
assert.deepEqual(draftSheet("Work"), {
  title: "Continue this conversation on Work?",
  body: "What you typed in the box isn't sent.",
  confirmLabel: "Continue on Work",
  cancelLabel: "Not now",
  cautious: true,
});
assert.equal(draftSheet("Work").title, firstTimeSheet("Work", "Main", "Work").title);

// W2 (owner 2026-12-03): S11 also from the live screen while Claude answers.
assert.equal(draftKnown(true, null), true, "the store's flag is enough");
assert.equal(draftKnown(false, { draft: true, boxDrawn: true }), true, "the live screen shows a draft in the box");
assert.equal(draftKnown(undefined, { draft: true, boxDrawn: true }), true);
assert.equal(draftKnown(false, { draft: true, boxDrawn: false }), false, "a half-drawn box: no draft known");
assert.equal(draftKnown(false, { draft: true }), false, "box not read: no draft known");
assert.equal(draftKnown(false, { draft: null, boxDrawn: true }), false, "the screen can't say");
assert.equal(draftKnown(false, { draft: false, boxDrawn: true }), false);
assert.equal(draftKnown(false, null), false, "no live screen");
// W2 walk (Windows): a question or numbered menu is up. Its marked row
// (`❯ 1. Yes, try it`) reads as a draft to both the scan and the live read.
assert.equal(draftKnown(false, { draft: true, boxDrawn: true }, true), false, "question up, screen 'draft': no S11");
assert.equal(draftKnown(true, null, true), false, "question up, the stored flag from the menu row: no S11");
assert.equal(draftKnown(true, { draft: true, boxDrawn: true, decision: true }), false, "the screen shows a menu: no S11");
assert.equal(draftKnown(true, { draft: true, boxDrawn: true, decision: false }), true, "idle box with a draft: S11 as before");
assert.equal(draftKnown(false, { draft: true, boxDrawn: true, decision: false }, false), true, "working, typed: S11 as before");

// ── The words ─────────────────────────────────────────────────────────

assert.equal(continueOnLabel("Work"), "Continue on Work");
assert.equal(CONTINUE_ON_HINT, "Same conversation, on another of your Claude accounts.");
assert.equal(NO_CONVERSATION_YET, "This session has no conversation yet.");
assert.equal(closingWords("Main"), "Closing the session on Main…");
assert.equal(openingWords("Work"), "Opening it on Work…");
assert.deepEqual(nowOnToast("Work"), {
  title: "Now on Work",
  body: "The same conversation, on your Claude account Work. Tell Claude to continue.",
});
assert.equal(notClosedWords("Main"), "Plyloft couldn't close the session on Main, so nothing changed. It is still running here.");
assert.equal(notSharedWords("Work"), "Plyloft couldn't share this project's conversations with Work. Nothing was moved.");
assert.equal(didNotOpenWords("Work"), "Claude didn't open this conversation on Work. It is still kept, and you can go back.");
assert.equal(tryAgainLabel("Work"), "Try Work again");

// The backend's own words when it sent some, else the step's.
assert.equal(refusalWords("Work isn't signed in.", "x"), "Work isn't signed in.");
assert.equal(refusalWords("", "fallback"), "fallback");
assert.equal(refusalWords(new Error("boom"), "fallback"), "fallback");

console.log("continueOn: ok");
