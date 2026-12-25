import { invoke } from "@tauri-apps/api/core";

// 1.186.0 (`undelivered_checks.rs`), out of `ipc.ts` for its line cap.

/** The Builder has that run's result, or the person discarded it. Repeatable;
 *  another run's id clears nothing. */
export function builderChecksDelivered(workspaceId: string, cardId: string, verifyRunId: string) {
  return invoke<void>("builder_checks_delivered", { workspaceId, cardId, verifyRunId });
}

/** That run's result starts to go in (`on`), or nothing of it was typed. */
export function builderChecksTyping(workspaceId: string, cardId: string, verifyRunId: string, on: boolean) {
  return invoke<void>("builder_checks_typing", { workspaceId, cardId, verifyRunId, on });
}

/** The review settled at `at` starts to go in (`on`), or nothing of it was
 *  typed (1.187.0). */
export function builderVerdictTyping(workspaceId: string, cardId: string, at: number, on: boolean) {
  return invoke<void>("builder_verdict_typing", { workspaceId, cardId, at, on });
}

/** The person copied the review settled at `at` to send it themselves, or
 *  (`copied: false`) pressed Send after all. */
export function builderVerdictCopied(workspaceId: string, cardId: string, at: number, copied: boolean) {
  return invoke<void>("builder_verdict_copied", { workspaceId, cardId, at, copied });
}

/** The person discarded the review settled at `at`: Plyloft doesn't send it. */
export function builderVerdictDiscarded(workspaceId: string, cardId: string, at: number) {
  return invoke<void>("builder_verdict_discarded", { workspaceId, cardId, at });
}
