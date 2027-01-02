import { create } from "zustand";
import type { NotSent } from "../lib/notSent";

export type NotSentBy = Readonly<Record<string, NotSent>>;
type From = "chat" | "box";

/** The messages their chats didn't get, by tile. What a chat's own box holds
 *  (`wallChatView.ts`) comes before what "New chat" does (`wallBox.ts`): each
 *  tells its own here. In memory. */
export const useNotSent = create<{ byTile: NotSentBy } & Record<From, NotSentBy>>(() => ({ byTile: {}, chat: {}, box: {} }));

const same = (a: NotSentBy, b: NotSentBy) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => b[k] && a[k].since === b[k].since && a[k].unsure === b[k].unsure && a[k].inBox === b[k].inBox);
};

/** All that this one has now. The same object while nothing changed: it is
 *  told at every letter typed. */
export function tellNotSent(from: From, all: NotSentBy): void {
  const was = useNotSent.getState();
  if (same(was[from], all)) return;
  const next = { chat: was.chat, box: was.box, [from]: all };
  useNotSent.setState({ ...next, byTile: { ...next.box, ...next.chat } });
}
