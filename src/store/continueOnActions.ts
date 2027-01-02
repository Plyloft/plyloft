// 1.180.0 (E5): Continue on {name} on a Claude terminal tile — the steps, in
// the order the plan fixes (PLAN-1180 E5, D2), each only on the person's
// press:
//   1. `continue_on_check` (S3, S4, S15, S17: a toast, nothing
//      changed);
//   2. the sheets: S5–S8 at the first Continue on involving a secondary
//      (once per secondary, recorded on confirm; always with S56), S9–S12
//      when Claude is working or text is typed;
//   3. S13 "Closing the session on {from}…", `continue_on_close`: the safety
//      copy, then the old session ended and waited for (S44, S16: a toast,
//      nothing changed and it keeps running);
//   4. S13 "Opening it on {to}…", `continue_on_link` (S17: the tile, now
//      ended, offers Continue on {from});
//   5. the same place in the grid starts `claude --resume <id>` on the
//      target (`restartTile`), its Compare pair follows it, it gets the
//      keyboard, and S14 says so. Plyloft types nothing into Claude.
//   6. If Claude ends during setup or exits quickly before opening, show
//      S18 with Continue on {from} and Try {to} again.
// The tile is marked ended by its PTY's exit; the backend confirmed the
// process gone before step 4 (the 3 s fallback below is a recorded
// deviation). A press on the side the tile already ran on (the way back
// after S17, Try {to} again after S18) resumes it there: no move.
// Two presses for one project run one after the other, never together.
import { create } from "zustand";
import { info as logInfo } from "@tauri-apps/plugin-log";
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
  draftKnown,
  draftSheet,
  firstTimeSheet,
  involvedSecondaries,
  notClosedWords,
  notSharedWords,
  accountSelectedToast,
  openingWords,
  refusalWords,
  sheetsFor,
  showsFirstTimeSheet,
  workingSheet,
  type ScreenDraft,
} from "../lib/continueOn";
import { tileScreenNow } from "../lib/tileScreen";
import { confirmSheet, useConfirmSheet } from "./confirmStore";
import { pushToast } from "./toastStore";
import { useTiles, type Tile } from "./tileStore";
import { focusTile, tileAsksOnlyForDraft, tileCloseAsks } from "./tileActions";
import { tileNow } from "./tileRestart";
import { useCompare } from "./compareStore";
import { discardPreviousLinks, rememberPreviousLinks, useConnectRestores } from "./connectRestore";
import { connectControl } from "../lib/connectIpc";
import { checkTransferredClaude, passNameAfterContinueOn } from "./tileTitles";
import { markContinueOnExplained, useClaudeAccounts } from "./claudeAccountsStore";

/** W2 (owner 2026-12-03): what the tile's live screen says of its box now,
 *  read the way Compare reads it. Only two flags are kept, never the text;
 *  nothing is written to the terminal or logged. A read that fails is no
 *  screen (the store's flag alone then decides). */
function screenDraft(tileId: string): ScreenDraft | null {
  try {
    const now = tileScreenNow(tileId);
    return now ? { draft: now.draft, boxDrawn: now.boxDrawn ?? null, decision: now.decision } : null;
  } catch {
    return null;
  }
}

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
  /** The close failed. Connect may already have revoked its binding. */
  closeFailed?: "unverified" | "detached";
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

// At most one observation per unopened replacement. No screen contents,
// extra polling or timers. An unknown screen alone never extends S18.
const launches = new Map<string, {
  from: ContinueSide;
  to: ContinueSide;
  conversationId: string;
  startedAt: number;
  ptyId: string | null;
  setup: boolean;
}>();

