// What a tile of the Wall says. The first twenty rows are the ones of the
// trial (0.1), fixed before any code; the narrative is never an input.
// Run with Node 22+:  node --experimental-strip-types src/lib/wallSentence.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { wallSentence, wallStateLine, type WallStateInput } from "../components/wall/wallState.ts";
import { permissionAsked, screenQuestion } from "./questionText.ts";
import type { CompareAnswer } from "./compareIpc.ts";
import type { ClaudeAccountRow } from "../ipc.ts";
import type { WallItem, WallMember, WallReason, WallState } from "./wallItems.ts";
import { answerSays, answersOf, wallTileProps, chatSaid, type SpeakerFacts } from "./wallSentence.ts";

const NOW = 10_000_000;
const MIN = 60_000;
type Kind = WallState["kind"];
const member = (id: string, over: Partial<WallMember> = {}): WallMember => ({
  id, role: "chat", ai: "claude", account: { known: true, id: "main" }, model: null, name: null, place: "project",
  state: { kind: "working", since: NOW - 4 * MIN }, tileId: id, ptyId: `pty-${id}`, conversation: null, cardId: null, ...over,
});
const item = (members: WallMember[], over: Partial<WallItem> = {}): WallItem => ({
  id: "x", viewKey: "x", kind: "chat", workspaceId: "w", name: "Prices page", startedAt: 1, place: "project",
  state: members[0] ? { ...members[0].state, by: members[0].id } : { kind: "unknown", since: null, by: null },
  members, cards: [], pr: null, checked: null, reason: null, ...over,
});
const tile = (it: WallItem, facts: SpeakerFacts = {}, accounts: ClaudeAccountRow[] | null = null) =>
  wallTileProps(it, { now: NOW, accounts, of: () => facts });
const shown = (it: WallItem, facts: SpeakerFacts = {}) => {
  const t = tile(it, facts);
  return [t.state, (wallSentence(t) ?? wallStateLine(t)).replace(/\u00a0/g, " ")];
};
const chat = (ai: "claude" | "codex", state: WallState) => item([member("a", { ai, state })]);
const at = (kind: Kind, question?: WallState["question"]): WallState => ({ kind, since: null, ...(question ? { question } : {}) });

const CANT_TELL = "Open it to see where it is.";

// ── The trial's cases ─────────────────────────────────────────────────────
const frame = (name: string) => readFileSync(`src-tauri/src/builder_screens_fixtures/${name}`, "utf8").split("# ----\n")[1];
const reply = (vendor: "claude" | "codex", answer: string, over: Partial<CompareAnswer> = {}): CompareAnswer =>
  ({ vendor, answer, turn: "done", fromEarlierTurn: false, conversation: "known", answerKind: "text", cut: false, finishedAtMs: 100, ...over });
const screen = (ai: string, text: string): SpeakerFacts => ({ question: screenQuestion(ai, text.split("\n")), permission: permissionAsked(ai, text.split("\n")), screen: text });
const said = (ai: "claude" | "codex", answer: string, over: Partial<CompareAnswer> = {}): SpeakerFacts => ({ answer: answerSays(reply(ai, answer, over), ai, 50) });

