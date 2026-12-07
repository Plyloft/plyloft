// 1.180.0 (E6): Continue on {name} for a card's Builder — the steps, in the
// tile's order (PLAN-1180 E5/E6), each only on the person's press:
//   1. `builder_continue_on_check` (S3, S4, S15, S17: a toast, nothing
//      changed);
//   2. the sheets: S5–S8 at the first Continue on involving a secondary
//      (once per secondary, recorded on confirm; always with S56), S9–S12
//      when Claude is working or text is typed;
//   3. `builder_continue_on`: S13 "Closing the session on {from}…" while the
//      safety copy is made and the Builder is ended and waited for (S44,
//      S16: a toast, nothing changed and it keeps running); "Opening it on
//      {to}…" once the backend says the old session is gone; then the links
//      and the Builder resumed on the target in the same copy;
//   4. moved: the card's old limit is dropped, S14 says so. If the new
//      Builder ends within `QUICK_EXIT_MS`, the card says S18 with Continue
//      on {from} and Try {to} again. Plyloft types nothing into Claude.
// A failure after the old session ended leaves the card on its old account
// (its Resume works); the card's line says why and offers the ways back.
import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";
import type { ClaudeAccountRow, KanbanCard } from "../ipc";
import {
  BUILDER_CONTINUE_OPENING,
  builderContinueOn,
  builderContinueOnCheck,
  builderContinueOnResumeCheck,
  type ContinueOnResumable,
  type BuilderContinued,
  type ContinueOnChecked,
} from "../lib/claudeAccountsIpc";
import { MAIN_ACCOUNT_ID, accountName } from "../lib/claudeAccountNames";
import {
  NO_CONVERSATION_YET,
  QUICK_EXIT_MS,
  closingWords,
  didNotOpenWords,
  draftSheet,
  firstTimeSheet,
  involvedSecondaries,
  notClosedWords,
  nowOnToast,
  openingWords,
  refusalWords,
  continueOnLabel,
  showsFirstTimeSheet,
  workingSheet,
} from "../lib/continueOn";
import { NOT_ON_THIS_CARD, cardAsksFirst, cardSideOf, type CardSide } from "../lib/builderContinueOn";
import { cardInWorkspace } from "../lib/cardClaim";
import { confirmSheet } from "./confirmStore";
import { pushToast } from "./toastStore";
import { builderResumedIdle, noteBuilderResumed, useBuilder } from "./builderStore";
import { useKanban } from "./kanbanStore";
import { markContinueOnExplained, useClaudeAccounts } from "./claudeAccountsStore";

/** What a card's line shows while, or after, a Continue on. */
export interface CardContinueState {
  /** S13 while it works. */
  working?: string;
  /** A failure the line keeps until the next press. */
  failed?: {
    words: string;
    from: CardSide;
    /** S18 offers Try {to} again; S15 and S17 don't. */
    retry?: CardSide;
  };
}

interface Store {
  byCard: Record<string, CardContinueState>;
  set: (cardId: string, state: CardContinueState | null) => void;
}

export const useBuilderContinueOn = create<Store>((set) => ({
  byCard: {},
  set: (cardId, state) =>
    set((s) => {
      const byCard = { ...s.byCard };
      if (state) byCard[cardId] = state;
      else delete byCard[cardId];
      return { byCard };
    }),
}));

/** The cards a move is under way for: one press at a time per card. */
const running = new Set<string>();

function cardNow(workspaceId: string, cardId: string): KanbanCard | undefined {
  return cardInWorkspace(useKanban.getState().byWorkspace, workspaceId, cardId) ?? undefined;
}

/** Rust said the card isn't one the move is offered on: it changed since
 *  the button was drawn. Nothing is said; the card is read again, and the
 *  button goes with the change. */
async function notOnThisCard(e: unknown, workspaceId: string): Promise<boolean> {
  if (e !== NOT_ON_THIS_CARD) return false;
  await useKanban.getState().loadFromDisk(workspaceId, true).catch(() => {});
  return true;
}

/** The limit was read from the old session: it goes with it. */
function dropBlock(cardId: string): void {
  const blocks = useBuilder.getState().sessionBlocks;
  if (!blocks[cardId]) return;
  const next = { ...blocks };
  delete next[cardId];
  useBuilder.getState().setSessionBlocks(next);
}

/**
 * Continue the card's Builder on account `to`. Resolves true when the
 * Builder runs there now; false when nothing moved (a toast or the line
 * said why, or the person said no).
 */
export async function continueBuilderOn(card: KanbanCard, to: CardSide, rows: readonly ClaudeAccountRow[]): Promise<boolean> {
  if (running.has(card.id)) return false;
  running.add(card.id);
  try {
    return await run(cardNow(card.workspaceId, card.id) ?? card, to, rows);
  } finally {
    running.delete(card.id);
  }
}

/**
 * A button on the line after a failure: on the account the card's Builder
 * is recorded on, it is the card's own Resume (nothing to move); on another,
 * a Continue on.
 */
