/**
 * 1.191.0: *Create and start*, the pure half: which card starts next, what a
 * card on the way is now, and every word about it. `cardRunStore.ts` drives
 * it; the record and its limits are Rust's (`connect/run/cards.rs`).
 *
 * The line starts cards and presses the first Finish and check of each. After
 * that a card goes as it always did: its checks, its review, and the fix
 * rounds the person's own setting allows. Shipping stays theirs.
 */
import type { KanbanCard } from "../ipc.ts";
import { readyToShipForStage } from "./boardSemantics.ts";
import { cardDelivery, pausedOnClose } from "./cardLifecycle.ts";
import type { CardRun, CardStep } from "./connectIpc.ts";

export const AT_ONCE = [1, 2, 3];
export const AT_ONCE_DEFAULT = 2;
export const LINE_HOURS = [2, 4, 8, 12];
export const LINE_HOURS_DEFAULT = 4;
const MAX_HOURS = 12;
const HOUR = 3_600_000;

/** A pause in what a session prints isn't the end of its turn. */
export const FIRST_FINISH_SETTLE_MS = 10_000;
/** A session just opened can stand at its prompt before it reads the card. */
export const FIRST_NOTHING_MS = 60_000;
/** How long nothing at all may go on with a card before it is the person's.
 *  The steps between a build saved, checked and reviewed take seconds. */
export const STILL_MS = 60_000;

const active = (step: CardStep) => step === "starting" || step === "working";

/** On, and still in its time. */
export const lineOn = (run: CardRun, now: number) => run.why == null && (run.until == null || now < run.until);
/** Something of it is still to start or on its way. */
export const lineOpen = (run: CardRun | null | undefined): run is CardRun =>
  !!run && run.cards.some((c) => c.step === "waiting" || active(c.step));

/** The card to start now, in the person's order; null: none may. */
export function nextToStart(run: CardRun, now: number): string | null {
  if (!lineOn(run, now) || run.cards.filter((c) => active(c.step)).length >= run.atOnce) return null;
  const at = run.cards.findIndex((c) => c.step === "waiting");
  if (at < 0 || (run.afterMerge && run.cards.slice(0, at).some((c) => c.step !== "merged"))) return null;
  return run.cards[at].id;
}

/** What this window knows of a card on the way, beside the card. */
export type CardNow = {
  /** Its session, a question of it included, or Finish and check, is at work. */
  busy: boolean;
  /** Its fix rounds check by themselves (the card's switch, else Settings). */
  roundsByItself: boolean;
  /** A round waits for the person for good: two in a row, nothing changed… */
  roundHeld: boolean;
  /** Since when nothing goes on with it; null: something does. */
  stillSince: number | null;
};

/** Where a card stands after its first Finish and check, or null: as before. */
export function standing(card: KanbanCard | undefined, step: CardStep, seen: CardNow, now: number): CardStep | null {
  if (step === "waiting" || step === "starting" || step === "merged") return null;
  if (!card) return step === "working" ? "needsYou" : null;
  const delivery = cardDelivery(card);
  if (delivery === "landed") return "merged";
  if (card.archived) return step === "working" ? "needsYou" : null;
  if (step === "ready") return null;
  if (delivery === "sent" || readyToShipForStage(card)) return "ready";
  if (step === "needsYou") return null;
  const builder = card.builder;
  if (!builder) return "needsYou";
  const review = builder.review;
  const last = builder.snapshots[builder.snapshots.length - 1]?.n;
  const checksRun = card.verifyStatus === "queued" || card.verifyStatus === "running";
  if (last != null && !checksRun && review?.status === "done" && review.snapshotN === last && review.verdict === "changes_requested") {
    if (!seen.roundsByItself || seen.roundHeld) return "needsYou";
  }
  if (checksRun || review?.status === "running" || seen.busy) return null;
  return seen.stillSince != null && now - seen.stillSince >= STILL_MS ? "needsYou" : null;
}

