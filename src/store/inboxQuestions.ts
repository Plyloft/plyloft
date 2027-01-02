/**
 * 1.187.0: Claude's own multiple-choice questions that wait in the Inbox
 * (`inbox_questions/mod.rs`; off unless the person turned it on). In memory
 * only: the texts are never saved, logged or put in a notification.
 *
 * While one waits its session "asks", wherever its state is read: the tile
 * and the Builder's runtime carry `askedInInboxAt`, over what their screen
 * says (Claude draws only that it waits).
 */
import { cardIdOfSessionKey, laneKey } from "../lib/buildBoth";
import { teamNameNow } from "./teamNames";
import { builderWaitingKey } from "../lib/builderWaiting";
import { answerWords, isAnswered, looksAlike, NOT_WAITING, WENT_BACK } from "../lib/inboxAnswer";
import { liveSessionPty } from "../lib/needsYou";
import {
  answersInInboxOn,
  inboxQuestionAnswer,
  inboxQuestionRelease,
  inboxQuestionsList,
  onInboxQuestionsChanged,
  type AskedNow,
  type GivenAnswer,
} from "../lib/inboxQuestionsIpc";
import { useInboxQuestions, type JustAnswered } from "./askedInInbox";
import { useBuilder, useBuilderScreensRead } from "./builderStore";
import { useBuilderWaiting } from "./builderWaitingStore";
import { useKanban } from "./kanbanStore";
import { lookedAt } from "./lookedAt";
import { needsYouNow } from "./needsYouNow";
import { updateHiddenBuilders } from "./sessionStates";
import { useTiles } from "./tileStore";
import { useUi } from "./uiStore";
import { useWallOpen } from "./wallOpen";
import { useWorkspaces } from "./workspaceStore";

/** How long the Inbox says what was answered, or that a question left. */
export const ANSWERED_SHOWN_MS = 60_000;
const LEFT_KEPT = 20;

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

/** What a chat or a card is called now; null once it isn't here any more. */
function nameNow(pty: string): string | null {
  for (const board of Object.values(useTiles.getState().byWorkspace)) {
    const tile = board?.tiles.find((t) => t.ptyId === pty);
    if (tile) return teamNameNow(tile) ?? tile.label;
  }
  for (const board of Object.values(useKanban.getState().byWorkspace)) {
    const card = board?.cards.find((c) => c.builder?.ptyId === pty || c.buildBoth?.lanes.some((l) => l.ptyId === pty));
    if (card) return card.title;
  }
  return null;
}

/** What is said of a question goes by its chat's name of now, and by its last
 *  one after it closed. */
function renameNotes(): void {
  const renamed = <T extends { ptyId: string; name: string }>(notes: T[]): T[] => {
    const next = notes.map((n) => {
      const name = nameNow(n.ptyId);
      return name && name !== n.name ? { ...n, name } : n;
    });
    return next.some((n, i) => n !== notes[i]) ? next : notes;
  };
  const s = useInboxQuestions.getState();
  const left = renamed(s.left);
  const answered = renamed(s.answered);
  const said = s.said && renamed([s.said])[0];
  if (left !== s.left || answered !== s.answered || said !== s.said) useInboxQuestions.setState({ left, answered, said });
}

type Place = { session: string; name: string };
/** The row each waiting question was last drawn on, by its id. */
const placeOf = new Map<string, Place>();
/** Given back already; the backend may still list it for a moment. */
const givenBack = new Set<string>();
/** On its way to Claude: `answerInInbox` says how it ended. */
const sending = new Set<string>();

/** The sessions the Inbox draws a row for, by their PTY: the rows really on
 *  the page (`needsYouNow`), a card's own row included. */
function drawnPlaces(now: number): Map<string, Place> {
  const out = new Map<string, Place>();
  const add = (session: string, name: string) => {
    const pty = ptyOfSession(session);
    if (pty) out.set(pty, { session, name });
  };
  const { rows, feed } = needsYouNow(now);
  const boards = useKanban.getState().byWorkspace;
  const asking = useBuilderWaiting.getState().byCard;
  for (const e of feed?.events ?? []) {
    if (e.group !== "needs_you" || !e.cardId) continue;
    const card = boards[e.workspaceId]?.cards.find((c) => c.id === e.cardId);
    const builder = asking[builderWaitingKey(e.workspaceId, e.cardId)];
    if (card && builder) add(`builder:${builder.lane ? laneKey(card.id, builder.lane) : card.id}`, card.title);
  }
  for (const s of rows) if (!s.connect && !s.lost && s.question == null) add(s.id, s.where);
  return out;
}

/** The sessions that wait here ask; the others are as their screen says. */
function mark(): void {
  const at = new Map<string, number>();
  for (const q of useInboxQuestions.getState().waiting) if (!at.has(q.ptyId)) at.set(q.ptyId, q.askedAt);
  useTiles.getState().markAskedInInbox(at);
  useBuilder.getState().markAskedInInbox(at);
}

