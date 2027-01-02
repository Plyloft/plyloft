// Run: node src/lib/wallAskWords.test.ts
import assert from "node:assert/strict";
import { questionFor } from "./compareView.ts";
import * as words from "./compareWords.ts";
import { askParts, cutWords, onWall } from "./wallAskWords.ts";

// Every sentence of Compare the Wall says: of a chat, and sent.
const V = ["claude", "codex"] as const;
const SAID = [
  words.PLAN_UNREAD_WORDS,
  ...V.flatMap((v) => [words.conversationUnknownWords(v), words.notReachedWords(v), words.newerAnswerWords(v), words.answeredAgainEditedWords(v), words.sourceWorkingWords(v), words.earlierTurnWords(v),
    words.targetAsksWords(v), words.targetDraftWords(v), words.targetEndedWords(v), words.targetUnknownWords(v), words.targetWorkingWords(v), words.tileClosedWords(v)]),
];
for (const s of SAID) assert.doesNotMatch(onWall(s), /\btiles?\b|\bpass(?:ed|ing)?\b|'/i, onWall(s));

// Two chats of the same AI are told apart, and a name keeps to one line.
const parts = askParts({ from: "claude", name: "Weekly\n calendar", lead: " ", answer: "A", question: { text: "Q", cut: true } });
assert.equal(parts.fromLabel, "From Claude Code (Weekly calendar):");
assert.equal("lead" in parts, false);
assert.equal(parts.questionCut, true);
assert.equal(askParts({ from: "codex", name: "x", lead: "L", answer: "A", question: null }).question, undefined);

// What another chat sent is never taken for the person's own question.
const asks = { status: "known" as const, cut: false, messages: [{ text: "L\n\nFrom Codex (Check of x):\nA", kind: "prompt" as const }] };
assert.deepEqual(questionFor(asks, [], 1), { state: "unknown", why: "edited" });

const cut = { text: "x", questionCut: false, questionLeftOut: true, answerCut: true };
assert.match(cutWords(cut, false)!, /16,000/);
assert.equal(cutWords({ ...cut, questionLeftOut: false, answerCut: false }, false), null);
console.log("wallAskWords: ok");
