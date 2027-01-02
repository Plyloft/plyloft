/**
 * Which chat a tile of the Wall speaks for, and so what the tile's state is.
 * `wallItems.ts` goes by the chats' states alone; once their last answers are
 * read, `whoSpeaks` says it again for the sentence (`wallSentence.ts`).
 *
 * Pure: `wallItems.test.tsx`, `wallSentence.test.ts`.
 */
import type { WallItem, WallMember, WallStateKind } from "./wallItems.ts";

/** At its plan's limit there is nothing to answer: it comes after whoever asks
 *  and whoever works, and its tile is paused. */
type Turn = WallStateKind | "limit" | "asked" | "unread" | "finished";
export const atLimit = (m: WallMember) => m.state.kind === "asks" && m.state.question === "usageLimit";

/** The first of these kinds that a member has. At work or asking: since the
 *  one that began first. At rest: since the last one that stopped. */
export function stateFrom(members: readonly WallMember[], order: readonly Turn[], turnOf: (m: WallMember) => Turn = (m) => (atLimit(m) ? "limit" : m.state.kind)): WallItem["state"] | null {
  for (const kind of order) {
    let by: WallMember | null = null;
    for (const m of members) {
      if (turnOf(m) !== kind) continue;
      const [a, b] = [m.state.since, by?.state.since ?? null];
      if (!by || (a != null && (b == null || (m.state.kind === "yourTurn" || kind === "idle" ? a > b : a < b)))) by = m;
    }
    if (by) return { ...by.state, kind: kind === "limit" ? "paused" : by.state.kind, by: by.id };
  }
  return null;
}
export const REST: readonly Turn[] = ["limit", "starting", "idle", "unknown", "paused", "open", "ended"];
export const ALONE: readonly Turn[] = ["asks", "yourTurn", "working", ...REST];

/** How a chat's last turn ended, by its answer: it asks, it doesn't, or that
 *  isn't known (not read yet, or not to be told). */
export type Ended = "asks" | "done" | null;
/** Whether its last answers say more than its state: not for a team, nor for a
 *  card that waits for something else than its Builder, or whose checks run. */
export const answersCount = (item: WallItem): boolean =>
  item.kind !== "team" && item.state.kind !== "asks" && item.state.by !== null && (!item.reason || item.reason.why === "done") &&
  (item.kind !== "card" || item.state.kind === "yourTurn" || item.state.kind === "idle");
/** The chat a tile speaks for once the answers are read: one that asks, one
 *  whose answer isn't known, one at work, then one that finished. */
const SPEAKS: readonly Turn[] = ["asks", "asked", "unread", "working", "finished", ...REST];
export function whoSpeaks(item: WallItem, ended: (m: WallMember) => Ended): WallItem["state"] {
  if (!answersCount(item) || !item.members.some((m) => m.state.kind === "yourTurn")) return item.state;
  const turns = new Map(item.members.map((m) => {
    const how = m.state.kind === "yourTurn" ? ended(m) : null;
    return [m, atLimit(m) ? "limit" : m.state.kind !== "yourTurn" ? m.state.kind : how === "asks" ? "asked" : how === "done" ? "finished" : "unread"] as const;
  }));
  return stateFrom(item.members, SPEAKS, (m) => turns.get(m)!) ?? item.state;
}

/** The paused chats in a tile that Resume can open, whatever the others there
 *  do, also in a card's copy. Not a Builder: it goes on from its card. None for
 *  a team: it goes on from its page. */
export const pausedChats = (item: Pick<WallItem, "kind" | "members">): WallMember[] =>
  item.kind === "team" ? [] : item.members.filter((m) => m.role !== "builder" && m.state.kind === "paused" && !m.tileId);
