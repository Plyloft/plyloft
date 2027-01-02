// 1.177.0 Compare: the relay bar's doings — reading the two tiles' last
// answers, opening the composer, and the one write into a tile. The facts
// and words are pure (`lib/compareView`); this file touches the stores, the
// backend commands and the PTY. Every hand-over is the member's press. An
// answer's text is never logged or put in a toast or an error.
import { tileScreenBlock } from "../ipc";
import { ptyWriteOwn } from "../lib/ptyOwnWrite";
import { compareTileAnswer, comparePreparePaste, type CompareAnswer, type ComparePreparedPaste } from "../lib/compareIpc";
import {
  answerSeen,
  defaultAsk,
  heldOffered,
  deliveryGate,
  lastAskInto,
  plannedSincePass,
  pasteParts,
  pairsOf,
  blankPass,
  COMPARE_RELAY_CAP,
  editBase,
  passedAnswer,
  placeOfCwd,
  placesOf,
  questionFor,
  resolvePair,
  selectionOn,
  selectionText,
  type PairsView,
  type QuestionState,
  type TileFacts,
} from "../lib/compareView";
import { comparePassTarget } from "../lib/tileChords";
import {
  compareOtherVendor,
  conversationUnknownWords,
  COMPARE_CUT_WORDS,
  COMPARE_NOTHING_YET,
  newerAnswerWords,
  noteCutsWords,
  tileClosedWords,
  notReachedWords,
  targetAsksWords,
  targetUnknownWords,
  type CompareAsk,
  type CompareVendor,
} from "../lib/compareWords";
import { isWindows } from "../lib/platform";
import { tileHeaderStatusFor } from "../lib/tileHeaderStatus";
import { PASTE_SETTLE_MS_PER_CHAR, PASTE_SETTLE_QUIET_MS, PERSON_READ_MAX_MS } from "../lib/builderInject";
import { pasteIntoTile } from "../lib/pasteIntoTile";
import { screenProvesTurnOver, tileLastOutputAt, tileScreenNow, tileSelectionNow, type TileScreenNow } from "../lib/tileScreen";
import { pairState, SINGLE_PAIR, useCompare, type Composer, type PairCompare, type WsCompare } from "./compareStore";
import { useTiles, type Tile } from "./tileStore";
import { useCopies } from "./copiesStore";
import { useWorkspaces } from "./workspaceStore";
import type { CopyView } from "../ipc";
import { focusTile } from "./tileActions";
import { tileSwitching } from "./continueOnActions";

const ENDED = new Set(["done", "error", "killed", "crashed"]);

/** 1.179.0: a pair's tiles are the ones in its place; the single pair's,
 *  every Claude and Codex tile of the workspace, as before. */
function liveTilesOf(workspaceId: string, place: string = SINGLE_PAIR): Tile[] {
  const all = (useTiles.getState().byWorkspace[workspaceId]?.tiles ?? []).filter(
    (t) => (t.kind === "claude" || t.kind === "codex") && !t.pendingClose,
  );
  return place === SINGLE_PAIR ? all : all.filter((t) => tilePlace(workspaceId, t.cwd) === place);
}

function copiesOf(workspaceId: string): CopyView[] {
  return useCopies.getState().byWorkspace[workspaceId] ?? [];
}

/** 1.179.0: the place a tile's folder is in (the project, or a copy's id). */
export function tilePlace(workspaceId: string, cwd: string | null | undefined): string {
  return placeOfCwd(cwd, copiesOf(workspaceId), isWindows());
}

/** 1.179.0: the bars `pairsOf` gives for these tiles and this state. */
export function pairsFor(
  tiles: readonly Tile[],
  copies: readonly CopyView[],
  projectName: string,
  w: WsCompare | undefined,
  win: boolean = isWindows(),
): PairsView {
  return pairsOf({
    tiles: tiles
      .filter((t) => (t.kind === "claude" || t.kind === "codex") && !t.pendingClose)
      .map((t) => ({ id: t.id, vendor: t.kind === "codex" ? ("codex" as const) : ("claude" as const), place: placeOfCwd(t.cwd, copies, win) })),
    places: placesOf(projectName, copies),
    single: { claudeId: w?.claudeId ?? null, codexId: w?.codexId ?? null },
    held: Object.keys(w?.pairs ?? {}),
  });
}

/** The workspace's bars now, from the stores. */
export function currentPairs(workspaceId: string): PairsView {
  const name = useWorkspaces.getState().workspaces.find((x) => x.id === workspaceId)?.name ?? "";
  return pairsFor(
    useTiles.getState().byWorkspace[workspaceId]?.tiles ?? [],
    copiesOf(workspaceId),
    name,
    useCompare.getState().byWorkspace[workspaceId],
  );
}

/** 1.179.0: the place the keyboard is in — a bar's, or the focused tile's
 *  (any kind: a shell in a copy belongs to that copy's pair) — or null. */
export function placeOfFocus(workspaceId: string): string | null {
  const at = typeof document !== "undefined" && document.activeElement instanceof Element ? document.activeElement : null;
  if (!at) return null;
  const barEl = at.closest<HTMLElement>("[data-compare-ws]");
  if (barEl) return barEl.dataset.compareWs === workspaceId ? (barEl.dataset.comparePlace ?? SINGLE_PAIR) : null;
  const tileEl = at.closest<HTMLElement>("[data-tile-id]");
  if (!tileEl || tileEl.dataset.tileWorkspace !== workspaceId) return null;
  const tile = useTiles.getState().byWorkspace[workspaceId]?.tiles.find((t) => t.id === tileEl.dataset.tileId);
  return tile ? tilePlace(workspaceId, tile.cwd) : null;
}

