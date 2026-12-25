import type { KanbanCard, VerifyJobStatus } from "../ipc.ts";
import { MEMORY_WAIT_SENTENCE } from "./checkQueue.ts";

/** Where a card's checks are now: in line, running, or neither. */
export type LiveChecks = "queued" | "running" | null;

export function liveChecksOf(job: Pick<VerifyJobStatus, "state"> | null | undefined): LiveChecks {
  const kind = job?.state.kind;
  return kind === "queued" || kind === "running" ? kind : null;
}

/** A card as shown: `checksUnfinished` when its last checks never came to a
 *  result. Never saved. */
export type ShownChecks<T> = T & { checksUnfinished?: true };

/** The card with its checks as they are now. A saved card says `queued` from
 *  the moment they are asked for until their result, running included, and
 *  still does after Plyloft quit during them: with nothing behind it, they
 *  count as not run. `undefined`: not known here, the saved word stands. */
export function withLiveChecks<T extends { verifyStatus?: KanbanCard["verifyStatus"] }>(
  card: T,
  live: LiveChecks | undefined,
): ShownChecks<T> {
  if (live === undefined) return card;
  const saved = card.verifyStatus;
  if (live) return live === saved ? card : { ...card, verifyStatus: live };
  return saved === "queued" || saved === "running" ? { ...card, verifyStatus: "none", checksUnfinished: true } : card;
}

/** Rust's Inbox row of a finished card whose checks were asked for and have
 *  no result saved (`inbox.rs::CHECKS_ASKED_DETAIL`). */
export const CHECKS_ASKED_INBOX_DETAIL = "checks asked for";

export const CHECKS_UNFINISHED_LABEL = "The checks didn't finish";
export const CHECKS_UNFINISHED_SENTENCE = "They stopped before a result, so this work isn't checked yet.";
export const CHECKS_UNFINISHED_WORD = "Didn't finish";
export const RUN_CHECKS_LABEL = "Run the checks";
export const RUN_CHECKS_TITLE = "Run the project's checks against this card's working tree";

export const CHECKS_WAITING_LABEL = "Checks waiting";
export const CHECKS_WAITING_SENTENCE = "They start when it's their turn.";

export const CHECKS_WAITING_MEMORY_LABEL = "Checks waiting for memory";

/** Checks in line: the state word and its sentence. */
export function checksWaitingWords(forMemory: boolean | undefined): { label: string; helper: string } {
  return forMemory
    ? { label: CHECKS_WAITING_MEMORY_LABEL, helper: MEMORY_WAIT_SENTENCE }
    : { label: CHECKS_WAITING_LABEL, helper: CHECKS_WAITING_SENTENCE };
}

/** What a sentence about a review adds on the checks beside it. */
export function checksBesideReview(live: LiveChecks): string {
  if (live === "queued") return ", and your checks are waiting for their turn";
  return live === "running" ? ", and your checks are running" : "";
}
