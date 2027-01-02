/**
 * 1.191.0: the driver of *Create and start* (`lib/cardRun.ts` has the rules
 * and the words, Rust the record and its limits). It starts the cards the
 * person read and ticked, in their order and a few at a time, through the
 * same Start build as a press, and presses the first Finish and check of each
 * at a clean end of turn with changes. The rest is what a card always does.
 *
 * In the window, because only the window reads a Builder's terminal. It never
 * answers a question, ships or merges. A start that is refused or would ask
 * something pauses the line; a card whose own account can't be used needs the
 * person, and the line goes on. After a restart the line is paused, and what was
 * half way waits for the person: the rounds of a card live in memory.
 */
import { useEffect } from "react";
import { create } from "zustand";
import type { KanbanCard } from "../ipc";
import { cardPick } from "../lib/cardAccounts";
import { effectiveBuilderVendor } from "../lib/cardPage";
import { accountTrouble } from "../lib/connectAccounts";
import { useClaudeAccounts } from "./claudeAccountsStore";
import { FIRST_FINISH_SETTLE_MS, FIRST_NOTHING_MS, lineOn, nextToStart, standing, type CardNow } from "../lib/cardRun";
import { connectControl, type CardRun, type CardStep, type ConnectState, type RunAction } from "../lib/connectIpc";
import { everyBeat } from "../lib/connectTick";
import { cardChangedSinceStart } from "../lib/fixRoundActions";
import { fixRoundCheckOn, fixRoundNext, type FixRound, type FixRoundHold } from "../lib/fixRoundCheck";
import { useBuilder, type StartOutcome } from "./builderStore";
import { isFollowed, setFollowed } from "./cardRunFollowed";
import { fixRoundSessionOf, useFixRound } from "./fixRoundStore";
import { useKanban } from "./kanbanStore";
import { useSettings } from "./settingsStore";

const TICK_MS = 2_000;
/** A start this window doesn't know of (it was loaded again meanwhile) either
 *  shows its session by then or is given back. */
const LOST_START_MS = 180_000;

type Line = { run: CardRun; version: number };
/** In memory: the first build of one card. */
type First = { round: FixRound; changed?: boolean | null; pressed?: boolean };

type CardRunState = {
  lines: Record<string, Line | undefined>;
  /** The card that made the line pause as it started. */
  stoppedAt: Record<string, string | undefined>;
  /** The project whose Wall opens its notices by itself: pressed elsewhere. */
  asked: string | null;
};
export const useCardRun = create<CardRunState>(() => ({ lines: {}, stoppedAt: {}, asked: null }));

const first = new Map<string, First>();
const still = new Map<string, number>();
const starting = new Map<string, string>();
const reading = new Set<string>();
/** The person just pressed: they are there to answer what the next start asks. */
const mayAsk = new Set<string>();

function forgetCard(id: string) {
  first.delete(id);
  still.delete(id);
}

/** The version at which a project's line was found gone: what was read before
 *  it doesn't bring it back. */
const goneAt = new Map<string, number>();

/** What the backend says of a project's line, from whoever read it. */
export function noteLine(ws: string, state: Pick<ConnectState, "cardRun" | "version"> | null | undefined): void {
  if (!state) return;
  const was = useCardRun.getState().lines[ws];
  if (state.version < (was?.version ?? goneAt.get(ws) ?? 0)) return;
  if (!was && !state.cardRun) return;
  const run = state.cardRun ?? null;
  if (was && run && JSON.stringify(was.run) === JSON.stringify(run)) {
    was.version = state.version;
    return;
  }
  for (const card of was?.run.cards ?? []) if (!run?.cards.some((c) => c.id === card.id)) forgetCard(card.id);
  useCardRun.setState((s) => {
    const lines = { ...s.lines };
    if (run) lines[ws] = { run, version: state.version };
    else {
      delete lines[ws];
      goneAt.set(ws, state.version);
    }
    return { lines, stoppedAt: run && run.why ? s.stoppedAt : { ...s.stoppedAt, [ws]: undefined } };
  });
  follow();
  if (run && !lineOn(run, Date.now())) takeBack(run);
}

function follow() {
  const now = Date.now();
  const ids = Object.values(useCardRun.getState().lines).flatMap((line) =>
    line && lineOn(line.run, now) ? line.run.cards.filter((c) => c.step === "working").map((c) => c.id) : []);
  setFollowed(new Set(ids));
}

/** The line stopped: a self-check of its own press that isn't in the session
 *  yet doesn't go in. One already there goes on. */
function takeBack(run: CardRun) {
  for (const { id } of run.cards) {
    const mine = first.get(id);
    const check = useBuilder.getState().selfCheck[id];
    if (!mine?.pressed || !check || check.deliveredAt != null) continue;
    if (useBuilder.getState().cancelSelfCheck(id)) mine.pressed = false;
  }
}

async function send(ws: string, action: RunAction): Promise<ConnectState> {
  const state = await connectControl(ws, action, null);
  noteLine(ws, state);
  return state;
}
const step = (ws: string, id: string, to: CardStep) =>
  send(ws, { op: "cardStep", id, step: to }).then(() => true, (e) => {
    console.warn(`cardRun: ${to} of ${id} wasn't taken`, e);
    return false;
  });