/** 1.179.0: what ⌘⇧Y does here now (`comparePassTarget`): the pair it acts
 *  on, or none, and whether the key is Plyloft's. */
export function comparePassNow(workspaceId: string): { place: string | null; swallow: boolean } {
  const view = currentPairs(workspaceId);
  return comparePassTarget(view.mode, view.mode === "two" ? placeOfFocus(workspaceId) : null, view.pairs.map((p) => p.place));
}

/** What the store says about a tile; `screen` (read just now) overrides the
 *  scanned flags, and a question the screen draws counts at once. */
export function tileReady(tile: Tile, now: number): boolean | null {
  if (!tile.readiness) return null;
  if (tile.readiness.running) return false;
  const kind = tile.kind === "codex" ? "codex" : "claude";
  return tileHeaderStatusFor(kind, tile.readiness, tile.startedAt, now).ready;
}

/** Two readings of one fact, store (settled) and screen (now): unknown stays
 *  unknown, and either one saying "yes" wins. Two facts differ (walk round 5,
 *  below): whether the tile asks, and whether it works. */
const orOf = (a: boolean | null, b: boolean | null): boolean | null =>
  a === true || b === true ? true : a === null || b === null ? null : false;
const andOf = (a: boolean | null, b: boolean | null): boolean | null =>
  a === false || b === false ? false : a === null || b === null ? null : true;

/** How long the tile has printed nothing but its own resize redraws (H1),
 *  from the live read only: no screen read, not known. */
function quietFor(screen: TileScreenNow | null | undefined, now: number): number | null {
  if (!screen) return null;
  const last = screen.lastWorkOutputAt !== undefined ? screen.lastWorkOutputAt : screen.lastOutputAt;
  return last == null ? null : Math.max(0, now - last);
}

export function factsOfTile(tile: Tile, screen?: TileScreenNow | null, now: number = Date.now()): TileFacts {
  const scanned = tile.promptBoxIdle !== undefined;
  const storeQuestion = tile.question || tile.menuInView ? true : scanned ? false : null;
  const ready = tileReady(tile, now);
  const storeWorking = ready === null ? null : !ready;
  const store = {
    question: storeQuestion,
    draft: tile.inputDraft ?? null,
    promptIdle: tile.promptBoxIdle ?? null,
    working: storeWorking,
  };
  return {
    id: tile.id,
    vendor: tile.kind === "codex" ? "codex" : "claude",
    label: tile.label,
    live: tile.status === "running" && tile.ptyId !== null,
    ended: ENDED.has(tile.status),
    // Walk round 5: the store's settled scan doesn't run while a spinner
    // keeps the tile printing, so its "asks" outlives the menu by the whole
    // turn. A live read in hand decides: its menu verdict replaces the store's
    // ("decision", `menuInView`). A trust, usage-limit or Bypass screen the
    // store read stays (the write is checked against those again right
    // before it, `tileScreenBlock`).
    question: screen ? screen.decision || (tile.question != null && tile.question !== "decision") : store.question,
    // Round 7 (final walk 2, C1): the settled scan's "typed" can be the
    // member's `/status` before its Enter; a live read that reads the box
    // empty AND proves the CLI's idle box (its idle footer, which text in the
    // box takes away) replaces it. Otherwise either one saying "typed" wins.
    draft: screen
      ? screen.draft === false && (screen.readyBox === true || screen.boxIdle === true || screen.boxAsked === true)
        ? false
        : orOf(store.draft, screen.draft)
      : store.draft,
    promptIdle: screen ? andOf(store.promptIdle, screen.promptIdle) : store.promptIdle,
    // Claude: a live "not working" (its box idle with the turn's start in
    // view, no running sign anywhere) replaces a stale store "working"; a
    // live unknown never does. Codex: never — its screen reads "not working"
    // while it streams (review B1), so either one saying "working" wins.
    // 1.177.1 (item 4/16): the same for a screen that proves Claude's turn
    // over (its box and footer, a turn's end the last row above the box,
    // nothing running) where the turn's start is off the page.
    // Round 9: Codex's own `Worked for …` right above its idle box with
    // nothing running (`screenProvesTurnOver`) replaces the store's "working"
    // in the header's 2 s quiet window (after Esc on its picker the bar said
    // "Codex is working" with nothing working).
    working: screen
      ? tile.kind !== "codex" && (screen.working === false || (screen.working !== true && screen.turnOver === true))
        ? false
        : tile.kind === "codex" && screen.working !== true && screenProvesTurnOver("codex", screen)
          ? false
          : orOf(store.working, screen.working)
      : store.working,
    overlay: screen?.overlay,
    newConversation: tile.kind === "codex" && tile.newConversation === true,
    quietMs: quietFor(screen, now),
    draftNow: screen ? screen.draft : undefined,
    turnOverOnScreen: screen ? (screen.turnOver ?? null) : undefined,
    readyBox: screen ? (screen.readyBox ?? null) : undefined,
    boxDrawn: screen ? (screen.boxDrawn ?? null) : undefined,
    boxIdle: screen ? (screen.boxIdle ?? null) : undefined,
    boxAsked: screen ? (screen.boxAsked ?? null) : undefined,
    boxMode: screen ? (screen.boxMode ?? null) : undefined,
    promptLast: screen ? (screen.promptLast ?? null) : undefined,
    inputQuietMs: screen ? (screen.lastInputAt > 0 ? Math.max(0, now - screen.lastInputAt) : Number.POSITIVE_INFINITY) : undefined,
    // Round 8 (review M1): drawn — xterm drew a batch that changed the screen —
    // after the keys, not merely bytes arrived (they wait in the batcher).
    echoPending: screen
      ? screen.lastInputAt > 0 && (screen.lastDrawnAt !== undefined ? (screen.lastDrawnAt ?? 0) : (screen.lastOutputAt ?? 0)) < screen.lastInputAt
      : undefined,
  };
}

