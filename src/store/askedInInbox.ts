/**
 * 1.187.0: Claude's own questions waiting in the Inbox, held apart from
 * `inboxQuestions.ts` (which writes them) so that the session states can read
 * since when without an import that goes round. In memory only.
 */
import { create } from "zustand";
import type { AskedNow, GivenAnswer } from "../lib/inboxQuestionsIpc";

type Said = { question: string; answer: string }[];

/** An answer Claude got a moment ago. */
export type JustAnswered = { id: string; ptyId: string; name: string; askedAt: number; lines: Said };

/** What the person picked and wrote so far, by the question's id. */
export type Draft = { answers: GivenAnswer[]; reviewing: boolean };

/** A question that left the Inbox without an answer. */
export type LeftUnanswered = {
  id: string;
  ptyId: string;
  /** Its place among the questions, kept by what is said of it. */
  askedAt: number;
  /** The chat or card that asked, as it is called now. */
  name: string;
  line: string;
  /** What the person had picked or written: theirs to use in the chat. */
  written: Said;
};

type InboxQuestions = {
  waiting: AskedNow[];
  answered: JustAnswered[];
  left: LeftUnanswered[];
  drafts: Readonly<Record<string, Draft>>;
  /** When a question last came or went: the rows moved then. */
  movedAt: number;
  /** For a screen reader: what just happened, without the texts. */
  said: { ptyId: string; name: string; rest: string } | null;
};

export const useInboxQuestions = create<InboxQuestions>(() => ({ waiting: [], answered: [], left: [], drafts: {}, movedAt: 0, said: null }));

/** Since when this session's question waits in the Inbox; null when none. */
export function askedInInboxAt(ptyId: string): number | null {
  return useInboxQuestions.getState().waiting.find((q) => q.ptyId === ptyId)?.askedAt ?? null;
}
