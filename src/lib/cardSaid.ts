import type { KanbanCard } from "../ipc";
import { everyRunChangedNothing } from "./boardSemantics";
import { READY_TO_SHIP_HEADLINE, SHIP_FAILED_HEADLINE, type CardLive, type CardPresentation } from "./cardPresentation";
import { CHECKS_FAILED } from "./cardLifecycle";
import { mergeReviewGap } from "./challengerReview";
import { cardHasNoChecks } from "./checksWords";
import { NEEDS_TRUST, type ReviewTrustSaid } from "./claudeReviewTrust";
import { editAskedSentence, isEditInboxDetail, hasEditConflict } from "./editConflict";
import { failedCheckLine } from "./failedCheckLine";
import { verifyNotNeeded } from "./skillCards";
import type { CardSaid, Skipped } from "./wallItems";

// What a card says of itself, for its tile and for its page (card 3.7): one
// source, so the two never disagree.

/** Its checks passed and its last work was approved by the review itself: "Ready
 *  to ship" is also said of a card whose review the person skipped or overruled. */
export function approved(card: KanbanCard): boolean {
  const { builder } = card;
  const last = builder?.snapshots[builder.snapshots.length - 1];
  return card.verifyStatus === "passed" && !!last && builder?.review?.status === "done" && builder.review.verdict === "approve" &&
    builder.review.snapshotN === last.n && mergeReviewGap(builder) === null;
}
/** A pass recorded with no checks set up: none ran, so it is never green. */
const nothingRan = (card: KanbanCard) => cardHasNoChecks(card) && !verifyNotNeeded(card.verifyHistory);
/** And nothing was committed since, by anybody: null while that isn't known. */
function checkedNow(card: KanbanCard, ships: boolean, tip: string | null): boolean | null {
  if (!ships || !approved(card) || nothingRan(card)) return false;
  const snapshots = card.builder!.snapshots;
  return tip ? tip === snapshots[snapshots.length - 1].sha : null;
}

/** Why one that can ship isn't checked. */
function skippedOf(card: KanbanCard, tip: string | null): Skipped | undefined {
  const { verifyStatus, builder } = card;
  const reviewed = builder?.review != null && builder.review.status !== "skipped";
  if (verifyStatus === "skipped") return reviewed ? "checks" : "both";
  if (!reviewed) return "review";
  if (verifyStatus !== "passed") return undefined;
  const last = builder!.snapshots[builder!.snapshots.length - 1];
  return nothingRan(card) && approved(card) && (tip === null || tip === last.sha) ? "noChecks" : "later";
}

/** Its page offers to ship it and has nothing else to say: a ship that failed,
 *  a closed pull request, findings still open or a review that didn't finish
 *  are said in the page's words. Only a newer build than the reviewed one has
 *  words of its own here. */
function canShip(card: KanbanCard, live: CardLive, shown: CardPresentation, tip: string | null): boolean {
  if (!shown.readyToShip && !resultNotRead(card, live, shown)) return false;
  if (shown.rule !== "review-truth") return shown.rule === "base";
  const { snapshots, review } = card.builder!;
  const last = snapshots[snapshots.length - 1];
  return review?.status === "done" && !review.failedPasses && review.snapshotN !== last?.n && (tip === null || tip === last?.sha);
}

/** Its page reads the result when it opens (and after each launch), and then
 *  says it can ship. Nothing recorded says otherwise, so it is said already:
 *  the same before and after, never a decision that comes and goes. */
function resultNotRead(card: KanbanCard, live: CardLive, shown: CardPresentation): boolean {
  return shown.state === "result-ready" && (!live.outcome || live.outcome.loading) && card.reviewStatus !== "conflict_blocked" && !everyRunChangedNothing(card);
}

/** "Working" of a Builder's card is only as true as its Builder's turn (the
 *  Inbox goes by `notWorking` for the same). */
function buildersWork(card: KanbanCard, shown: CardPresentation): boolean {
  if (shown.rule === "builder-fixing") return true;
  if (shown.checks || shown.rule === "finishing" || shown.rule === "releasing" || shown.state !== "running") return false;
  const both = card.buildBoth && !card.buildBoth.outcome ? card.buildBoth : null;
  return both ? both.compare?.status !== "running" : !!card.builder?.ptyId;
}

/** `freshTip`: its branch as git says it now, null while that isn't known.
 *  `trust`: its review stopped at Claude's own question (`reviewTrustOf`). */
export function cardSaid(card: KanbanCard, live: CardLive, shown: CardPresentation, freshTip: string | null, trust: ReviewTrustSaid = null): CardSaid {
  // A turn cut off is over too, but nobody said it was done.
  const done = shown.waiting === "stopped" && live.session?.turnInterrupted !== true;
  const could = canShip(card, live, shown, freshTip);
  // Its page says so only once it has read the result.
  const failed = could && live.shipFailure !== null;
  // Which version of an edit to keep, where nothing more pressing waits: the
  // Inbox's own row for it, or a card that has only its ship left.
  const asks = !failed && (isEditInboxDetail(shown.inbox.detail) || (could && hasEditConflict(card)));
  const ships = could && !failed && !asks;
  const checked = checkedNow(card, ships, freshTip);
  const skipped = ships && checked === false ? skippedOf(card, freshTip) : undefined;
  // Only where that is what its page says of it.
  const why = !asks && shown.headline === CHECKS_FAILED ? failedCheckLine(card) : null;
  return {
    group: asks ? "needs_you" : shown.inbox.group,
    headline: failed ? SHIP_FAILED_HEADLINE : asks ? editAskedSentence(card) : trust === "asks" && shown.rule === "review-truth" ? NEEDS_TRUST : ships && shown.state === "result-ready" ? READY_TO_SHIP_HEADLINE : shown.headline,
    buildersWork: !asks && buildersWork(card, shown),
    ...(asks ? { asks } : ships ? { why: "ship" as const } : done ? { why: "done" as const } : {}),
    ...(skipped ? { skipped } : {}),
    ...(why ? { failed: why } : {}),
    checked,
  };
}
