/**
 * 1.187.0: Claude's own multiple-choice questions that wait in the Inbox
 * (`inbox_questions/mod.rs`; off unless the person turned it on). In memory
 * only: the texts are never saved, logged or put in a notification.
 *
 * While one waits its session "asks", wherever its state is read: the tile
 * and the Builder's runtime carry `askedInInboxAt`, over what their screen
 * says (Claude draws only that it waits).
 */
import { cardIdOfSessionKey } from "../lib/buildBoth";
import { liveSessionPty } from "../lib/needsYou";
import { isMac } from "../lib/platform";
import {
  inboxQuestionAnswer,
  inboxQuestionRelease,
  inboxQuestionsList,
  onInboxQuestionsChanged,
  type AskedNow,
  type GivenAnswer,
} from "../lib/inboxQuestionsIpc";
import { useInboxQuestions, type JustAnswered } from "./askedInInbox";
import { useBuilder } from "./builderStore";
import { useKanban } from "./kanbanStore";
import { updateHiddenBuilders } from "./sessionStates";
import { useTiles } from "./tileStore";

/** How long the Inbox says what was answered. */
export const ANSWERED_SHOWN_MS = 60_000;

/** The PTY of an Inbox row's session: `tile:<id>`, `builder:<session key>`. */
export function ptyOfSession(session: string): string | null {
  if (session.startsWith("tile:")) {
    const id = session.slice("tile:".length);
    for (const board of Object.values(useTiles.getState().byWorkspace)) {
      const tile = board?.tiles.find((t) => t.id === id);
      if (tile) return tile.ptyId ?? null;
    }
    return null;
  }
  if (!session.startsWith("builder:")) return null;
  const key = session.slice("builder:".length);
  const card = cardIdOfSessionKey(key);
  for (const board of Object.values(useKanban.getState().byWorkspace)) {
    const found = board?.cards.find((c) => c.id === card);
    if (found) return liveSessionPty(found, key);
  }
  return useBuilder.getState().byCard[key]?.ptyId ?? null;
}

/** The question this session waits with in the Inbox, the oldest first. */
export function askedOf(session: string | undefined, waiting: readonly AskedNow[]): AskedNow | null {
  if (!session || waiting.length === 0) return null;
  const pty = ptyOfSession(session);
  return (pty && waiting.find((q) => q.ptyId === pty)) || null;
}

/** Whether the Inbox can have a row for that session. */
function hasRow(pty: string): boolean {
  if (Object.values(useTiles.getState().byWorkspace).some((b) => b?.tiles.some((t) => t.ptyId === pty && t.status === "running"))) return true;
  if (Object.values(useBuilder.getState().byCard).some((rt) => rt.ptyId === pty)) return true;
  return Object.values(useKanban.getState().byWorkspace).some((b) =>
    b?.cards.some((c) => c.builder?.ptyId === pty || c.buildBoth?.lanes.some((l) => l.ptyId === pty)),
  );
}

/** The sessions that wait here ask; the others are as their screen says. */
function mark(): void {
  const at = new Map<string, number>();
  for (const q of useInboxQuestions.getState().waiting) if (!at.has(q.ptyId)) at.set(q.ptyId, q.askedAt);
  useTiles.getState().markAskedInInbox(at);
  useBuilder.getState().markAskedInInbox(at);
}

let reading = 0;
export async function readInboxQuestions(): Promise<void> {
  const turn = ++reading;
  const list = (await inboxQuestionsList()) ?? [];
  if (turn !== reading) return;
  // Nobody could answer it here: back to the chat at once.
  const shown = list.filter((q) => hasRow(q.ptyId));
  for (const q of list) if (!shown.includes(q)) void inboxQuestionRelease(q.id).catch(() => {});
  useInboxQuestions.setState({ waiting: shown });
  mark();
  updateHiddenBuilders();
}

/** Hand over the person's answer. Throws with the sentence to show. */
export async function answerInInbox(q: AskedNow, title: string, answers: GivenAnswer[]): Promise<void> {
  try {
    const said = await inboxQuestionAnswer(q.id, q.ptyId, answers);
    const lines = q.questions.map((x, i) => ({ question: x.question, answer: said[i] ?? "" }));
    const done: JustAnswered = { id: q.id, title, lines };
    useInboxQuestions.setState((s) => ({ answered: [...s.answered, done] }));
    window.setTimeout(() => useInboxQuestions.setState((s) => ({ answered: s.answered.filter((a) => a.id !== q.id) })), ANSWERED_SHOWN_MS);
  } finally {
    await readInboxQuestions().catch(() => {});
  }
}

/** Give this session's question back to its chat, if one waits here. */
export function releaseToChat(session: string): void {
  const q = askedOf(session, useInboxQuestions.getState().waiting);
  if (q) void inboxQuestionRelease(q.id).catch(() => {});
}

let started = false;
/** Started once, at launch (`App.tsx`). Mac only for now, as the backend. */
export async function startInboxQuestions(): Promise<void> {
  if (started || !isMac()) return;
  started = true;
  const again = () => void readInboxQuestions().catch(() => {});
  await onInboxQuestionsChanged(again);
  // A card's terminal that opens starts a new runtime.
  useBuilder.subscribe((s, was) => {
    if (s.byCard !== was.byCard && useInboxQuestions.getState().waiting.length > 0) mark();
  });
  // A window that starts again finds what still waits.
  again();
}
