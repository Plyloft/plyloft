import { useId, useState } from "react";
import { maskSecrets } from "../lib/maskSecrets";
import type { AskedNow, AskedQuestion, GivenAnswer } from "../lib/inboxQuestionsIpc";
import { useInboxQuestions } from "../store/askedInInbox";
import { answerInInbox, askedOf } from "../store/inboxQuestions";
import { pushErrorToast } from "../lib/errorToast";
import { CBtn, ChoiceRow, Group, Row, Section, TextField } from "./ux";

/**
 * 1.187.0: Claude's own question under its Inbox row, with its options. Only
 * the person answers: nothing is picked, marked or suggested for them, and an
 * answer goes once, to this question. One question with one choice goes with
 * the press; anything more is read again before it goes.
 */
export const ANSWER_IN_THE_CHAT = "Answer in the chat";
export const REVIEW_ANSWERS = "Review your answers";
export const SEND_TO_CLAUDE = "Send to Claude";
export const CHANGE_ANSWERS = "Change";
export const OTHER_ANSWER = "Another answer";
export const JUST_ANSWERED = "Just answered";
export const ANSWER_NOT_SENT = "Your answer may not have reached Claude";
export const OTHER_MAX = 2_000;

const said = (text: string) => maskSecrets(text);

export function expiryLine(expiresAt: number): string {
  const at = new Date(expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return `Without an answer by ${at}, Claude asks in the chat.`;
}

const nothing = (): GivenAnswer => ({ choices: [], other: null });
const isAnswered = (a: GivenAnswer) => a.choices.length > 0 || Boolean(a.other?.trim());

function answerWords(q: AskedQuestion, a: GivenAnswer): string {
  const labels = [...a.choices].sort((x, y) => x - y).map((i) => said(q.options[i].label));
  return [...labels, ...(a.other?.trim() ? [a.other.trim()] : [])].join(", ");
}

export function InboxQuestion({ asked, title }: { asked: AskedNow; title: string }) {
  const { questions } = asked;
  const oneChoice = questions.length === 1 && !questions[0].multiSelect;
  const [answers, setAnswers] = useState<GivenAnswer[]>(() => questions.map(nothing));
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);

  const send = async (given: GivenAnswer[]) => {
    if (busy) return;
    setBusy(true);
    try {
      await answerInInbox(asked, title, given.map((a) => ({ choices: a.choices, other: a.other?.trim() || null })));
    } catch (e) {
      pushErrorToast(ANSWER_NOT_SENT, e);
      setBusy(false);
    }
  };
  const change = (i: number, next: GivenAnswer) => setAnswers((all) => all.map((a, n) => (n === i ? next : a)));
  const all = answers.every(isAnswered);

  return (
    <div className="ux-inbox-question" data-ply-inbox-question="">
      {reviewing ? (
        <dl className="ux-inbox-answers">
          {questions.map((q, i) => (
            <div key={q.question}>
              <dt>{said(q.question)}</dt>
              <dd>{answerWords(q, answers[i])}</dd>
            </div>
          ))}
        </dl>
      ) : (
        questions.map((q, i) => (
          <QuestionFields
            key={q.question}
            q={q}
            answer={answers[i]}
            busy={busy}
            onChange={(next) => change(i, next)}
            onPick={oneChoice ? (n) => void send([{ choices: [n], other: null }]) : undefined}
          />
        ))
      )}
      <div className="ux-inbox-question-foot">
        <span className="ux-inbox-when">{expiryLine(asked.expiresAt)}</span>
        {reviewing && (
          <CBtn size="sm" tone="quiet" disabled={busy} onClick={() => setReviewing(false)}>
            {CHANGE_ANSWERS}
          </CBtn>
        )}
        {oneChoice || reviewing ? (
          (reviewing || isAnswered(answers[0])) && (
            <CBtn size="sm" disabled={busy || !all} onClick={() => void send(answers)}>
              {busy ? "Sending…" : SEND_TO_CLAUDE}
            </CBtn>
          )
        ) : (
          <CBtn size="sm" disabled={!all} onClick={() => setReviewing(true)}>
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
  onPick,
}: {
  q: AskedQuestion;
  answer: GivenAnswer;
  busy: boolean;
  onChange: (next: GivenAnswer) => void;
  /** One question, one choice: the press is the answer. */
  onPick?: (choice: number) => void;
}) {
  const name = useId();
  return (
    <fieldset className="ux-inbox-question-part" disabled={busy}>
      <legend>{said(q.question)}</legend>
      <div className="ux-check-list">
        {q.options.map((o, i) => (
          <ChoiceRow
            key={o.label}
            kind={onPick ? "press" : q.multiSelect ? "checkbox" : "radio"}
            name={name}
            checked={answer.choices.includes(i)}
            hint={o.description ? said(o.description) : undefined}
            onPick={(next) => {
              if (onPick) onPick(i);
              else if (!q.multiSelect) onChange({ choices: [i], other: null });
              else onChange({ ...answer, choices: next ? [...answer.choices, i] : answer.choices.filter((c) => c !== i) });
            }}
          >
            {said(o.label)}
          </ChoiceRow>
        ))}
      </div>
      <TextField
        label={`${OTHER_ANSWER}: ${said(q.question)}`}
        placeholder={OTHER_ANSWER}
        maxLength={OTHER_MAX}
        value={answer.other ?? ""}
        disabled={busy}
        wide
        onChange={(other) => onChange({ choices: q.multiSelect || !other.trim() ? answer.choices : [], other })}
      />
    </fieldset>
  );
}

/** What the person answered in the last minute, as Claude got it. */
export function JustAnsweredRows() {
  const answered = useInboxQuestions((s) => s.answered);
  if (answered.length === 0) return null;
  return (
    <Section title={JUST_ANSWERED}>
      <Group label={JUST_ANSWERED}>
        {answered.map((a) => (
          <Row
            key={a.id}
            kind="item"
            label={a.title}
            hint={a.lines.map((l) => (
              <span key={l.question} className="ux-inbox-answered">
                {`${said(l.question)} → ${said(l.answer)}`}
              </span>
            ))}
          />
        ))}
      </Group>
    </Section>
  );
}

/** The question under a row, when its session waits with one here. */
export function useAsked(session: string | undefined): AskedNow | null {
  return askedOf(session, useInboxQuestions((s) => s.waiting));
}

