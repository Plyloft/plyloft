import { useEffect, useState } from "react";
import { inboxQuestionsWithoutEffect, onInboxQuestionsChanged, type WithoutEffect } from "../../lib/inboxQuestionsIpc";
import { StatusLine } from "../ux";

/** 1.187.0: why Claude still asks in the chat, with "Answer Claude's
 *  questions in the Inbox" on; null when nothing keeps it from working. */
export function withoutEffectWords(w: WithoutEffect | null): string | null {
  if (!w) return null;
  if (w.claude === "old") {
    return `Your Claude is ${w.version}, and this needs ${w.needs} or later. Until you update it, Claude asks in the chat.`;
  }
  if (w.claude === "unknown") {
    return `Plyloft can't tell which Claude you have, and this needs ${w.needs} or later. For now Claude asks in the chat.`;
  }
  if (w.chats.includes("ownSettings")) return "A chat open now was started with Claude settings of its own, so it asks in the chat.";
  if (w.chats.includes("launcher")) return "A chat open now starts Claude through another program, so it asks in the chat.";
  return null;
}

export function InboxAnswersNote({ on }: { on: boolean }) {
  const [now, setNow] = useState<WithoutEffect | null>(null);
  useEffect(() => {
    if (!on) return setNow(null);
    let gone = false;
    let stop: (() => void) | undefined;
    const read = () =>
      void inboxQuestionsWithoutEffect().then(
        (w) => {
          if (!gone) setNow(w ?? null);
        },
        () => {},
      );
    read();
    const timer = window.setInterval(read, 5_000);
    void onInboxQuestionsChanged(read).then((s) => (gone ? s() : (stop = s)));
    return () => {
      gone = true;
      window.clearInterval(timer);
      stop?.();
    };
  }, [on]);
  const words = withoutEffectWords(now);
  return words ? <StatusLine state="empty">{words}</StatusLine> : null;
}