// ── The person's presses. A refusal rejects with the backend's words. ────

export async function startLine(ws: string, consent: Extract<RunAction, { op: "startCards" }>["consent"]): Promise<void> {
  mayAsk.add(ws);
  await send(ws, { op: "startCards", consent });
  schedule();
}
export async function resumeLine(ws: string, hours?: number): Promise<void> {
  mayAsk.add(ws);
  await send(ws, { op: "resumeCards", ...(hours ? { hours } : {}) });
  schedule();
}
export async function stopLine(ws: string): Promise<void> {
  mayAsk.delete(ws);
  await send(ws, { op: "pauseCards", why: "person" });
}
export async function endLine(ws: string): Promise<void> {
  mayAsk.delete(ws);
  await send(ws, { op: "endCards" });
}

// ── One look ────────────────────────────────────────────────────────────

const boardCard = (ws: string, id: string): KanbanCard | undefined =>
  useKanban.getState().byWorkspace[ws]?.cards.find((c) => c.id === id);
const finishing = (id: string) => {
  const b = useBuilder.getState();
  return Boolean(b.selfCheck[id] || b.doneBusy[id]);
};

/** The account chosen for this card's Builder was removed or isn't signed in.
 *  Only this card waits for that: the ones after it may run on others. */
async function waitsForAccount(card: KanbanCard | undefined): Promise<boolean> {
  if (!card) return false;
  const vendor = effectiveBuilderVendor(useBuilder.getState().vendorPref[card.id], card, useSettings.getState().settings.behavior.builderVendor);
  const pick = cardPick(card, vendor, "builder");
  if (!pick.account) return false;
  await useClaudeAccounts.getState().refresh();
  return accountTrouble(useClaudeAccounts.getState().rows, new Map(), pick, "the Builder", null) !== null;
}

async function startOne(ws: string, id: string): Promise<void> {
  starting.set(ws, id);
  try {
    if (!(await step(ws, id, "starting"))) return;
    // Stop, or the end of the line, came while the leave to start was given.
    const line = useCardRun.getState().lines[ws]?.run;
    if (!line || !lineOn(line, Date.now())) {
      await step(ws, id, "waiting");
      return;
    }
    // Before the start, which would claim its issue; and not the press's one
    // chance to ask, which goes to the next card.
    if (!boardCard(ws, id)?.builder?.ptyId && (await waitsForAccount(boardCard(ws, id)))) {
      await step(ws, id, "needsYou");
      return;
    }
    const asks = mayAsk.delete(ws);
    let outcome: StartOutcome = "refused";
    // The person was quicker: at work, built, shipped or put away by hand.
    const card = boardCard(ws, id);
    if (card?.builder?.ptyId || card?.archived || (card?.builder && card.columnId !== "todo")) outcome = "started";
    else {
      try {
        outcome = await useBuilder.getState().start(ws, id, undefined, undefined, { byItself: !asks });
      } catch (e) {
        console.warn(`cardRun: ${id} didn't start`, e); // The start said why.
      }
      await useKanban.getState().loadFromDisk(ws, true);
    }
    forgetCard(id);
    if (outcome === "started" || boardCard(ws, id)?.builder?.ptyId) {
      await step(ws, id, "working");
      return;
    }
    // Signed out while it was starting.
    if (await waitsForAccount(boardCard(ws, id))) {
      await step(ws, id, "needsYou");
      return;
    }
    // A card that is gone can't be tried again.
    await step(ws, id, boardCard(ws, id) ? "waiting" : "needsYou");
    await send(ws, { op: "pauseCards", why: outcome === "asked" ? "asked" : "refused" });
    useCardRun.setState((s) => ({ stoppedAt: { ...s.stoppedAt, [ws]: id } }));
  } catch (e) {
    console.warn("cardRun: the start couldn't be recorded", e);
  } finally {
    starting.delete(ws);
    schedule();
  }
}

/** A first build: null while there is nothing to do or to wait for. */
async function firstFinish(card: KanbanCard, now: number): Promise<CardStep | null> {
  const { id, workspaceId: ws } = card;
  const pty = card.builder?.ptyId;
  if (!pty) return null;
  let mine = first.get(id);
  if (mine?.pressed) return null;
  if (!mine || mine.round.ptyId !== pty) {
    mine = { round: { kind: "checks", ptyId: pty, sentAt: card.builder?.startedAt ?? now } };
    first.set(id, mine);
  }
  // The person's own press.
  if (finishing(id)) {
    mine.pressed = true;
    return null;
  }
  const session = fixRoundSessionOf(card);
  if (session.turnIdle && now - (session.turnIdleAt ?? now) < FIRST_FINISH_SETTLE_MS) return null;
  const action = fixRoundNext({ on: true, round: mine.round, ptyId: pty, session, finishing: false, selfChecks: 0, changed: mine.changed, now });
  switch (action.do) {
    case "note-turn":
      mine.round = { ...mine.round, turnStarted: true };
      return null;
    case "ask-changed": {
      const changed = await cardChangedSinceStart(ws, id).catch(() => null);
      mine.changed = changed;
      mine.round = { ...mine.round, changedRead: { at: now, idleAt: session.turnIdleAt, again: action.again === true } };
      return null;
    }
    case "hold": {
      const over: FixRoundHold[] = ["nothing", "unknown"];
      if (!over.includes(action.reason)) return null; // It asks, or the person is in it.
      if (now - mine.round.sentAt >= FIRST_NOTHING_MS) return "needsYou";
      mine.changed = undefined;
      return null;
    }
    case "start":
      // Stopped while the changes were read.
      if (!isFollowed(id)) return null;
      mine.pressed = true;
      try {
        await useBuilder.getState().done(ws, id, { unwatched: true });
        return null;
      } catch (e) {
        console.warn(`cardRun: Finish and check of ${id} failed`, e); // The press said why.
        return "needsYou";
      }
    default:
      return null;
  }
}

