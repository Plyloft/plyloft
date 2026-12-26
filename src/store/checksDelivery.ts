/**
 * 1.186.0: the checks' result, typed into the card's Builder once — for every
 * card with a session open here, its page open or not. It was the card page's
 * job, so a card closed while its checks ran never told its Builder.
 *
 * The card owes it (`undeliveredChecks`, saved with the result) until the
 * write landed and the card was told. A write that landed is never repeated:
 * only its record is tried again. A result left over from another run of
 * Plyloft, or from a session that ended, is never sent by itself: the card
 * shows it (`UnsentChecks`).
 */
import { create } from "zustand";
import type { KanbanCard } from "../ipc";
import type { ChecksOwed } from "../lib/checksDelivery";
import { builderChecksDelivered, builderChecksTyping } from "../lib/undeliveredIpc";
import { isBoxNotFree } from "../lib/writeAtFreeBox";
import {
  ensureBuilderRuntime,
  lookForWaiting,
  sessionForMessage,
  sessionTakesMessage,
  useBuilder,
  writePaste,
} from "./builderStore";
import { useKanban } from "./kanbanStore";
import { lookForLeftOverVerdicts, resetLeftOverVerdictsForTests } from "./leftOverVerdicts";
import { pushToast } from "./toastStore";
import { checksOwedNow, checksSpokenFor, dropUnsent, lookForLeftOverChecks, resetLeftOverForTests, useUnsent } from "./unsentStore";

/** `waits`: found that it can't go in yet; kept while it is tried again, so
 *  what the card says of it doesn't come and go. */
type Sent = { runId: string; state: "waiting" | "sending" | "sent" | "failed"; waits?: boolean; tries: number; triedAt: number };

/** What happened to each card's owed result here, by card id. In memory. */
export const useChecksDelivery = create<{ byCard: Record<string, Sent | undefined> }>(() => ({ byCard: {} }));

const TICK_MS = 2_000;
const RECORD_TRIES = 5;
/** Cards whose own "send the failing checks" is on its way. */
const replaced = new Set<string>();

function note(cardId: string, sent: Sent | undefined): void {
  useChecksDelivery.setState((s) => ({ byCard: { ...s.byCard, [cardId]: sent } }));
}

const cardNow = (workspaceId: string, cardId: string): KanbanCard | null =>
  useKanban.getState().byWorkspace[workspaceId]?.cards.find((c) => c.id === cardId) ?? null;

const owedNow = (card: Pick<KanbanCard, "workspaceId" | "id">): ChecksOwed | null => {
  const now = cardNow(card.workspaceId, card.id);
  return now && checksOwedNow(now);
};

async function record(card: KanbanCard, runId: string, tries: number): Promise<void> {
  note(card.id, { runId, state: "sent", tries: tries + 1, triedAt: Date.now() });
  try {
    await builderChecksDelivered(card.workspaceId, card.id, runId);
  } catch (e) {
    console.warn("builder: the delivered checks result wasn't recorded on the card", e);
    return;
  }
  await useKanban.getState().loadFromDisk(card.workspaceId, true);
}

/** Each card's send under way. */
const sending = new Map<string, Promise<boolean>>();
/** Type it in, if the session takes it now. True once it is in. */
async function send(card: KanbanCard, owed: ChecksOwed): Promise<boolean> {
  const under = sendOnce(card, owed);
  sending.set(card.id, under);
  try {
    return await under;
  } finally {
    if (sending.get(card.id) === under) sending.delete(card.id);
  }
}

async function sendOnce(card: KanbanCard, owed: ChecksOwed): Promise<boolean> {
  // In doubt from an earlier try: stays so, whatever this one does. Marked
  // again all the same: that try's mark may never have reached the disk.
  const was = useChecksDelivery.getState().byCard[card.id];
  const failed = was?.runId === owed.runId && was.state === "failed" ? was : undefined;
  const doubt = owed.tried || failed !== undefined;
  // Not now. One the person must send is on the card already.
  const refused = () => {
    const waits = !owed.ask && !failed && owedNow(card)?.runId === owed.runId;
    const said = useChecksDelivery.getState().byCard[card.id];
    if (waits && said?.state === "waiting" && said.runId === owed.runId) return false;
    note(card.id, waits ? { runId: owed.runId, state: "waiting", waits, tries: 0, triedAt: Date.now() } : failed);
    return false;
  };
  const session = sessionForMessage(card.workspaceId, card.id);
  if (!session?.idle) return refused();
  let marking: Promise<void> = Promise.resolve();
  // On the card before the first key, as every other message.
  const typing = (on: boolean) =>
    doubt && !on ? Promise.resolve() : (marking = marking.catch(() => {}).then(() => builderChecksTyping(card.workspaceId, card.id, owed.runId, on)));
  // Taken before the first wait: one at a time for each card.
  note(card.id, { runId: owed.runId, state: "sending", waits: was?.runId === owed.runId && was.waits, tries: 0, triedAt: Date.now() });
  try {
    const takes = await sessionTakesMessage(card.id, session.ptyId);
    // The look took a moment: newer checks, newer work or a ship drop it.
    if (!takes || owedNow(card)?.runId !== owed.runId || sessionForMessage(card.workspaceId, card.id)?.ptyId !== session.ptyId) {
      return refused();
    }
    await writePaste(session.ptyId, owed.message, typing);
  } catch (e) {
    if (isBoxNotFree(e)) return refused();
    // It may be there in part: never typed again by itself.
    console.warn("builder: the checks result didn't go in", e);
    note(card.id, { runId: owed.runId, state: "failed", tries: 0, triedAt: Date.now() });
    return false;
  }
  dropUnsent((m) => m.sessionKey === card.id && m.origin === "checks-fix");
  await record(card, owed.runId, 0);
  return true;
}

