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

/** What a long group shows before "Show all": every question to answer. */
export function shownOfGroup<T extends { asked?: AskedNow }>(items: readonly T[], all: boolean): readonly T[] {
  return all ? items : items.filter((i, at) => at < INBOX_GROUP_CAP || i.asked);
}

/** What is said of a question that was answered or left stands where the
 *  question was: among those to answer, before every other row. */
export function withNotes<T extends { asked?: AskedNow }, N extends { askedAt: number }>(items: readonly T[], notes: readonly N[]): (T | { note: N })[] {
  const rest = [...notes].sort((a, b) => a.askedAt - b.askedAt);
  const out: (T | { note: N })[] = [];
  for (const i of items) {
    while (rest.length > 0 && (!i.asked || rest[0].askedAt < i.asked.askedAt)) out.push({ note: rest.shift()! });
    out.push(i);
  }
  return [...out, ...rest.map((note) => ({ note }))];
}