function seenNow(card: KanbanCard, now: number): CardNow {
  const session = fixRoundSessionOf(card);
  const round = useFixRound.getState().rounds[card.id];
  const held = round?.held != null && round.held !== "asks";
  const busy = finishing(card.id) || (session.attached && (!session.turnIdle || session.asking)) || (round != null && !held);
  if (busy) still.delete(card.id);
  else if (!still.has(card.id)) still.set(card.id, now);
  return {
    busy,
    roundsByItself: fixRoundCheckOn(card, useSettings.getState().settings.behavior.checkFixRoundsByItself !== false),
    roundHeld: held,
    stillSince: still.get(card.id) ?? null,
  };
}

/** One look at a project's line. The start of a card isn't waited for. */
export async function stepLine(ws: string, now = Date.now()): Promise<void> {
  if (reading.has(ws)) return;
  reading.add(ws);
  try {
    const known = useCardRun.getState().lines[ws];
    if (!known) return;
    noteLine(ws, await connectControl(ws, { op: "view" }, known.version));
    follow();
    if (!useKanban.getState().byWorkspace[ws]?.loaded) await useKanban.getState().loadFromDisk(ws);
    if (!useKanban.getState().byWorkspace[ws]?.loaded) return;
    for (const { id, step: at } of useCardRun.getState().lines[ws]?.run.cards ?? []) {
      const card = boardCard(ws, id);
      if (at === "starting" && starting.get(ws) !== id) {
        if (card?.builder?.ptyId) await step(ws, id, "working");
        else if (!still.has(id)) still.set(id, now);
        else if (now - still.get(id)! >= LOST_START_MS) {
          still.delete(id);
          await step(ws, id, "waiting");
          await send(ws, { op: "pauseCards", why: "refused" });
          useCardRun.setState((s) => ({ stoppedAt: { ...s.stoppedAt, [ws]: id } }));
        }
        continue;
      }
      // Paused, only what is a plain fact of the card is kept up to date.
      const on = isFollowed(id);
      let next = card
        ? standing(card, at, on ? seenNow(card, now) : { busy: true, roundsByItself: true, roundHeld: false, stillSince: null }, now)
        : standing(card, at, { busy: false, roundsByItself: true, roundHeld: false, stillSince: null }, now);
      if (!next && on && card?.builder && card.builder.snapshots.length === 0) next = await firstFinish(card, now);
      if (next && next !== at) {
        await step(ws, id, next);
        still.delete(id);
      }
    }
    const run = useCardRun.getState().lines[ws]?.run;
    const go = run && !starting.has(ws) && nextToStart(run, now);
    if (go) void startOne(ws, go);
  } catch (e) {
    console.warn("cardRun: a look failed", e);
  } finally {
    reading.delete(ws);
  }
}

/** A line every card of which is merged says nothing new. */
const worthALook = (run: CardRun) => run.cards.some((c) => c.step !== "merged");

let started = false;
let pending: ReturnType<typeof setTimeout> | null = null;
function schedule() {
  if (pending || !started) return;
  pending = setTimeout(() => {
    pending = null;
    for (const [ws, line] of Object.entries(useCardRun.getState().lines)) if (line && worthALook(line.run)) void stepLine(ws);
  }, 200);
}

/** Started once, at launch (`App.tsx`). With no line it does nothing. */
export function startCardRuns(): void {
  if (started) return;
  started = true;
  useKanban.subscribe((s, prev) => {
    if (s.byWorkspace !== prev.byWorkspace) schedule();
  });
  everyBeat(TICK_MS, schedule);
}

/** The line Connect's own readings show, for the driver. */
export function useNoteLine(ws: string, state: ConnectState): void {
  useEffect(() => noteLine(ws, state), [ws, state]);
}

/** The project was put away: back, its versions begin again. */
export function restartVersions(ws: string): void {
  goneAt.delete(ws);
  const line = useCardRun.getState().lines[ws];
  if (line) line.version = 0;
}

/** Tests only. */
export function resetCardRunForTests(): void {
  for (const m of [first, still, starting, goneAt]) m.clear();
  for (const s of [reading, mayAsk]) s.clear();
  setFollowed(new Set());
  useCardRun.setState({ lines: {}, stoppedAt: {}, asked: null });
}
