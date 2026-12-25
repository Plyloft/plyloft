/**
 * 1.186.0: Plyloft's messages to a Builder survive a quit and a crash.
 *
 * What waits for a session's empty prompt is mirrored to disk
 * (`held_messages.rs`) while it waits and until its write is done. At the
 * next launch each one is on its card and in the Inbox, with Send, Copy and
 * Discard: nothing left over from another run goes in by itself.
 */
import { create } from "zustand";
import type { KanbanCard } from "../ipc";
import { cardIdOfSessionKey } from "../lib/buildBoth";
import { checksOwed } from "../lib/checksDelivery";
import { APP_STARTED_AT } from "../lib/appStartedAt";
import { forgetOrigin, originOf } from "../lib/heldOrigins";
import { heldMessagesLoad, heldMessagesSave, type HeldMessage } from "../lib/heldMessagesIpc";
import type { WaitingSession } from "../lib/needsYou";
import { ALREADY_DELIVERING_ERROR, ensureBuilderRuntime, NOT_AT_PROMPT_ERROR, onMessagesTaken, untakenMessages, useBuilder } from "./builderStore";
import { discardChecksResult } from "./checksDelivery";
import { useKanban } from "./kanbanStore";
import { pushToast } from "./toastStore";

/** Left over from another run, in order. */
export const useUnsent = create<{ list: readonly HeldMessage[] }>(() => ({ list: [] }));

/** This run's, while no session has taken them. */
let waiting: HeldMessage[] = [];
/** Gone from the queue without word that they went in: a session that ended,
 *  as every one does while Plyloft quits. Let go of only when Plyloft is
 *  still here a while later. */
const goneSince = new Map<string, number>();
export const GONE_MS = 5_000;

let loaded = false;
let saved = "[]";
let saving = false;

async function save(): Promise<void> {
  if (!loaded || saving) return;
  saving = true;
  try {
    for (;;) {
      const all = [...useUnsent.getState().list, ...waiting];
      const next = JSON.stringify(all.map((m) => m.id));
      if (next === saved) return;
      await heldMessagesSave(all);
      saved = next;
    }
  } catch {
    // Tried again at the next change or tick. Never the text in a log.
    console.warn("held messages: not saved");
  } finally {
    saving = false;
  }
}

function drop(ids: ReadonlySet<string>): void {
  for (const m of waiting) if (ids.has(m.id)) forgetOrigin(m.sessionKey, m.text);
  waiting = waiting.filter((m) => !ids.has(m.id));
  for (const id of ids) goneSince.delete(id);
  const { list } = useUnsent.getState();
  if (list.some((m) => ids.has(m.id))) useUnsent.setState({ list: list.filter((m) => !ids.has(m.id)) });
}

/** Follow what waits now. */
export function syncHeldMessages(now = Date.now()): void {
  const known = new Set(waiting);
  const here: HeldMessage[] = [];
  for (const [key, rt] of Object.entries(useBuilder.getState().byCard)) {
    for (const text of untakenMessages(key)) {
      const was = [...known].find((m) => m.sessionKey === key && m.text === text);
      if (was) {
        known.delete(was);
        goneSince.delete(was.id);
        here.push(was);
        continue;
      }
      const origin = originOf(key, text);
      if (origin === null) continue;
      here.push({ id: crypto.randomUUID(), workspaceId: rt.workspaceId, sessionKey: key, ptyId: rt.ptyId, text, origin, at: now });
      // The person sent the same again: the one left over is this one.
      const old = useUnsent.getState().list.filter((m) => m.sessionKey === key && m.text === text);
      if (old.length) drop(new Set(old.map((m) => m.id)));
    }
  }
  const over = new Set<string>();
  for (const m of known) {
    const since = goneSince.get(m.id) ?? now;
    goneSince.set(m.id, since);
    if (now - since >= GONE_MS) over.add(m.id);
    else here.push(m);
  }
  waiting = here;
  if (over.size) drop(over);
  prune();
  void save();
}

/** They went in, or the person took them to send: nothing owes them. */
function taken(key: string, texts: readonly string[]): void {
  const ids = new Set<string>();
  for (const text of texts) {
    const m = waiting.find((w) => w.sessionKey === key && w.text === text && !ids.has(w.id));
    if (m) ids.add(m.id);
  }
  if (ids.size) drop(ids);
  void save();
}

const cardOf = (m: HeldMessage): KanbanCard | undefined =>
  useKanban.getState().byWorkspace[m.workspaceId]?.cards.find((c) => c.id === cardIdOfSessionKey(m.sessionKey));