export function liveFacts(workspaceId: string): TileFacts[] {
  return liveTilesOf(workspaceId).map((t) => factsOfTile(t));
}

function pairedTiles(workspaceId: string, place: string = SINGLE_PAIR): Record<CompareVendor, Tile | null> {
  const w = pairState(useCompare.getState().byWorkspace[workspaceId], place);
  const tiles = liveTilesOf(workspaceId, place);
  const pair = resolvePair(tiles.map((t) => factsOfTile(t)), w?.claudeId ?? null, w?.codexId ?? null);
  const byId = (f: TileFacts | null) => tiles.find((t) => t.id === f?.id) ?? null;
  return { claude: byId(pair.claude), codex: byId(pair.codex) };
}

/** The tile as the store has it now (a snapshot taken before an await can be old). */
function currentTile(tile: Tile): Tile {
  for (const ws of Object.values(useTiles.getState().byWorkspace)) {
    const t = ws.tiles.find((x) => x.id === tile.id);
    if (t) return t;
  }
  return tile;
}

export async function readAnswer(tile: Tile | null): Promise<CompareAnswer | null> {
  if (!tile?.ptyId) return null;
  try {
    const a = await compareTileAnswer(tile.ptyId);
    // A Codex tile that started a new conversation: the old one's answer is
    // never offered, whatever the files still say.
    return answerSeen(factsOfTile(currentTile(tile)), a) ?? null;
  } catch {
    // Nothing is known: the bar says it can't tell (no content in any log).
    return null;
  }
}

const reads = new Map<string, { p: Promise<void>; dirty: boolean }>();

/** Read both paired tiles' last answers (on toggle, when a tile stops, when
 *  the composer opens, right before a send). One read is in flight at a time;
 *  a request meanwhile marks it dirty and one more read follows. The returned
 *  promise settles after a read that started after the call. */
export function refreshAnswers(workspaceId: string, place: string = SINGLE_PAIR): Promise<void> {
  if (!useCompare.getState().byWorkspace[workspaceId]?.on) return Promise.resolve();
  // 1.179.0: one read in flight per pair.
  const key = place === SINGLE_PAIR ? workspaceId : `${workspaceId}\u0000${place}`;
  const cur = reads.get(key);
  if (cur) {
    cur.dirty = true;
    return cur.p;
  }
  const entry = { dirty: false, p: Promise.resolve() };
  entry.p = (async () => {
    do {
      entry.dirty = false;
      await readOnce(workspaceId, place);
    } while (entry.dirty);
  })().finally(() => reads.delete(key));
  reads.set(key, entry);
  return entry.p;
}

async function readOnce(workspaceId: string, place: string): Promise<void> {
  if (!pairState(useCompare.getState().byWorkspace[workspaceId], place)) return;
  const tiles = pairedTiles(workspaceId, place);
  const [claude, codex] = await Promise.all([readAnswer(tiles.claude), readAnswer(tiles.codex)]);
  if (!useCompare.getState().byWorkspace[workspaceId]?.on) return;
  // 1.179.0: a pair of two-pair mode may have changed meanwhile (a mode
  // switch): only the same tiles' answers go to it (`setAnswer` ignores a
  // pair that is gone). The single pair's reads land as before.
  const now = place === SINGLE_PAIR ? tiles : pairedTiles(workspaceId, place);
  const set = useCompare.getState().setAnswer;
  if (tiles.claude && now.claude?.id === tiles.claude.id) set(workspaceId, "claude", claude, place);
  if (tiles.codex && now.codex?.id === tiles.codex.id) set(workspaceId, "codex", codex, place);
}

/** The tile that has the keyboard now, so it gets it back when the bar closes. */
function tileWithKeyboard(workspaceId: string): string | null {
  const el = document.activeElement instanceof Element ? document.activeElement.closest<HTMLElement>("[data-tile-id]") : null;
  return el && el.dataset.tileWorkspace === workspaceId ? (el.dataset.tileId ?? null) : null;
}

/** Which of Enter and Space are down right now. A held one auto-repeats, and
 *  once focus is in a terminal that repeat is input (Enter submits, Space
 *  types): focus waits for their release, however the press was made. */
const heldKeys = new Set<string>();
if (typeof window !== "undefined") {
  const norm = (k: string) => (k === " " || k === "Spacebar" ? "Space" : k);
  window.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") heldKeys.add(norm(e.key)); }, true);
  window.addEventListener("keyup", (e) => { heldKeys.delete(norm(e.key)); }, true);
  // A key released while the window had lost focus never reports its keyup.
  window.addEventListener("blur", () => heldKeys.clear());
}

