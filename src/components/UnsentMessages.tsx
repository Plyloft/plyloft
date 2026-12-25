import type { ReactNode } from "react";
import type { KanbanCard } from "../ipc";
import { CBtn, StateWord } from "./ux";
import { checksOwedLine } from "../lib/checksDelivery";
import { discardChecksResult, sendChecksResult, useChecksDelivery } from "../store/checksDelivery";
import { useBuilder } from "../store/builderStore";
import { verdictShownAsWork } from "../lib/challengerReview";
import { withdrawVerdict } from "../lib/verdictDelivery";
import { copiedLeftOverVerdict, discardLeftOverVerdict, leftOverVerdict } from "../store/leftOverVerdicts";
import { cardIdOfSessionKey } from "../lib/buildBoth";
import { liveSessionPty } from "../lib/needsYou";
import { NOT_CHOSEN_REASON, unsentLine } from "../lib/heldOrigins";
import { discardUnsent, sendUnsent } from "../store/heldMessages";
import { checksOwedNow, checksSpokenFor, keyToSend, mayTellBuilder, useChecksLeftOver, useUnsent } from "../store/unsentStore";
import { pushToast } from "../store/toastStore";

/** 1.186.0: a message of Plyloft's the Builder never got: its text, and what
 *  the person does with it. Nothing here goes by itself. */
export function UnsentMessage({
  line,
  text,
  sendReason,
  onSend,
  onCopy,
  onCopied,
  onDiscard,
  children,
}: {
  line: string;
  text: string;
  /** Why it can't be sent now; null when it can. */
  sendReason: string | null;
  onSend: () => void;
  /** Copy was pressed; what it returns is called once it is done or failed. */
  onCopy?: () => () => void;
  /** The text is in the clipboard. */
  onCopied?: () => void;
  onDiscard: () => void;
  children?: ReactNode;
}) {
  async function copy() {
    const done = onCopy?.();
    try {
      await navigator.clipboard.writeText(text);
      onCopied?.();
    } catch {
      pushToast({ kind: "error", title: "The message couldn't be copied", body: "It's still here. Select its text and copy it." });
      return;
    } finally {
      done?.();
    }
    pushToast({ kind: "info", title: "Message copied", body: "Paste it into the session yourself. Plyloft won't send it." });
  }
  return (
    <div className="ux-waiting-message" data-ply-unsent-message="">
      <p>
        <StateWord state="aborted">{line}</StateWord>
      </p>
      <pre className="ux-output" tabIndex={0}>{text}</pre>
      {children}
      <div className="ux-unsent-actions">
        <CBtn tone="quiet" disabled={sendReason != null} reason={sendReason} onClick={onSend}>
          Send
        </CBtn>
        <CBtn tone="quiet" onClick={() => void copy()}>
          Copy
        </CBtn>
        <CBtn tone="quiet" onClick={onDiscard}>
          Discard
        </CBtn>
      </div>
    </div>
  );
}

/** What wasn't sent to this card's Builder, on its page whatever is open. */
export function CardUnsent({ card }: { card: KanbanCard }) {
  return (
    <div className="ux-card-unsent" data-ply-card-unsent="">
      <UnsentChecks card={card} />
      <UnsentReview card={card} />
      <UnsentMessages card={card} />
    </div>
  );
}

export const RESUME_FIRST = "Resume the Builder session first.";

/** The checks' result a restart or an ended session left unsent, or one whose
 *  write failed. */
export function UnsentChecks({ card }: { card: KanbanCard }) {
  useChecksLeftOver((s) => s.runs);
  const owed = mayTellBuilder(card) ? checksOwedNow(card) : null;
  const sent = useChecksDelivery((s) => s.byCard[card.id]);
  const live = useBuilder((s) => s.byCard[card.id]?.ptyId);
  const mine = owed && sent?.runId === owed.runId ? sent.state : null;
  const spokenFor = useUnsent((s) => checksSpokenFor(s.list, card));
  if (!owed || spokenFor || mine === "sending" || mine === "sent" || (!owed.ask && mine !== "failed")) return null;
  const open = Boolean(card.builder?.ptyId) && live === card.builder?.ptyId;
  return (
    <UnsentMessage
      line={checksOwedLine({ passed: owed.passed, tried: owed.tried || mine === "failed" })}
      text={owed.message}
      sendReason={open ? null : RESUME_FIRST}
      onSend={() => void sendChecksResult(card)}
      onCopied={() => void discardChecksResult(card, owed.runId)}
      onDiscard={() => void discardChecksResult(card, owed.runId)}
    />
  );
}

/** 1.187.0: the review that was still to send when Plyloft closed. */
export function UnsentReview({ card }: { card: KanbanCard }) {
  useBuilder((s) => s.verdictDelivery[card.id]);
  const live = useBuilder((s) => s.byCard[card.id]?.ptyId);
  const owed = leftOverVerdict(card);
  // Codex's own screen kept it: the session's note says what to do there.
  if (!owed || verdictShownAsWork(owed, card.builder?.review)) return null;
  const open = Boolean(card.builder?.ptyId) && live === card.builder?.ptyId;
  const origin = owed.findings ? "findings" : "review";
  return (
    <UnsentMessage
      line={unsentLine({ origin, why: owed.delivery === "failed" ? "failed" : undefined, tried: owed.tried })}
      text={owed.message}
      sendReason={open ? null : RESUME_FIRST}
      onSend={() => void useBuilder.getState().sendVerdict(card.workspaceId, card.id, owed, "press")}
      onCopy={() => withdrawVerdict(card.id, owed.at)}
      onCopied={() => copiedLeftOverVerdict(card, owed)}
      onDiscard={() => void discardLeftOverVerdict(card, owed)}
    />
  );
}

/** 1.186.0: the messages another run of Plyloft, or a session that ended,
 *  left unsent on this card. */
export function UnsentMessages({ card }: { card: KanbanCard }) {
  const list = useUnsent((s) => s.list);
  const live = useBuilder((s) => s.byCard);
  if (!mayTellBuilder(card)) return null;
  return list
    .filter((m) => m.workspaceId === card.workspaceId && cardIdOfSessionKey(m.sessionKey) === card.id)
    .map((m) => {
      const key = keyToSend(m, card);
      const pty = key && liveSessionPty(card, key);
      return (
        <UnsentMessage
          key={m.id}
          line={unsentLine(m)}
          text={m.text}
          sendReason={!key ? NOT_CHOSEN_REASON : pty && live[key]?.ptyId === pty ? null : RESUME_FIRST}
          onSend={() => void sendUnsent(m)}
          onCopied={() => discardUnsent(m)}
          onDiscard={() => discardUnsent(m)}
        />
      );
    });
}