const trial: [string, "claude" | "codex", WallState, SpeakerFacts, string, string][] = [
  ["C1", "claude", at("asks", "choice"), { waiting: "Do listed prices include VAT?" }, "needs-you", "Do listed prices include VAT?"],
  ["C2", "claude", at("asks", "choice"), screen("claude", frame("claude-2.1.332-win-edit-permission-session-name.txt")), "needs-you", "Asks to change notes.js"],
  ["C3", "claude", at("asks", "choice"), screen("claude", "  1. Default\n❯ 2. Fable 5.2 ✔\n\n  Enter to save · Esc to cancel"), "needs-you", "Has a menu open. Open it to choose."],
  // The tile says that it works and for how long, not on what (owner).
  ["C4", "claude", at("working"), { screen: "● Bash(npm test)\n  ⎿  Running…" }, "working", "Working"],
  ["C5", "claude", at("yourTurn"), said("claude", "Two links are broken. See the report."), "quiet", "Two links are broken."],
  ["C6", "claude", at("yourTurn"), said("claude", "Lint failed in index.ts. Fix the imports."), "quiet", "Lint failed in index.ts."],
  ["C7", "claude", at("paused", "usageLimit"), { resetsAt: "3:30pm (Europe/Rome)" }, "quiet", "Paused by your plan’s limit until 3:30pm."],
  ["C8", "claude", at("unknown"), {}, "quiet", CANT_TELL],
  ["C9", "claude", at("asks", "trust"), {}, "needs-you", "Asks if you trust this folder"],
  ["C10", "claude", at("working"), said("claude", "Tests passed."), "working", "Working"],
  ["X1", "codex", at("asks", "choice"), screen("codex", "  Implement this plan?\n\n› 1. Yes, implement this plan\n  2. Yes, clear context and implement\n  3. No, stay in Plan mode\n\n  Press enter to confirm or esc to go back"), "needs-you", "Asks you something"],
  ["X2", "codex", at("asks", "choice"), screen("codex", frame("codex-0.154-mac-approval.synthetic.txt")), "needs-you", "Asks to run touch /tmp/ply-probe.txt"],
  ["X3", "codex", at("asks", "choice"), screen("codex", " Resume a previous session\n enter resume  ⌃a archive\n esc exit   ⌃c exit\n ↑/↓ browse"), "needs-you", "Choose a session to resume"],
  ["X4", "codex", at("working"), { screen: "• Working (8s • esc to interrupt)" }, "working", "Working"],
  ["X5", "codex", at("yourTurn"), said("codex", "Added a currency column. Migration ready."), "quiet", "Added a currency column."],
  ["X6", "codex", at("working"), said("codex", "Tests passed."), "working", "Working"],
  ["X7", "codex", at("unknown"), { screen: "You've hit your usage limit." }, "quiet", CANT_TELL],
  ["X8", "codex", at("unknown"), said("codex", "Tests passed."), "quiet", CANT_TELL],
  ["X9", "codex", at("asks", "trust"), {}, "needs-you", "Asks if you trust this folder"],
  ["X10", "codex", at("yourTurn"), said("codex", "Deployed to staging.", { fromEarlierTurn: true }), "needs-you", "Your turn"],
];
for (const [id, ai, state, facts, mark, words] of trial) assert.deepEqual(shown(chat(ai, state), facts), [mark, words], id);

// ── Who works: the time in place of the sentence ──────────────────────────
assert.deepEqual(shown(item([member("a")])), ["working", "Working · 4 min"]);

// ── A permission: the whole command, or none of it ────────────────────────
const PERMISSION = "Asks for your permission. Open it to read what for.";
const [codexAsks, claudeAsks] = (["codex", "claude"] as const).map((ai) => chat(ai, at("asks", "choice")));
const CODEX_RUN = "Would you like to run the following command? · $ ";
const CLAUDE_RUN = "Do you want to proceed? · Bash command · npm test Run the tests";
const run = (what: string) => ({ does: "run", what }) as const;
assert.deepEqual(shown(codexAsks, { question: `${CODEX_RUN}npm test`, permission: run("npm test") }), ["needs-you", "Asks to run npm test"]);
assert.equal(shown(claudeAsks, { question: "Do you want to proceed? · Bash command · npm test", permission: run("npm test") })[1], "Asks to run npm test");
assert.equal(shown(claudeAsks, { question: "Do you want to create src/prices.ts?", permission: { does: "create", what: "src/prices.ts" } })[1], "Asks to create src/prices.ts");
// What it is for isn't known whole: its question is never taken for it.
for (const question of [`${CODEX_RUN}npm test`, "Would you like to run the following command?", "Would you like to make the following edits?", "Would you like to grant these permissions?"]) {
  assert.deepEqual(shown(codexAsks, { question, permission: null }), ["needs-you", PERMISSION], question);
}
for (const question of [CLAUDE_RUN, "Do you want to proceed?", "Do you want to make this edit to prices .ts?", "Do you want to create src/prices.ts?", "Do you want to overwrite my notes.txt?"]) {
  assert.deepEqual(shown(claudeAsks, { question, permission: null }), ["needs-you", PERMISSION], question);
}
// The AI's own questions keep their words, however long, also when they begin like the CLI's.
for (const question of ["Do you want to create a menu?", `Which one${" or that".repeat(30)}…`]) assert.equal(shown(claudeAsks, { question })[1], question);
assert.equal(shown(claudeAsks, { question: "Do you want to create prices.ts?", permission: "own" })[1], "Do you want to create prices.ts?");
assert.equal(shown(claudeAsks, { waiting: "Do you want to create prices.ts?" })[1], "Do you want to create prices.ts?");
assert.equal(shown(claudeAsks, { waiting: "Which blue?", questions: 3 })[1], "Which blue? (1 of 3)");
// A permission is known also when its question isn't read.
assert.equal(shown(claudeAsks, { question: null, permission: run("npm test") })[1], "Asks to run npm test");
const pair = (state: WallState) => item([member("a", { role: "lead" }), member("b", { role: "worker", ai: "codex", state })], { kind: "team", state: { ...state, by: "b" } });
assert.equal(shown(pair(at("asks", "choice")), { question: `${CODEX_RUN}npm test`, permission: run("npm test") })[1], "The worker asks to run npm test");
// Too long to be sure that all of it shows, sooner with a name in front.
const [long, longer] = [80, 100].map((n) => ({ question: CODEX_RUN, permission: run("x".repeat(n)) }));
assert.equal(shown(codexAsks, long)[1], `Asks to run ${"x".repeat(80)}`);
assert.equal(shown(codexAsks, longer)[1], PERMISSION);
assert.equal(shown(pair(at("asks", "choice")), long)[1], "The worker asks for your permission. Open it to read what for.");