// A closed tile's line and pending launch go with it.
useTiles.subscribe((s) => {
  for (const [id, launch] of launches) {
    const tile = tileNow(id);
    if (!tile || tile.pendingClose || tileSwitching(id) || (launch.ptyId && tile.ptyId !== launch.ptyId)) {
      launches.delete(id);
      continue;
    }
    launch.ptyId ??= tile.ptyId;
    if (!ended(tile)) continue;
    launches.delete(id);
    if (launch.setup || Date.now() - launch.startedAt <= QUICK_EXIT_MS) {
      useConnectRestores.getState().abandon(id);
      showDidNotOpen(id, launch.to, launch.from, launch.conversationId);
    }
  }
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

/** How long each step may take before the press gives up on it (a step
 *  that never answers would hold the project's turn for good). The backend's
 *  check reads a few files; its close makes the safety copy, then waits up
 *  to `END_GRACE` + `END_WAIT_EXTRA` (5 s + 2 s, `pty.rs`) for the session
 *  to end; its links move folders. The limits sit well above those. */
const CHECK_LIMIT_MS = 20_000;
const CLOSE_LIMIT_MS = 60_000;
const LINK_LIMIT_MS = 60_000;

/** What a step that ran past its limit rejects with: not a string, so
 *  `refusalWords` falls back to the step's own words. */
class StepTimedOut extends Error {
  constructor(step: string) {
    super(`continue on: ${step} timed out`);
  }
}

/** `step`, or a `StepTimedOut` rejection once `ms` went by. A late answer
 *  is dropped. */
function withLimit<T>(step: string, ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      trace(`${step} timed out`);
      reject(new StepTimedOut(step));
    }, ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/** The app's log only (never the member's screen): a step's name and an
 *  outcome tag, nothing of the conversation. */
function trace(what: string): void {
  void logInfo(`continue on: ${what}`).catch(() => {});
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
  // Another account is another consent (`orchestrator/launch.rs` refuses it too).
  if (tile.orchestrator) return null;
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
    resumable = await withLimit(
      "resume check",
      CHECK_LIMIT_MS,
      continueOnResumeCheck({
        workspaceId: now.workspaceId,
        cwd: now.cwd,
        ptyId: null,
        conversationId: conversation,
        from: accountIdOf(now.account),
        to: side.account,
      }),
    );
  } catch (e) {
    // Never a line with no words: the line's own, else S18's.
    keepLine(refusalWords(e, line?.words || didNotOpenWords(side.name)));
    return null;
  }
  if (!resumable.reachable) {
    // A link that stopped half way: this account's folder doesn't reach the
    // conversation; the primary's does. The line offers the primary instead.
    const words = line?.words || notSharedWords(side.name);
    store.set(now.id, { failed: { words, from: main, ...(conversation ? { conversationId: conversation } : {}) } });
    return null;
  }
  // Claude ending at once says S18 here too, never a silent ended tile. Its
  // way back is the line's other side, else the primary.
  const back = line?.from && line.from.account !== side.account ? line.from : main;
  const newId = useTiles.getState().restartTile(now.id, "continue", conversation ? { cliSessionId: conversation } : undefined);
  if (!newId) {
    // Nothing started: S18 with the way back and Try again, never silence.
    trace("resume: the tile didn't restart");
    showDidNotOpen(now.id, side, back, conversation ?? undefined);
    return null;
  }
  store.set(now.id, null);
  useCompare.getState().follow(now.workspaceId, now.id, newId);
  focusTile(newId);
  if (conversation) watchLaunch(newId, back, side, conversation);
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
    checked = await withLimit("check", CHECK_LIMIT_MS, continueOnCheck(request));
  } catch (e) {
    toast(refusalWords(e, notClosedWords(fromAtPress.name)));
    return null;
  }
  const from = sideOf(rows, checked.from);

  // 2. The sheets.
  const latest = tileNow(start.id) ?? start;
  const asks = live ? await tileCloseAsks(latest, latest.status) : false;
  // W2 walk: while Claude asks a question or shows a numbered menu, no draft
  // is known (the menu's marked row reads as typed text).
  const liveScreen = live ? screenDraft(latest.id) : null;
  const asking = !!latest.question || latest.menuInView === true || liveScreen?.decision === true;
  // Claude finished; only the member's unsent text asks (W2).
  const draftOnly = asks && !asking && tileAsksOnlyForDraft(latest, latest.status);
  const main = accountName(rows, null) ?? "Main";
  const secondary = to.account === MAIN_ACCOUNT_ID ? from.name : to.name;
  // 1.180.1: the first-time sheet once per secondary (and always with S56).
  const secondaries = involvedSecondaries(rows, checked.from, to.account, useClaudeAccounts.getState().explainedHere);
  const first = showsFirstTimeSheet({ firstTime: checked.firstTime, alone: checked.alone === true, secondaries });
  const sheets = sheetsFor({ first, live, asks });
  if (sheets.length > 0 && useConfirmSheet.getState().hosts === 0) {
    // No sheet can be asked: that is not the member saying no. Nothing
    // changed, and the toast says so.
    trace("no sheet host");
    toast(notClosedWords(fromAtPress.name));
    return null;
  }
  for (const sheet of sheets) {
    const words =
      sheet === "first"
        ? firstTimeSheet(to.name, main, secondary, checked.alone === true)
        : draftOnly
          ? draftSheet(to.name)
          : workingSheet(to.name, draftKnown(latest.inputDraft, liveScreen, asking));
    if (!(await confirmSheet({ ...words, asIs: true }))) return null;
    if (sheet === "first") markContinueOnExplained(secondaries.filter((s) => !s.explained).map((s) => s.id));
  }

  // 3. Safety copy, then the session on the old account ended and waited for.
  if (live) store.set(start.id, { working: closingWords(from.name) });
  const restoreAccount = accountIdOf(to.account);
  let previous: Awaited<ReturnType<typeof rememberPreviousLinks>> = null;
  if (live) {
    useConnectRestores.getState().abandon(start.id);
    const capture = new AbortController();
    try {
      previous = await withLimit("previous Connect links", 2_000, rememberPreviousLinks(start, restoreAccount, capture.signal));
    } catch { capture.abort(); }
  }
  const abandonPrevious = () => {
    if (previous?.offerId) void discardPreviousLinks(start.workspaceId, previous.offerId);
  };
  let closed: ContinueOnChecked;
  try {
    // Past the limit the backend may still end the session later: the press
    // stops here and starts nothing on the target.
    closed = await withLimit("close", CLOSE_LIMIT_MS, continueOnClose(request));
  } catch (e) {
    abandonPrevious();
    store.set(start.id, live && tileNow(start.id) ? { closeFailed: "unverified" } : null);
    let words = refusalWords(e, notClosedWords(from.name));
    if (previous) {
      try {
        const room = await withLimit("check Connect after failed close", 2_000, connectControl(start.workspaceId, { op: "view" }, null));
        if (room && !room.nodes.some((p) => p.pty === start.ptyId)) {
          if (tileNow(start.id)) store.set(start.id, { closeFailed: "detached" });
          words = "The account switch stopped. Connect disconnected this session. When ready, exit Claude in its terminal, choose Continue in the tile, then create new links.";
        } else if (room && !(e instanceof StepTimedOut)) {
          store.set(start.id, null);
        }
      } catch { /* The latest Connect state is unknown. */ }
    }
    if ((previous || e instanceof StepTimedOut) && useContinueOn.getState().byTile[start.id]?.closeFailed === "unverified" &&
        words === notClosedWords(from.name)) {
      words = previous
        ? "The account switch stopped. Check the original session and its links before continuing."
        : "The account switch timed out. Check the original session before continuing.";
    }
    toast(words);
    return null;
  }
  if (live && !(await waitForEnded(start.id, EXIT_EVENT_WAIT_MS))) {
    // Recorded deviation (review round 1, item 9): the backend confirmed the
    // process gone; only its exit event is late (a hidden terminal). Only
    // the OLD tile is marked, and only after that confirmation.
    useTiles.getState().markExited(start.id, null);
  }
  if (closed.stopped) {
    abandonPrevious();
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
    await withLimit("link", LINK_LIMIT_MS, continueOnLink(linkRequest));
  } catch (e) {
    abandonPrevious();
    const named = to.account === MAIN_ACCOUNT_ID ? from.name : to.name;
    store.set(start.id, { failed: { words: refusalWords(e, notSharedWords(named)), from, conversationId: closed.conversationId } });
    return null;
  }

  // 5. The same place, on the target.
  const newId = useTiles.getState().restartTile(start.id, "continue", {
    account: to.account,
    cliSessionId: closed.conversationId,
  });
  if (!newId) {
    abandonPrevious();
    // Nothing started on the target: S18 with the way back and Try again.
    trace("move: the tile didn't restart");
    showDidNotOpen(start.id, to, from, closed.conversationId);
    return null;
  }
  store.set(start.id, null);
  useCompare.getState().follow(start.workspaceId, start.id, newId);
  if (previous?.offerId) useConnectRestores.getState().associate(newId, start.workspaceId, previous.offerId, restoreAccount);
  // 1.181.0 (owner, 2026-12-09): its name goes to Claude's copy too.
  passNameAfterContinueOn(newId);
  focusTile(newId);
  pushToast({ kind: "info", ...accountSelectedToast(to.name) });

  // 6. Keep the way back until the destination chat opens.
  watchLaunch(newId, from, to, closed.conversationId);
  return newId;
}

