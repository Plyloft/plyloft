// 1.180.0 (E5): Continue on {name} on a Claude terminal tile — the steps, in
// the order the plan fixes (PLAN-1180 E5, D2), each only on the person's
// press:
//   1. `continue_on_check` (S3, S4, S15, S17, S45: a toast, nothing changed);
//   2. the sheets: S5–S8 the first time a secondary shares this project,
//      S9–S12 when Claude is working or text is typed;
//   3. S13 "Closing the session on {from}…", `continue_on_close`: the safety
//      copy, then the old session ended and waited for (S44, S16: a toast,
//      nothing changed and it keeps running);
//   4. S13 "Opening it on {to}…", `continue_on_link` (S17: the tile, now
//      ended, offers Continue on {from});
//   5. the same place in the grid starts `claude --resume <id>` on the
//      target (`restartTile`), its Compare pair follows it, it gets the
//      keyboard, and S14 says so. Plyloft types nothing into Claude.
//   6. If Claude on the target ends within `QUICK_EXIT_MS`, the tile says
//      S18 with Continue on {from} and Try {to} again.
// The tile is marked ended by its PTY's exit; the backend confirmed the
// process gone before step 4 (the 3 s fallback below is a recorded
// deviation). A press on the side the tile already ran on (the way back
// after S17, Try {to} again after S18) resumes it there: no move.
// Two presses for one project run one after the other, never together.
import { create } from "zustand";
import type { ClaudeAccountRow } from "../ipc";
import {
  continueOnCheck,
  continueOnClose,
  continueOnLink,
  continueOnResumeCheck,
  type ContinueOnChecked,
  type ContinueOnResumable,
  type ContinueOnRequest,
} from "../lib/claudeAccountsIpc";
import { MAIN_ACCOUNT_ID, accountName } from "../lib/claudeAccountNames";
import {
  QUICK_EXIT_MS,
  accountIdOf,
  closingWords,
  continueOnLabel,
  didNotOpenWords,
  firstTimeSheet,
  notClosedWords,
  notSharedWords,
  nowOnToast,
  openingWords,
  refusalWords,
  sheetsFor,
  workingSheet,
} from "../lib/continueOn";
import { confirmSheet } from "./confirmStore";
import { pushToast } from "./toastStore";
import { useTiles, type Tile } from "./tileStore";
import { focusTile, tileCloseAsks } from "./tileActions";
import { tileNow } from "./tileRestart";
import { useCompare } from "./compareStore";

/** An account, as the tile's line names it and a press sends it. */
export interface ContinueSide {
  /** An `ai_accounts_list` id, or `MAIN_ACCOUNT_ID`. */
  account: string;
  name: string;
}

/** What a tile shows while, or after, a Continue on. */
export interface ContinueState {
  /** S13 while it works. */
  working?: string;
  /** A failure the tile keeps saying until the next press or restart. */
  failed?: {
    words: string;
    from: ContinueSide;
    /** S18 offers Try {to} again; S17 (nothing moved) doesn't. */
    retry?: ContinueSide;
    /** The conversation the way back resumes (read at the press). */
    conversationId?: string;
  };
}

interface ContinueOnStore {
  byTile: Record<string, ContinueState>;
  set: (tileId: string, state: ContinueState | null) => void;
}

export const useContinueOn = create<ContinueOnStore>((set) => ({
  byTile: {},
  set: (tileId, state) =>
    set((s) => {
      const byTile = { ...s.byTile };
      if (state) byTile[tileId] = state;
      else delete byTile[tileId];
      return { byTile };
    }),
}));

/** One tile's Continue on state (none: nothing to show). */
export function useTileContinueOn(tileId: string): ContinueState | undefined {
  return useContinueOn((s) => s.byTile[tileId]);
}

/** The tile is moving to another account right now (S13): Compare treats
 *  its state as unknown and pastes nothing into it. */
export function tileSwitching(tileId: string): boolean {
  return !!useContinueOn.getState().byTile[tileId]?.working;
}

// A closed tile's line goes with it.
useTiles.subscribe((s) => {
  const byTile = useContinueOn.getState().byTile;
  const ids = Object.keys(byTile);
  if (ids.length === 0) return;
  const open = new Set<string>();
  for (const ws of Object.values(s.byWorkspace)) for (const t of ws.tiles) open.add(t.id);
  for (const id of ids) if (!open.has(id)) useContinueOn.getState().set(id, null);
});

const ended = (t: Tile | undefined) => t != null && (t.status === "done" || t.status === "crashed");

/** How long the tile waits for its PTY's exit once the backend confirmed
 *  the process gone (the exit thread emits it right after). */
