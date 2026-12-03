// 1.179.0 (C1): the words and decisions of Settings › AI and models ›
// Claude accounts. Run with:
//
//     node --experimental-strip-types src/lib/claudeAccounts.test.ts

import assert from "node:assert/strict";
import type { ClaudeAccountRow } from "../ipc.ts";
import type { SafetyCopy } from "./claudeAccountsIpc.ts";
import {
  ADD_BODY,
  ADD_BUTTON,
  ADD_CONFIRM,
  ADD_TITLE,
  CURRENT_MARK,
  MAIN_DETAIL,
  MENU,
  NAME_LABEL,
  NAME_PLACEHOLDER,
  REMOVE_ONLY,
  REMOVE_SIGN_OUT,
  NO_COPIES,
  PRIMARY_DETAIL,
  PRIMARY_MARK,
  PUT_BACK_BODY,
  PUT_BACK_BUTTON,
  PUT_BACK_CONFIRM,
  SAFETY_TITLE,
  SECONDARY_MARK,
  SECTION_TITLE,
  addNote,
  asksToUseMain,
  copyDate,
  copyLine,
  copyProject,
  introLine,
  isPrimary,
  mainNameOf,
  ownThingsLine,
  primaryTip,
  putBackDone,
  putBackTitle,
  removeBody,
  safetyIntro,
  settingsCopyLine,
  sharesLine,
  useMainBody,
  useMainLabel,
  useMainTitle,
  useOwnBody,
  useOwnTitle,
  usesMainDetail,
  refusal,
  removeTitle,
  removedLine,
  replaceRow,
  rowActions,
  signInEnd,
  signInTitle,
  stateDot,
  stateWords,
} from "./claudeAccounts.ts";

const main: ClaudeAccountRow = { id: null, name: "Main", signedIn: "unknown", isCurrent: true, folder: null };
const work: ClaudeAccountRow = {
  id: "acct01",
  name: "Work",
  signedIn: "yes",
  isCurrent: false,
  folder: "/Users/someone/Library/Application Support/com.mbadv.ply/ai-accounts/claude/acct01",
};

// The approved words, verbatim.
assert.equal(SECTION_TITLE, "Claude accounts");
assert.equal(
  introLine("mac"),
  "Use more than one Claude subscription on this Mac. Each account signs in with Claude's own login and keeps its own folder. New sessions start on the account you choose; a running session keeps its account unless you continue it on another.",
);
assert.equal(
  introLine("windows"),
  "Use more than one Claude subscription on this PC. Each account signs in with Claude's own login and keeps its own folder. New sessions start on the account you choose; a running session keeps its account unless you continue it on another.",
);
assert.equal(MAIN_DETAIL, "The account Claude uses on its own.");
assert.equal(CURRENT_MARK, "New sessions");
assert.deepEqual(MENU, {
  use: "Use for new sessions",
  rename: "Rename…",
  signIn: "Sign in again",
  show: "Show folder",
  remove: "Remove…",
  useMain: "Use Main's skills and settings",
  useOwn: "Use its own skills and settings",
  safetyCopies: "Safety copies…",
});
assert.equal(ADD_BUTTON, "Add a Claude account…");
assert.equal(ADD_TITLE, "Add a Claude account");
assert.equal(NAME_LABEL, "Name");
assert.equal(NAME_PLACEHOLDER, "Work");
assert.equal(
  ADD_BODY,
  "Plyloft makes a folder for this account and opens Claude's own sign-in. Sign in with the subscription you want this account to use. Plyloft never sees your password or your login.",
);
// S25 replaces the 1.179.0 note.
assert.equal(
  addNote("Main"),
  "This account uses Main's skills, instructions and settings. Its sign-in and folder trust are its own.",
);
assert.equal(ADD_CONFIRM, "Make the folder and sign in");
assert.equal(signInTitle("Work"), "Sign in to Claude account Work");
assert.equal(removeTitle("Work"), "Remove Work?");
// S23 replaces the 1.179.0 body.
assert.equal(
  removeBody("Main"),
  "Plyloft deletes this account's folder. Conversations it shares with Main stay in Main's folder; ones kept only here go with it. Signing out first lets Claude remove its own login for this account.",
);
assert.equal(REMOVE_SIGN_OUT, "Sign out and remove");
assert.equal(REMOVE_ONLY, "Remove without signing out");
assert.equal(removedLine("Work", "mac"), "Work is removed. Claude's own login for it is still saved on this Mac.");
assert.equal(removedLine("Work", "windows"), "Work is removed. Claude's own login for it is still saved on this PC.");
// The name is never turned into another machine's word.
assert.equal(
  removedLine("This Mac", "windows"),
  "This Mac is removed. Claude's own login for it is still saved on this PC.",
);