/** 1.193.0: the same steps for a conversation no tile shows, a chat of a
 *  paused team: checks, the first-time sheet, the safety copy and the links.
 *  Nothing is opened, and Terminals' record says where it is from then on:
 *  Resume team, Reopen all and Resume… all go by it. True: `to` reaches it.
 *  `record` false: it is a build's, which its card records instead.
 *  False: the person said no. A string: why not, and it is still where it was. */
export async function moveClosedConversation(
  at: { workspaceId: string; cwd: string; conversationId: string; from: string | null },
  to: ContinueSide,
  rows: readonly ClaudeAccountRow[],
  record = true,
): Promise<boolean | string> {
  const request: ContinueOnRequest = { ...at, ptyId: null, from: accountIdOf(at.from), to: to.account };
  return inTurn(`${at.workspaceId}\u0000${at.cwd}`, async () => {
    const fallback = notSharedWords(to.name);
    try {
      const checked = await withLimit("check", CHECK_LIMIT_MS, continueOnCheck(request));
      const secondaries = involvedSecondaries(rows, checked.from, to.account, useClaudeAccounts.getState().explainedHere);
      if (showsFirstTimeSheet({ firstTime: checked.firstTime, alone: checked.alone === true, secondaries })) {
        if (useConfirmSheet.getState().hosts === 0) return fallback;
        const secondary = to.account === MAIN_ACCOUNT_ID ? sideOf(rows, checked.from).name : to.name;
        const words = firstTimeSheet(to.name, accountName(rows, null) ?? "Main", secondary, checked.alone === true);
        if (!(await confirmSheet({ ...words, asIs: true }))) return false;
        markContinueOnExplained(secondaries.filter((s) => !s.explained).map((s) => s.id));
      }
      const closed = await withLimit("close", CLOSE_LIMIT_MS, continueOnClose(request));
      if (closed.stopped) return closed.stopped;
      await withLimit("link", LINK_LIMIT_MS, continueOnLink({ ...request, conversationId: closed.conversationId, from: closed.from, ...(record ? { record } : {}) }));
      return true;
    } catch (e) {
      return refusalWords(e, fallback);
    }
  });
}