/** `go` once neither Enter nor Space is held (`heldKeys`). `held`: also when
 *  one still is after 10 s, as a keyup the window never saw. */
export function whenKeysUp(go: () => void, held = true): void {
  if (heldKeys.size === 0) return go();
  let done = false;
  const once = (e?: KeyboardEvent) => {
    if (done) return;
    if (e) {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (heldKeys.size > 0) return;
    }
    done = true;
    window.removeEventListener("keyup", once, true);
    go();
  };
  window.addEventListener("keyup", once, true);
  window.setTimeout(() => (held || heldKeys.size === 0) && once(), 10_000);
}

/** The keyboard back where it was: the tile that had it, else the bar's
 *  Pass button (a composer opened by mouse). `afterKeyUp`: a held Enter must
 *  not reach the tile's terminal as a repeat, so focus waits for its release. */
function giveFocusBack(workspaceId: string, back: string | null | undefined, _afterKeyUp: boolean, place: string = SINGLE_PAIR): void {
  /** Focus is where the member left it: the page, or this bar. */
  const parked = () => {
    const at = document.activeElement;
    return !at || at === document.body || at.closest(`[data-compare-ws="${workspaceId}"]`) !== null;
  };
  const go = () => {
    if (!parked()) return;
    if (back && liveTilesOf(workspaceId).some((t) => t.id === back)) {
      focusTile(back);
      return;
    }
    requestAnimationFrame(() => {
      // Only when focus fell to the page (never over a popover or field in the bar).
      const at = document.activeElement;
      if (at && at !== document.body) return;
      // 1.179.0: the bar of the pair the composer was on.
      document.querySelector<HTMLElement>(`[data-compare-ws="${workspaceId}"][data-compare-place="${place}"] .cbtn--accent:not(:disabled)`)?.focus();
    });
  };
  // Nothing held: back at once; Enter or Space still held: their release.
  whenKeysUp(go);
}

/** Close the composer; the keyboard goes back (`giveFocusBack`). */
export function closeComposer(workspaceId: string, afterKeyUp = false, focusTileId?: string): void {
  const c = useCompare.getState().byWorkspace[workspaceId]?.composer;
  useCompare.getState().closeComposer(workspaceId);
  // Cancel and Esc go back to where the member was; a pass goes to its target.
  giveFocusBack(workspaceId, focusTileId ?? c?.returnTileId, afterKeyUp, c?.place ?? SINGLE_PAIR);
}

/** Open the composer on `from`'s last finished answer (read afresh). */
export async function openComposer(workspaceId: string, from: CompareVendor, place: string = SINGLE_PAIR): Promise<void> {
  // 1.179.0: one composer at a time; the other pair's stays as it is.
  const open = () => useCompare.getState().byWorkspace[workspaceId]?.composer;
  if (open() && (open()!.place ?? SINGLE_PAIR) !== place) return;
  const returnTileId = tileWithKeyboard(workspaceId);
  // 1.181.0 (item 11): the source tile's selection, read at the press that
  // opens the composer, and never again: what goes is what the composer shows.
  const pressedFrom = pairedTiles(workspaceId, place)[from];
  const selectedAtPress = pressedFrom ? selectionText(tileSelectionNow(pressedFrom.id)) : null;
  await refreshAnswers(workspaceId, place);
  if (open() && (open()!.place ?? SINGLE_PAIR) !== place) return;
  const w = pairState(useCompare.getState().byWorkspace[workspaceId], place);
  const fromTile = pairedTiles(workspaceId, place)[from];
  // 1.177.1: the answer held for a pass is the one on offer from its tile.
  const heldHere = w?.returnHeld?.from === from && fromTile ? heldOffered(w.returnHeld, () => factsOfTile(currentTile(fromTile))) : null;
  const a = heldHere ? heldHere.answer : fromTile ? answerSeen(factsOfTile(currentTile(fromTile)), w?.answers[from]) : w?.answers[from];
  if (!w || !a?.answer) return;
  const to = compareOtherVendor(from);
  // A plan seen from that tile counts for the held answer only up to it (a
  // later, separate plan is not what this answer followed).
  const planSeen = w.planSeenAt[from];
  const planSeenFor = heldHere && planSeen !== undefined && heldHere.answer.finishedAtMs !== undefined && planSeen > heldHere.answer.finishedAtMs ? undefined : planSeen;
  const composer: Composer = {
    from,
    to,
    answer: a.answer,
    answerKind: a.answerKind,
    chars: a.chars ?? a.answer.length,
    cut: a.cut,
    finishedAtMs: a.finishedAtMs,
    ask: defaultAsk(a.answerKind, lastAskInto(w.history, from), plannedSincePass(w.history, from, planSeenFor)),
    note: "",
    expanded: false,
    busy: false,
    error: null,
    fromHistory: false,
    ...(heldHere ? { held: true } : {}),
    returnTileId,
    ...questionOpening(questionOf(w, from, a)),
    ...(place !== SINGLE_PAIR ? { place } : {}),
    // Only a selection in the tile the answer comes from (the same tile as at
    // the press); the switch starts off (owner, 2026-12-09).
    selection: fromTile && pressedFrom && fromTile.id === pressedFrom.id ? selectedAtPress : null,
    onlySelection: false,
  };
  useCompare.getState().openComposer(workspaceId, composer);
}

/** 1.179.0: the member's question in `a`'s turn, against the passes into
 *  its tile held in memory. */