export async function continueOrResumeBuilder(card: KanbanCard, side: CardSide, rows: readonly ClaudeAccountRow[]): Promise<boolean> {
  const now = cardNow(card.workspaceId, card.id) ?? card;
  if (cardSideOf(rows, now.builder?.account).account !== side.account) return continueBuilderOn(now, side, rows);
  if (running.has(now.id)) return false;
  // As the tile's way back: never a conversation open elsewhere; a folder
  // that no longer reaches it offers the primary, where it lives.
  let resumable: ContinueOnResumable;
  try {
    resumable = await builderContinueOnResumeCheck({ workspaceId: now.workspaceId, cardId: now.id, to: side.account });
  } catch (e) {
    if (await notOnThisCard(e, now.workspaceId)) return false;
    pushToast({ kind: "warn", title: continueOnLabel(side.name), body: refusalWords(e, NO_CONVERSATION_YET) });
    return false;
  }
  if (!resumable.reachable && side.account !== MAIN_ACCOUNT_ID) return continueBuilderOn(now, cardSideOf(rows, null), rows);
  useBuilderContinueOn.getState().set(now.id, null);
  try {
    await useBuilder.getState().resume(now.workspaceId, now.id);
    return true;
  } catch {
    // Resume's own failure line says why.
    return false;
  }
}

async function run(card: KanbanCard, to: CardSide, rows: readonly ClaudeAccountRow[]): Promise<boolean> {
  const store = useBuilderContinueOn.getState();
  const ws = card.workspaceId;
  const toast = (words: string) => pushToast({ kind: "warn", title: continueOnLabel(to.name), body: words });
  const request = { workspaceId: ws, cardId: card.id, to: to.account };
  const fromAtPress = cardSideOf(rows, card.builder?.account);
  // A new press replaces what the line said after the last one.
  if (store.byCard[card.id]) store.set(card.id, null);

  // 1. Checks.
  let checked: ContinueOnChecked;
  try {
    checked = await builderContinueOnCheck(request);
  } catch (e) {
    if (await notOnThisCard(e, ws)) return false;
    toast(refusalWords(e, notClosedWords(fromAtPress.name)));
    return false;
  }
  const from = cardSideOf(rows, checked.from);

  // 2. The sheets.
  const main = accountName(rows, null) ?? "Main";
  const secondary = to.account === MAIN_ACCOUNT_ID ? from.name : to.name;
  // 1.180.1: once per secondary (and always with S56), recorded on confirm.
  const secondaries = involvedSecondaries(rows, checked.from, to.account, useClaudeAccounts.getState().explainedHere);
  if (showsFirstTimeSheet({ firstTime: checked.firstTime, alone: checked.alone === true, secondaries })) {
    if (!(await confirmSheet({ ...firstTimeSheet(to.name, main, secondary, checked.alone === true), asIs: true }))) return false;
    markContinueOnExplained(secondaries.filter((s) => !s.explained).map((s) => s.id));
  }
  const rt = useBuilder.getState().byCard[card.id];
  const live = Boolean(card.builder?.ptyId) && rt?.ptyId === card.builder?.ptyId;
  const { asks, typed, working } = live
    ? cardAsksFirst(rt, builderResumedIdle(card.id))
    : { asks: false, typed: false, working: false };
  // Claude finished; only the member's unsent text asks (W2).
  const words = working ? workingSheet(to.name, typed) : draftSheet(to.name);
  if (asks && !(await confirmSheet({ ...words, asIs: true }))) return false;

  // 3. The move. "Opening…" once the old session is gone.
  store.set(card.id, { working: live ? closingWords(from.name) : openingWords(to.name) });
  const unlisten = await listen<{ workspaceId: string; cardId: string }>(BUILDER_CONTINUE_OPENING, (event) => {
    if (event.payload?.cardId === card.id && useBuilderContinueOn.getState().byCard[card.id]?.working) {
      useBuilderContinueOn.getState().set(card.id, { working: openingWords(to.name) });
    }
  }).catch(() => null);
  const pressedAt = Date.now();
  let result: BuilderContinued;
  try {
    result = await builderContinueOn(request);
  } catch (e) {
    store.set(card.id, null);
    if (await notOnThisCard(e, ws)) return false;
    toast(refusalWords(e, notClosedWords(from.name)));
    return false;
  } finally {
    unlisten?.();
  }
  await useKanban.getState().loadFromDisk(ws, true).catch(() => {});

  if (result.kind !== "moved") {
    const side = cardSideOf(rows, result.from);
    store.set(card.id, {
      failed: { words: result.words, from: side, ...(result.kind === "failed" && result.retry ? { retry: to } : {}) },
    });
    return false;
  }

  // 4. Moved: the limit the card showed was the old session's.
  store.set(card.id, null);
  dropBlock(card.id);
  noteBuilderResumed(card.id, result.ptyId, pressedAt);
  pushToast({ kind: "info", ...nowOnToast(to.name) });
  watchQuickExit(ws, card.id, result.ptyId, from, to);
  return true;
}

/** Claude on the target ended at once: it didn't open the conversation. */
function watchQuickExit(workspaceId: string, cardId: string, ptyId: string, from: CardSide, to: CardSide): void {
  const startedAt = Date.now();
  const endedSoon = () => {
    const card = cardNow(workspaceId, cardId);
    return card?.builder != null && card.builder.ptyId !== ptyId;
  };
  const stop = () => {
    clearTimeout(timer);
    unsubscribe();
  };
  const timer = setTimeout(stop, QUICK_EXIT_MS);
  const unsubscribe = useKanban.subscribe(() => {
    if (!endedSoon()) return;
    stop();
    // Only when it ended on its own, with no press of the person's since.
    if (Date.now() - startedAt > QUICK_EXIT_MS || running.has(cardId)) return;
    if (cardNow(workspaceId, cardId)?.builder?.ptyId) return;
    useBuilderContinueOn.getState().set(cardId, { failed: { words: didNotOpenWords(to.name), from, retry: to } });
  });
}