function running(pty: string): boolean {
  if (Object.values(useTiles.getState().byWorkspace).some((b) => b?.tiles.some((t) => t.ptyId === pty))) {
    return Object.values(useTiles.getState().byWorkspace).some((b) => b?.tiles.some((t) => t.ptyId === pty && t.status === "running"));
  }
  return Object.values(useKanban.getState().byWorkspace).some((b) =>
    b?.cards.some((c) => c.builder?.ptyId === pty || c.buildBoth?.lanes.some((l) => l.ptyId === pty)),
  );
}

/** What waits now. A question that left is told of: always when the person
 *  had picked or written something, else for a minute, and not when they
 *  went to its chat themselves or its session ended. */
function setWaiting(list: AskedNow[], how: { byPerson?: boolean; line?: string; turnedOff?: boolean } = {}): void {
  const s = useInboxQuestions.getState();
  // One on its way stays until Claude has it or it is known that it hasn't.
  const next = [...s.waiting.filter((q) => sending.has(q.id) && !list.some((n) => n.id === q.id)), ...list];
  const gone = s.waiting.filter((q) => !next.some((n) => n.id === q.id));
  const came = next.some((n) => !s.waiting.some((q) => q.id === n.id));
  const left = [...s.left];
  const drafts = { ...s.drafts };
  // What was said of an earlier question isn't said of the next one.
  const another = (pty: string) => gone.some((q) => q.ptyId === pty) || next.some((q) => q.ptyId === pty && !s.waiting.some((w) => w.id === q.id));
  let said = s.said && another(s.said.ptyId) ? null : s.said;
  for (const q of gone) {
    const place = placeOf.get(q.id);
    const draft = drafts[q.id];
    delete drafts[q.id];
    placeOf.delete(q.id);
    const written = (draft?.answers ?? []).flatMap((a, i) =>
      isAnswered(a) ? [{ question: q.questions[i].question, answer: answerWords(q.questions[i], a) }] : [],
    );
    if (!place || (written.length === 0 && (how.byPerson || !running(q.ptyId)))) continue;
    const back = givenBack.has(q.id) || Date.now() >= q.expiresAt - 1_000 || (how.turnedOff && running(q.ptyId));
    const line = how.line ?? (back ? WENT_BACK : NOT_WAITING);
    left.push({ id: q.id, ptyId: q.ptyId, askedAt: q.askedAt, name: place.name, line, written });
    said = { ptyId: q.ptyId, name: place.name, rest: `: ${line}` };
    if (written.length === 0) window.setTimeout(() => forgetLeft(q.id), ANSWERED_SHOWN_MS);
  }
  useInboxQuestions.setState({
    waiting: next,
    left: left.slice(-LEFT_KEPT),
    drafts,
    said,
    ...(gone.length > 0 || came || next.length !== s.waiting.length ? { movedAt: Date.now() } : {}),
  });
  mark();
  updateHiddenBuilders();
}

export function forgetLeft(id: string): void {
  if (!useInboxQuestions.getState().left.some((l) => l.id === id)) return;
  useInboxQuestions.setState((s) => ({ left: s.left.filter((l) => l.id !== id), movedAt: Date.now() }));
}

function notBack(q: AskedNow): void {
  useInboxQuestions.setState((s) => ({
    left: s.left.map((l) => (l.id === q.id && l.line === WENT_BACK ? { ...l, line: NOT_WAITING } : l)),
    said: s.said?.ptyId === q.ptyId && s.said.rest === `: ${WENT_BACK}` ? { ...s.said, rest: `: ${NOT_WAITING}` } : s.said,
  }));
}

/** Back to the chat, where Claude asks it as always. */
function giveBack(q: AskedNow, byPerson: boolean): void {
  givenBack.add(q.id);
  // Claude can have withdrawn it a moment before (Esc in the chat): then it
  // doesn't ask it there either. Past its time it went back by itself.
  void inboxQuestionRelease(q.id)
    .then((waited) => waited === false && Date.now() < q.expiresAt - 1_000 && notBack(q))
    .catch(() => {});
  const { waiting } = useInboxQuestions.getState();
  if (waiting.some((w) => w.id === q.id)) setWaiting(waiting.filter((w) => w.id !== q.id), { byPerson });
}

/** The person's own press. */
export function answerInTheChat(q: AskedNow): void {
  giveBack(q, true);
}

const seen = (q: AskedNow) => {
  const place = placeOf.get(q.id);
  return place ? lookedAt(place.session) : false;
};

/** Whoever is in the chat answers there, however they got there. */
function releaseLookedAt(): void {
  for (const q of useInboxQuestions.getState().waiting) if (!sending.has(q.id) && seen(q)) giveBack(q, true);
}

/** Each second while one waits: gone past its time, no longer on a row, or
 *  its chat in front of the person, it goes back. */
export function settleInboxQuestions(now = Date.now()): void {
  renameNotes();
  // A chat that ended takes along what was said of it, never the person's words.
  for (const l of useInboxQuestions.getState().left) if (l.written.length === 0 && !running(l.ptyId)) forgetLeft(l.id);
  const { waiting } = useInboxQuestions.getState();
  if (waiting.length === 0) return;
  const drawn = drawnPlaces(now);
  for (const q of waiting) {
    if (sending.has(q.id)) continue;
    const place = drawn.get(q.ptyId);
    if (place) placeOf.set(q.id, place);
    if (seen(q)) giveBack(q, true);
    else if (!place || now >= q.expiresAt) giveBack(q, false);
  }
}