// The three states; "unknown" is never "Not signed in", and only a seen
// sign-in gets the filled dot.
assert.equal(stateWords("yes"), "Signed in");
assert.equal(stateWords("no"), "Not signed in");
assert.equal(stateWords("unknown"), "Plyloft can't tell whether this account is signed in.");
assert.equal(stateDot("yes"), "done");
assert.equal(stateDot("no"), "empty");
assert.equal(stateDot("unknown"), "empty");

// The sign-in's end in the section's words; the terminal's own otherwise.
assert.equal(signInEnd("Work", "running", null), null);
assert.equal(signInEnd("Work", "waiting-long", null), null);
assert.deepEqual(signInEnd("Work", "done", "succeeded"), { state: "done", text: "Work is signed in." });
assert.deepEqual(signInEnd("Work", "done", "not-observed"), {
  state: "empty",
  text: "Plyloft didn't see a sign-in for Work. Try again, or close the window if you signed in elsewhere.",
});
assert.equal(signInEnd("Work", "done", "cancelled"), null);
assert.equal(signInEnd("Work", "done", "could-not-tell"), null);

// Main: no Remove and no Sign in again (it has no id); the current row is
// not offered to itself; a row without a folder still lists Show folder
// (the section disables it).
// 1.180.0: the primary keeps the Safety copies; a secondary offers the switch
// it doesn't have yet (S28 on its own things, S29 on the primary's).
assert.deepEqual(rowActions(main), ["rename", "show", "safetyCopies"]);
assert.deepEqual(rowActions({ ...main, isCurrent: false }), ["use", "rename", "show", "safetyCopies"]);
assert.deepEqual(rowActions(work), ["use", "rename", "signIn", "useMain", "show", "remove"]);
assert.deepEqual(rowActions({ ...work, isCurrent: true }), ["rename", "signIn", "useMain", "show", "remove"]);
assert.deepEqual(rowActions({ ...work, usesMain: true }), ["use", "rename", "signIn", "useOwn", "show", "remove"]);
// An explicit false (chosen its own, or found detached) still offers S28 in the ⋯.
assert.deepEqual(rowActions({ ...work, usesMain: false }), ["use", "rename", "signIn", "useMain", "show", "remove"]);

// Only a secondary nobody chose for yet (1.179.0: absent) is asked on its row.
assert.equal(asksToUseMain({ ...work, primary: false, usesMain: null }), true);
assert.equal(asksToUseMain({ ...work, primary: false }), true);
assert.equal(asksToUseMain({ ...work, primary: false, usesMain: false }), false);
assert.equal(asksToUseMain({ ...work, primary: false, usesMain: true }), false);
assert.equal(asksToUseMain(main), false);

// A rename replaces the row of its id only, Main by its null id.
const renamed = replaceRow([main, work], { ...main, name: "Personal" });
assert.deepEqual(
  renamed.map((r) => r.name),
  ["Personal", "Work"],
);
assert.deepEqual(
  replaceRow([main, work], { ...work, name: "Team" }).map((r) => r.name),
  ["Main", "Team"],
);

// Rust's refusals are shown as returned.
assert.equal(refusal("You already have an account named Work."), "You already have an account named Work.");
assert.equal(refusal(new Error("open: denied")), "open: denied");

