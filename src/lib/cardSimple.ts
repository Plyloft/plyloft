import type { FileDiff, KanbanCard } from "../ipc.ts";
import { selfCheckWhat } from "./deliveryWords.ts";
import { cardHasNoChecks, NO_CHECKS_WORD } from "./checksWords.ts";
import { checksBesideReview } from "./liveChecks.ts";
import { cardLanded } from "./cardLifecycle.ts";
import type { CardLive, CardPresentation } from "./cardPresentation.ts";
import type { CardSaid } from "./wallItems.ts";
import type { DeliveryPath } from "./deliveryStage.ts";
import type { ChatChanged, ChatFileChange } from "./chatChanges.ts";
import { openPrBoard, prClosed } from "./prStatus.ts";

// The simple card page (card 3.7): one sentence, one button, what changed, and
// the rest closed in three rows. Words only; it decides nothing.

export const WHAT_CHANGED = "What changed";
export const CHANGES_NOT_READ = "Plyloft couldn’t read what changed.";
export const NOT_RIGHT = "Not right…";
export const CHECKS_ROW = "Checks";
export const PULL_REQUEST_ROW = "Pull request";
export const DETAILS_ROW = "Details";
/** Inside Details: the card's files, its past runs, its technical facts. */
export const cardFilesSummary = (toLookAt: number): string => (toLookAt > 0 ? `Files and history · ${toLookAt} to look at` : "Files and history");
export const OPEN_BUILDER_ROW = "Open the Builder";
/** Leads on failed checks: "Fix with the Builder" of the rest of the app. */
export const ASK_TO_FIX = "Ask the Builder to fix them";
/** More than this, and the list has a "Show all". */
export const FILES_SHOWN = 8;

/** The line under the sentence, unless it only says the sentence again. */
export function addsTo(say: string, line: string): string {
  const plain = (text: string) => text.toLowerCase().replace(/^the /, "").replace(/\.$/, "").trim();
  return plain(say) === plain(line) ? "" : line;
}

const TELLS = "Plyloft tells you when it's done.";
const NO_REVIEW = ", without a review this time";
const nameOf = (ai: string | undefined) => (ai === "codex" ? "Codex" : "Claude");

/** While Plyloft checks the work: the one thing that happens now. Null where
 *  that isn't known, or something else is to be said (a wait for memory, a
 *  search open in Codex). The whole of it stands in Details. */
export function stepNow(card: KanbanCard, shown: Pick<CardPresentation, "state" | "rule"> & { actionId: string }, live: Pick<CardLive, "session" | "checks">, noReview: boolean): string | null {
  const { builder } = card;
  if (shown.rule === "finishing") {
    if (shown.actionId !== "finish-and-check") return null;
    const { selfCheck, withoutReview } = live.session ?? {};
    const doing = selfCheck ? selfCheckWhat(nameOf(builder?.vendor), selfCheck.delivered) : "Saving this version";
    return `${doing}${withoutReview ? NO_REVIEW : ""}. ${TELLS}`;
  }
  if (shown.rule !== "base") return null;
  if (shown.state === "checking" && (live.checks ?? card.verifyStatus) === "running") return `Running your checks${noReview ? NO_REVIEW : ""}. ${TELLS}`;
  if (shown.state === "challenger-reviewing" && builder?.review?.status === "running") return `${nameOf(builder.review.provider)} is reviewing it${checksBesideReview(live.checks ?? null)}. ${TELLS}`;
  return null;
}

/** The files of the card's own change, as the list of What changed has them. */
export const changedFilesOf = (files: readonly FileDiff[]): ChatChanged[] =>
  files.map(({ path, kind }) => ({ path, kind: kind === "renamed" ? "modified" : kind }));

/** What changed in one: a renamed or binary file has no lines. */
export function changeOf(files: readonly FileDiff[], path: string): ChatFileChange {
  const file = files.find((f) => f.path === path);
  if (!file) return { kind: "same" };
  return file.hunks.length ? { kind: "lines", file } : { kind: "notText" };
}

/** At the right of Checks, never better than the sentence above it. */
export function checksRowWords(card: KanbanCard, shown: Pick<CardPresentation, "checks" | "state" | "rule">, said: Pick<CardSaid, "checked" | "skipped"> | null): string {
  const { verifyStatus, builder } = card;
  const review = builder?.review;
  // Its last result isn't news while a new round goes on: the row holds it.
  // "Running…" only once they do: the work is read again and saved first.
  const running = shown.checks ?? (shown.state === "checking" ? (verifyStatus === "queued" ? "queued" : "running") : null);
  if (running || shown.rule === "finishing") return running === "running" ? "Running…" : "Next";
  if (shown.state === "challenger-reviewing") return "Being reviewed";
  if (shown.rule === "checks-unfinished") return "Didn’t finish";
  if (verifyStatus === "failed") return "Failed";
  if (said?.checked) return "Passed, and approved";
  // A pass with no checks set up ran none: never "Passed".
  const passed = cardHasNoChecks(card) ? NO_CHECKS_WORD : "Passed";
  switch (said?.skipped) {
    case "both": return "Checks and review skipped";
    case "checks": return "Checks skipped";
    case "review": return `${passed} · review skipped`;
    case "noChecks": return `${passed} · approved`;
    case "later": return "Changed after its review";
  }
  const checks = verifyStatus === "passed" ? passed : verifyStatus === "skipped" ? "Checks skipped" : null;
  if (!checks) return "Not run yet";
  const last = builder?.snapshots[builder.snapshots.length - 1];
  const read = !review || review.status === "skipped" ? "review skipped"
    : review.status === "failed" ? "review didn’t finish"
    : review.status === "running" ? "being reviewed"
    : review.verdict === "changes_requested" ? "changes requested"
    : review.snapshotN !== last?.n || shown.state === "review-stale" ? "review out of date"
    : null;
  return !review ? `${checks} · not reviewed` : read ? `${checks} · ${read}` : checks;
}

/** At the right of Pull request. */
export function pullRequestRowWords(card: KanbanCard): string {
  if (!card.prUrl) return cardLanded(card) ? "None" : "None yet";
  const n = card.pr?.number ? `#${card.pr.number} · ` : "";
  if (card.pr?.state === "merged") return `${n}Merged`;
  if (prClosed(card)) return `${n}Closed`;
  return `${n}${openPrBoard(card)?.label ?? "Open"}`;
}

/** Where the change is stands under Pull request; at the top only when it asks
 *  for a sign-in or says something the sentence doesn't. */
export const pathOnTop = (path: DeliveryPath): boolean => path.signIn || path.helper !== null;