// ── The usage limit ───────────────────────────────────────────────────────
for (const resetsAt of [undefined, null, "   "]) {
  assert.deepEqual(shown(chat("claude", at("paused", "usageLimit")), { resetsAt }), ["quiet", "Paused by your plan’s limit."]);
}

// ── The last answer ───────────────────────────────────────────────────────
const over = chat("codex", at("yourTurn"));
// Not this turn's, not known, or older than what was sent last: the plain state.
for (const o of [{ fromEarlierTurn: undefined }, { turn: "open" }, { conversation: "ambiguous" }, { answerKind: "plan" }, { vendor: "claude" }, { finishedAtMs: 49 }, { finishedAtMs: undefined }, { answer: " \n" }] as Partial<CompareAnswer>[]) {
  assert.deepEqual(shown(over, said("codex", "All fixed.", o)), ["needs-you", "Your turn"], JSON.stringify(o));
}
// Not read yet: nothing is said of it, and nobody is called.
assert.deepEqual(shown(over), ["quiet", "Turn ended"]);
// An answer whose opening is no sentence of its own.
for (const answer of [
  "1. Fixed the header.\n2. Tests pass.", "- Fixed the header.", "```ts\nfoo()\n```", "\n    foo()", "## Summary\n\nAll fixed.",
  "Summary\n=======\nAll fixed.", "> quoted", "| a | b |", "**Summary**\n\nAll fixed.", "Here is what I changed:\n- a", `It ${"really ".repeat(30)}works.`,
]) {
  assert.deepEqual(shown(over, said("codex", answer)), ["quiet", "Codex says it’s done."], answer);
}
assert.equal(shown(over, said("codex", "**Done:** the `price` column is in [the list](/a/b.md). More."))[1], "Done: the price column is in the list.");
// What looks like a secret, and characters that would turn the text around.
assert.equal(shown(over, said("codex", "I set it in\u202E the file. Ok."))[1], "I set it in the file.");
// A sentence with a password, a PIN, a key or a token in it isn't shown at all.
const KEPT = ["needs-you", "Your turn"];
const DONE = ["quiet", "Codex says it’s done."];
for (const answer of [
  "I set TOKEN=hunter2hunter2 in the file. Ok.", "The password is swordfish. Ok.", "Your PIN 4821 works now.", "I set the password to swordfish.",
  "The admin login uses the password “swordfish”.", "La contraseña es hola.", "The API key for staging is abcd.",
  "I rotated the key to swordfish.", "The token was set to swordfish.", "Ho cambiato la chiave in swordfish.", "I added 3 keys to the config file v2.", "I fixed the token refresh in auth2.ts.",
]) assert.deepEqual(shown(over, said("codex", answer)), DONE, answer);
assert.equal(shown(over, said("codex", "I moved the key to the settings page. Ok."))[1], "I moved the key to the settings page.");
assert.deepEqual(shown(over, said("codex", "Is the password swordfish still right?")), ["needs-you", "Asks you something"]);
assert.equal(shown(over, said("codex", "I need your Stripe key to go on."))[1], "I need your Stripe key to go on.");
assert.equal(shown(over, said("codex", "The key change is the new menu. Ok."))[1], "The key change is the new menu.");
assert.equal(shown(claudeAsks, { waiting: "Shall I keep the password swordfish2?" })[1], "Asks you something");
assert.equal(shown(claudeAsks, { question: "Do you want to proceed?", permission: run("login --pin 4821") })[1], PERMISSION);
// It ends by asking: that is what waits, and it isn't done.
assert.deepEqual(shown(over, said("codex", "I found two ways. The first is faster.\n\nWhich one do you want?")), ["needs-you", "Which one do you want?"]);
assert.deepEqual(shown(over, said("codex", `I found two.\n\n${"Or ".repeat(60)}this one?`)), ["needs-you", "Asks you something"]);
// Cut: what it ended with isn't known.
assert.deepEqual(shown(over, said("codex", "I found two ways. Which one?", { cut: true })), KEPT);
// It asks also when the question isn't the last thing it says, in any script.
for (const [answer, words] of [
  ["Which blue do you want? I'd go with the lighter one.", "Which blue do you want? I'd go with the lighter one."],
  ["Should I delete the old files?\n\n- a.txt\n- b.txt", "Should I delete the old files?"],
  ["Should I delete the old files?\n- a.txt\n- b.txt", "Should I delete the old files?"],
  ["All read.\n\nWhich one?\n1. Red\n2. Blue", "Which one?"],
  ["هل أحذف الملفات القديمة؟", "هل أحذف الملفات القديمة؟"],
  ["要删除旧文件吗？", "要删除旧文件吗？"],
  ["Do you prefer Red vs. Blue?", "Do you prefer Red vs. Blue?"],
  ["Shall I ship it? Or wait?", "Shall I ship it? Or wait?"],
  ["Open:\n- Which colour?\n- Which size?\n- Which day?", "Which colour? (1 of 3)"],
  ["Done.\n\n**Shall I ship it?**", "Shall I ship it?"],
] as const) assert.deepEqual(shown(over, said("codex", answer)), ["needs-you", words], answer);
// A question somewhere, perhaps answered by itself: only that it is the person's turn.
for (const answer of ["Which blue do you want?\n\nI'd go with the lighter one.", "Shall I go on?\n\nLet me know.", "Why did it fail?\n\nThe port was taken.", `Why? ${"It was the port. ".repeat(12)}`]) {
  assert.deepEqual(shown(over, said("codex", answer)), KEPT, answer);
}
// None of these asks.
for (const answer of ["The docs are up. See https://x.test/?", "The docs are up. See [What is it?](https://x.test).", "The docs are up. It uses `a?`.", "The docs are up.\n\n```\nok?\n```", "The docs are up.\n\n> really?", "The docs are up. The title is now \"Ready to go?\"", "The docs are up. The title is “Ready?” now.", "The docs are up. The title is 'Ready?' now."]) {
  assert.deepEqual(shown(over, said("codex", answer)), ["quiet", "The docs are up."], answer);
}
// It asks with no question mark: that it is the person's turn, no more.
for (const answer of [
  "I found two ways.\n\nTell me which you prefer.", "The plan is ready. Let me know which one to build.", "Two ways are open. Let me know if I should delete the old files.", "The plan is ready.\n\nPlease confirm.",
  "Confirm and I'll go on.", "The plan is ready. I'm waiting for your go-ahead.", "I can do red or blue. Which one you want is up to you.", "Ci sono due modi. Dimmi quale preferisci.", "Il piano è pronto. Fammi sapere se procedo.",
  "Il piano è pronto. Confermi e vado avanti.", "Il piano è pronto. Attendo la tua conferma.", "Resto in attesa di una tua risposta.", "The plan is ready.\n\nTell me which one:\n- Red\n- Blue",
]) assert.deepEqual(shown(over, said("codex", answer)), KEPT, answer);
// A closing courtesy asks nothing, nor do the same words said of something else.
for (const end of [
  "Let me know if you need anything else.", "Let me know if you have any questions!", "Let me know if anything looks off.", "Just let me know if you'd like any changes.", "Tell me if you run into problems.",
  "Fammi sapere se ti serve altro.", "Fammi sapere se hai domande.", "Dimmi se vuoi qualcos'altro.", "The logs tell me that it works.", "The tests confirm the fix.", "I noted which one is used.", "I test confermano la modifica.",
]) assert.deepEqual(shown(over, said("codex", `The docs are up.\n\n${end}`)), ["quiet", "The docs are up."], end);
// Asked in passing further up, it isn't what the answer ends with.
assert.deepEqual(shown(over, said("codex", "The page says: tell me more.\n\nThe docs are up."))[0], "quiet");
// One word, or a cheer, says nothing: the sentence after it does.
for (const [answer, words] of [
  ["Done! The header is blue now.", "The header is blue now."], ["Perfect! All tests pass.", "All tests pass."], ["Fixed. The menu closes by itself.", "The menu closes by itself."],
  ["Sure! I did it.", "I did it."], ["No. The page is gone.", "The page is gone."], ["Done!\n\nThe header is blue now. More.", "The header is blue now."], ["Great! Done. The header is blue.", "The header is blue."],
] as const) assert.deepEqual(shown(over, said("codex", answer)), ["quiet", words], answer);
// Finished, with nothing that can be shown for sure.
for (const answer of [
  "I compared Red vs. Blue in the page. Ok.", "It reads files, e.g. Prices, and more. Ok.", "![shot](a.png) All fixed. Ok.", "<details>All fixed. Ok.</details>", "Step 1. Open the page.",
  "I ran `a. B` on it. Ok.", "It works (see a. Then b). Ok.", "All * fixed. Ok.", "Done!\n\n## Changes\n\nThe header.", "Done!\n- The header",
]) assert.deepEqual(shown(over, said("codex", answer)), DONE, answer);
// Never half a truth: what follows takes back what it said.
for (const answer of [
  "~~All fixed.~~ Not yet.", "Done! The page is up. But the build fails.", "Done! But the build fails.", "I set the password to swordfish. But the build fails.", "All tests pass. Except three.", "All tests pass.\n\nBut the build fails.", "Tutto passa. Tranne tre.",
]) assert.deepEqual(shown(over, said("codex", answer)), KEPT, answer);
// "Only" by itself takes nothing back: it is over, and the first half shows only when it is whole.
for (const [answer, words] of [
  ["All tests pass. Only the header changed.", "All tests pass."], ["All tests pass.\n\nOnly the header changed.", "All tests pass."], ["Done! Only the header changed.", "Only the header changed."],
  ["It works on this computer. Only on a Mac.", DONE[1]],
] as const) assert.deepEqual(shown(over, said("codex", answer)), ["quiet", words], answer);
for (const answer of ["All tests pass. Only Windows fails.", "All tests pass. Only the old ones pass.", "All fixed. Only the menu isn't changed."]) assert.deepEqual(shown(over, said("codex", answer)), KEPT, answer);
// Nothing is cut from an answer of one sentence.
assert.equal(shown(over, said("codex", "No."))[1], "No.");
assert.equal(shown(over, said("codex", "I made *one* change to _prices_. Ok."))[1], "I made one change to prices.");
assert.deepEqual(shown(chat("codex", at("idle")), said("codex", "Which one do you want?")), ["quiet", "Which one do you want? Not answered yet."]);
assert.deepEqual(shown(chat("codex", at("idle")), said("codex", "All fixed.")), ["quiet", "All fixed."]);
assert.deepEqual(shown(chat("codex", at("idle"))), ["quiet", "Idle"]);