// ── 1.180.0 (E4): primary and secondary, word for word ─────────────────
assert.equal(isPrimary(main), true, "a row with no mark: the one with no id");
assert.equal(isPrimary(work), false);
assert.equal(isPrimary({ ...work, primary: true }), true);
assert.equal(mainNameOf([{ ...main, name: "Personal", primary: true }, work]), "Personal");
assert.equal(mainNameOf(null), "Main");
assert.equal(PRIMARY_MARK, "Primary");
assert.equal(SECONDARY_MARK, "Secondary");
assert.equal(
  PRIMARY_DETAIL,
  "Secondary accounts use this account's skills and settings. Nothing a secondary account's own sync or settings do reaches it. Work you do while on a secondary account is kept here, as it would be on this account.",
);
assert.equal(
  primaryTip("mac"),
  "The primary account is the one Claude itself uses on this Mac. To change which subscription that is, sign in with Claude's own login.",
);
assert.equal(
  primaryTip("windows"),
  "The primary account is the one Claude itself uses on this PC. To change which subscription that is, sign in with Claude's own login.",
);
assert.equal(useMainLabel("Main"), "Use Main's skills and settings");
assert.equal(usesMainDetail("Main"), "Uses Main's skills and settings.");
assert.equal(
  settingsCopyLine("Work", "Main"),
  "Work starts each session with a copy of Main's settings. A setting you change on Work lasts until its next session.",
);
assert.equal(sharesLine("Main", 0), null);
assert.equal(sharesLine("Main", 1), "Shares conversations with Main in 1 project.");
assert.equal(sharesLine("Main", 3), "Shares conversations with Main in 3 projects.");
assert.equal(ownThingsLine("Old", "Main"), "Old has its own skills and settings. It can use Main's instead.");
assert.equal(useMainTitle("Old", "Main"), "Use Main's skills and settings on Old?");
assert.equal(
  useMainBody("Old", "Main"),
  "Old then uses Main's skills, agents, commands, instructions, settings and plans. What Old has of its own is set aside in its folder, not deleted, and comes back if you switch this off. Its sign-in and folder trust stay its own.",
);
assert.equal(useOwnTitle("Work"), "Use Work's own skills and settings?");
assert.equal(
  useOwnBody("Work", "Main"),
  "Work goes back to what it had before. The conversations it shares with Main stay shared.",
);

// ── Safety copies ──────────────────────────────────────────────────────
assert.equal(SAFETY_TITLE, "Safety copies");
assert.equal(
  safetyIntro("Main"),
  "Before each Continue on to a secondary account, Plyloft keeps a copy of that project's memory and of Main's skills. Copies older than 30 days are deleted.",
);
assert.equal(NO_COPIES, "No safety copies yet.");
assert.equal(PUT_BACK_BUTTON, "Put back…");
assert.equal(PUT_BACK_CONFIRM, "Put back");
assert.equal(PUT_BACK_BODY, "What they hold now is kept as a new safety copy first.");

// Times in this computer's zone, built from local parts so the test reads the
// same in any zone.
const now = new Date(2026, 11, 3, 18, 0);
const at = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m, d, h, min).toISOString();
assert.equal(copyDate(at(2026, 11, 3, 10, 42), now), "3 Dec, 10:42");
assert.equal(copyDate(at(2026, 0, 9, 7, 5), now), "9 Jan, 07:05");
assert.equal(copyDate(at(2025, 11, 31, 23, 59), now), "31 Dec 2025, 23:59");
assert.equal(copyDate("not a date", now), "not a date");

const copy: SafetyCopy = {
  stamp: "20261203-104200000",
  version: 1,
  workspaceId: "ws",
  projectName: "plyloft",
  keys: ["-Users-me-plyloft"],
  account: "acct01",
  madeAt: at(2026, 11, 3, 10, 42),
  reason: "continueOn",
  memory: ["-Users-me-plyloft"],
  skills: ["tidy"],
  bytes: 10,
};
assert.equal(copyLine(copy, [main, work], now), "plyloft · 3 Dec, 10:42 · before continuing on Work");
// A removed account: the line stops after the date. A copy Put back made: S49.
assert.equal(copyLine(copy, [main], now), "plyloft · 3 Dec, 10:42");
assert.equal(copyLine({ ...copy, reason: "putBack" }, [main, work], now), "plyloft · 3 Dec, 10:42 · before putting a copy back");
assert.equal(copyProject({ ...copy, projectName: "" }), "-Users-me-plyloft");
assert.equal(
  putBackTitle("plyloft", "Main", "3 Dec, 10:42"),
  "Put plyloft's memory and the skills in this copy back as they were on 3 Dec, 10:42?",
);
assert.deepEqual(putBackDone("plyloft", "3 Dec, 10:42"), {
  title: "Put back",
  body: "plyloft's memory and the skills in this copy are as they were on 3 Dec, 10:42.",
});

console.log("claudeAccounts: ok");