function questionOf(w: PairCompare, from: CompareVendor, a: CompareAnswer): QuestionState {
  return questionFor(
    a.turnAsks,
    w.history.filter((p) => p.to === from),
    a.finishedAtMs,
  );
}

/** The switch at a composer's open: on whenever there is a question. */
function questionOpening(question: QuestionState | null): Pick<Composer, "question" | "includeQuestion" | "preview"> {
  return { question, includeQuestion: question?.state === "ok", preview: null };
}

/** The question for an answer read again in an open composer: the member's
 *  "off" stays off for this composer; otherwise on when there is one. */
function questionAgain(workspaceId: string, c: Composer, a: CompareAnswer): Pick<Composer, "question" | "includeQuestion" | "preview"> {
  const w = pairState(useCompare.getState().byWorkspace[workspaceId], c.place ?? SINGLE_PAIR);
  const question: QuestionState = w ? questionOf(w, c.from, a) : { state: "unknown", why: "not-read" };
  const turnedOff = c.question?.state === "ok" && c.includeQuestion === false;
  return { question, includeQuestion: question.state === "ok" && !turnedOff, preview: null };
}

/** What the composer passes as the member's question: only with the switch
 *  on and a question to include. */
export function questionParts(c: Composer | null | undefined): { text: string; cut: boolean } | null {
  if (!c || c.includeQuestion !== true || c.question?.state !== "ok") return null;
  // 1.181.0: a selection's turn isn't known, so no question goes with it.
  if (selectionOn(c)) return null;
  return { text: c.question.text, cut: c.question.cut };
}

/** Pass a past pass's answer again, in the same direction. */
export function reopenFromPass(workspaceId: string, passN: number, place: string = SINGLE_PAIR): void {
  const open = useCompare.getState().byWorkspace[workspaceId]?.composer;
  if (open && (open.place ?? SINGLE_PAIR) !== place) return;
  const w = pairState(useCompare.getState().byWorkspace[workspaceId], place);
  const p = w?.history.find((x) => x.n === passN);
  if (!w || !p) return;
  useCompare.getState().openComposer(workspaceId, {
    from: p.from,
    to: p.to,
    answer: p.answer,
    answerKind: p.answerKind,
    chars: p.answer.length,
    cut: p.cut,
    ask: p.ask,
    note: "",
    expanded: false,
    busy: false,
    error: null,
    fromHistory: true,
    returnTileId: tileWithKeyboard(workspaceId),
    // 1.179.0: it carries the question it went with, or none.
    ...questionOpening(p.question !== undefined ? { state: "ok", text: p.question, cut: p.questionCut === true } : null),
    ...(place !== SINGLE_PAIR ? { place } : {}),
    // 1.181.0: its text is the one that went (edited or selected): so marked.
    ...(p.edited || p.selected ? { marks: { ...(p.edited ? { edited: true } : {}), ...(p.selected ? { selected: true } : {}) } } : {}),
  });
  void refreshAnswers(workspaceId, place);
}

/** After a pass into `to`, whether its terminal printed within the paste's
 *  quiet window (`PASTE_SETTLE_QUIET_MS`): ConPTY replays a long paste to
 *  Codex as keys, and the box is not settled until the output is. */
export function outputActiveAfterPass(
  workspaceId: string,
  to: CompareVendor,
  tileId: string | null,
  now = Date.now(),
  place: string = SINGLE_PAIR,
): boolean {
  const sent = pairState(useCompare.getState().byWorkspace[workspaceId], place)?.sent;
  return !!sent && sent.to === to && !!tileId && pasteStillDrawn(sent, tileId, now);
}

/** A text of that many characters written into `tileId` at `at` may still be
 *  replayed there as keys. */
export function pasteStillDrawn(sent: { at: number; chars: number }, tileId: string, now = Date.now()): boolean {
  // Only within the expected replay of THAT paste (2 ms a character): an idle
  // tile that prints now and then (an animation) doesn't block for ever.
  if (now - sent.at >= Math.max(PASTE_SETTLE_QUIET_MS, sent.chars * PASTE_SETTLE_MS_PER_CHAR)) return false;
  const last = tileLastOutputAt(tileId);
  return last != null && now - last < PASTE_SETTLE_QUIET_MS;
}

/** The press of Send to … (`mode` "send") or Put it in its box ("put").
 *  `byKey`: pressed with ⌘/Ctrl+Enter (focus returns after the key's release).
 *  The delivery is bound to the composer object recorded at the press: it
 *  writes only while that same composer is open, Compare is on and the pair
 *  is unchanged — checked again in the synchronous guard and, on Windows
 *  Codex, before each Enter. */
