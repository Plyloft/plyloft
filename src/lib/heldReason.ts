// Why nothing was written to a chat, in one fixed word: for the backend's log
// when a team stands still (`connect/run/still.rs` knows the same list). Never
// text of a chat or of a screen, and never shown.
// Pure: node-testable.
import type { CompareAnswer } from "./compareIpc.ts";
import type { TileFacts } from "./compareView.ts";
import {
  COMPARE_CODEX_SEARCH_OPEN,
  PLAN_WAITING_WORDS,
  conversationUnknownWords,
  targetAsksWords,
  targetDraftWords,
  targetEndedWords,
  targetWorkingWords,
  type CompareVendor,
} from "./compareWords.ts";

export const REASONS = [
  "notOpen", "ended", "asks", "plan", "conversation", "turnOpen", "working", "workingBefore", "search", "noBox", "typed", "justTyped",
  "boxBefore", "questionUnread", "typedUnread", "noProof", "notDrawn", "moved", "typedUnseen", "backend", "unknown",
] as const;
export type Reason = (typeof REASONS)[number];

/** Of what `deliveryGate` answered. `…Before`: the screen now says otherwise,
 *  and what was kept from an earlier look decided. */
export function gateReason(to: CompareVendor, words: string, f: TileFacts, answer: CompareAnswer | null | undefined, live?: { promptIdle: boolean | null; working: boolean | null } | null): Reason {
  if (words === targetEndedWords(to)) return "ended";
  if (words === targetAsksWords(to)) return "asks";
  if (words === PLAN_WAITING_WORDS) return "plan";
  if (words === conversationUnknownWords(to)) return "conversation";
  if (words === targetWorkingWords(to)) return f.working !== true ? "turnOpen" : live?.working === true ? "working" : "workingBefore";
  if (words === COMPARE_CODEX_SEARCH_OPEN) return "search";
  if (words === targetDraftWords(to)) return f.draftNow === false ? "boxBefore" : "typed";
  if (!f.live) return "notOpen";
  if (answer && answer.conversation !== "known" && answer.conversation !== "unstarted") return "conversation";
  if (f.boxDrawn === false) return "noBox";
  if (f.inputQuietMs != null && f.inputQuietMs < 5000) return "justTyped";
  if (f.question === null) return "questionUnread";
  if (f.draft === null) return "typedUnread";
  if (f.promptIdle !== true) return live?.promptIdle === true ? "boxBefore" : "noProof";
  return f.readyBox === true || f.boxMode === true ? "unknown" : "noProof";
}
