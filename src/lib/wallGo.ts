/**
 * What the Wall's bar says beside Resume all: one quiet thing at a time, and
 * when nothing waits for the person anywhere, that. Never a promise: a chat may
 * ask a minute later, so it says only what is so now.
 */

/** `waiting`: somebody who waits is out of sight. `replay`: what happened while
 *  the person was away can be played, or is playing. */
export type BarSlot = "waiting" | "replay" | "calm";
export type Replay = "offered" | "playing" | null;

/** Who waits goes first; but what plays keeps its place, with its Stop. */
export function barSlot(waiting: boolean, replay: Replay): BarSlot {
  if (replay === "playing") return "replay";
  return waiting ? "waiting" : replay ? "replay" : "calm";
}

/** The chats at work, by project, and whether one may be waiting unsaid: its
 *  state can't be read, or it asks something that isn't counted (a limit). */
export type ChatsNow = { working: Readonly<Record<string, number>>; unsure: boolean };

/**
 * Null when there is nothing to say, or it might not be true. `needs`: what
 * waits, in every project, as the Inbox counts it; null before it is read.
 */
export function goWords(needs: number | null, { working, unsure }: ChatsNow): string | null {
  if (needs !== 0 || unsure) return null;
  const at = Object.values(working).filter((n) => n > 0);
  const chats = at.reduce((sum, n) => sum + n, 0);
  if (!chats) return null;
  // The others aren't on this Wall.
  const where = at.length > 1 ? ` in ${at.length} projects` : "";
  return `Nothing needs you. ${chats} ${chats === 1 ? "chat is" : "chats are"} working${where}.`;
}