// "Not checked yet" only where there is work of its own to check.
assert.deepEqual(shown(item([...over.members], { kind: "copy", checked: false }), said("codex", "All fixed.")), ["quiet", "All fixed. Not checked yet."]);
// All that is known of a chat with nothing to check: its turn ended.
assert.equal(wallStateLine(tile(over, said("codex", "I need your Stripe key to go on."))), "Turn ended");
// While its answer is read, a tile that worked says so still.
const reading = (last?: WallStateInput) => wallTileProps(over, { now: NOW, accounts: null, of: () => ({}), last });
assert.equal(wallStateLine(reading({ state: "working", time: { forMs: 4 * MIN } })), "Working · 4\u00a0min");
assert.equal(wallStateLine(reading({ state: "needs-you", say: "Which?" })), "Turn ended");

// ── Several chats: the one that needs the person, by name ─────────────────
const two = (first: WallState, second: WallState, over: Partial<WallItem> = {}) =>
  item([member("a", { name: "Dates", state: first }), member("b", { ai: "codex", name: "Colours", state: second })], { kind: "copy", ...over });
const byA = { state: { ...at("asks", "choice"), by: "a" } };
assert.deepEqual(shown(two(at("asks", "choice"), at("working"), byA), { question: "Which day first?" }), ["needs-you", "Dates: Which day first?"]);
assert.equal(shown(two(at("asks", "choice"), at("working"), byA))[1], "Dates asks you something");
// One at its limit has nothing to ask: the other speaks.
const limited = two(at("asks", "usageLimit"), at("asks", "choice"), { state: { ...at("asks", "choice"), by: "b" } });
assert.deepEqual(shown(limited, { question: "Which blue?" }), ["needs-you", "Colours: Which blue?"]);
assert.deepEqual(answersOf(limited), []);
assert.deepEqual(shown(two(at("asks", "usageLimit"), at("working"), { state: { ...at("paused", "usageLimit"), by: "a" } })), ["quiet", "Dates is paused by its plan’s limit."]);
// Of those that ended: one that asks, one not known, then who works, then one that finished.
const each = (a: WallState, b: WallState, answers: Record<string, SpeakerFacts>, over: Partial<WallItem> = {}) => {
  const it = two(a, b, { state: { ...a, by: "a" }, ...over });
  const t = wallTileProps(it, { now: NOW, accounts: null, of: (m) => answers[m.id] ?? {} });
  return [t.state, wallSentence(t) ?? wallStateLine(t)];
};
const [ends, works] = [at("yourTurn"), at("working")];
const [fine, which, silent] = [said("claude", "The dates are right."), said("codex", "Which blue?"), { answer: null }];
assert.deepEqual(each(ends, works, { a: fine }), ["working", "Working"]);
assert.deepEqual(each(ends, works, { a: silent }), ["needs-you", "Dates stopped. Your turn."]);
assert.deepEqual(each(works, ends, { b: which }, { state: { ...ends, by: "b" } }), ["needs-you", "Colours: Which blue?"]);
assert.deepEqual(each(ends, ends, { a: fine, b: which }), ["needs-you", "Colours: Which blue?"]);
assert.deepEqual(each(ends, ends, { a: silent, b: which }), ["needs-you", "Colours: Which blue?"]);
assert.deepEqual(each(ends, ends, { a: fine, b: silent }), ["needs-you", "Colours stopped. Your turn."]);
assert.deepEqual(each(ends, at("asks", "usageLimit"), { a: fine }), ["quiet", "Dates: The dates are right."]);
// Two of one role are told apart; a shell beside a chat is no second chat.
const team = item([member("l", { role: "lead" }), member("p", { role: "worker" }), member("q", { role: "worker", state: at("asks", "bypass") })], { kind: "team", state: { ...at("asks", "bypass"), by: "q" } });
assert.equal(shown(team)[1], "Worker 2 asks to work without asking you");
assert.equal(shown(item([member("a", { state: at("asks", "trust") }), member("s", { ai: "shell", account: null })]))[1], "Asks if you trust this folder");
// A chat of a team that couldn't open asks no question.
assert.deepEqual(shown(pair(at("asks"))), ["needs-you", "The worker needs you"]);
assert.deepEqual(shown(chat("claude", at("asks"))), ["needs-you", "Needs you"]);