/** One card: send what it owes, or record again what went in. */
export async function stepChecksDelivery(card: KanbanCard, now = Date.now()): Promise<void> {
  lookForLeftOverChecks();
  const owed = checksOwedNow(card);
  // The person's own "send the failing checks" waits on the card for them.
  if (!owed || replaced.has(card.id) || checksSpokenFor(useUnsent.getState().list, card)) return;
  const was = useChecksDelivery.getState().byCard[card.id];
  if (was?.runId === owed.runId && was.state !== "waiting") {
    if (was.state === "sent" && was.tries < RECORD_TRIES && now - was.triedAt >= TICK_MS) await record(card, owed.runId, was.tries);
    return;
  }
  if (owed.ask || !card.builder?.ptyId) return;
  ensureBuilderRuntime(card);
  await send(card, owed);
}

/** The card's Send. The person is answered either way. */
export async function sendChecksResult(card: KanbanCard): Promise<void> {
  const owed = owedNow(card);
  const state = useChecksDelivery.getState().byCard[card.id];
  if (!owed || (state?.runId === owed.runId && (state.state === "sending" || state.state === "sent"))) return;
  ensureBuilderRuntime(card);
  if (await send(card, owed)) return;
  if (useChecksDelivery.getState().byCard[card.id]?.state === "failed") {
    pushToast({
      kind: "error",
      title: "The checks' result didn't reach the Builder",
      body: "It's still on the card. Look at the session before you send it again: part of it may be there.",
    });
    return;
  }
  pushToast({
    kind: "warn",
    title: "The checks' result wasn't sent",
    body: "The Builder isn't at an empty prompt. The result is still on the card: send it once the Builder is.",
  });
}

/** The card's Discard: nobody needs to hear it any more. */
export async function discardChecksResult(card: Pick<KanbanCard, "id" | "workspaceId">, runId: string): Promise<void> {
  try {
    await builderChecksDelivered(card.workspaceId, card.id, runId);
    await useKanban.getState().loadFromDisk(card.workspaceId, true);
  } catch (e) {
    pushToast({
      kind: "error",
      title: "The checks' result wasn't discarded",
      body: "It's still on the card. Try again; Details has the reason.",
      details: String(e),
    });
  }
}

/** The person sends the failing checks themselves: the result doesn't go in
 *  beside it, and nothing owes it once theirs went. */
export async function insteadOfChecksResult<T extends string>(card: KanbanCard, press: () => Promise<T>): Promise<T> {
  replaced.add(card.id);
  // The run pressed about: one that ends meanwhile is news of its own.
  const run = owedNow(card)?.runId;
  try {
    const outcome = await press();
    if (outcome === "sent" && run) await discardChecksResult(card, run);
    return outcome;
  } finally {
    replaced.delete(card.id);
  }
}

/** This run's result was found not to go in yet, and waits for the prompt. */
export function checksResultWaits(cardId: string, runId: string): boolean {
  const sent = useChecksDelivery.getState().byCard[cardId];
  return sent?.runId === runId && sent.waits === true && !replaced.has(cardId);
}

/** The person copied `text` to send it themselves. False: it isn't the result
 *  that waits. */
export async function takeChecksResult(card: KanbanCard, text: string): Promise<boolean> {
  while (sending.has(card.id)) await sending.get(card.id);
  const owed = owedNow(card);
  if (!owed || owed.message !== text || !checksResultWaits(card.id, owed.runId)) return false;
  // Not typed too while the card is told.
  note(card.id, { runId: owed.runId, state: "failed", tries: 0, triedAt: Date.now() });
  await discardChecksResult(card, owed.runId);
  return true;
}

/** When each card's session was last looked at for what waits there. */
const lookedAt = new Map<string, number>();

/** One card: what it owes goes in, or the look at its session finds why not. */
export async function stepCard(card: KanbanCard): Promise<void> {
  lookForLeftOverVerdicts();
  if (card.builder?.undeliveredChecks) await stepChecksDelivery(card);
  const c = cardNow(card.workspaceId, card.id);
  if (!c?.builder?.ptyId || !(c.builder.undeliveredChecks || c.builder.undeliveredVerdict)) return;
  // A free prompt is looked at by the send itself.
  const session = sessionForMessage(c.workspaceId, c.id);
  if (!session || session.idle || Date.now() - (lookedAt.get(c.id) ?? 0) < TICK_MS) return;
  lookedAt.set(c.id, Date.now());
  await lookForWaiting(c.id, session.ptyId);
}

function stepAll(): void {
  for (const board of Object.values(useKanban.getState().byWorkspace)) {
    for (const card of board?.cards ?? []) if (card.builder?.undeliveredChecks || card.builder?.undeliveredVerdict) void stepCard(card);
  }
}

let started = false;
let pending: ReturnType<typeof setTimeout> | null = null;

/** Started once, at launch (`App.tsx`). */
export function startChecksDelivery(): void {
  if (started) return;
  started = true;
  const schedule = () => {
    pending ??= setTimeout(() => {
      pending = null;
      stepAll();
    }, 200);
  };
  lookForLeftOverVerdicts();
  useKanban.subscribe((s, prev) => {
    if (s.byWorkspace === prev.byWorkspace) return;
    // Now: a session that ended may be replaced before the next step, and
    // the card's page sends a review as soon as it is drawn.
    lookForLeftOverChecks();
    lookForLeftOverVerdicts();
    schedule();
  });
  useBuilder.subscribe(schedule);
  setInterval(schedule, TICK_MS);
}

/** Tests only. */
export function resetChecksDeliveryForTests(): void {
  replaced.clear();
  lookedAt.clear();
  resetLeftOverForTests();
  resetLeftOverVerdictsForTests();
  useChecksDelivery.setState({ byCard: {} });
}