/** Hours that may still be added. */
export const hoursLeft = (run: CardRun) => Math.max(0, MAX_HOURS - run.hours);
/** What one press adds. */
export const moreHours = (run: CardRun) => Math.min(2, hoursLeft(run));
/** Resume needs more time. */
export const outOfTime = (run: CardRun) => run.ms >= run.hours * HOUR;

// ── Words ───────────────────────────────────────────────────────────────

export const CREATE_AND_START = "Create and start";
export const AFTER_MERGE = "Start each card only after I merged the one before";
export const START_FROM = "Each card starts from the branch your cards go to. It doesn’t have the work of a card you haven’t merged.";
export const ONE_LINE = "Plyloft is already starting other cards here. Create these, and start them when those are done.";

const PAUSED: Record<NonNullable<CardRun["why"]>, string> = {
  person: "Paused: you stopped it",
  time: "Paused: the time is over",
  refused: "Paused: a card didn’t start",
  asked: "Paused: a card needs an answer before it starts",
  team: "Paused: you stopped the team",
  quit: "Paused: Plyloft was closed",
};

/** “Cards: 2 working, 1 ready, 3 to start”. `board`: its cards. One that only
 *  stopped with Plyloft is paused, as its tile says, and asks nothing. */
export function lineWords(run: CardRun, board: readonly KanbanCard[] = []): string {
  const held = run.cards.filter((c) => c.step === "needsYou" && board.some((b) => b.id === c.id && pausedOnClose(b))).length;
  const n = (...steps: CardStep[]) => run.cards.filter((c) => steps.includes(c.step)).length;
  const need = n("needsYou") - held;
  const parts = [
    [n("starting", "working"), "working"], [n("ready"), "ready"], [n("merged"), "merged"],
    [need, need === 1 ? "needs you" : "need you"], [held, "paused"], [n("waiting"), "to start"],
  ].filter(([count]) => count).map(([count, word]) => `${count} ${word}`);
  return `Cards: ${parts.join(", ")}`;
}

/** A line that doesn't go on, in the words of the Wall, of the Inbox and of
 *  Projects. Null: over, or its cards are being started. `asks`: it needs the
 *  person, as a team does in `runNews`: not one they stopped, nor one the quit
 *  did. `card`: the one that made it pause, until the person starts it. */
export function pausedLine(run: CardRun | null | undefined, now: number, held?: KanbanCard, board?: readonly KanbanCard[]): { words: string; paused: string; asks: boolean; card?: string } | null {
  if (!lineOpen(run) || lineOn(run, now)) return null;
  const since = held?.builder?.ptyId ? held.id : undefined;
  return { words: lineWords(run, board), paused: pausedWords(run, now, held?.title, since)!, asks: !run.why || ["refused", "asked", "time"].includes(run.why), ...(held && !since ? { card: held.id } : {}) };
}

/** The same as a title and the line under it. Null: none of it is left. */
export function lineTitle(run: CardRun | null | undefined, now: number, board?: readonly KanbanCard[]): { head: string; sub: string } | null {
  const paused = lineOpen(run) && pausedWords(run, now);
  return lineOpen(run) ? { head: `${lineWords(run, board)}.`, sub: paused ? `${paused}.` : "" } : null;
}

/** Why it doesn't go on. `title`: the card that didn't start; `since`: its
 *  id, when the person started it by hand and the others wait for Resume. */
export function pausedWords(run: CardRun, now: number, title?: string, since?: string): string | null {
  const why = run.why ?? (lineOn(run, now) ? null : "time");
  if (!why) return null;
  if (title && since && (why === "refused" || why === "asked")) {
    const others = run.cards.some((c) => c.step === "waiting" && c.id !== since);
    return `Paused: “${title}” has started${others ? ", the others wait" : ""}`;
  }
  if (title && why === "refused") return `Paused: “${title}” didn’t start`;
  if (title && why === "asked") return `Paused: “${title}” needs an answer before it starts`;
  return PAUSED[why];
}
