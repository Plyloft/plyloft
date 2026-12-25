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
 *  did. Every other message is a request of its own. */
const REPEATED = new Set(["notice", "pr-fix", "ship-conflict", "checks-fix", "line-comments", "commit-dirty", "hook-fix"]);
export function replacesEarlier(origin: string | null): boolean {
  return origin !== null && REPEATED.has(origin);
}

const WHAT: Record<string, string> = {
  "pr-fix": "the pull request's fix",
  "ship-conflict": "the conflict to solve",
  "review-changes": "the changes you asked for",
  "checks-fix": "the failing checks",
  "line-comments": "your line comments",
};

const MAY_BE_THERE = "It may have arrived already: look at the session before you send it again.";

/** `Plyloft closed before your line comments reached the Builder.` */
export function unsentLine(m: Pick<HeldMessage, "origin" | "why" | "tried">): string {
  const what = WHAT[m.origin] ?? "this message";
  if (m.why === "failed") return `Plyloft couldn't finish typing ${what} into the session. ${MAY_BE_THERE}`;
  const who = m.why === "ended" ? "The session ended" : "Plyloft closed";
  return m.tried ? `${who} while ${what} was going in. ${MAY_BE_THERE}` : `${who} before ${what} reached the Builder.`;
}

/** The Inbox row of a card with messages nobody sent. */
export function unsentInboxWords(n: number, where: string, maybe = false): { title: string; detail: string } {
  const title = maybe
    ? `${n === 1 ? "A message" : `${n} messages`} to the Builder may not have arrived`
    : n === 1
      ? "A message to the Builder wasn't sent"
      : `${n} messages to the Builder weren't sent`;
  return {
    title,
    detail: `In “${where}”`,
  };
}
