/** 1.187.0: the pure half of answering Claude's question in the Inbox. */
import type { AskedNow, AskedQuestion, GivenAnswer } from "./inboxQuestionsIpc";
import { INBOX_GROUP_CAP } from "./inboxView";
import { maskSecrets } from "./maskSecrets";

export const WENT_BACK = "The question went back to the chat.";
export const NOT_WAITING = "This question isn't waiting any more. Look in the chat.";

/** A press this soon after the rows moved was meant for what was there
 *  before; it covers the second half of a double click too. */
export const PRESS_SETTLE_MS = 500;
export const pressTooSoon = (movedAt: number, now: number) => now - movedAt < PRESS_SETTLE_MS;

export const isAnswered = (a: GivenAnswer) => a.choices.length > 0 || Boolean(a.other?.trim());

/** One answer in words, as Claude gets it, secrets masked in the options. */
export function answerWords(q: AskedQuestion, a: GivenAnswer): string {
  const labels = [...a.choices].sort((x, y) => x - y).map((i) => maskSecrets(q.options[i].label));
  return [...labels, ...(a.other?.trim() ? [a.other.trim()] : [])].join(", ");
}

const twins = (texts: string[]) => new Set(texts).size !== texts.length;

/** Two choices, or two questions, that read the same once what looks like a
 *  secret is masked: the person couldn't tell them apart here. */
export function looksAlike(q: AskedNow): boolean {
  return twins(q.questions.map((x) => maskSecrets(x.question))) || q.questions.some((x) => twins(x.options.map((o) => maskSecrets(o.label))));
}

/** The questions to answer first, the oldest first; the rest as they were. */
export function answerableFirst<T extends { asked?: AskedNow }>(items: readonly T[]): T[] {
  const asks = items.filter((i) => i.asked).sort((a, b) => a.asked!.askedAt - b.asked!.askedAt);
  return asks.length === 0 ? [...items] : [...asks, ...items.filter((i) => !i.asked)];
}

/** What a long group shows before "Show all": every question to answer, and
 *  every row that says one left, with the words not sent. */
export function shownOfGroup<T extends { asked?: AskedNow; left?: boolean }>(items: readonly T[], all: boolean): readonly T[] {
  return all ? items : items.filter((i, at) => at < INBOX_GROUP_CAP || i.asked || i.left);
}
