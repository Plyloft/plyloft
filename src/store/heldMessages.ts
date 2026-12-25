/**
 * 1.186.0: Plyloft's messages to a Builder survive a quit and a crash.
 *
 * What waits for a session's empty prompt is mirrored to disk
 * (`held_messages.rs`) while it waits and until its write is done. One left
 * over, by another run of Plyloft or by a session that ended or was replaced
 * (Close, Start fresh, Continue on), is on its card and in the Inbox with
 * Send, Copy and Discard: it never goes in by itself. A later message of the
 * same kind that went in replaces it (`replacesEarlier`), so nothing is said
 * to a Builder twice.
 */
import type { KanbanCard } from "../ipc";
import { cardIdOfSessionKey } from "../lib/buildBoth";
import { followOf, forgetOrigin, originOf, replacesEarlier, unsentLine } from "../lib/heldOrigins";
import { heldMessagesLoad, heldMessagesProjects, heldMessagesSave, type HeldMessage } from "../lib/heldMessagesIpc";
import { heldMessagesLine } from "../lib/quitGuard";
import type { WaitingSession } from "../lib/needsYou";
import { ALREADY_DELIVERING_ERROR, ensureBuilderRuntime, followSent, NOT_AT_PROMPT_ERROR, onHeldMessages, untakenMessages, useBuilder } from "./builderStore";
import { confirmChoice } from "./confirmStore";
import { discardChecksResult } from "./checksDelivery";
import { dueMessagesOf } from "./dueMessages";
import { useKanban } from "./kanbanStore";
import { leftOverVerdict } from "./leftOverVerdicts";
import { pushToast } from "./toastStore";
import { checksOwedNow, checksSpokenFor, dropUnsent, keyToSend, mayTellBuilder, speaksForChecks, useUnsent } from "./unsentStore";
import { useWorkspaces } from "./workspaceStore";

export { useUnsent } from "./unsentStore";

/** This run's, while no session has taken them. */
let waiting: HeldMessage[] = [];
/** Marked as being typed by the write under way. */
const typing = new Set<string>();

let loaded = false;
const NONE = "[]";
let saved = NONE;
let running = false;
let saving: Promise<void> = Promise.resolve();

const stateOf = (list: readonly HeldMessage[]) => JSON.stringify(list.map((m) => [m.id, m.why ?? "", m.tried === true]));
const everything = () => [...useUnsent.getState().list, ...waiting];

/** Said once for each: it is still here, only a quit would lose it. */
const toldTooLong = new Set<string>();
function tellTooLong(ids: readonly string[]): void {
  const { cantKeep } = useUnsent.getState();
  if (ids.length !== cantKeep.size || ids.some((id) => !cantKeep.has(id))) useUnsent.setState({ cantKeep: new Set(ids) });
  const news = ids.filter((id) => !toldTooLong.has(id));
  if (!news.length) return;
  for (const id of news) toldTooLong.add(id);
  const cards = everything().filter((m) => news.includes(m.id)).map((m) => cardOf(m)?.title);
  const names = [...new Set(cards.filter((t) => t !== undefined))].map((t) => `“${t}”`).join(", ");
  const one = news.length === 1;
  pushToast({
    kind: "warn",
    title: one ? "A message can't be kept" : `${news.length} messages can't be kept`,
    body: `${one ? "It's" : "They're"} still here${names ? `, on ${names}` : ""}, but lost once Plyloft closes.`,
  });
}

async function saveAll(): Promise<void> {
  try {
    for (;;) {
      const all = everything();
      const next = stateOf(all);
      if (next === saved) return;
      tellTooLong((await heldMessagesSave(all)) ?? []);
      saved = next;
    }
  } catch {
    // Tried again at the next change or tick. Never the text in a log.
    console.warn("held messages: not saved");
  } finally {
    // In the same step as the last look: a change after it starts a new save.
    running = false;
  }
}
function save(): Promise<void> {
  if (!loaded) return Promise.resolve();
  if (!running) {
    running = true;
    saving = saveAll();
  }
  return saving;
}

function dropWaiting(over: (m: HeldMessage) => boolean): void {
  for (const m of waiting) if (over(m)) forgetOrigin(m.sessionKey, m.text);
  waiting = waiting.filter((m) => !over(m));
}

/** Follow what waits now. */
export function syncHeldMessages(now = Date.now()): void {
  const known = new Set(waiting);
  const here: HeldMessage[] = [];
  for (const [key, rt] of Object.entries(useBuilder.getState().byCard)) {
    for (const text of untakenMessages(key)) {
      const was = [...known].find((m) => m.sessionKey === key && m.text === text && m.ptyId === rt.ptyId);
      if (was) {
        known.delete(was);
        here.push(was);
        continue;
      }
      const origin = originOf(key, text);
      if (origin === null) continue;
      here.push({ id: crypto.randomUUID(), workspaceId: rt.workspaceId, sessionKey: key, ptyId: rt.ptyId, text, origin, at: now, follow: followOf(key, text) });
      // The person sent the same again: the one left over is this one.
      dropUnsent((m) => m.sessionKey === key && m.text === text);
    }
  }
  waiting = here;
  // Gone from the queue without word that they went in: their session ended
  // (closed, or replaced by another), or the write failed. They stay on the
  // card for the person: the next session never gets them by itself.
  if (known.size) {
    const live = new Set(Object.values(useBuilder.getState().byCard).map((rt) => rt.ptyId));
    const left = [...known].map((m) => ({ ...m, why: live.has(m.ptyId) ? ("failed" as const) : ("ended" as const) }));
    useUnsent.setState({ list: [...useUnsent.getState().list, ...left] });
  }
  prune();
  void save();
}

