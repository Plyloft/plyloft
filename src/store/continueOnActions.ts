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
// The tile is marked ended by its PTY's exit, never on a timer while the
// process may still run: the backend confirmed it gone before step 4.
import { create } from "zustand";
import type { ClaudeAccountRow } from "../ipc";
import {
  continueOnCheck,
  continueOnClose,
  continueOnLink,
  type ContinueOnChecked,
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

/**
 * Continue the tile's conversation on account `to`. Resolves to the new
 * tile's id, or null when nothing started (a toast or the tile's line said
 * why, or the person said no).
 */
export async function continueOn(tile: Tile, to: ContinueSide, rows: readonly ClaudeAccountRow[]): Promise<string | null> {
  if (tile.kind !== "claude" || running.has(tile.id)) return null;
  running.add(tile.id);
  try {
    return await run(tile, to, rows);
  } finally {
    running.delete(tile.id);
  }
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
    // The backend saw the process gone; only its exit event is late (a
    // hidden terminal). The tile says so now.
    useTiles.getState().markExited(start.id, null);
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
    store.set(start.id, { failed: { words: refusalWords(e, notSharedWords(named)), from } });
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
  void watchQuickExit(newId, from, to);
  return newId;
}

async function watchQuickExit(tileId: string, from: ContinueSide, to: ContinueSide): Promise<void> {
  const startedAt = Date.now();
  const endedSoon = await waitForEnded(tileId, QUICK_EXIT_MS);
  if (!endedSoon || Date.now() - startedAt > QUICK_EXIT_MS) return;
  useContinueOn.getState().set(tileId, { failed: { words: didNotOpenWords(to.name), from, retry: to } });
}
