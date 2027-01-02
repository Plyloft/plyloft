/** A message of the person's that its chat didn't get, as the chat's tile and
 *  the Inbox say it. Pure: the words are `wallSendAway.test.tsx`'s. */

/** `unsure`: it may have arrived. `inBox`: its text is in "New chat" again,
 *  not in the chat. */
export type NotSent = { since: number; unsure: boolean; inBox: boolean };

const WHAT = (n: Pick<NotSent, "unsure">) => (n.unsure ? "Plyloft can’t tell if your message arrived." : "Your message wasn’t sent.");

/** On the tile: one sentence, then where its text is. */
export const notSentWords = (n: NotSent): string => `${WHAT(n)} ${n.inBox ? "It’s back in New chat." : n.unsure ? "Open it to look." : "Open it to send it."}`;

/** In the Inbox's row. */
export const notSentRow = (agent: string, where: string, n: NotSent): { title: string; detail: string } => ({
  title: `${agent} · ${n.unsure ? "Your message may not have arrived" : "Your message wasn’t sent"}`,
  detail: n.inBox ? `In “${where}”. It’s back in New chat` : `In “${where}”`,
});

/** Under the header of a chat that ended with the message still in it. */
export const notSentEnded = (n: Pick<NotSent, "unsure">): string => `${WHAT(n)} Start the chat again to ${n.unsure ? "look" : "send it"}.`;