/** They went in, or the person took them to send: nothing owes them. */
function taken(key: string, texts: readonly string[], origin?: string): void {
  const ids = new Set<string>();
  const all = everything();
  for (const text of texts) {
    const about = origin ?? originOf(key, text);
    const m = all.find((w) => w.sessionKey === key && w.text === text && !ids.has(w.id));
    if (m) ids.add(m.id);
    // An earlier one of the same kind, never sent, says nothing more.
    if (replacesEarlier(about)) for (const u of useUnsent.getState().list) if (u.sessionKey === key && u.origin === about) ids.add(u.id);
    forgetOrigin(key, text);
  }
  if (!ids.size) return;
  dropWaiting((m) => ids.has(m.id));
  dropUnsent((m) => ids.has(m.id));
  void save();
}

/** `on`: the first key is about to go in. On disk before it does, so a crash
 *  from here on doesn't read as "never sent". Off: nothing was typed. */
async function markTyping(key: string, texts: readonly string[], on: boolean): Promise<void> {
  const left = [...texts];
  const mark = (m: HeldMessage): HeldMessage => {
    const i = m.sessionKey === key ? left.indexOf(m.text) : -1;
    if (i < 0) return m;
    left.splice(i, 1);
    if (on) {
      // Already in doubt from an earlier try: stays so, whatever this one does.
      if (m.tried) {
        typing.delete(m.id);
        return m;
      }
      typing.add(m.id);
      return { ...m, tried: true };
    }
    return typing.delete(m.id) ? { ...m, tried: false } : m;
  };
  waiting = waiting.map(mark);
  const { list } = useUnsent.getState();
  const next = list.map(mark);
  if (next.some((m, i) => m !== list[i])) useUnsent.setState({ list: next });
  await save();
}

/** The words of a sheet that closes the card's session, with the messages
 *  that wait there. */
export function closeSessionBody(cardId: string, body: string): string {
  const { cantKeep } = useUnsent.getState();
  const lost = waiting.filter((m) => m.sessionKey === cardId && cantKeep.has(m.id)).length;
  const card = Object.values(useKanban.getState().byWorkspace).flatMap((w) => w?.cards ?? []).find((c) => c.id === cardId);
  const waits = heldMessagesLine(untakenMessages(cardId).length + dueMessagesOf(card).length, lost);
  return waits ? `${body} ${waits}` : body;
}

const cardOf = (m: HeldMessage): KanbanCard | undefined =>
  useKanban.getState().byWorkspace[m.workspaceId]?.cards.find((c) => c.id === cardIdOfSessionKey(m.sessionKey));

/** The cards of these messages seen on their board, by `ws::card`. */
const cardsSeen = new Set<string>();
const cardKey = (m: HeldMessage) => `${m.workspaceId}::${cardIdOfSessionKey(m.sessionKey)}`;

/** A card that is gone (with its project, or by itself) or shipped has no
 *  Builder to tell. Gone is seen here and then not: one a board opened
 *  without (its file couldn't be read) leaves its messages in the Inbox. */
function prune(): void {
  for (const m of everything()) if (cardOf(m)) cardsSeen.add(cardKey(m));
  const { workspaces, loaded: known } = useWorkspaces.getState();
  dropUnsent((m) => {
    if (known && !workspaces.some((w) => w.id === m.workspaceId)) return true;
    const board = useKanban.getState().byWorkspace[m.workspaceId];
    if (!board?.loaded || board.loadFailed) return false;
    const card = cardOf(m);
    return card ? card.shipStatus === "shipped" : cardsSeen.has(cardKey(m));
  });
}

export function discardUnsent(m: HeldMessage): void {
  const card = cardOf(m);
  const run = card && speaksForChecks(m, card) ? card.builder?.undeliveredChecks?.verifyRunId : null;
  dropUnsent((u) => u.id === m.id);
  void save();
  if (card && run) void discardChecksResult(card, run);
}

/** The Inbox's press on a message whose card isn't on the board. */
export async function readLostMessage(id: string): Promise<void> {
  const m = useUnsent.getState().list.find((u) => u.id === id);
  if (!m) return;
  const answer = await confirmChoice({ title: "A message for the Builder", body: unsentLine(m), text: m.text, confirmLabel: "Copy", altLabel: "Discard", cancelLabel: "Close", asIs: true });
  if (answer === "alt") discardUnsent(m);
  if (answer !== "confirm") return;
  try {
    await navigator.clipboard.writeText(m.text);
  } catch {
    pushToast({ kind: "error", title: "The message couldn't be copied", body: "It's still in the Inbox. Select its text and copy it." });
    return;
  }
  pushToast({ kind: "info", title: "Message copied", body: "It stays in the Inbox until you discard it." });
}