/** A card that is gone or shipped has no Builder to tell. */
function prune(): void {
  const over = useUnsent.getState().list.filter((m) => {
    if (useKanban.getState().byWorkspace[m.workspaceId]?.loaded !== true) return false;
    const card = cardOf(m);
    return !card || card.shipStatus === "shipped";
  });
  if (over.length) drop(new Set(over.map((m) => m.id)));
}

/** The failing checks the person sent, and the result the card still owes the
 *  Builder: one thing, shown and settled once. */
const speaksForChecks = (m: HeldMessage, card: KanbanCard) => m.origin === "checks-fix" && m.sessionKey === card.id;
export function checksSpokenFor(list: readonly HeldMessage[], card: KanbanCard): boolean {
  return list.some((m) => speaksForChecks(m, card));
}

export function discardUnsent(m: HeldMessage): void {
  drop(new Set([m.id]));
  void save();
  const card = cardOf(m);
  const run = card && speaksForChecks(m, card) ? card.builder?.undeliveredChecks?.verifyRunId : null;
  if (card && run) void discardChecksResult(card, run);
}

/** The card's Send: only into an empty prompt, and only once. */
export async function sendUnsent(m: HeldMessage): Promise<void> {
  const card = cardOf(m);
  if (card && m.sessionKey === card.id) ensureBuilderRuntime(card);
  try {
    const sent = useBuilder.getState().deliverWhenIdle(m.sessionKey, m.text, undefined, `unsent:${m.id}`, { noHold: true });
    if (!sent) throw new Error(NOT_AT_PROMPT_ERROR);
    await sent;
    discardUnsent(m);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    if (why === ALREADY_DELIVERING_ERROR) return;
    if (why === NOT_AT_PROMPT_ERROR) {
      pushToast({
        kind: "warn",
        title: "The message wasn't sent",
        body: "The Builder isn't at an empty prompt. The message is still on the card: send it once the Builder is.",
      });
      return;
    }
    pushToast({
      kind: "error",
      title: "The message didn't reach the Builder",
      body: "It's still on the card. Look at the session before you send it again: part of it may be there.",
    });
  }
}

/** One Inbox row per card with something nobody sent: messages, or the
 *  checks' result, left over from another run. */
export function unsentRows(
  list: readonly HeldMessage[],
  boards: ReturnType<typeof useKanban.getState>["byWorkspace"],
): WaitingSession[] {
  const rows = new Map<string, WaitingSession>();
  const add = (card: KanbanCard, at: number, vendor: "claude" | "codex" | undefined) => {
    const id = `unsent:${card.workspaceId}:${card.id}`;
    const was = rows.get(id);
    rows.set(id, {
      id,
      workspaceId: card.workspaceId,
      agent: vendor === "codex" ? "Codex" : "Claude",
      where: card.title,
      since: Math.min(at, was?.since ?? at),
      target: { kind: "card", cardId: card.id },
      question: "unsent",
      unsent: (was?.unsent ?? 0) + 1,
    });
  };
  for (const m of list) {
    const card = boards[m.workspaceId]?.cards.find((c) => c.id === cardIdOfSessionKey(m.sessionKey));
    if (card) add(card, m.at, card.builder?.vendor);
  }
  for (const board of Object.values(boards)) {
    for (const card of board?.cards ?? []) {
      if (!card.builder?.undeliveredChecks || card.shipStatus === "shipped" || checksSpokenFor(list, card)) continue;
      const owed = checksOwed(card, APP_STARTED_AT);
      if (owed?.ask) add(card, card.builder.undeliveredChecks.at, card.builder.vendor);
    }
  }
  return [...rows.values()];
}

async function load(): Promise<void> {
  try {
    const list = (await heldMessagesLoad()) ?? [];
    useUnsent.setState({ list });
    saved = JSON.stringify(list.map((m) => m.id));
    loaded = true;
  } catch {
    console.warn("held messages: not read");
  }
}

let started = false;
/** Started once, at launch (`App.tsx`). */
export async function startHeldMessages(): Promise<void> {
  if (started) return;
  started = true;
  onMessagesTaken(taken);
  useBuilder.subscribe((s, prev) => {
    if (s.byCard !== prev.byCard) syncHeldMessages();
  });
  setInterval(() => {
    if (!loaded) void load();
    else if (waiting.length || useUnsent.getState().list.length || saved !== "[]") syncHeldMessages();
  }, 2_000);
  await load();
  syncHeldMessages();
}

/** Tests only. */
export async function reloadHeldMessagesForTests(): Promise<void> {
  waiting = [];
  goneSince.clear();
  loaded = false;
  await load();
}
