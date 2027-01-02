import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { answerWords, isAnswered, pressTooSoon } from "../lib/inboxAnswer";
import { maskSecrets } from "../lib/maskSecrets";
import type { AskedNow, AskedQuestion, GivenAnswer } from "../lib/inboxQuestionsIpc";
import { useInboxQuestions, type JustAnswered, type LeftUnanswered } from "../store/askedInInbox";
import { answerInInbox, answerInTheChat, forgetLeft, keepDraft } from "../store/inboxQuestions";
import { pushErrorToast } from "../lib/errorToast";
import { GrowingText } from "./connect/GrowingText";
import { CBtn, ChoiceRow, Group, Row, Section } from "./ux";

/**
 * 1.187.0: Claude's own question under its Inbox row, with its options. Only
 * the person answers: nothing is picked, marked or suggested for them. A
 * choice only selects; "Send to Claude" sends, once, to this question. More
 * than one choice or question is read again before it goes.
 */
export const ANSWER_IN_THE_CHAT = "Answer in the chat";
export const REVIEW_ANSWERS = "Review answers";
export const SEND_TO_CLAUDE = "Send to Claude";
export const CHANGE_ANSWERS = "Change";
export const OTHER_ANSWER = "Another answer";
export const JUST_ANSWERED = "Just answered";
export const LEFT_THE_INBOX = "No longer waiting here";
export const YOUR_WORDS = "Not sent. You had:";
export const ANSWER_NOT_SENT = "Your answer may not have reached Claude";
export const OTHER_MAX = 2_000;

export const questionLabel = (name: string) => `Claude's question in “${name}”`;

export function expiryLine(expiresAt: number): string {
  const at = new Date(expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return `Without an answer by ${at}, Claude asks in the chat.`;
}

const nothing = (): GivenAnswer => ({ choices: [], other: null });

let byPointer = false;
window.addEventListener("pointerdown", () => (byPointer = true), true);
window.addEventListener("keydown", () => (byPointer = false), true);
/** The keyboard follows the question. Where it is, is drawn only for who
 *  uses it: the web view can't tell when it is moved from here (ux.css). */
function focusOn(el: HTMLElement | null | undefined, options?: FocusOptions): void {
  el?.toggleAttribute("data-ply-by-pointer", byPointer);
  el?.focus(options);
}

/** Where the keyboard goes when the question it was in has left: what is
 *  said of it, else the next question, else the page. */
function focusAfter(id: string): void {
  requestAnimationFrame(() => {
    const at = document.activeElement;
    if (at && at !== document.body && at.isConnected) return;
    const next =
      document.querySelector<HTMLElement>(`[data-ply-inbox-left="${CSS.escape(id)}"]`) ??
      document.querySelector<HTMLElement>("[data-ply-inbox-question]") ??
      document.querySelector<HTMLElement>("[data-ply-inbox]");
    focusOn(next, { preventScroll: next?.hasAttribute("data-ply-inbox") });
  });
}

/** How often a question looks where it is. */
const LOOK_MS = 250;

/** Since when this question stands where it is on the page (the Inbox's, or the
 *  Wall's tiles). Measured at each draw, on a beat, when the window changes
 *  size and at the press itself: what moved it may draw nothing here, and a
 *  move seen only at the press would cost the person that press. */
function useStandsStill<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const place = useRef<{ at: string; since: number; moved: boolean } | null>(null);
  const moved = useCallback(() => {
    const el = ref.current;
    if (!el) {
      place.current = null;
      return;
    }
    const page = el.closest(".ux-page-column, .wall-board")?.getBoundingClientRect();
    const its = el.getBoundingClientRect();
    const at = `${Math.round(its.left - (page?.left ?? 0))} ${Math.round(its.top - (page?.top ?? 0))}`;
    if (place.current?.at !== at) place.current = { at, since: Date.now(), moved: place.current != null };
  }, []);
  useLayoutEffect(moved);
  useEffect(() => {
    const timer = window.setInterval(moved, LOOK_MS);
    window.addEventListener("resize", moved);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("resize", moved);
    };
  }, [moved]);
  const tooSoon = () => {
    moved();
    return pressTooSoon(Math.max(place.current?.since ?? 0, useInboxQuestions.getState().movedAt), Date.now());
  };
  /** It stood somewhere else a moment ago; not so if it only just came. */
  const justMoved = () => {
    moved();
    return place.current?.moved === true && pressTooSoon(place.current.since, Date.now());
  };
  /** Other buttons in the same place: as if it had moved. */
  const changed = () => {
    if (place.current) place.current.since = Date.now();
  };
  return { ref, tooSoon, justMoved, changed };
}

