/** 1.186.0: what a card itself records for its Builder and that waits for the
 *  session's prompt: the checks' result and the Reviewer's findings. They are
 *  in no queue, so every sign of a waiting message (the card's sentence, the
 *  count on the session and the sidebar, the sheets that close) asks here. */
import { useMemo } from "react";
import type { KanbanCard } from "../ipc";
import { verdictOwed } from "../lib/challengerReview";
import { heldMessagesLine } from "../lib/quitGuard";
import { verdictSendsItself } from "../lib/verdictDelivery";
import { heldMessageCount, takeWaitingMessage, useBuilder } from "./builderStore";
import { checksResultWaits, takeChecksResult, useChecksDelivery } from "./checksDelivery";
import { useKanban } from "./kanbanStore";
import { checksOwedNow, checksSpokenFor, mayTellBuilder, useChecksLeftOver, useUnsent } from "./unsentStore";

export type DueMessage = { about: "checks" | "review"; text: string };

/** Those that go in by themselves once the prompt is free. One kept elsewhere
 *  (a queue, "unsent" on the card) is counted there, never here too. */
export function dueMessagesOf(card: KanbanCard | null | undefined): DueMessage[] {
  if (!card?.builder?.ptyId || !mayTellBuilder(card)) return [];
  const due: DueMessage[] = [];
  const checks = checksOwedNow(card);
  if (checks && !checks.ask && checksResultWaits(card.id, checks.runId) && !checksSpokenFor(useUnsent.getState().list, card)) {
    due.push({ about: "checks", text: checks.message });
  }
  const verdict = verdictOwed(card.builder, useBuilder.getState().verdictDelivery[card.id], Boolean(card.prReview));
  if (verdict && verdictSendsItself(verdict)) due.push({ about: "review", text: verdict.message });
  return due;
}

export function useDueMessages(card: KanbanCard | null | undefined): DueMessage[] {
  const id = card?.id ?? "";
  useChecksDelivery((s) => s.byCard[id]);
  useChecksLeftOver((s) => s.runs);
  useUnsent((s) => s.list);
  useBuilder((s) => s.verdictDelivery[id]);
  return dueMessagesOf(card);
}

/** How many wait, by card id: a new function whenever that may have changed. */
export function useDueCount(cards: readonly KanbanCard[]): (cardId: string) => number {
  const sent = useChecksDelivery((s) => s.byCard);
  const runs = useChecksLeftOver((s) => s.runs);
  const list = useUnsent((s) => s.list);
  const verdicts = useBuilder((s) => s.verdictDelivery);
  return useMemo(
    () => (cardId: string) => dueMessagesOf(cards.find((c) => c.id === cardId)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cards, sent, runs, list, verdicts],
  );
}

/** The person copied it to send it themselves. False: it no longer waits. */
export async function takeDueMessage(card: KanbanCard, text: string): Promise<boolean> {
  return (await takeChecksResult(card, text)) || takeWaitingMessage(card.workspaceId, card.id, text);
}

/** For a sheet that closes Plyloft: the messages that wait, and those of all
 *  that can't be kept. */
export function messagesNow(): { messages: number; messagesLost: number } {
  const { list, cantKeep } = useUnsent.getState();
  const cards = Object.values(useKanban.getState().byWorkspace).flatMap((w) => w?.cards ?? []);
  const due = cards.reduce((n, card) => n + dueMessagesOf(card).length, 0);
  return { messages: heldMessageCount() + due + list.filter((m) => cantKeep.has(m.id)).length, messagesLost: cantKeep.size };
}
export function heldLineNow(): string | null {
  const { messages, messagesLost } = messagesNow();
  return heldMessagesLine(messages, messagesLost);
}
