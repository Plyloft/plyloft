/**
 * 1.186.0: "Next one waiting for you". What waits, live sessions before
 * cards, and which one a press goes to. A second press goes on to the next
 * one while the first still waits, and starts again from the first once all
 * were visited, or after a pause. Pure: `store/nextWaiting.ts` opens it.
 */
import { countedFeedRow, type WaitingSession } from "./needsYou.ts";
import { aboutEvent, aboutSession, askedOf, type WallSaid } from "./wallWaits.ts";
import type { InboxEvent } from "../ipc.ts";

export type WaitingPlace = { id: string; since: number } & (
  | { kind: "session"; session: WaitingSession }
  | { kind: "card"; event: InboxEvent }
  /** With the Wall on: a tile that waits and no row is about. */
  | { kind: "wall"; said: WallSaid }
);

/** After this long a new press starts from the first one again. */
export const ROUND_MS = 5 * 60_000;

/** A session that is open now and waits: a question, or the person's turn.
 *  Not a message left unsent, a stopped intake, a plan or cards to read. */
function liveWait(s: WaitingSession): boolean {
  return !s.connect?.review && s.question !== "unsent" && s.question !== "intake-stopped" && s.question !== "plan";
}

/** The sessions and cards the Inbox counts as needing the person: first the
 *  live sessions that wait, then the rest (a card can sit there for weeks),
 *  the oldest first in each. Rows with no card, news and a usage limit are
 *  not places that wait for them. `waiting`: every session that waits, also
 *  one whose card's row speaks for it: a card whose Builder asks goes with
 *  the live ones. */
export function waitingPlaces(rows: readonly WaitingSession[], events: readonly InboxEvent[], waiting: readonly WaitingSession[] = []): WaitingPlace[] {
  const live: WaitingPlace[] = [];
  const rest: WaitingPlace[] = [];
  const asking = new Map<string, number>();
  for (const s of waiting) {
    if (s.target.kind !== "card" || s.session !== "question") continue;
    const key = `${s.workspaceId}::${s.target.cardId}`;
    asking.set(key, Math.min(s.since, asking.get(key) ?? Infinity));
  }
  for (const session of rows) {
    if (!session.muted) (liveWait(session) ? live : rest).push({ id: session.id, since: session.since, kind: "session", session });
  }
  for (const event of events) {
    if (!event.cardId || !countedFeedRow(event)) continue;
    const asks = asking.get(`${event.workspaceId}::${event.cardId}`);
    (asks != null ? live : rest).push({ id: event.id, since: asks ?? event.at ?? Infinity, kind: "card", event });
  }
  const oldest = (a: WaitingPlace, b: WaitingPlace) => a.since - b.since || (a.id < b.id ? -1 : 1);
  return [...live.sort(oldest), ...rest.sort(oldest)];
}

/** With the Wall on: what its number counts, each once (`askedOf`). */
export function wallPlaces(places: readonly WaitingPlace[], all: readonly WallSaid[]): WaitingPlace[] {
  const none: ReadonlySet<string> = new Set();
  const rows = places.map((place) => ({ place, about: place.kind === "session" ? aboutSession(place.session) : place.kind === "card" ? aboutEvent(place.event, none) : undefined }));
  const { lead, alone } = askedOf(all, rows);
  const kept = new Set([...lead.values(), ...alone].map((r) => r.place));
  return [
    ...places.filter((p) => kept.has(p)),
    ...all.filter((x) => x.state === "needs-you" && !lead.has(x.key)).map((said) => ({ id: `wall:${said.key}`, since: said.item.state.since ?? Infinity, kind: "wall" as const, said })),
  ];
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
