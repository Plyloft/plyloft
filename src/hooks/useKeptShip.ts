import { useEffect, useRef } from "react";
import type { KanbanCard } from "../ipc";
import { prOpenShipFailure, type ShipFailure, type ShipPress } from "../lib/cardLifecycle";
import { cardActionError as actionFailedError, rawError, skillPrLocalRefusal } from "../lib/cardPage";
import { builderMayCommit } from "../lib/checksFix";
import { prOpenFailure, shipPressErrorName, shipPressIsGitHub, shipPressLabel, shipPressMode, type ShipMode } from "../lib/shipVia";
import { teammateWork } from "../lib/teammateWork";
import type { UxError } from "../lib/uxError";
import { cardFactsId, keptShipOf, shipKeyOf, useCardFacts, type KeptShip } from "../store/cardFactsStore";
import { useKanban } from "../store/kanbanStore";

type Said = { press: ShipFailure; error: UxError };

/** What a failed press says on its card, and which way on it leaves: the same
 *  whether its page is the one on screen or not. */
export function shipFailureSaid(card: KanbanCard, press: ShipPress, cause: unknown, toGitHub: boolean): Said {
  // R11: only a press that opens a pull request has its refusal read as
  // GitHub's without the text naming GitHub.
  const github = shipPressIsGitHub(press, toGitHub);
  const raw = rawError(cause);
  return {
    error: actionFailedError(shipPressLabel(press), cause, {
      name: shipPressErrorName(press),
      retry: true,
      builder: builderMayCommit(card),
      // R8: a Builder session to ask to fix what the project's hook refused.
      fix: card.builder != null && !card.archived,
      github,
      // A pull request review card's branch is the pull request's head.
      githubPage: { repo: card.worktreeBase?.originSlug, branch: card.prReview?.headRef ?? card.branchName },
    }),
    press: teammateWork(raw)
      ? // 1.175.0 (D1): a teammate's work stopped it — nothing to try again.
        "teammate"
      : github && skillPrLocalRefusal(raw)
        ? // H6b: a skill card's pull request that would carry local commits is
          // not tried again; Now offers Ship it instead.
          "skill-pr-local"
        : github && prOpenFailure(raw) !== null
          ? // 1.171.0 B3: pushed, but its pull request didn't open — Now's
            // primary is the error's Open the pull request.
            prOpenShipFailure(press)
          : press,
  };
}

const cardNow = (workspaceId: string, cardId: string) =>
  useKanban.getState().byWorkspace[workspaceId]?.cards.find((c) => c.id === cardId);

/** Keeps a ship that failed on its card, as the card is now: its page may be
 *  closed, or show another card, by then. */
export function keepShipFailure(workspaceId: string, cardId: string, said: Said, cause: unknown, retry: { mode: ShipMode; followUp: boolean }): void {
  const card = cardNow(workspaceId, cardId);
  if (card) useCardFacts.getState().keepShip(card, { ...said, key: shipKeyOf(card), cause, retry });
}

/** One that failed while the page shows another card: said when its own is
 *  opened. */
export function keepShipElsewhere(workspaceId: string, cardId: string, press: ShipPress, cause: unknown, followUp: boolean, toGitHub: boolean): void {
  const card = cardNow(workspaceId, cardId);
  if (card) keepShipFailure(workspaceId, cardId, shipFailureSaid(card, press, cause, toGitHub), cause, { mode: shipPressMode(press), followUp });
}

/** The card's failed ship as it was drawn, null once it isn't its last word. */
export const keptShipNow = (card: KanbanCard): KeptShip | null =>
  keptShipOf(useCardFacts.getState().byCard[cardFactsId(card.workspaceId, card.id)], card);

/** The page's failed ship and the one every surface reads are one: what the
 *  page takes down (Dismiss, a new press) goes everywhere. Leaving takes down
 *  nothing. */
export function useKeptShip(card: KanbanCard, own: ShipFailure | null): void {
  const last = useRef<{ id: string; own: ShipFailure | null } | null>(null);
  useEffect(() => {
    const id = cardFactsId(card.workspaceId, card.id);
    const was = last.current;
    last.current = { id, own };
    if (own === null && was?.id === id && was.own !== null) useCardFacts.getState().setShipFailure(card, null);
  }, [card, own]);
  useEffect(() => {
    const shown = { workspaceId: card.workspaceId, id: card.id };
    // (Challenger) A ship under way is the page's to watch too: once the
    // page has left the card nobody would clear it.
    return () => useCardFacts.getState().leave(shown);
  }, [card.workspaceId, card.id]);
}
