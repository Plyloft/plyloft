/**
 * 1.186.0: the checks' result on its way to the card's Builder.
 *
 * The card records it as unsent when a run ends (`undelivered_checks.rs`);
 * `store/checksDelivery.ts` types it into the session once, the card's page
 * open or not, and the card then owes it no longer. This is what is owed and
 * its words, read from the card alone: no store, no IPC, so node runs it.
 */
import type { KanbanCard, VerifyEntry } from "../ipc.ts";
import { showBackendText } from "./backendMarks.ts";
import { verifyPassedMessage } from "./checksWords.ts";

/** The run whose result the Builder hasn't heard (`UndeliveredChecks`). */
export type UndeliveredChecks = {
  verifyRunId: string;
  /** When that run ended. */
  at: number;
  /** Plyloft had started to type it: the Builder may have it. */
  tried?: boolean;
};

export type ChecksOwed = {
  runId: string;
  passed: boolean;
  /** What the Builder is told. */
  message: string;
  /** Left over, from another run of Plyloft or a session that ended: shown,
   *  and sent only on a press. */
  ask: boolean;
  /** It may have arrived. */
  tried: boolean;
};

/** The words for the Builder about one run that ended. */
export function checksResultMessage(entry: Pick<VerifyEntry, "status" | "summary" | "steps">): string {
  if (entry.status === "passed") return verifyPassedMessage(entry.steps?.length ?? 0);
  const detail = (entry.steps ?? [])
    .filter((s) => !s.passed)
    .map((s) => `- ${s.kind}: ${showBackendText(s.reason ?? "no reason recorded").slice(0, 1200)}`)
    .join("\n");
  const reason = showBackendText((entry.summary ?? "").replace(/^verify failed:\s*/, "")).slice(0, 300);
  return `[Plyloft] Verification FAILED${reason ? ` — ${reason}` : ""}.\n${detail}\nFix it in this folder, then stop: Plyloft checks your fix when you are done.`;
}

/** What the card owes its Builder, or null. */
export function checksOwed(
  card: Pick<KanbanCard, "builder" | "verifyHistory">,
  leftOver: (verifyRunId: string) => boolean,
): ChecksOwed | null {
  const owed = card.builder?.undeliveredChecks;
  if (!owed) return null;
  const entry = (card.verifyHistory ?? []).find((e) => e.verifyRunId === owed.verifyRunId);
  if (!entry) return null;
  return {
    runId: owed.verifyRunId,
    passed: entry.status === "passed",
    message: checksResultMessage(entry),
    ask: leftOver(owed.verifyRunId),
    tried: owed.tried === true,
  };
}

/** The card's line for a result that waits for the person. */
export function checksOwedLine(owed: Pick<ChecksOwed, "passed" | "tried">): string {
  if (owed.tried) {
    return `The checks ${owed.passed ? "passed" : "failed"}. The Builder may have been told already: look at the session before you send it again.`;
  }
  return owed.passed
    ? "The checks passed, but the Builder hasn't heard it."
    : "The checks failed, but the Builder hasn't heard it.";
}