export async function deliver(workspaceId: string, mode: "send" | "put", byKey = false): Promise<void> {
  const store = useCompare.getState();
  const c0 = store.byWorkspace[workspaceId]?.composer;
  // 1.181.0: while it asks about a newer answer (the member's edit is there),
  // neither button writes until the member chooses.
  if (!c0 || c0.busy || c0.newer) return;
  // Review 2 (S3-1): an edit or selection with nothing left once cleaned is no
  // press at all (the buttons are off for it, ⌘/Ctrl+Enter included).
  if (blankPass(passedAnswer(c0))) return;
  // 1.179.0: bound to the pair it was opened on — a press in one bar never
  // writes into the other pair's tiles.
  const place = c0.place ?? SINGLE_PAIR;
  store.patchComposer(workspaceId, { busy: true, error: null });
  const c = useCompare.getState().byWorkspace[workspaceId]!.composer!;
  const mine = c;
  /** This press is over without a write: its own composer is free again. */
  const drop = () => {
    if (useCompare.getState().byWorkspace[workspaceId]?.composer === mine) store.patchComposer(workspaceId, { busy: false });
  };
  const fail = (error: string) => {
    if (useCompare.getState().byWorkspace[workspaceId]?.composer === mine) store.patchComposer(workspaceId, { busy: false, error });
  };
  /** The press found a newer answer `a`: it stops. With the member's edit
   *  there, the composer asks (keep it, or show the new answer); otherwise it
   *  shows the newer answer, as before. */
  const stopForNewer = (a: CompareAnswer & { answer: string }, unhold: boolean) => {
    if (c.edited !== undefined) {
      store.patchComposer(workspaceId, { busy: false, error: null, newer: { answer: a, unhold } });
      return;
    }
    store.patchComposer(workspaceId, {
      busy: false,
      error: newerAnswerWords(c.from),
      answer: a.answer,
      answerKind: a.answerKind,
      chars: a.chars ?? a.answer.length,
      cut: a.cut,
      finishedAtMs: a.finishedAtMs,
      cutKnown: false,
      ...(unhold ? { held: false } : {}),
      ...questionAgain(workspaceId, c, a),
    });
  };
  const tiles = pairedTiles(workspaceId, place);
  const fromTile = tiles[c.from];
  const toTile = tiles[c.to];
  if (!fromTile) return fail(tileClosedWords(c.from));
  if (!toTile) return fail(tileClosedWords(c.to));
  // Still this press: the same composer, Compare on, the same pair.
  const wanted = () => {
    const w = useCompare.getState().byWorkspace[workspaceId];
    if (!w?.on || w.composer !== mine || !pairState(w, place)) return false;
    const now = pairedTiles(workspaceId, place);
    return now[c.from]?.id === fromTile.id && now[c.to]?.id === toTile.id;
  };
  const toPty = toTile.ptyId;
  if (!toPty) return fail(targetUnknownWords(c.to));
  // 1.180.0 (E5): a tile moving to another Claude account: its state is unknown.
  if (tileSwitching(toTile.id)) return fail(targetUnknownWords(c.to));

  // The source is read again: what goes is what was read on screen, or the
  // press stops and shows the newer answer. A pass offered again from the
  // history carries its own, older answer.
  // Review round 2 (M1): the target's conversation is read once, here; what
  // the member types into that tile after this moment is not in it.
  const dstReadAt = Date.now();
  const [src, dst] = await Promise.all([readAnswer(fromTile), readAnswer(toTile)]);
  if (!wanted()) return drop();
  // A source Codex tile that started a new conversation since the composer
  // opened: its old answer must not go (fail closed).
  if (factsOfTile(currentTile(fromTile)).newConversation && !c.fromHistory) return fail(conversationUnknownWords(c.from));
  // 1.177.1: a held answer to a pass goes as it was read, like a pass from
  // the history: its tile may have answered other things since. Review round
  // 1 (H2): unless the hold itself moved on (a held plan of a turn still
  // open, replaced by plan v2 or the turn's final answer): the press stops
  // and shows it, as for a newer answer.
  if (c.held) {
    if (src) store.setAnswer(workspaceId, c.from, src, place);
    const h = pairState(useCompare.getState().byWorkspace[workspaceId], place)?.returnHeld;
    // 1.179.0: the hold lapsed with this read (its tile finished a newer
    // answer of the member's own, `heldLapsed`): the held text no longer goes;
    // the press stops and shows that newer answer, as an ordinary composer.
    if ((!h || h.from !== c.from) && src?.answer && src.answer.trim() !== "" && (src.answer !== c.answer || src.finishedAtMs !== c.finishedAtMs)) {
      return stopForNewer({ ...src, answer: src.answer }, true);
    }
    if (h && h.from === c.from && (h.answer.answer !== c.answer || h.answer.finishedAtMs !== c.finishedAtMs)) {
      return stopForNewer(h.answer, false);
    }
  }
  if (!c.fromHistory && !c.held) {
    if (!src?.answer || src.answer.trim() === "") return fail(COMPARE_NOTHING_YET);
    // The answer as read is compared, never the member's edit or selection.
    if (src.answer !== c.answer || src.finishedAtMs !== c.finishedAtMs) {
      return stopForNewer({ ...src, answer: src.answer }, false);
    }
  }
  if (!dst) return fail(targetUnknownWords(c.to));
  // Review round 3 (L1): the bar's facts take this fresh read too, so the
  // composer's refusal-clearing never clears a still-true refusal ("Codex is
  // working" from its open rollout turn) from an older answer.
  if (wanted()) store.setAnswer(workspaceId, c.to, dst, place);

  // A menu, trust or limit screen is the member's: read on the drawn screen
  // (the same 40 rows the scan reads).
  const screen = tileScreenNow(toTile.id);
  if (!screen) return fail(targetUnknownWords(c.to));
  try {
    if ((await tileScreenBlock(screen.blockTail)) !== null) return fail(targetAsksWords(c.to));
  } catch {
    return fail(targetUnknownWords(c.to));
  }
  if (!wanted()) return drop();

  // 1.179.0: the question goes only with the switch on (the parts are the
  // preview's: the same backend function gives what is shown and written).
  const question = questionParts(c);
  let prepared: ComparePreparedPaste;
  try {
    // 1.181.0: the answer as read, or as the member edited or selected it in
    // the composer: always through the same preparation (cleaning, cap).
    prepared = await comparePreparePaste(pasteParts(c.from, c.ask, passedAnswer(c), c.note, question));
  } catch {
    return fail(notReachedWords(c.to));
  }
  if (!wanted()) return drop();
  if (prepared.text === "") return fail(notReachedWords(c.to));
  // Review 2 (S2-1): the member's edit or selection that the backend cuts to
  // fit 16,000 characters is never cut in silence: the composer says so (its
  // cut words) and waits for another press, which passes it cut.
  // A text at the cap or over it shows the cut words from the start: no stop.
  const own = c.edited !== undefined || selectionOn(c);
  if (own && prepared.answerCut && !c.cutKnown && [...passedAnswer(c)].length < COMPARE_RELAY_CAP) {
    store.patchComposer(workspaceId, { busy: false, error: COMPARE_CUT_WORDS, cutKnown: true });
    return;
  }
  // The note can make the backend cut the answer further to fit its cap: the
  // composer says so and waits for another press. The backend says so itself
  // (`answerCut`): a long question is cut or left out, never the answer.
  if (c.note.trim() !== "" && !c.cut && !c.cutKnown && prepared.answerCut) {
    store.patchComposer(workspaceId, { busy: false, error: noteCutsWords(), cut: true, cutKnown: true });
    return;
  }

  const result = await pasteIntoTile(
    prepared.text,
    {
      vendor: c.to,
      windows: isWindows(),
      submit: mode === "send",
      stillWanted: wanted,
      ended: () => !wanted(),
      readMaxMs: PERSON_READ_MAX_MS,
      // Synchronous, right before the write: the tile as it is this instant.
      guard: () => {
        if (!wanted()) return CANCELLED;
        if (!c.fromHistory && factsOfTile(currentTile(fromTile)).newConversation) return conversationUnknownWords(c.from);
        const now = liveTilesOf(workspaceId).find((t) => t.id === toTile.id);
        if (!now || now.ptyId !== toPty) return targetUnknownWords(c.to);
        if (tileSwitching(now.id)) return targetUnknownWords(c.to);
        const live = tileScreenNow(now.id);
        if (!live) return targetUnknownWords(c.to);
        // The member typed into the target after its conversation was read (a
        // turn started there may not be in that read yet): read again first.
        if (live.lastInputAt > dstReadAt) return targetUnknownWords(c.to);
        // A paste Plyloft made here is still being replayed as keys: no
        // second write until the tile's output is quiet.
        if (outputActiveAfterPass(workspaceId, c.to, now.id, Date.now(), place)) return targetUnknownWords(c.to);
        return deliveryGate(c.to, factsOfTile(now, live), dst, mode);
      },
    },
    {
      write: (bytes, refuse) => ptyWriteOwn(toPty, bytes, refuse),
      screen: () => tileScreenNow(toTile.id),
      now: () => Date.now(),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    },
  );
  if (!result.ok) {
    if (result.words === CANCELLED) return;
    // Text that reached the box and wasn't sent is said even after Cancel.
    if (result.written && useCompare.getState().byWorkspace[workspaceId]?.composer !== mine) {
      store.setNotice(workspaceId, { words: result.words, to: c.to, at: Date.now() }, place);
      return;
    }
    return fail(result.words);
  }

  store.addPass(workspaceId, {
    from: c.from,
    to: c.to,
    ask: c.ask as CompareAsk,
    withNote: c.note.trim() !== "",
    at: Date.now(),
    mode,
    sent: prepared.text,
    // 1.181.0: the text that went (Pass it again passes it, not the original).
    answer: passedAnswer(c),
    answerKind: c.answerKind,
    // Review 2 (S2-1): cut as it went — the backend's cut, or an answer read cut.
    cut: (!own && c.cut) || prepared.answerCut,
    ...(c.edited !== undefined || c.marks?.edited ? { edited: true } : {}),
    ...(selectionOn(c) || c.marks?.selected ? { selected: true } : {}),
    // What was given, before the backend's cut, so Pass it again sends the
    // same question; whether the text held it. Memory only.
    ...(question ? { question: question.text, questionCut: question.cut } : {}),
    withQuestion: prepared.question !== undefined,
  }, place);
  // Only this press's own composer closes (another may be open by now).
  if (useCompare.getState().byWorkspace[workspaceId]?.composer === mine) closeComposer(workspaceId, byKey, toTile.id);
  // The target works now (Send) or holds the text (Put): read it again soon.
  void refreshAnswers(workspaceId, place);
}

