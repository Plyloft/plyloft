/**
 * GH #129: delivering a request for changes a hand-over left unsent. The
 * card only says the findings were sent once they reached the Builder's
 * PTY: a message held for the prompt is `queued`, a write that fails or a
 * session that ends first is `failed`, and either can be sent again. Pure —
 * no Tauri import — so it is unit-tested under node.
 */

import { isBoxNotFree } from "./writeAtFreeBox.ts";

export type HandedOverDeliveryState = "queued" | "sent" | "copied" | "failed";

/** One delivery of one hand-over (`HandedOverRequest.at`) into one Builder
 *  session (`ptyId`). In memory: a new session has not received it. */
export interface HandedOverDelivery {
  handedOverAt: number;
  ptyId: string;
  state: HandedOverDeliveryState;
  error?: string;
}

export interface DeliverDeps {
  /** The live session and whether it is at its prompt, or null. */
  session(): { ptyId: string; idle: boolean } | null;
  /** Write into the PTY now. */
  write(ptyId: string, text: string): Promise<void>;
  /** Hold `text` for the prompt: resolves once it is written, rejects when
   *  the write fails or the session ends first. */
  queue(text: string): Promise<void>;
  report(delivery: HandedOverDelivery): void;
}

/** 1.184.2: the person copied the held message to send it themselves. Neither
 *  sent nor failed: whoever waits on it marks nothing and says nothing (the
 *  copy said it). */
export class CopiedByHand extends Error {
  constructor() {
    super("The message was copied to be sent by hand.");
  }
}
export function isCopiedByHand(error: unknown): boolean {
  return error instanceof CopiedByHand;
}

export const SESSION_ENDED_ERROR = "The Builder session ended before the findings reached it.";

function reason(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error ?? "");
  return text.trim() || "The findings could not be written into the Builder session.";
}

/** Deliver `text` for the hand-over made at `handedOverAt`, reporting each
 *  step. Resolves with how it ended; `null` when no session is open. */
export async function deliverHandedOver(
  text: string,
  handedOverAt: number,
  deps: DeliverDeps,
): Promise<HandedOverDeliveryState | null> {
  const session = deps.session();
  if (!session) return null;
  const base = { handedOverAt, ptyId: session.ptyId };
  const hold = () => {
    deps.report({ ...base, state: "queued" });
    return deps.queue(text);
  };
  // 1.184.2: the screen read at the write may still say no: it waits too.
  const pending = session.idle
    ? deps.write(session.ptyId, text).catch((e) => (isBoxNotFree(e) ? hold() : Promise.reject(e)))
    : hold();
  try {
    await pending;
  } catch (error) {
    if (isCopiedByHand(error)) {
      deps.report({ ...base, state: "copied" });
      return "copied";
    }
    deps.report({ ...base, state: "failed", error: reason(error) });
    return "failed";
  }
  deps.report({ ...base, state: "sent" });
  return "sent";
}

/** The delivery that counts for this hand-over in this session, or null. */
export function deliveryFor(
  delivery: HandedOverDelivery | null | undefined,
  handedOverAt: number,
  ptyId: string | null | undefined,
): HandedOverDelivery | null {
  if (!delivery || !ptyId) return null;
  return delivery.handedOverAt === handedOverAt && delivery.ptyId === ptyId ? delivery : null;
}

/** Per-card waiters for messages held until the Builder's prompt: taken
 *  as a batch when the held messages are flushed (or discarded), so a
 *  message queued after a flush began is not settled by it. */
export class HeldMessageWaiters {
  private byCard = new Map<string, Array<{ text?: string; resolve: () => void; reject: (e: unknown) => void }>>();

  wait(cardId: string, text?: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const list = this.byCard.get(cardId) ?? [];
      list.push({ text, resolve, reject });
      this.byCard.set(cardId, list);
    });
  }

  /** Take the card's current waiters; settle them with the result, or (1.184.2)
   *  put them back in front of any that came since: nothing was written.
   *  `only`: just the waiters of these messages. */
  take(cardId: string, only?: readonly string[]): ((error?: unknown) => void) & { putBack: () => void } {
    const all = this.byCard.get(cardId) ?? [];
    // One waiter for each message: two may have the same words.
    const texts = [...(only ?? [])];
    const list = only
      ? all.filter((w) => {
          const i = texts.findIndex((text) => text === w.text);
          return i >= 0 && texts.splice(i, 1).length > 0;
        })
      : all;
    const rest = all.filter((w) => !list.includes(w));
    if (rest.length > 0) this.byCard.set(cardId, rest);
    else this.byCard.delete(cardId);
    const settle = (error?: unknown) => {
      for (const waiter of list) {
        if (error === undefined) waiter.resolve();
        else waiter.reject(error);
      }
    };
    return Object.assign(settle, {
      putBack: () => {
        if (list.length > 0) this.byCard.set(cardId, [...list, ...(this.byCard.get(cardId) ?? [])]);
      },
    });
  }
}