// ── Ready only when it was checked and nothing asks ───────────────────────
const done = { ...at("yourTurn"), by: null };
const card = (over: Partial<WallItem>) => item([member("builder:k", { role: "builder", tileId: null, state: at("yourTurn") })], { kind: "card", ...over });
const why = (words: string | null, why: WallReason["why"], over: Partial<WallReason> = {}): WallReason => ({ why, words, member: null, cardId: null, more: 0, ...over });
assert.deepEqual(shown(card({ checked: true, reason: why("Ready to ship", "ship") })), ["ready", "Ready to ship. Checks and review passed."]);
for (const [skipped, words] of [["checks", "Its checks were skipped."], ["review", "Its review was skipped."], ["both", "Its checks and review were skipped."], ["later", "It changed after its review."], ["noChecks", "No checks are set up."]] as const) {
  assert.deepEqual(shown(card({ checked: false, reason: why("Ready to ship", "ship", { skipped }) })), ["quiet", `Can ship. ${words}`]);
}
assert.deepEqual(shown(card({ checked: false, reason: why("Ready to ship", "ship") })), ["quiet", "Ready to ship"]);
assert.equal(shown(card({ checked: true, reason: why("Ready to ship", "ship"), state: { ...at("asks", "choice"), by: "builder:k" } }), { question: "Which?" })[0], "needs-you");
assert.equal(shown(card({ checked: true, reason: why("Ready to ship", "ship"), state: { ...at("working"), by: null } }))[0], "working");
assert.equal(shown(card({ checked: true, reason: why("Ready to ship", "ship"), state: { ...at("unknown"), by: "builder:k" } }))[1], CANT_TELL);
// A card whose Builder ended its turn: what it answered decides, as for a chat.
const built = card({ checked: false, reason: why("Your turn", "done") });
assert.deepEqual(shown(built, said("claude", "I added the menu. Ok.")), ["quiet", "Claude says it’s done. Not checked yet."]);
assert.deepEqual(shown(built, said("claude", "I added it.\n\nShould the menu close by itself?")), ["needs-you", "Should the menu close by itself?"]);
assert.deepEqual(shown(built, { answer: null }), ["needs-you", "Claude stopped. Your turn."]);
assert.deepEqual(shown(built, said("claude", "It is up. But it is slow.")), ["needs-you", "Claude stopped. Your turn."]);
assert.deepEqual(shown(built), ["quiet", "Turn ended"]);
// Nor does it go on working while that answer is read.
assert.equal(wallTileProps(built, { now: NOW, accounts: null, of: () => ({}), last: { state: "working" } }).state, "quiet");
assert.deepEqual(shown(card({ checked: false, reason: why("Checks failed", "card") })), ["needs-you", "Checks failed"]);
assert.deepEqual(shown(card({ checked: null, reason: why("Ready to ship", "ship") })), ["quiet", "Ready to ship"]);
// Its checks run: what its Builder said before is no news.
assert.equal(shown(card({ checked: false, state: { ...at("working"), by: null } }), said("claude", "Which one?"))[1], "Working");
// A problem is a sentence, not a quiet state line.
assert.equal(tile(card({ checked: false, reason: why("Checks failed", "card") })).say, "Checks failed");
assert.deepEqual(shown(card({ checked: false, pr: 3, state: { ...at("ended"), by: "builder:k" } })), ["quiet", "Pull request open"]);
// On hold: its own words, and nobody is called.
assert.deepEqual(shown(card({ reason: why("Paused when Plyloft closed", "card"), state: { ...at("paused"), by: "builder:k" } })), ["quiet", "Paused when Plyloft closed"]);
assert.deepEqual(shown(item([], { kind: "team", checked: true, state: done })), ["ready", "All its checks passed."]);
const waiting = (reason: WallReason, over: Partial<WallItem> = {}) =>
  shown(item([member("l", { role: "lead" }), member("p", { role: "worker" })], { kind: "team", state: done, reason, cards: [{ id: "c", title: "Menu" }], ...over }));
