import { useCallback, useEffect, useMemo } from "react";
import type { KanbanCard } from "../ipc";
import { reviewTrust } from "../lib/cardAccounts";
import type { SecondaryAction } from "../components/CardStateHeader";
import { EMPTY_ARRAY } from "../lib/empties";
import { pushErrorToast } from "../lib/errorToast";
import { currentAccountId, MAIN_ACCOUNT_ID, shownAccountName } from "../lib/claudeAccountNames";
import { needsTrustHelper, OPEN_CLAUDE_THERE, reviewMetTrustQuestion, reviewTrustSaid, TRUST_ANSWERED, type ReviewTrustSaid } from "../lib/claudeReviewTrust";
import { useClaudeAccountRows } from "../store/claudeAccountsStore";
import { readReviewTrust, trustKey, useReviewTrust } from "../store/reviewTrust";
import { openTileHere } from "../store/tileActions";
import { useTiles } from "../store/tileStore";
import { usePageVisible } from "./usePageVisible";

/** The answer is given in Claude, which tells nobody: a small file read. */
const AGAIN_MS = 10_000;
const met = (card: KanbanCard) => !card.archived && card.builder?.review?.status === "failed" && reviewMetTrustQuestion(card.builder.review);

/** Whether each card's review stopped at Claude's question about its folder,
 *  and whether that still waits. Read again only while one of `cards` did. */
export function useCardTrust(cards: readonly KanbanCard[]): (card: KanbanCard) => ReviewTrustSaid {
  const read = useReviewTrust((s) => s.byAccount);
  const rows = useClaudeAccountRows();
  const visible = usePageVisible();
  const asked = useMemo(() => [...new Set(cards.filter(met).map((c) => trustKey(reviewTrust(c).account)))].sort().join("\n"), [cards]);
  const some = useMemo(() => cards.some(met), [cards]);
  useEffect(() => {
    if (!some || !visible) return;
    const look = () => asked.split("\n").forEach((key) => void readReviewTrust(key || null, AGAIN_MS / 2).catch(() => {}));
    look();
    const timer = window.setInterval(look, AGAIN_MS);
    return () => window.clearInterval(timer);
  }, [some, asked, visible]);
  return useCallback(
    (card) => {
      if (!met(card)) return null;
      const { account } = reviewTrust(card);
      return reviewTrustSaid(card.builder?.review, account ?? currentAccountId(rows) ?? MAIN_ACCOUNT_ID, read[trustKey(account)]?.trusted);
    },
    [read, rows],
  );
}

/** The same for the open card: the line under its sentence, and the press that
 *  opens Claude where it asks. The answer is the person's, there. */
export function useTrustStep(card: KanbanCard, on: boolean): { said: ReviewTrustSaid; helper: string | null; press: SecondaryAction | null } {
  const rows = useClaudeAccountRows();
  const said = useCardTrust(useMemo(() => (on ? [card] : (EMPTY_ARRAY as readonly KanbanCard[])), [card, on]))(card);
  if (!on || !said) return { said: null, helper: null, press: null };
  if (said === "answered") return { said, helper: TRUST_ANSWERED, press: null };
  const { account } = reviewTrust(card);
  const id = account ?? currentAccountId(rows) ?? MAIN_ACCOUNT_ID;
  const name = shownAccountName(rows, id);
  const open = async () => {
    try {
      const { folder } = useReviewTrust.getState().byAccount[trustKey(account)] ?? (await readReviewTrust(account));
      openTileHere(useTiles.getState().addClaudeTile(card.workspaceId, folder, account || name ? { account: id } : undefined));
    } catch (e) {
      pushErrorToast("Plyloft couldn't open Claude there.", e);
    }
  };
  return { said, helper: needsTrustHelper(name), press: { label: OPEN_CLAUDE_THERE, title: "Opens a Claude chat in Plyloft's review folder. You answer its question there.", onAction: () => void open() } };
}