/** S18 on the tile (as `watchLaunch` says it); a toast when the tile is
 *  gone, so the press never ends in silence. */
function showDidNotOpen(tileId: string, to: ContinueSide, from: ContinueSide, conversationId: string | undefined): void {
  const words = didNotOpenWords(to.name);
  if (!tileNow(tileId)) {
    pushToast({ kind: "warn", title: continueOnLabel(to.name), body: words });
    return;
  }
  useContinueOn.getState().set(tileId, {
    failed: { words, from, retry: to, ...(conversationId ? { conversationId } : {}) },
  });
}

function watchLaunch(tileId: string, from: ContinueSide, to: ContinueSide, conversationId: string): void {
  const tile = tileNow(tileId);
  if (!tile || tile.pendingClose) return;
  if (ended(tile)) {
    useConnectRestores.getState().abandon(tileId);
    showDidNotOpen(tileId, to, from, conversationId);
    return;
  }
  launches.set(tileId, { from, to, conversationId, ptyId: tile.ptyId, startedAt: Date.now(), setup: false });
}

/** Only a setup menu seen on the replacement PTY extends the quick-exit
 * window. Redraws can erase that menu just before the exit event arrives. */
export function observeContinueLaunch(tile: Tile, state: "setup" | "available"): void {
  const launch = launches.get(tile.id);
  if (!launch || !tile.ptyId || launch.ptyId !== tile.ptyId) return;
  if (state === "available") {
    launches.delete(tile.id);
    checkTransferredClaude(tile);
  } else launch.setup = true;
}