/** One question being answered, wherever it is drawn: what the person picked so
 *  far, and what holds a press back. `guard` goes on the element `ref` is on. */
export function useAnswering(asked: AskedNow, name: string) {
  const { id, questions } = asked;
  const draft = useInboxQuestions((s) => s.drafts[id]);
  const answers = draft?.answers ?? questions.map(nothing);
  const reviewing = draft?.reviewing ?? false;
  const [busy, setBusy] = useState(false);
  const pressed = useRef(false);
  const { ref, tooSoon, changed } = useStandsStill<HTMLDivElement>();

  const send = async () => {
    if (pressed.current) return;
    pressed.current = true;
    // The button goes off: the keyboard stays with the question.
    focusOn(ref.current, { preventScroll: true });
    setBusy(true);
    try {
      await answerInInbox(asked, name, answers.map((a) => ({ choices: a.choices, other: a.other?.trim() || null })));
    } catch (e) {
      pushErrorToast(ANSWER_NOT_SENT, e);
    } finally {
      pressed.current = false;
      setBusy(false);
    }
  };
  const change = (i: number, next: GivenAnswer) => keepDraft(id, answers.map((a, n) => (n === i ? next : a)), false);
  const guard = (e: MouseEvent) => {
    // A key (detail 0) goes where the focus is, wherever that moved.
    if (e.detail === 0 || !tooSoon()) return;
    e.preventDefault();
    e.stopPropagation();
  };
  return { ref, answers, reviewing, busy, all: answers.every(isAnswered), changed, change, send, guard };
}

export function InboxQuestion({ asked, name }: { asked: AskedNow; name: string }) {
  const { id, questions } = asked;
  const oneChoice = questions.length === 1 && !questions[0].multiSelect;
  const { ref, answers, reviewing, busy, all, changed, change, send, guard } = useAnswering(asked, name);

  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (el?.contains(document.activeElement)) focusAfter(id);
    };
  }, [id, ref]);

  const step = (review: boolean) => {
    changed();
    keepDraft(id, answers, review);
    focusOn(ref.current, { preventScroll: true });
  };

  return (
    <div
      ref={ref}
      className="ux-inbox-question"
      data-ply-inbox-question=""
      role="group"
      aria-label={questionLabel(name)}
      tabIndex={-1}
      onClickCapture={guard}
    >
      {reviewing ? (
        <dl className="ux-inbox-answers">
          {questions.map((q, i) => (
            <div key={q.question}>
              <dt>{maskSecrets(q.question)}</dt>
              <dd>{answerWords(q, answers[i])}</dd>
            </div>
          ))}
        </dl>
      ) : (
        questions.map((q, i) => (
          <QuestionFields key={q.question} q={q} answer={answers[i]} busy={busy} onChange={(next) => change(i, next)} />
        ))
      )}
      <div className="ux-inbox-question-foot">
        <span className="ux-inbox-when">{expiryLine(asked.expiresAt)}</span>
        {reviewing && (
          <CBtn size="sm" tone="quiet" disabled={busy} onClick={() => step(false)}>
            {CHANGE_ANSWERS}
          </CBtn>
        )}
        {oneChoice || reviewing ? (
          <CBtn size="sm" disabled={busy || !all} onClick={() => void send()}>
            {busy ? "Sending…" : SEND_TO_CLAUDE}
          </CBtn>
        ) : (
          <CBtn size="sm" disabled={!all} onClick={() => step(true)}>
            {REVIEW_ANSWERS}
          </CBtn>
        )}
      </div>
    </div>
  );
}