// ── 1.181.0 (items 10, 11): Edit, and only the selection ─────────────────
// Each one only changes the open composer, in memory: nothing is written into
// a tile, logged or kept. A press passes what the composer then shows, through
// `compare_prepare_paste` (`deliver`).

/** The open composer, when no press is under way. */
function idleComposer(workspaceId: string): Composer | null {
  const c = useCompare.getState().byWorkspace[workspaceId]?.composer ?? null;
  return c && !c.busy ? c : null;
}

/** Edit: the answer opens as a field the member can change. */
export function startEdit(workspaceId: string): void {
  if (!idleComposer(workspaceId)) return;
  useCompare.getState().patchComposer(workspaceId, { expanded: true, editing: true });
}

/** The member's text in the field: an edit only while it differs from what
 *  it started from (typed back to it, nothing is marked edited). */
export function editAnswer(workspaceId: string, text: string): void {
  const c = idleComposer(workspaceId);
  if (!c || c.newer) return;
  // A changed text is a new one: whether it is cut is known again only from
  // the backend (`cutKnown` goes).
  useCompare.getState().patchComposer(workspaceId, { edited: text === editBase(c) ? undefined : text, cutKnown: false });
}

/** Undo my changes: back to the text as read (or as selected). */
export function undoEdit(workspaceId: string): void {
  const c = idleComposer(workspaceId);
  if (!c || c.newer) return;
  useCompare.getState().patchComposer(workspaceId, { edited: undefined, cutKnown: false });
}

