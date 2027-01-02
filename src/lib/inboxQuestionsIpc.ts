import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { answersQuestionsHere, type Settings } from "./settingsShape";

// 1.187.0 (`inbox_questions/mod.rs`): Claude's own questions that wait for an
// answer in the Inbox. The texts come only with the list, never in an event.

export type AskedQuestion = {
  question: string;
  header: string;
  multiSelect: boolean;
  options: { label: string; description: string }[];
};

export type AskedNow = {
  /** Made for this one time it is asked. */
  id: string;
  ptyId: string;
  askedAt: number;
  /** When Plyloft gives it back to the chat. */
  expiresAt: number;
  questions: AskedQuestion[];
};

/** Options by their place in the question, and the person's own words. */
export type GivenAnswer = { choices: number[]; other: string | null };

/** Reading the list tells the backend that they are shown. */
export function inboxQuestionsList() {
  return invoke<AskedNow[]>("inbox_questions_list");
}

/** Whether the person has it on, as the backend holds it now: the window's
 *  own copy may learn of a change after the questions left. */
export async function answersInInboxOn(): Promise<boolean> {
  const behavior = (await invoke<Settings | null>("settings_get"))?.behavior;
  return !behavior || answersQuestionsHere(behavior);
}

/** Resolves with what Claude got, one text a question. */
export function inboxQuestionAnswer(id: string, ptyId: string, answers: GivenAnswer[]) {
  return invoke<string[]>("inbox_question_answer", { id, ptyId, answers });
}

/** Back to the chat, where Claude asks it. False: it wasn't waiting any more
 *  (declined there, for one). */
export function inboxQuestionRelease(id: string) {
  return invoke<boolean>("inbox_question_release", { id });
}

/** What keeps the setting from working now (`WithoutEffect` in Rust). */
export type WithoutEffect = {
  claude: "old" | "unknown" | null;
  version: string | null;
  needs: string;
  chats: ("ownSettings" | "launcher")[];
};

export function inboxQuestionsWithoutEffect() {
  return invoke<WithoutEffect>("inbox_questions_without_effect");
}

export function onInboxQuestionsChanged(handler: () => void) {
  return listen("inbox-questions://changed", () => handler());
}
