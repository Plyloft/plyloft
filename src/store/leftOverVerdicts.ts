/**
 * 1.187.0: a review that was still to send when Plyloft closed.
 *
 * The card keeps it as owed (`undeliveredVerdict`, GH #135), and its page
 * used to type it into the session as soon as one was open again, restart or
 * not. Like every other message that never went in, one left over from
 * another run is now the person's: Send, Copy or Discard, on the card, and a
 * row in the Inbox. A review that settles while Plyloft runs still goes in by
 * itself, a session resumed in this run included.
 */
import type { KanbanCard } from "../ipc";
import { builderNeverStarted, verdictOwed, type VerdictOwed } from "../lib/challengerReview";
import { builderVerdictCopied, builderVerdictDiscarded } from "../lib/undeliveredIpc";
import { withdrawVerdict, type VerdictDelivery } from "../lib/verdictDelivery";
import { useBuilder } from "./builderStore";
import { useKanban } from "./kanbanStore";
import { pushToast } from "./toastStore";
import { mayTellBuilder } from "./unsentStore";

const boardsSeen = new Set<string>();

/** The reviews already owed when their board was first read here: what the
 *  board says, never a clock. Not one of a Builder that never started: its
 *  first session is started for it, on the person's press. */
export function lookForLeftOverVerdicts(): void {
  const { verdictDelivery } = useBuilder.getState();
  const found: Record<string, VerdictDelivery> = {};
  for (const [ws, board] of Object.entries(useKanban.getState().byWorkspace)) {
    if (!board?.loaded || board.loadFailed || boardsSeen.has(ws)) continue;
    boardsSeen.add(ws);
    for (const { id, builder } of board.cards) {
      const at = builder?.undeliveredVerdict?.at;
      if (at == null || builderNeverStarted(builder) || verdictDelivery[id]?.at === at) continue;
      if (builder?.copiedVerdict === at || builder?.discardedVerdict === at) continue;
      found[id] = { at, ptyId: "", state: "left", leftOver: true };
    }
  }
  if (Object.keys(found).length) useBuilder.setState((s) => ({ verdictDelivery: { ...s.verdictDelivery, ...found } }));
}

/** The review of this card that waits for the person, or null. */
export function leftOverVerdict(card: KanbanCard): VerdictOwed | null {
  if (!card.builder?.undeliveredVerdict || !mayTellBuilder(card)) return null;
  const owed = verdictOwed(card.builder, useBuilder.getState().verdictDelivery[card.id], Boolean(card.prReview));
  return owed?.leftOver && (owed.delivery === "left" || owed.delivery === "failed") ? owed : null;
}

function setDelivery(cardId: string, delivery: VerdictDelivery | null): void {
  useBuilder.setState((s) => {
    const verdictDelivery = { ...s.verdictDelivery };
    if (delivery) verdictDelivery[cardId] = delivery;
    else delete verdictDelivery[cardId];
    return { verdictDelivery };
  });
}

/** Its text is in the clipboard: the person sends it. */
export function copiedLeftOverVerdict(card: KanbanCard, owed: VerdictOwed): void {
  if (leftOverVerdict(card)?.at !== owed.at) return;
  setDelivery(card.id, { at: owed.at, ptyId: "", state: "copied", copiedAt: Date.now() });
  void builderVerdictCopied(card.workspaceId, card.id, owed.at, true)
    .then(() => useKanban.getState().loadFromDisk(card.workspaceId, true))
    .catch((e) => console.warn("builder: the copied review wasn't recorded on the card", e));
}

/** The card's Discard: remembered on the card, so the next start doesn't ask. */
export async function discardLeftOverVerdict(card: KanbanCard, owed: VerdictOwed): Promise<void> {
  const settled = withdrawVerdict(card.id, owed.at);
  try {
    await builderVerdictDiscarded(card.workspaceId, card.id, owed.at);
    await useKanban.getState().loadFromDisk(card.workspaceId, true);
  } catch (e) {
    pushToast({
      kind: "error",
      title: "The review wasn't discarded",
      body: "It's still on the card. Try again; Details has the reason.",
      details: String(e),
    });
    return;
  } finally {
    settled();
  }
  // Only now: until the card says it was discarded, it stays the person's.
  if (useBuilder.getState().verdictDelivery[card.id]?.at === owed.at) setDelivery(card.id, null);
}

/** Tests only. */
export function resetLeftOverVerdictsForTests(): void {
  boardsSeen.clear();
}
