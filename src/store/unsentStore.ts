/** 1.186.0: Plyloft's messages a Builder never took, as its card and the
 *  Inbox show them: left over from another run of Plyloft, or from a session
 *  that ended. `heldMessages.ts` fills it and keeps it on disk; nothing here
 *  is ever sent by itself. */
import { create } from "zustand";
import type { KanbanCard } from "../ipc";
import { checksOwed, type ChecksOwed } from "../lib/checksDelivery";
import { heldMessagesLine } from "../lib/quitGuard";
import type { HeldMessage } from "../lib/heldMessagesIpc";
import { parseLaneKey } from "../lib/buildBoth";
import { heldMessageCount } from "./builderStore";
import { useKanban } from "./kanbanStore";

/** `cantKeep`: the ids of those, here or still waiting, that didn't fit on
 *  disk: they are lost once Plyloft closes. */
export const useUnsent = create<{ list: readonly HeldMessage[]; cantKeep: ReadonlySet<string> }>(() => ({ list: [], cantKeep: new Set() }));

/** For a sheet that closes Plyloft: the messages that wait, and those of all
 *  that can't be kept. */
export function messagesNow(): { messages: number; messagesLost: number } {
  const { list, cantKeep } = useUnsent.getState();
  return { messages: heldMessageCount() + list.filter((m) => cantKeep.has(m.id)).length, messagesLost: cantKeep.size };
}
export function heldLineNow(): string | null {
  const { messages, messagesLost } = messagesNow();
  return heldMessagesLine(messages, messagesLost);
}

export function dropUnsent(over: (m: HeldMessage) => boolean): void {
  const { list } = useUnsent.getState();
  if (list.some(over)) useUnsent.setState({ list: list.filter((m) => !over(m)) });
}

/** The failing checks the person sent, and the result the card still owes the
 *  Builder: one thing, shown and settled once. Not a later run's result. */
export function speaksForChecks(m: HeldMessage, card: KanbanCard): boolean {
  const owed = card.builder?.undeliveredChecks;
  if (m.origin !== "checks-fix" || m.sessionKey !== card.id || !owed) return false;
  return m.follow?.run ? m.follow.run === owed.verifyRunId : m.at >= owed.at;
}
export function checksSpokenFor(list: readonly HeldMessage[], card: KanbanCard): boolean {
  return list.some((m) => speaksForChecks(m, card));
}

/** The session a message goes to when the person sends it: the chosen build is
 *  the card's Builder now, and the other has none (null). */
export function keyToSend(m: Pick<HeldMessage, "sessionKey">, card: Pick<KanbanCard, "id" | "buildBoth">): string | null {
  const lane = parseLaneKey(m.sessionKey)?.lane;
  const outcome = card.buildBoth?.outcome;
  if (!lane || (card.buildBoth && !outcome)) return m.sessionKey;
  return outcome?.kind === "picked" && outcome.lane === lane ? card.id : null;
}

/** A card with a Builder to tell: not archived, not shipped, not moved back
 *  without one. The card and the Inbox go by the same rule; what waits for
 *  another card stays on disk, and shows again if the card comes back. */
export function mayTellBuilder(card: Pick<KanbanCard, "archived" | "shipStatus" | "builder" | "buildBoth">): boolean {
  return !card.archived && card.shipStatus !== "shipped" && (card.builder != null || (card.buildBoth != null && !card.buildBoth.outcome));
}

/** The runs whose result was already unsent when their board was first read
 *  here, or whose session ended before it went: another session never hears of
 *  them by itself. In memory; what the board says, never a clock. */
export const useChecksLeftOver = create<{ runs: ReadonlySet<string> }>(() => ({ runs: new Set() }));
const boardsSeen = new Set<string>();
export function lookForLeftOverChecks(): void {
  const found: string[] = [];
  const { runs } = useChecksLeftOver.getState();
  for (const [ws, board] of Object.entries(useKanban.getState().byWorkspace)) {
    if (!board?.loaded || board.loadFailed) continue;
    const first = !boardsSeen.has(ws);
    boardsSeen.add(ws);
    for (const { builder } of board.cards) {
      const run = builder?.undeliveredChecks?.verifyRunId;
      if (run && (first || !builder.ptyId) && !runs.has(run)) found.push(run);
    }
  }
  if (found.length) useChecksLeftOver.setState({ runs: new Set([...runs, ...found]) });
}
export function checksOwedNow(card: Pick<KanbanCard, "builder" | "verifyHistory">): ChecksOwed | null {
  return checksOwed(card, (run) => useChecksLeftOver.getState().runs.has(run));
}

/** Tests only. */
export function resetLeftOverForTests(): void {
  boardsSeen.clear();
  useChecksLeftOver.setState({ runs: new Set() });
}
