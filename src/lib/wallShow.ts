// Whose cards the Wall shows, and which area's (card 2.13). Pure.
import type { KanbanCard, ResolvedArea } from "../ipc.ts";
import { areaName, cardAreaOf } from "./areaPicker.ts";
import { cardClaimState, claimedByOthersHere } from "./cardClaim.ts";

export const SHOW = "Show";
export const WHOSE = "Whose cards";
export const MINE = "Mine";
export const EVERYONES = "Everyone’s";
export const SHOW_ALL_AREAS = "Show all areas";

/** "Show: Everyone’s · Site". */
export const showLabel = (everyone: boolean, area: ResolvedArea | null): string =>
  `${SHOW}: ${[everyone ? EVERYONES : MINE, area && areaName(area)].filter(Boolean).join(" · ")}`;

/** The cards a colleague holds and this computer never ran, still open. None
 *  while this person's GitHub login isn't known. */
export function colleaguesCards<T extends Parameters<typeof claimedByOthersHere>[0] & Pick<KanbanCard, "archived" | "columnId">>(cards: readonly T[], login: string | null): T[] {
  return cards.filter((c) => !c.archived && c.columnId !== "complete" && claimedByOthersHere(c, login));
}

/** Who holds it, and what is known of it: what they do on their computer isn't. */
export function colleagueSays(card: Pick<KanbanCard, "ghAssignees" | "columnId">, login: string | null): { initials: string; who: string; words: string } {
  const state = cardClaimState(card.ghAssignees, login);
  const logins = state.kind === "others" ? state.logins : [];
  return { initials: initialsOf(logins[0] ?? ""), who: logins.join(", "), words: card.columnId === "todo" ? "Claimed" : "In progress" };
}

/** Of a GitHub login: "giulia-rossi" is GR, "octocat" OC. */
export function initialsOf(login: string): string {
  const [first = "", second] = login.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return (second ? first[0] + second[0] : first.slice(0, 2)).toUpperCase();
}

/** Whether these cards are all of another area. One with no area, or with one
 *  that is no more, is never put out of sight. */
export function ofAnotherArea(cards: readonly (Pick<KanbanCard, "area"> | undefined)[], area: ResolvedArea | null, areas: readonly ResolvedArea[]): boolean {
  if (!area || cards.length === 0) return false;
  return cards.every((c) => {
    const its = c ? cardAreaOf(c) : null;
    return its !== null && its !== area.id && areas.some((a) => a.id === its);
  });
}

export const elsewhereWords = (count: number): string => `${count} more in ${count === 1 ? "another area" : "other areas"}`;
export const waitWords = (count: number): string => (count === 1 ? "1 needs you" : `${count} need you`);