function QuestionFields({
  q,
  answer,
  busy,
  onChange,
}: {
  q: AskedQuestion;
  answer: GivenAnswer;
  busy: boolean;
  onChange: (next: GivenAnswer) => void;
}) {
  const name = useId();
  return (
    <fieldset className="ux-inbox-question-part" disabled={busy}>
      <legend>{maskSecrets(q.question)}</legend>
      <div className="ux-check-list">
        {q.options.map((o, i) => (
          <ChoiceRow
            key={o.label}
            kind={q.multiSelect ? "checkbox" : "radio"}
            name={name}
            checked={answer.choices.includes(i)}
            hint={o.description ? maskSecrets(o.description) : undefined}
            onPick={(next) => {
              if (!q.multiSelect) onChange({ choices: [i], other: null });
              else onChange({ ...answer, choices: next ? [...answer.choices, i] : answer.choices.filter((c) => c !== i) });
            }}
          >
            {maskSecrets(o.label)}
          </ChoiceRow>
        ))}
      </div>
      {/* As tall as its words; Enter starts a new line and sends nothing. */}
      <GrowingText
        aria-label={`${OTHER_ANSWER}: ${maskSecrets(q.question)}`}
        placeholder={OTHER_ANSWER}
        maxLength={OTHER_MAX}
        value={answer.other ?? ""}
        disabled={busy}
        onChange={(other) => onChange({ choices: q.multiSelect || !other.trim() ? answer.choices : [], other })}
      />
    </fieldset>
  );
}

/** The press of a row's ANSWER_IN_THE_CHAT: gives this question back to its
 *  chat and opens it. It sends nothing, so a question that just came takes the
 *  press at once; one that just moved under the pointer doesn't: the press was
 *  meant for another. The row writes the button itself, as every row does. */
export function useAnswerInTheChat(asked: AskedNow | undefined, open?: () => void) {
  const { ref, justMoved } = useStandsStill<HTMLButtonElement>();
  const onClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (!asked || (e.detail !== 0 && justMoved())) return;
    answerInTheChat(asked);
    open?.();
  };
  return { ref, onClick };
}

/** A question that left without an answer, and what the person had written.
 *  It names its chat and its question: it never reads as another request's. */
function Left({ left }: { left: LeftUnanswered }) {
  return (
    <div className="ux-inbox-left" data-ply-inbox-left={left.id} role="group" aria-label={questionLabel(left.name)} tabIndex={-1}>
      <span className="ux-inbox-answered">{`“${left.name}”: ${left.line}`}</span>
      {left.written.length > 0 && (
        <>
          <span className="ux-inbox-answered">{YOUR_WORDS}</span>
          {left.written.map((l) => (
            <span key={l.question} className="ux-inbox-answered">{`${maskSecrets(l.question)} → ${l.answer}`}</span>
          ))}
          <span className="ux-inbox-question-foot">
            <CBtn size="sm" tone="quiet" onClick={() => forgetLeft(left.id)}>
              Dismiss
            </CBtn>
          </span>
        </>
      )}
    </div>
  );
}

export type InboxNote = JustAnswered | LeftUnanswered;

/** What is said of the questions that aren't waiting any more. */
export function useInboxNotes(): InboxNote[] {
  const answered = useInboxQuestions((s) => s.answered);
  const left = useInboxQuestions((s) => s.left);
  return useMemo(() => [...answered, ...left], [answered, left]);
}

/** One of them: what Claude got, for a minute, or a question that left. */
export function InboxNoteRow({ note, headed }: { note: InboxNote; headed?: boolean }) {
  if (!("lines" in note)) return <Left left={note} />;
  return (
    <Row
      kind="item"
      label={headed ? note.name : `${JUST_ANSWERED} in “${note.name}”`}
      hint={note.lines.map((l) => (
        <span key={l.question} className="ux-inbox-answered">
          {`${maskSecrets(l.question)} → ${maskSecrets(l.answer)}`}
        </span>
      ))}
    />
  );
}

/** The same when nothing needs the person any more, so no list holds them. */
export function InboxNotesAlone({ notes }: { notes: readonly InboxNote[] }) {
  const parts: [string, InboxNote[]][] = [
    [JUST_ANSWERED, notes.filter((n) => "lines" in n)],
    [LEFT_THE_INBOX, notes.filter((n) => !("lines" in n))],
  ];
  return parts.map(([title, of]) =>
    of.length === 0 ? null : (
      <Section key={title} title={title}>
        <Group label={title}>
          {of.map((n) => (
            <InboxNoteRow key={n.id} note={n} headed />
          ))}
        </Group>
      </Section>
    ),
  );
}

/** What just happened to a question, for a screen reader. */
export function InboxQuestionsSaid() {
  const said = useInboxQuestions((s) => s.said);
  return (
    <p className="ux-sr-only" role="status">
      {said && `“${said.name}”${said.rest}`}
    </p>
  );
}
