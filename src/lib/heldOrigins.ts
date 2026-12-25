/** 1.186.0: what a message of Plyloft's is about, noted as it starts to wait
 *  so it can say so if Plyloft closes first. `null`: the card records it
 *  itself (a review's findings), so it isn't kept a second time. */
import type { HeldMessage } from "./heldMessagesIpc.ts";

const origins = new Map<string, string | null>();
const slot = (key: string, text: string) => `${key}\u0000${text}`;

export function noteOrigin(key: string, text: string, origin: string | null): void {
  origins.set(slot(key, text), origin);
}
export function originOf(key: string, text: string): string | null {
  const o = origins.get(slot(key, text));
  return o === undefined ? "notice" : o;
}
export function forgetOrigin(key: string, text: string): void {
  origins.delete(slot(key, text));
}

const WHAT: Record<string, string> = {
  "pr-fix": "the pull request's fix",
  "ship-conflict": "the conflict to solve",
  "review-changes": "the changes you asked for",
  "checks-fix": "the failing checks",
  "line-comments": "your line comments",
};

/** `Plyloft closed before your line comments reached the Builder.` */
export function unsentLine(m: Pick<HeldMessage, "origin">): string {
  return `Plyloft closed before ${WHAT[m.origin] ?? "this message"} reached the Builder.`;
}

/** The Inbox row of a card with messages nobody sent. */
export function unsentInboxWords(n: number, where: string): { title: string; detail: string } {
  return {
    title: n === 1 ? "A message to the Builder wasn't sent" : `${n} messages to the Builder weren't sent`,
    detail: `In “${where}”`,
  };
}