assert.deepEqual(waiting(why("Team ready for you", "finished"), { checked: false }), ["quiet", "The team says it’s done. Not checked yet."]);
for (const checked of [false, null]) assert.deepEqual(waiting(why("Team ready for you", "finished", { reviewed: true }), { checked }), ["quiet", "The team has finished. Its review found no problems."]);
assert.deepEqual(waiting(why("Team ready for you", "finished")), ["quiet", "Team ready for you"]);
assert.deepEqual(waiting(why("Team finished, with 2 things to look at", "look"), { checked: false }), ["needs-you", "Team finished, with 2 things to look at"]);
assert.deepEqual(waiting(why("Checks failed", "card", { cardId: "c" })), ["needs-you", "Menu: Checks failed"]);
assert.deepEqual(waiting(why(null, "card", { cardId: "c" })), ["needs-you", "Menu needs you"]);
assert.deepEqual(waiting(why("Its terminal was closed", "place", { member: "p" })), ["needs-you", "The worker: Its terminal was closed"]);
assert.deepEqual(waiting(why("Not signed in", "place", { member: "p" }), { state: { ...at("asks"), by: "p" } }), ["needs-you", "The worker: Not signed in"]);
assert.deepEqual(waiting(why(null, "message")), ["needs-you", "A message between its chats waits for you"]);
assert.deepEqual(waiting(why("Paused by you", "paused"), { state: { ...at("paused"), by: null } }), ["quiet", "Paused by you"]);
assert.deepEqual(waiting(why("Team paused: the time is over", "paused")), ["needs-you", "Team paused: the time is over"]);
assert.deepEqual(waiting(why(null, "paused"), { state: { ...at("paused"), by: null } }), ["quiet", "Paused"]);

