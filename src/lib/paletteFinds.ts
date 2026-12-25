/**
 * 1.186.0: what the palette finds beside commands and files: open sessions
 * by name, and cards, in every project. Pure: `usePaletteFinds.ts` gathers
 * them, `CommandPalette.tsx` draws them.
 */
import { fuzzyScore } from "./fuzzyScore.ts";

export type FoundCard = { workspaceId: string; id: string; title: string; issue: number | null };
export type FoundSession = {
  id: string;
  workspaceId: string;
  /** A tile's name, or the title of the card whose Builder it is. */
  name: string;
  agent: "Claude" | "Codex" | "Terminal";
  target: { kind: "tile"; tileId: string } | { kind: "card"; cardId: string; lane?: "a" | "b" };
};

/** How much better than every command another project's card or a session
 *  has to match to come before them: Enter then opens it. */
export const LEADS_BY = 15;
export const EXACT = Number.MAX_SAFE_INTEGER;

export type Scored<T> = { item: T; score: number };

function best<T>(items: readonly T[], cap: number, score: (item: T) => number | null): Scored<T>[] {
  const out: Scored<T>[] = [];
  for (const item of items) {
    const s = score(item);
    if (s != null) out.push({ item, score: s });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, cap);
}

const named = (q: string, name: string) => (name.toLowerCase() === q.toLowerCase() ? EXACT : fuzzyScore(q, name));

/** Cards by title, or by issue number ("42", "#42"). */
export function findCards(query: string, cards: readonly FoundCard[], cap: number): Scored<FoundCard>[] {
  const issue = /^#?(\d+)$/.exec(query)?.[1];
  return best(cards, cap, (c) => (issue && String(c.issue ?? "") === issue ? EXACT : named(query, c.title)));
}

export function findSessions(query: string, sessions: readonly FoundSession[], cap: number): Scored<FoundSession>[] {
  return best(sessions, cap, (s) => named(query, s.name));
}
