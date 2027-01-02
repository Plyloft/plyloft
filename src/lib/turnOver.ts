import { READY_QUIET_MS, type Readiness, type ReadinessKind } from "./tileHeaderStatus.ts";

/** `worked`: the chat was seen at work on what was sent at `sent`. `at`: when
 *  it stopped; null before. */
export type TurnOver = { sent: number; worked: boolean; at: number | null };

/**
 * When a chat's turn ended, from the scans of its screen: when its answer
 * stopped, not when something was last written there. Claude adds a recap by
 * itself minutes after a turn; that is no turn of the person's, and the time
 * stays. It goes as soon as the chat is seen at work again. Until the chat was
 * seen at work nothing is said: its box can still be there just after a
 * message, before the answer. Of Claude alone: Codex can write on with its box
 * there and nothing else to tell, and adds nothing of its own.
 *
 * The same object while nothing changed. Pure: `turnOver.test.ts`.
 */
export function nextTurnOver(kind: ReadinessKind, was: TurnOver | undefined, sent: number | undefined, now: Readiness): TurnOver | undefined {
  if (sent === undefined || kind !== "claude") return undefined;
  const mine = was?.sent === sent ? was : { sent, worked: false, at: null };
  const working = now.running || now.background || (now.matcherIdle !== true && mine.at === null);
  if (working) return mine.worked && mine.at === null ? mine : { sent, worked: true, at: null };
  if (!mine.worked || now.matcherIdle !== true || now.waiting || now.lastOutputAt <= sent) return mine;
  // Still the same answer while it never was quiet.
  return mine.at !== null && (now.lastOutputAt === mine.at || now.lastOutputAt - mine.at >= READY_QUIET_MS) ? mine : { ...mine, at: now.lastOutputAt };
}

/** That turn is still the last thing that happened `quiet` ms after it ended,
 *  whatever was written since. */
export const stillOver = (t: Parameters<typeof turnOverAt>[0], now: number, quiet: number): boolean => {
  const at = turnOverAt(t);
  return at !== null && now - at >= quiet;
};

/** The end of the turn of what was sent last, where it is known. */
export const turnOverAt = (t: { submittedAt?: number; turnOver?: TurnOver }): number | null =>
  t.turnOver && t.turnOver.sent === t.submittedAt ? t.turnOver.at : null;