let reading = 0;
export async function readInboxQuestions(): Promise<void> {
  const turn = ++reading;
  const list = (await inboxQuestionsList()) ?? [];
  const lost = useInboxQuestions.getState().waiting.some((q) => !sending.has(q.id) && !givenBack.has(q.id) && !list.some((n) => n.id === q.id));
  const turnedOff = lost && !(await answersInInboxOn().catch(() => true));
  if (turn !== reading) return;
  for (const id of givenBack) if (!list.some((q) => q.id === id)) givenBack.delete(id);
  const here = list.filter((q) => !givenBack.has(q.id));
  // The person couldn't tell its choices apart here.
  for (const q of here) if (looksAlike(q)) giveBack(q, false);
  setWaiting(here.filter((q) => !givenBack.has(q.id)), { turnedOff });
  settleInboxQuestions();
}

/** Hand over the person's answer. Throws with the sentence to show. */
export async function answerInInbox(q: AskedNow, name: string, answers: GivenAnswer[]): Promise<void> {
  if (sending.has(q.id)) return;
  sending.add(q.id);
  let line: string | null = null;
  const at = Date.now();
  try {
    const said = await inboxQuestionAnswer(q.id, q.ptyId, answers);
    // As one answered in its terminal.
    useTiles.getState().markSubmitted(q.ptyId, false, at);
    const lines = q.questions.map((x, i) => ({ question: x.question, answer: said[i] ?? "" }));
    const done: JustAnswered = { id: q.id, ptyId: q.ptyId, name, askedAt: q.askedAt, lines };
    useInboxQuestions.setState((s) => {
      const { [q.id]: _sent, ...drafts } = s.drafts;
      return { answered: [...s.answered, done], drafts, waiting: s.waiting.filter((w) => w.id !== q.id), movedAt: Date.now(), said: { ptyId: q.ptyId, name, rest: " has your answer." } };
    });
    placeOf.delete(q.id);
    mark();
    updateHiddenBuilders();
    window.setTimeout(() => useInboxQuestions.setState((s) => ({ answered: s.answered.filter((a) => a.id !== q.id), movedAt: Date.now() })), ANSWERED_SHOWN_MS);
  } catch (e) {
    line = String(e);
    throw e;
  } finally {
    sending.delete(q.id);
    // Not delivered: it stays, or it left with what the person wrote kept.
    const list = await inboxQuestionsList().catch(() => null);
    const { waiting } = useInboxQuestions.getState();
    if (line != null && list && !list.some((w) => w.id === q.id) && waiting.some((w) => w.id === q.id)) {
      setWaiting(waiting.filter((w) => w.id !== q.id), { line });
    }
    await readInboxQuestions().catch(() => {});
  }
}

/** The person's picks and words so far, kept while the question waits. */
export function keepDraft(id: string, answers: GivenAnswer[], reviewing: boolean): void {
  useInboxQuestions.setState((s) => (s.waiting.some((q) => q.id === id) ? { drafts: { ...s.drafts, [id]: { answers, reviewing } } } : s));
}

/** Look again whenever the person may have come to a chat. */
export function watchInboxQuestions(): () => void {
  const none = () => useInboxQuestions.getState().waiting.length === 0;
  let due = false;
  const look = () => {
    if (due || none()) return;
    due = true;
    // After the press, the focus and the page it opens are in place.
    window.setTimeout(() => {
      due = false;
      releaseLookedAt();
    }, 0);
  };
  const settle = () => settleInboxQuestions();
  const timer = window.setInterval(settle, 1_000);
  document.addEventListener("focusin", look, true);
  document.addEventListener("visibilitychange", look);
  window.addEventListener("focus", look);
  const stops = [
    useUi.subscribe(look),
    useWorkspaces.subscribe(look),
    useBuilderScreensRead.subscribe(look),
    useWallOpen.subscribe(look),
    useTiles.subscribe((s, was) => {
      if (Object.keys(s.byWorkspace).some((ws) => s.byWorkspace[ws]?.expandedTileId !== was.byWorkspace[ws]?.expandedTileId)) look();
    }),
    // A card's terminal that opens starts a new runtime.
    useBuilder.subscribe((s, was) => {
      if (s.byCard !== was.byCard && !none()) mark();
    }),
  ];
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("focusin", look, true);
    document.removeEventListener("visibilitychange", look);
    window.removeEventListener("focus", look);
    for (const stop of stops) stop();
  };
}

let started = false;
/** Started once, at launch (`App.tsx`). */
export async function startInboxQuestions(): Promise<void> {
  if (started) return;
  started = true;
  const again = () => void readInboxQuestions().catch(() => {});
  await onInboxQuestionsChanged(again);
  watchInboxQuestions();
  // A window that starts again finds what still waits.
  again();
}