// ── The rest ──────────────────────────────────────────────────────────────
const since = (kind: Kind, ai: WallMember["ai"] = "claude") => item([member("a", { ai, state: { kind, since: NOW - 65 * MIN } })]);
assert.deepEqual(shown(since("paused")), ["quiet", "Paused · 1 h ago"]);
assert.deepEqual(shown(since("yourTurn"), { answer: null }), ["needs-you", "Your turn · 1 h 5 min"]);
assert.deepEqual(shown(since("ended")), ["quiet", "Ended · 1 h ago"]);
assert.deepEqual(shown(since("open", "shell")), ["quiet", "Open · 1 h 5 min"]);
assert.deepEqual(shown(since("starting")), ["quiet", "Opening…"]);
assert.deepEqual(shown({ ...since("starting"), kind: "team" }), ["working", "Starting…"]);
assert.deepEqual(shown(item([], { kind: "copy", state: { ...at("ended"), by: null } })), ["quiet", "No chat open"]);
assert.deepEqual(shown(item([], { kind: "copy", pr: 12, state: { ...at("ended"), by: null } })), ["quiet", "Pull request open"]);

// ── Which answers are read at all ─────────────────────────────────────────
const read = (it: WallItem) => answersOf(it).map((m) => m.id);
assert.deepEqual(read(chat("claude", at("yourTurn"))), ["a"]);
assert.deepEqual(read(chat("claude", at("idle"))), ["a"]);
assert.deepEqual(read(two(ends, ends)), ["a", "b"]);
assert.deepEqual(read(two(ends, at("idle"))), ["a"]);
for (const kind of ["working", "asks", "unknown", "paused", "ended"] as Kind[]) assert.deepEqual(read(chat("claude", at(kind))), [], kind);
assert.deepEqual(read(item([member("l", { role: "lead", state: ends })], { kind: "team", state: done })), []);
assert.deepEqual(read(card({ reason: why("Checks failed", "card") })), []);
assert.deepEqual(read(built), ["builder:k"]);

