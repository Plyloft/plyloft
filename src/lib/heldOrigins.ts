/** 1.186.0: what a message of Plyloft's is about, noted as it starts to wait
 *  so it can say so if Plyloft closes first. `null`: the card records it
 *  itself (a review's findings), so it isn't kept a second time. */
import type { HeldMessage, MessageFollow } from "./heldMessagesIpc.ts";

type Noted = { origin: string | null; follow?: MessageFollow };
const origins = new Map<string, Noted>();
const slot = (key: string, text: string) => `${key}\u0000${text}`;

export function noteOrigin(key: string, text: string, origin: string | null, follow?: MessageFollow): void {
  origins.set(slot(key, text), { origin, follow });
}
export function originOf(key: string, text: string): string | null {
  const noted = origins.get(slot(key, text));
  return noted === undefined ? "notice" : noted.origin;
}
export function followOf(key: string, text: string): MessageFollow | null {
  return origins.get(slot(key, text))?.follow ?? null;
}
export function forgetOrigin(key: string, text: string): void {
  origins.delete(slot(key, text));
}

/** Said anew each time: a later one that went in holds all the earlier one
 *  did. Every other message is a request of its own (the brief as it reads
 *  now, sent as a fix, is the person's). */
const REPEATED = new Set(["notice", "pr-fix", "ship-conflict", "checks-fix", "line-comments", "commit-dirty", "hook-fix"]);
export function replacesEarlier(origin: string | null): boolean {
  return origin !== null && REPEATED.has(origin);
}

const WHAT: Record<string, string> = {
  "pr-fix": "the pull request's fix",
  "brief-fix": "the brief as it reads now",
  "ship-conflict": "the conflict to solve",
  "review-changes": "the changes you asked for",
  "checks-fix": "the failing checks",
  "line-comments": "your line comments",
  // 1.187.0: not kept here, but on the card (`leftOverVerdicts.ts`).
  findings: "the Reviewer's findings",
  review: "the Reviewer's answer",
};

/** Those said of more than one thing. */
const PLURAL = new Set(["review-changes", "checks-fix", "line-comments", "findings"]);
const mayBeThere = (many: boolean) =>
  many
    ? "They may have arrived already: look at the session before you send them again."
    : "It may have arrived already: look at the session before you send it again.";

/** `Plyloft closed before your line comments reached the Builder.` */
export function unsentLine(m: Pick<HeldMessage, "origin" | "why" | "tried">): string {
  const what = WHAT[m.origin] ?? "this message";
  const many = PLURAL.has(m.origin);
  if (m.why === "failed") return `Plyloft couldn't finish typing ${what} into the session. ${mayBeThere(many)}`;
  const who = m.why === "ended" ? "The session ended" : "Plyloft closed";
  return m.tried ? `${who} while ${what} ${many ? "were" : "was"} going in. ${mayBeThere(many)}` : `${who} before ${what} reached the Builder.`;
}

/** Why a message can't be sent to a build the person didn't choose. */
export const NOT_CHOSEN_REASON = "It was for the build you didn't choose, so it can't be sent. You can still copy it.";

/** The Inbox row of a card with messages nobody sent. */
export function unsentInboxWords(n: number, where: string | null, maybe = false): { title: string; detail: string } {
  const title = maybe
    ? `${n === 1 ? "A message" : `${n} messages`} to the Builder may not have arrived`
    : n === 1
      ? "A message to the Builder wasn't sent"
      : `${n} messages to the Builder weren't sent`;
  return { title, detail: where === null ? "Its card isn't on the board" : `In “${where}”` };
}
