import { useEffect, useState } from "react";
import { cardLocalBaseCommits, type KanbanCard } from "../ipc";
import { cardShippedOrPrOpen } from "../lib/cardLifecycle";
import { machineWords } from "../lib/platform";
import { startedLocalLine, startMayBeLocal } from "../lib/worktreeBase";

/** 1.169.1 (R2): a card started from a target on this Mac that holds
 *  commits GitHub's doesn't says so on the card, under its facts — not only
 *  in Technical details. Read when the card opens, each time it changes and
 *  each time the window comes back; gone once GitHub has them (as last
 *  fetched), or the card has landed. */
export function StartedLocalLine({ card }: { card: KanbanCard }) {
  const asks = startMayBeLocal(card.worktreeBase) && Boolean(card.worktreePath) && !card.archived && !cardShippedOrPrOpen(card);
  const [line, setLine] = useState<{ cardId: string; text: string | null } | null>(null);
  // Read again whenever the window comes back (a push made elsewhere, in a
  // terminal or on GitHub, may have published the target meanwhile).
  const [looked, setLooked] = useState(0);
  useEffect(() => {
    if (!asks) return;
    const again = () => {
      if (document.visibilityState !== "hidden") setLooked((n) => n + 1);
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [asks]);
  useEffect(() => {
    if (!asks) return;
    let cancelled = false;
    cardLocalBaseCommits(card.workspaceId, card.id)
      .then((local) => {
        if (!cancelled) setLine({ cardId: card.id, text: startedLocalLine(card.worktreeBase, local) });
      })
      .catch(() => {
        if (!cancelled) setLine(null);
      });
    return () => {
      cancelled = true;
    };
  }, [asks, card.workspaceId, card.id, card.worktreeBase, card.updatedAt, looked]);
  const text = asks && line?.cardId === card.id ? line.text : null;
  return text ? (
    <p className="ux-card-muted" data-ply-card-local-start="">
      {machineWords(text)}
    </p>
  ) : null;
}