// ── Who works on it ───────────────────────────────────────────────────────
const rows = (...names: string[]) => names.map((name, i) => ({ id: i ? `id-${i}` : null, name })) as unknown as ClaudeAccountRow[];
const who = (members: WallMember[], accounts: ClaudeAccountRow[] | null, over: Partial<WallItem> = {}) => {
  const t = tile(item(members, over), {}, accounts);
  return [t.name, t.ai, t.account];
};
const more = rows("Personal", "Work");
const on = (id: string) => member("a", { account: { known: true, id } });
assert.deepEqual(who([on("main")], more), ["Prices page", "Claude", "Personal"]);
assert.deepEqual(who([on("id-1")], more), ["Prices page", "Claude", "Work"]);
assert.deepEqual(who([on("main")], rows("Personal")), ["Prices page", "Claude", undefined]);
assert.deepEqual(who([on("id-1")], null), ["Prices page", "Claude", undefined]);
assert.deepEqual(who([member("a", { account: { known: false } })], more), ["Prices page", "Claude", null]);
assert.deepEqual(who([on("gone")], more), ["Prices page", "Claude", null]);
assert.deepEqual(who([on("main"), { ...on("id-1"), id: "b" }], more), ["Prices page", "Claude", "Personal and Work"]);
// Codex has one account, and its id is also "main": never Claude's name.
assert.deepEqual(who([member("a", { ai: "codex" })], more), ["Prices page", "Codex", undefined]);
assert.deepEqual(who([on("main"), member("b", { ai: "codex" }), member("s", { ai: "shell", account: null })], more), ["Prices page", "Claude and Codex", undefined]);
assert.deepEqual(who([member("s", { ai: "shell", account: null })], more, { name: "" }), ["Terminal", "Terminal", undefined]);
assert.deepEqual(who([member("a", { ai: null })], more), ["Prices page", undefined, undefined]);
assert.deepEqual(who(team.members as WallMember[], more, { kind: "team" }), ["Prices page", "Team of 3", undefined]);

// ── What failed, under "Checks failed" ────────────────────────────────────
{
  const failed = card({ checked: false, reason: why("Checks failed", "card", { failed: "“Prints” didn’t pass" }) });
  assert.deepEqual([tile(failed).say, tile(failed).more], ["Checks failed", "“Prints” didn’t pass"]);
  assert.equal(tile(card({ checked: false, reason: why("Checks failed", "card") })).more, undefined);
}

// ── A limit that is over ───────────────────────────────────────────────────────
// Over once its time has passed, and only where that time can be told.
{
  const HOUR = 3_600_000;
  const seenAt = new Date(2026, 11, 31, 14, 0).getTime();
  const says = (now: number, resetsAt: string, over: object = {}, item = chat("claude", at("paused", "usageLimit"))) =>
    wallTileProps(item, { now, accounts: null, of: () => ({ resetsAt, limitSeenAt: seenAt, ...over }) }).say;
  const GO_ON = "Your plan’s limit has reset. Open it to go on.";
  assert.equal(says(seenAt + HOUR, "3:30pm"), "Paused by your plan’s limit until 3:30pm.");
  assert.equal(says(seenAt + 1.5 * HOUR, "3:30pm"), GO_ON);
  assert.equal(says(seenAt + 20 * HOUR, "Jan 4, 3pm"), "Paused by your plan’s limit until Jan 4, 3pm.");
  assert.equal(says(seenAt + 9 * HOUR, "3:30pm (Mars/Olympus)"), "Paused by your plan’s limit until 3:30pm.");
  assert.equal(says(seenAt + 9 * HOUR, "3:30pm", { limitSeenAt: undefined }), "Paused by your plan’s limit until 3:30pm.");
  assert.equal(says(seenAt + 2 * HOUR, "3:30pm", {}, two(at("asks", "usageLimit"), at("working"), { state: { ...at("paused", "usageLimit"), by: "a" } })), `Dates: ${GO_ON}`);
}

// An open chat's header: as its tile, and one of a team by itself.
{
  const two = [member("a", { state: at("asks", "choice") }), member("b", { role: "worker", state: { kind: "working", since: NOW - 4 * MIN } })];
  const it = item(two, { kind: "team", state: { ...two[0].state, by: "a" } });
  const says = (i: WallItem, m: WallMember) => { const t = chatSaid(i, m, { now: NOW, accounts: null, of: () => ({}) }); return [t.state, wallStateLine(t).replace(/\u00a0/g, " ")]; };
  assert.equal(says(it, two[0])[0], "needs-you");
  assert.deepEqual(says(it, two[1]), ["working", "Working · 4 min"], "not that the other one asks");
}

console.log(`wallSentence: ${trial.length} trial cases and the rest pass`);
