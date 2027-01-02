import { useId } from "react";
import type { AskedNow } from "../../lib/inboxQuestionsIpc";
import { maskSecrets } from "../../lib/maskSecrets";
import type { WallItem } from "../../lib/wallItems";
import { answeredOnTile } from "../../lib/wallQuestion";
import { askerOf } from "../../lib/wallSentence";
import { useInboxQuestions } from "../../store/askedInInbox";
import { forgetLeft } from "../../store/inboxQuestions";
import { expiryLine, questionLabel, SEND_TO_CLAUDE, useAnswering, YOUR_WORDS } from "../InboxQuestion";
import { WallButton, WallChoice } from "../wall";

export const OPEN_TO_ANSWER = "Open to answer";

/** What the chat this tile speaks for asks: Claude's own question when the tile
 *  can take the answer, "open" for anything answered in the chat, null when it
 *  asks nothing. Seeing it here isn't looking at the chat (`lookedAt.ts`). */
export function useTileAsks(spoken: WallItem): AskedNow | "open" | null {
  const { kind, by } = spoken.state;
  const speaker = kind === "asks" ? spoken.members.find((m) => m.id === by) : undefined;
  const asked = useInboxQuestions((s) => (speaker?.ptyId ? s.waiting.find((q) => q.ptyId === speaker.ptyId) : undefined));
  const written = useInboxQuestions((s) => (asked ? s.drafts[asked.id]?.answers[0]?.other : null));
  // Nothing to answer: its message waits to be sent.
  if (!speaker || speaker.state.question === "notSent") return null;
  return asked && answeredOnTile(asked, written) ? asked : "open";
}

/** Claude's own question on its tile, whole. A choice only selects; the button
 *  sends it, once, to this question. */
export function WallQuestion({ asked, spoken }: { asked: AskedNow; spoken: WallItem }) {
  const { ref, answers, busy, all, change, send, guard } = useAnswering(asked, spoken.name);
  const name = useId();
  const asker = askerOf(spoken);
  const [q] = asked.questions;
  return (
    <div ref={ref} className="wall-question" data-wall-question={asked.id} role="group" aria-label={questionLabel(spoken.name)} tabIndex={-1} onClickCapture={guard}>
      <fieldset className="wall-question-part" disabled={busy}>
        <legend className="wall-question-text" dir="auto">
          {asker && <span className="wall-question-who">{`${asker} asks`}</span>}
          <span>{maskSecrets(q.question)}</span>
        </legend>
        {q.options.map((o, i) => (
          <WallChoice
            key={o.label}
            name={name}
            label={maskSecrets(o.label)}
            more={o.description ? maskSecrets(o.description) : undefined}
            checked={answers[0].choices.includes(i)}
            onPick={() => change(0, { choices: [i], other: null })}
          />
        ))}
      </fieldset>
      <div className="wall-question-foot">
        <WallButton disabled={busy || !all} onClick={() => void send()}>
          {busy ? "Sending…" : SEND_TO_CLAUDE}
        </WallButton>
        <span className="wall-question-when">{expiryLine(asked.expiresAt)}</span>
      </div>
    </div>
  );
}

/** The questions of these chats that left after the person had chosen: what
 *  became of each and what was chosen, until it is dismissed. */
export function WallQuestionsLeft({ items }: { items: readonly WallItem[] }) {
  const left = useInboxQuestions((s) => s.left);
  const its = left.filter((l) => l.written.length > 0 && items.some((i) => i.members.some((m) => m.ptyId === l.ptyId)));
  return its.map((l) => (
    <div key={l.id} className="wall-question-left" role="group" aria-label={questionLabel(l.name)}>
      <p>
        {`“${l.name}”: ${l.line} ${YOUR_WORDS} `}
        {l.written.map((w) => `${maskSecrets(w.question)} → ${maskSecrets(w.answer)}`).join(" · ")}
      </p>
      <WallButton onClick={() => forgetLeft(l.id)}>Dismiss</WallButton>
    </div>
  ));
}