/** Keep my changes: the member's edit stays what goes; the newer answer only
 *  becomes the one a later press compares against (so it passes once). The
 *  question stays the one of the turn the edit was made from. */
export function keepEdit(workspaceId: string): void {
  const c = idleComposer(workspaceId);
  const n = c?.newer;
  if (!c || !n?.answer.answer) return;
  useCompare.getState().patchComposer(workspaceId, {
    answer: n.answer.answer,
    answerKind: n.answer.answerKind,
    chars: n.answer.chars ?? n.answer.answer.length,
    cut: n.answer.cut,
    finishedAtMs: n.answer.finishedAtMs,
    cutKnown: false,
    newer: null,
    error: null,
    ...(n.unhold ? { held: false } : {}),
  });
}

/** Show the new answer: it replaces the member's edit (and the selection),
 *  shown open, as after "answered again". */
export function showNewAnswer(workspaceId: string): void {
  const c = idleComposer(workspaceId);
  const n = c?.newer;
  if (!c || !n?.answer.answer) return;
  useCompare.getState().patchComposer(workspaceId, {
    answer: n.answer.answer,
    answerKind: n.answer.answerKind,
    chars: n.answer.chars ?? n.answer.answer.length,
    cut: n.answer.cut,
    finishedAtMs: n.answer.finishedAtMs,
    cutKnown: false,
    newer: null,
    error: null,
    edited: undefined,
    editing: false,
    expanded: true,
    onlySelection: false,
    ...(n.unhold ? { held: false } : {}),
    ...questionAgain(workspaceId, c, n.answer),
  });
}

/** The switch "Only the text selected in …'s tile". An edit belongs to the
 *  text it was made on: the switch waits until it is undone. */
export function setOnlySelection(workspaceId: string, on: boolean): void {
  const c = idleComposer(workspaceId);
  if (!c || c.edited !== undefined || c.newer || !c.selection) return;
  useCompare.getState().patchComposer(workspaceId, { onlySelection: on, cutKnown: false });
}

/** The guard's own marker for "this press is no longer wanted": nothing is
 *  written and nothing is said. */
const CANCELLED = "\u0000compare-cancelled";

/** 1.179.0: how long the composer waits after a change before it asks the
 *  backend for the preview again. */
export const PREVIEW_DEBOUNCE_MS = 250;
const previewTimers = new Map<string, ReturnType<typeof setTimeout>>();
const previewSeq = new Map<string, number>();

const sameParts = (a: Composer, b: Composer) => {
  const qa = questionParts(a);
  const qb = questionParts(b);
  return passedAnswer(a) === passedAnswer(b) && a.ask === b.ask && a.note === b.note && a.from === b.from && qa?.text === qb?.text && qa?.cut === qb?.cut;
};

/** Review 2 (S2-1): the preview is asked for with the question on, and for
 *  the member's own text (an edit or a selection), whose cut it tells. */
function previewWanted(c: Composer): boolean {
  return questionParts(c) !== null || c.edited !== undefined || selectionOn(c);
}

/** 1.179.0: the composer's preview of the question as it will go, from
 *  `compare_prepare_paste` with the same parts a press sends (debounced),
 *  only while the switch is on. The write prepares again; nothing here is
 *  written, logged or kept beyond the open composer. */
export function refreshPreview(workspaceId: string): void {
  const pending = previewTimers.get(workspaceId);
  if (pending !== undefined) clearTimeout(pending);
  previewTimers.delete(workspaceId);
  // A newer request makes any answer still in flight stale.
  const seq = (previewSeq.get(workspaceId) ?? 0) + 1;
  previewSeq.set(workspaceId, seq);
  const c0 = useCompare.getState().byWorkspace[workspaceId]?.composer;
  if (!c0) return;
  if (!previewWanted(c0)) {
    if (c0.preview) useCompare.getState().patchComposer(workspaceId, { preview: null });
    return;
  }
  previewTimers.set(
    workspaceId,
    setTimeout(() => {
      previewTimers.delete(workspaceId);
      const c = useCompare.getState().byWorkspace[workspaceId]?.composer;
      if (!c || !previewWanted(c)) return;
      const question = questionParts(c);
      comparePreparePaste(pasteParts(c.from, c.ask, passedAnswer(c), c.note, question)).then(
        (preview) => {
          if (previewSeq.get(workspaceId) !== seq) return;
          const now = useCompare.getState().byWorkspace[workspaceId]?.composer;
          if (now && sameParts(now, c)) useCompare.getState().patchComposer(workspaceId, { preview });
        },
        // No preview: the composer shows the question without it; a press
        // prepares again and says if that fails.
        () => undefined,
      );
    }, PREVIEW_DEBOUNCE_MS),
  );
}
