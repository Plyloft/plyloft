/** 1.186.0: Plyloft's messages a Builder never took, as its card and the
 *  Inbox show them: left over from another run of Plyloft, or from a session
 *  that ended. `heldMessages.ts` fills it and keeps it on disk; nothing here
 *  is ever sent by itself. */
import { create } from "zustand";
import type { KanbanCard } from "../ipc";
import type { HeldMessage } from "../lib/heldMessagesIpc";

export const useUnsent = create<{ list: readonly HeldMessage[] }>(() => ({ list: [] }));

export function dropUnsent(over: (m: HeldMessage) => boolean): void {
  const { list } = useUnsent.getState();
  if (list.some(over)) useUnsent.setState({ list: list.filter((m) => !over(m)) });
}

/** The failing checks the person sent, and the result the card still owes the
 *  Builder: one thing, shown and settled once. Not a later run's result. */
export function speaksForChecks(m: HeldMessage, card: KanbanCard): boolean {
  const owed = card.builder?.undeliveredChecks;
  return m.origin === "checks-fix" && m.sessionKey === card.id && owed != null && m.at >= owed.at;
}
export function checksSpokenFor(list: readonly HeldMessage[], card: KanbanCard): boolean {
  return list.some((m) => speaksForChecks(m, card));
}
