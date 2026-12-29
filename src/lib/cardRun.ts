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
import { cardDelivery } from "./cardLifecycle.ts";
import type { CardRun, CardStep } from "./connectIpc.ts";
import { FIX_ROUND_CAP } from "./fixRoundCheck.ts";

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
/** Resume needs more time. */
export const outOfTime = (run: CardRun) => run.ms >= run.hours * HOUR;

// ── Words ───────────────────────────────────────────────────────────────

export const CREATE_AND_START = "Create and start";
export const AFTER_MERGE = "Start each card only after I merged the one before";
export const START_FROM = "Each card starts from the branch your cards go to. It doesn’t have the work of a card you haven’t merged.";
export const ONE_LINE = "Plyloft is already starting other cards here. Create these, and start them when those are done.";

/** What starting `n` cards opens. */
export function sessionsWords(n: number, atOnce: number, byItself: boolean): string {
  const open = n === 1 ? "1 Builder session starts" : `${n} Builder sessions start, ${atOnce >= n ? "all together" : atOnce === 1 ? "one at a time" : `${atOnce} at a time`}`;
  return `${open}. When a Builder finishes, Plyloft presses Finish and check once: your checks run and the Reviewer reads the changes. ` +
    (byItself ? `If the Reviewer asks for changes, the Builder gets up to ${FIX_ROUND_CAP} more rounds, each with another review. ` : "If the Reviewer asks for changes, the card waits for you, as you set. ") +
    "All of it uses your plans. Claude and Codex still ask you for permissions. Nothing is shipped.";
}

const PAUSED: Record<NonNullable<CardRun["why"]>, string> = {
  person: "Paused: you stopped it",
  time: "Paused: the time is over",
  refused: "Paused: a card didn’t start",
  asked: "Paused: a card needs an answer before it starts",
  team: "Paused: you stopped the team",
  quit: "Paused: Plyloft was closed",
};

/** “Cards: 2 working, 1 ready, 3 to start”. */
export function lineWords(run: CardRun): string {
  const n = (...steps: CardStep[]) => run.cards.filter((c) => steps.includes(c.step)).length;
  const need = n("needsYou");
  const parts = [
    [n("starting", "working"), "working"], [n("ready"), "ready"], [n("merged"), "merged"],
    [need, need === 1 ? "needs you" : "need you"], [n("waiting"), "to start"],
  ].filter(([count]) => count).map(([count, word]) => `${count} ${word}`);
  return `Cards: ${parts.join(", ")}`;
}

/** Why it doesn't go on. `title`: the card that didn't start. */
export function pausedWords(run: CardRun, now: number, title?: string): string | null {
  const why = run.why ?? (lineOn(run, now) ? null : "time");
  if (!why) return null;
  if (title && why === "refused") return `Paused: “${title}” didn’t start`;
  if (title && why === "asked") return `Paused: “${title}” needs an answer before it starts`;
  return PAUSED[why];
}
