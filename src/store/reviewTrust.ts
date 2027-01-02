/**
 * Whether Claude trusts the folder Plyloft's reviews run in, by account, as it
 * was last read: one answer for the card's tile, its page and the trust step.
 * It only reads. The question is Claude's and the answer the person's.
 */
import { create } from "zustand";
import { claudeReviewTrustStatus, type ClaudeReviewTrust } from "../ipc";

type Read = ClaudeReviewTrust & { at: number };
/** The key of the account new sessions start on. */
export const trustKey = (account: string | null | undefined): string => account ?? "";
export const useReviewTrust = create<{ byAccount: Readonly<Record<string, Read>> }>(() => ({ byAccount: {} }));

const reading = new Map<string, Promise<ClaudeReviewTrust>>();

/** Read now, or what was read less than `maxAgeMs` ago. */
export function readReviewTrust(account: string | null, maxAgeMs = 0): Promise<ClaudeReviewTrust> {
  const key = trustKey(account);
  const was = useReviewTrust.getState().byAccount[key];
  if (was && Date.now() - was.at < maxAgeMs) return Promise.resolve(was);
  const now = reading.get(key);
  if (now) return now;
  const its = claudeReviewTrustStatus(account).then((status) => {
    const before = useReviewTrust.getState().byAccount[key];
    // The same answer draws nothing again.
    if (before && before.trusted === status.trusted && before.folder === status.folder) before.at = Date.now();
    else useReviewTrust.setState((s) => ({ byAccount: { ...s.byAccount, [key]: { ...status, at: Date.now() } } }));
    return status;
  }).finally(() => reading.delete(key));
  reading.set(key, its);
  return its;
}

export function resetReviewTrustForTests(): void {
  reading.clear();
  useReviewTrust.setState({ byAccount: {} });
}
