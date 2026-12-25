/**
 * 1.186.0: "Next one waiting for you". What waits, longest first, and which
 * one a press goes to. A second press goes on to the next one while the
 * first still waits, and starts again from the longest once all were
 * visited, or after a pause. Pure: `store/nextWaiting.ts` opens it.
 */
import { countedFeedRow, type WaitingSession } from "./needsYou.ts";
import type { InboxEvent } from "../ipc.ts";

export type WaitingPlace = { id: string; since: number } & (
  | { kind: "session"; session: WaitingSession }
  | { kind: "card"; event: InboxEvent }
);

/** After this long a new press starts from the longest wait again. */
export const ROUND_MS = 5 * 60_000;

/** The sessions and cards the Inbox counts as needing the person, longest
 *  wait first. Rows with no card, news and a usage limit are not places
 *  that wait for them. */
export function waitingPlaces(rows: readonly WaitingSession[], events: readonly InboxEvent[]): WaitingPlace[] {
  const out: WaitingPlace[] = [];
  for (const session of rows) if (!session.muted) out.push({ id: session.id, since: session.since, kind: "session", session });
  for (const event of events) {
    if (event.cardId && countedFeedRow(event)) out.push({ id: event.id, since: event.at ?? Infinity, kind: "card", event });
  }
  return out.sort((a, b) => a.since - b.since || (a.id < b.id ? -1 : 1));
}

/** The place to go to; null when nothing waits but what is on screen. */
export function pickNext(
  places: readonly WaitingPlace[],
  visited: ReadonlySet<string>,
  onScreen: (place: WaitingPlace) => boolean,
): WaitingPlace | null {
  const elsewhere = places.filter((p) => !onScreen(p));
  return elsewhere.find((p) => !visited.has(p.id)) ?? elsewhere[0] ?? null;
}