/** The card's Send: only into an empty prompt, and only once. */
export async function sendUnsent(unsent: HeldMessage): Promise<void> {
  const card = cardOf(unsent);
  const key = card ? keyToSend(unsent, card) : unsent.sessionKey;
  if (!key) return;
  // The chosen build's is the card's from here on, its mark included.
  const m = { ...unsent, sessionKey: key };
  if (key !== unsent.sessionKey) useUnsent.setState((s) => ({ list: s.list.map((u) => (u.id === m.id ? m : u)) }));
  if (card && key === card.id) ensureBuilderRuntime(card);
  try {
    const sent = useBuilder.getState().deliverWhenIdle(key, m.text, undefined, `unsent:${m.id}`, { noHold: true });
    if (!sent) throw new Error(NOT_AT_PROMPT_ERROR);
    await sent;
    discardUnsent(m);
    if (m.follow) await followSent(m.workspaceId, key, m.follow, m.text);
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

/** One Inbox row per card with something nobody sent: messages, the checks'
 *  result or the Reviewer's findings, left over from another run. */
export function unsentRows(
  list: readonly HeldMessage[],
  boards: ReturnType<typeof useKanban.getState>["byWorkspace"],
): WaitingSession[] {
  const rows = new Map<string, WaitingSession>();
  const add = (card: KanbanCard, at: number, vendor: "claude" | "codex" | undefined, maybe = false) => {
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
      unsentMaybe: maybe || was?.unsentMaybe === true,
    });
  };
  for (const m of list) {
    const card = boards[m.workspaceId]?.cards.find((c) => c.id === cardIdOfSessionKey(m.sessionKey));
    const maybe = m.tried === true || m.why === "failed";
    if (card && mayTellBuilder(card)) add(card, m.at, card.builder?.vendor, maybe);
    if (card || !boards[m.workspaceId]?.loaded) continue;
    const id = `unsent:${m.workspaceId}:lost:${m.id}`;
    const target = { kind: "card" as const, cardId: cardIdOfSessionKey(m.sessionKey) };
    rows.set(id, { id, workspaceId: m.workspaceId, agent: "Claude", where: "", since: m.at, target, question: "unsent", unsent: 1, unsentMaybe: maybe, lost: m.id });
  }
  for (const board of Object.values(boards)) {
    for (const card of board?.cards ?? []) {
      const left = leftOverVerdict(card);
      if (left) add(card, left.at, card.builder?.vendor, left.tried || left.delivery === "failed");
      if (!card.builder?.undeliveredChecks || !mayTellBuilder(card) || checksSpokenFor(list, card)) continue;
      const owed = checksOwedNow(card);
      if (owed?.ask) add(card, card.builder.undeliveredChecks.at, card.builder.vendor, owed.tried);
    }
  }
  return [...rows.values()];
}

async function load(): Promise<void> {
  try {
    const list = (await heldMessagesLoad()) ?? [];
    useUnsent.setState({ list });
    saved = stateOf(list);
    loaded = true;
  } catch {
    console.warn("held messages: not read");
  }
}

/** The boards of the projects not opened yet that hold something unsent, so
 *  the Inbox names their cards from the launch on. */
export async function readTheirBoards(): Promise<void> {
  const { workspaces } = useWorkspaces.getState();
  const boards = useKanban.getState().byWorkspace;
  const ids = workspaces.map((w) => w.id).filter((id) => !boards[id]?.loaded);
  try {
    for (const id of (ids.length ? await heldMessagesProjects(ids) : null) ?? []) await useKanban.getState().loadFromDisk(id);
  } catch {
    console.warn("held messages: a project's board wasn't read");
  }
}

let started = false;
/** Started once, at launch (`App.tsx`). */
export async function startHeldMessages(): Promise<void> {
  if (started) return;
  started = true;
  onHeldMessages({ taken, typing: markTyping, left: () => syncHeldMessages() });
  useUnsent.subscribe(() => void save());
  useBuilder.subscribe((s, prev) => {
    if (s.byCard !== prev.byCard) syncHeldMessages();
  });
  setInterval(() => {
    if (!loaded) void load();
    else if (waiting.length || useUnsent.getState().list.length || saved !== NONE) syncHeldMessages();
  }, 2_000);
  await load();
  syncHeldMessages();
  if (useWorkspaces.getState().loaded) void readTheirBoards();
  else {
    const stop = useWorkspaces.subscribe((s) => {
      if (!s.loaded) return;
      stop();
      void readTheirBoards();
    });
  }
}

/** Tests only. */
export async function reloadHeldMessagesForTests(): Promise<void> {
  waiting = [];
  typing.clear();
  toldTooLong.clear();
  cardsSeen.clear();
  loaded = false;
  useUnsent.setState({ cantKeep: new Set() });
  await load();
}
