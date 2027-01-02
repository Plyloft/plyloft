// What the Wall says under its tiles (card 6.1): the chats that were closed,
// and how many cards on the Board nobody started. Titles and hours only,
// never what was said. Pure.
import type { KanbanCard, ResolvedArea } from "../ipc.ts";
import type { AttentionColumn } from "./boardSemantics.ts";
import { claimedByOthersHere } from "./cardClaim.ts";
import { cardLanded } from "./cardLifecycle.ts";
import { agoWords } from "./copyWords.ts";
import { SESSIONS_WINDOW_DAYS, type SessionHistoryRow } from "./terminalConversations.ts";
import { ofAnotherArea } from "./wallShow.ts";

export const CLOSED_CHATS = "Closed chats";
export const BOARD_CARDS = "Cards on the Board";
/** The row after the last ones, and its button: there one looks through them
 *  all and searches. */
export const ALL_CHATS = "All chats";
export const OPEN_HISTORY = "Open History";
export const CARDS_UNREAD = "This project’s cards couldn’t be read.";
export const CHATS_UNREAD = "The closed chats couldn’t be read just now.";
export const OPEN_BOARD = "Open Board";
export const notStartedWords = (count: number): string => `${count} ${count === 1 ? "card" : "cards"} not started`;

/** How many closed chats are shown. */
const LAST = 5;
const WINDOW_MS = SESSIONS_WINDOW_DAYS * 24 * 60 * 60 * 1000;

/** After “Week view”; with more than one, the first and how many others. */
export function afterWords(blockers: readonly Pick<KanbanCard, "title">[]): string | null {
  if (blockers.length === 0) return null;
  const more = blockers.length - 1;
  return `After “${blockers[0].title}”${more ? ` and ${more} more` : ""}`;
}

/** How many cards nobody started. One that waits for another is On hold on the
 *  Board and counts here: nobody started it either. Any other the Wall has no
 *  tile for was never started here, wherever it was moved. A colleague's is
 *  theirs (`colleaguesCards`). */
export function notStartedCount(
  cards: readonly KanbanCard[],
  { hasTile, column, login, area, areas }: {
    hasTile: (cardId: string) => boolean;
    /** Where its page says it is (`presentCard`). */
    column: (card: KanbanCard) => AttentionColumn | null;
    login: string | null;
    area: ResolvedArea | null;
    areas: readonly ResolvedArea[];
  },
): number {
  return cards.filter((c) => {
    if (c.archived || hasTile(c.id) || cardLanded(c) || c.prReview?.state === "merged" || c.prReview?.state === "closed" || claimedByOthersHere(c, login) || ofAnotherArea([c], area, areas)) return false;
    const its = column(c);
    return its !== null && its !== "done";
  }).length;
}

/** `why`: it can't be resumed. */
export type ClosedChat = { key: string; title: string; says: string; session: SessionHistoryRow; why: string | null };

/** The last chats that were closed, the newest first. Past the window there is
 *  History's search. */
export function closedChats({ cards, sessions, isOpen, aiWords, now }: {
  cards: readonly Pick<KanbanCard, "builder">[];
  /** This project's (`sessionHistoryRows`). */
  sessions: readonly SessionHistoryRow[];
  /** Whether a chat has a tile, paused ones too. */
  isOpen: (kind: SessionHistoryRow["kind"], conversation: string) => boolean;
  /** Its AI, with the account where there is more than one. */
  aiWords: (session: SessionHistoryRow) => string;
  now: number;
}): ClosedChat[] {
  const rows: ClosedChat[] = [];
  // A card's building chat is the card.
  const seen = new Set(cards.flatMap((c) => (c.builder?.claudeSessionId ? [`claude:${c.builder.claudeSessionId}`] : [])));
  for (const s of sessions) if (s.running && s.cliSessionId) seen.add(`${s.kind}:${s.cliSessionId}`);
  for (const s of [...sessions].sort((a, b) => b.lastUsedAt - a.lastUsedAt)) {
    // With no conversation there is nothing to go back to.
    // An orchestrator's that was turned off is only read, in History.
    if (s.running || !s.cliSessionId || s.action.kind === "read" || isOpen(s.kind, s.cliSessionId) || s.lastUsedAt < now - WINDOW_MS) continue;
    const key = `${s.kind}:${s.cliSessionId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ key, title: s.title, says: `${aiWords(s)} · ${agoWords(s.lastUsedAt, now)}`, session: s, why: s.action.kind === "none" ? s.action.reason : null });
  }
  return rows.slice(0, LAST);
}
