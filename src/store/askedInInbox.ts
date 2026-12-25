/**
 * 1.187.0: Claude's own questions waiting in the Inbox, held apart from
 * `inboxQuestions.ts` (which writes them) so that the session states can read
 * since when without an import that goes round. In memory only.
 */
import { create } from "zustand";
import type { AskedNow } from "../lib/inboxQuestionsIpc";

/** An answer Claude got a moment ago. */
export type JustAnswered = { id: string; title: string; lines: { question: string; answer: string }[] };

export const useInboxQuestions = create<{ waiting: AskedNow[]; answered: JustAnswered[] }>(() => ({ waiting: [], answered: [] }));

/** Since when this session's question waits in the Inbox; null when none. */
export function askedInInboxAt(ptyId: string): number | null {
  return useInboxQuestions.getState().waiting.find((q) => q.ptyId === ptyId)?.askedAt ?? null;
}