const EXIT_EVENT_WAIT_MS = 3_000;

function waitForEnded(tileId: string, ms: number): Promise<boolean> {
  if (ended(tileNow(tileId))) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      unsubscribe();
      resolve(ended(tileNow(tileId)));
    }, ms);
    const unsubscribe = useTiles.subscribe(() => {
      if (ended(tileNow(tileId))) {
        clearTimeout(timer);
        unsubscribe();
        resolve(true);
      }
    });
  });
}

/** The side a tile runs on, by its account (absent or null: the primary). */
export function sideOf(rows: readonly ClaudeAccountRow[], account: string | null | undefined): ContinueSide {
  const id = accountIdOf(account);
  return { account: id ?? MAIN_ACCOUNT_ID, name: accountName(rows, id) ?? accountName(rows, null) ?? "Main" };
}

/** The tiles a press is under way for (one press at a time per tile). */
const running = new Set<string>();

/** Per project (workspace and folder): the press under way. A second press
 *  waits for it, so two tiles never link the same project at once. */
const projectTurns = new Map<string, Promise<unknown>>();

function inTurn<T>(key: string, step: () => Promise<T>): Promise<T> {
  const before = projectTurns.get(key) ?? Promise.resolve();
  const mine = before.then(step, step);
  const tail = mine.then(
    () => undefined,
    () => undefined,
  );
  projectTurns.set(key, tail);
  void tail.then(() => {
    if (projectTurns.get(key) === tail) projectTurns.delete(key);
  });
  return mine;
}

/**
 * Continue the tile's conversation on account `to`. Resolves to the new
 * tile's id, or null when nothing started (a toast or the tile's line said
 * why, or the person said no).
 */
export async function continueOn(tile: Tile, to: ContinueSide, rows: readonly ClaudeAccountRow[]): Promise<string | null> {
  if (tile.kind !== "claude" || running.has(tile.id)) return null;
  running.add(tile.id);
  try {
    // Read again when its turn comes: the other press may have changed it.
    return await inTurn(`${tile.workspaceId}\u0000${tile.cwd}`, () => run(tileNow(tile.id) ?? tile, to, rows));
  } finally {
    running.delete(tile.id);
  }
}

/**
 * A button on the tile's line: on the account the tile already ran on, the
 * conversation is resumed there (nothing to move: the way back after S17,
 * Try {to} again after S18); on another, it is a Continue on.
 */
export async function continueOrResume(
  tile: Tile,
  side: ContinueSide,
  rows: readonly ClaudeAccountRow[],
  conversationId?: string,
): Promise<string | null> {
  const now = tileNow(tile.id) ?? tile;
  if (sideOf(rows, now.account).account !== side.account) return continueOn(now, side, rows);
  if (now.kind !== "claude" || running.has(now.id)) return null;
  running.add(now.id);
  try {
    return await resumeHere(now, side, rows, conversationId);
  } finally {
    running.delete(now.id);
  }
}

/** The resume behind `continueOrResume`: checked first, never blind. */
async function resumeHere(
  now: Tile,
  side: ContinueSide,
  rows: readonly ClaudeAccountRow[],
  conversationId: string | undefined,
): Promise<string | null> {
  const store = useContinueOn.getState();
  const line = store.byTile[now.id]?.failed;
  const conversation = conversationId ?? now.cliSessionId ?? null;
  const main = sideOf(rows, null);
  // What the line says when this resume can't go: the same buttons, new words.
  const keepLine = (words: string, from = line?.from ?? main) =>
    store.set(now.id, { failed: { ...line, words, from, ...(conversation ? { conversationId: conversation } : {}) } });
  let resumable: ContinueOnResumable;
  try {
    // S15: something else has it open (it must never run in two sessions).
    resumable = await continueOnResumeCheck({
      workspaceId: now.workspaceId,
      cwd: now.cwd,
      ptyId: null,
      conversationId: conversation,
      from: accountIdOf(now.account),
      to: side.account,
    });
  } catch (e) {
    keepLine(refusalWords(e, line?.words ?? ""));
    return null;
  }
  if (!resumable.reachable) {
    // A link that stopped half way: this account's folder doesn't reach the
    // conversation; the primary's does. The line offers the primary instead.
    store.set(now.id, { failed: { words: line?.words ?? "", from: main, ...(conversation ? { conversationId: conversation } : {}) } });
    return null;
  }
  store.set(now.id, null);
  const newId = useTiles.getState().restartTile(now.id, "continue", conversation ? { cliSessionId: conversation } : undefined);
  if (!newId) return null;
  useCompare.getState().follow(now.workspaceId, now.id, newId);
  focusTile(newId);
  // Claude ending at once says S18 here too, never a silent ended tile. Its
  // way back is the line's other side, else the primary.
  const back = line?.from && line.from.account !== side.account ? line.from : main;
  if (conversation) void watchQuickExit(newId, back, side, conversation);
  return newId;
}

