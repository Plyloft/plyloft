// "Ask another AI" in a chat of the Wall (card 6.2): its words, and the text it
// hands to `compare_prepare_paste`. Pure: `wallAskWords.test.ts`.
import type { ComparePasteParts, ComparePreparedPaste } from "./compareIpc.ts";
import { COMPARE_CUT_WORDS, COMPARE_NOTE_LABEL, COMPARE_QUESTION_CUT, COMPARE_QUESTION_LEFT_OUT, compareVendorName, fromChatWords, questionLabelWords, type CompareVendor } from "./compareWords.ts";

export const ASK_ANOTHER = "Ask another AI";
export const SEND_BACK = "Send back";
export const sendBackTo = (name: string) => `Send back to ${name}`;
export const askWords = (v: CompareVendor) => `Ask ${compareVendorName(v)}`;
export const checkOf = (name: string) => `Check of ${name}`;

/** What is written already, for the person to change. */
export const LEADS = {
  work: "Check this work against what was asked. Say what is wrong or missing. Don't change any files.",
  plan: "Review this plan. Say what is missing or wrong before any code is written.",
  back: "This is a review of your last answer. Answer it, and change your work where the review is right.",
} as const;

export const goesWith = (from: CompareVendor, question: boolean) =>
  question ? `Your question and ${compareVendorName(from)}’s answer go with it.` : `${compareVendorName(from)}’s answer goes with it.`;
export const wentWith = (from: CompareVendor, question: boolean) =>
  question ? `With your question and ${compareVendorName(from)}’s answer.` : `With ${compareVendorName(from)}’s answer.`;

export const BUSY = { working: "Working", asks: "Asks you something", text: "Has text you typed" } as const;
export const startingWords = (who: string) => `Starting ${who}. This goes in when it’s ready.`;
export const NOTHING_TO_SEND = "There’s no finished answer to send yet.";
export const FIRST_CLOSED = "Not sent: the chat it came from was closed.";
export const FIRST_MOVED = "Not sent: this chat started again meanwhile. Send it again if you still want to.";

/** Compare's own sentences as the Wall says them. They never hold anything of
 *  an answer. */
export const onWall = (words: string): string =>
  words
    .replace(/'/g, "’")
    .replace(/\btile\b/g, "chat")
    .replace(/\bpassing\b/g, "sending")
    .replace(/\bpass\b/g, "send")
    .replace("to compare.", "to ask there.");

export interface AskText {
  from: CompareVendor;
  name: string;
  lead: string;
  answer: string;
  question: { text: string; cut: boolean } | null;
}
export function askParts({ from, name, lead, answer, question }: AskText): ComparePasteParts {
  return {
    ...(lead.trim() ? { lead } : {}),
    fromLabel: fromChatWords(from, name),
    answer,
    noteLabel: COMPARE_NOTE_LABEL,
    ...(question?.text.trim() ? { question: question.text, questionLabel: questionLabelWords(from), ...(question.cut ? { questionCut: true } : {}) } : {}),
  };
}

/** What doesn't go whole, or null. `cut`: the answer was cut when read. */
export function cutWords(p: ComparePreparedPaste | null, cut: boolean): string | null {
  const words = [
    (cut || p?.answerCut) && COMPARE_CUT_WORDS,
    p?.questionLeftOut ? COMPARE_QUESTION_LEFT_OUT : p?.questionCut && COMPARE_QUESTION_CUT,
  ].filter(Boolean);
  return words.length ? words.join(" ") : null;
}
