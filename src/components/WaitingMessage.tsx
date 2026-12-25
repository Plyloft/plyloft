import { useEffect, useState } from "react";
import { CBtn } from "./ux";
import { BOX_UNREAD_NOTICE } from "../store/builderStore";
import { pushToast } from "../store/toastStore";
import { typedPromptTake, typedPromptWaiting, type TypedPromptWaiting } from "../lib/typedPromptIpc";

const LOOK_MS = 5_000;

/**
 * 1.184.2: a message of Plyloft's that found no empty prompt for a couple of
 * minutes, with its text. Copying it takes it off Plyloft's hands (`take`):
 * the person sends it, and Plyloft doesn't type it too.
 */
export function WaitingMessage({ text, take }: { text: string; take: () => boolean | Promise<boolean> }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      pushToast({ kind: "error", title: "The message couldn't be copied", body: "It is still waiting. Select its text on the card and copy it." });
      return;
    }
    pushToast(
      (await take())
        ? { kind: "info", title: "Message copied", body: "Paste it into the session yourself. Plyloft won't type it." }
        : { kind: "warn", title: "The message is no longer waiting", body: "Look at the session before you paste it: it may already be there." },
    );
  }
  return (
    <div className="ux-waiting-message" role="status" data-ply-waiting-message="">
      <p>{BOX_UNREAD_NOTICE}</p>
      <pre className="ux-output" tabIndex={0}>{text}</pre>
      <CBtn tone="quiet" onClick={() => void copy()} title="Copy it to paste it into the session yourself. Plyloft then won't type it.">
        Copy the message
      </CBtn>
    </div>
  );
}

/** The same for the first prompt of a planning conversation or a terminal
 *  agent, which the backend types (`typed_prompt.rs`). */
export function TypedPromptNotice({ ptyId }: { ptyId: string }) {
  const [waiting, setWaiting] = useState<TypedPromptWaiting | null>(null);
  useEffect(() => {
    let gone = false;
    const timer = setInterval(() => {
      typedPromptWaiting(ptyId).then(
        (next) => {
          if (!gone) setWaiting((was) => (was?.text === next?.text && was?.typed === next?.typed ? was : (next ?? null)));
        },
        () => {},
      );
    }, LOOK_MS);
    return () => {
      gone = true;
      clearInterval(timer);
      setWaiting(null);
    };
  }, [ptyId]);
  if (!waiting) return null;
  if (waiting.typed) {
    return (
      <div className="ux-waiting-message" role="status" data-ply-waiting-message="typed">
        <p>Plyloft's first message is in the session's message box, not sent. Press Enter there to send it.</p>
      </div>
    );
  }
  return (
    <WaitingMessage
      text={waiting.text}
      take={async () => {
        const taken = await typedPromptTake(ptyId).catch(() => false);
        setWaiting(null);
        return taken;
      }}
    />
  );
}