async function run(start: Tile, to: ContinueSide, rows: readonly ClaudeAccountRow[]): Promise<string | null> {
  const store = useContinueOn.getState();
  const toast = (words: string) => pushToast({ kind: "warn", title: continueOnLabel(to.name), body: words });
  const live = !ended(start) && !!start.ptyId;
  const request: ContinueOnRequest = {
    workspaceId: start.workspaceId,
    cwd: start.cwd,
    ptyId: live ? start.ptyId : null,
    conversationId: start.cliSessionId ?? null,
    from: accountIdOf(start.account),
    to: to.account,
  };
  const fromAtPress = sideOf(rows, start.account);
  // A new press replaces what the tile said after the last one.
  if (store.byTile[start.id]?.failed) store.set(start.id, null);

  // 1. Checks.
  let checked: ContinueOnChecked;
  try {
    checked = await continueOnCheck(request);
  } catch (e) {
    toast(refusalWords(e, notClosedWords(fromAtPress.name)));
    return null;
  }
  const from = sideOf(rows, checked.from);

  // 2. The sheets.
  const latest = tileNow(start.id) ?? start;
  const asks = live ? await tileCloseAsks(latest, latest.status) : false;
  const main = accountName(rows, null) ?? "Main";
  const secondary = to.account === MAIN_ACCOUNT_ID ? from.name : to.name;
  for (const sheet of sheetsFor({ firstTime: checked.firstTime, live, asks })) {
    const words = sheet === "first" ? firstTimeSheet(to.name, main, secondary) : workingSheet(to.name, !!latest.inputDraft);
    if (!(await confirmSheet({ ...words, asIs: true }))) return null;
  }

  // 3. Safety copy, then the session on the old account ended and waited for.
  if (live) store.set(start.id, { working: closingWords(from.name) });
  let closed: ContinueOnChecked;
  try {
    closed = await continueOnClose(request);
  } catch (e) {
    store.set(start.id, null);
    toast(refusalWords(e, notClosedWords(from.name)));
    return null;
  }
  if (live && !(await waitForEnded(start.id, EXIT_EVENT_WAIT_MS))) {
    // Recorded deviation (review round 1, item 9): the backend confirmed the
    // process gone; only its exit event is late (a hidden terminal). Only
    // the OLD tile is marked, and only after that confirmation.
    useTiles.getState().markExited(start.id, null);
  }
  if (closed.stopped) {
    // The session was ended, but something else took the conversation up
    // meanwhile (S15): the tile offers the way back.
    store.set(start.id, { failed: { words: closed.stopped, from, conversationId: closed.conversationId } });
    return null;
  }

  // 4. The links.
  store.set(start.id, { working: openingWords(to.name) });
  const linkRequest: ContinueOnRequest = {
    ...request,
    ptyId: null,
    conversationId: closed.conversationId,
    from: closed.from,
  };
  try {
    await continueOnLink(linkRequest);
  } catch (e) {
    const named = to.account === MAIN_ACCOUNT_ID ? from.name : to.name;
    store.set(start.id, { failed: { words: refusalWords(e, notSharedWords(named)), from, conversationId: closed.conversationId } });
    return null;
  }

  // 5. The same place, on the target.
  const newId = useTiles.getState().restartTile(start.id, "continue", {
    account: to.account,
    cliSessionId: closed.conversationId,
  });
  store.set(start.id, null);
  if (!newId) return null;
  useCompare.getState().follow(start.workspaceId, start.id, newId);
  focusTile(newId);
  pushToast({ kind: "info", ...nowOnToast(to.name) });

  // 6. Claude on the target ended at once: it didn't open the conversation.
  void watchQuickExit(newId, from, to, closed.conversationId);
  return newId;
}

async function watchQuickExit(tileId: string, from: ContinueSide, to: ContinueSide, conversationId: string): Promise<void> {
  const startedAt = Date.now();
  const endedSoon = await waitForEnded(tileId, QUICK_EXIT_MS);
  if (!endedSoon || Date.now() - startedAt > QUICK_EXIT_MS) return;
  useContinueOn.getState().set(tileId, { failed: { words: didNotOpenWords(to.name), from, retry: to, conversationId } });
}
