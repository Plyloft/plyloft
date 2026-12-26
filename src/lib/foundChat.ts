/**
 * 1.188.0: what the window keeps of a past chat a search found: the masked
 * line it shows, made once with the words of the search that found it. The
 * message it came from goes with the event. Pure.
 */
import { conversationExcerpt } from "./conversationExcerpt";
import type { ConversationHit } from "./conversationSearch";
import { maskedText } from "./maskSecrets";
import { conversationTitle } from "./terminalConversations";

export type FoundChat = Omit<ConversationHit, "excerpt" | "moreBefore" | "moreAfter"> & {
  /** The words around the match, as shown. */
  said: string;
  /** The chat's name, as shown. */
  name: string;
};

export function foundChat({ excerpt, moreBefore, moreAfter, ...hit }: ConversationHit, query: string): FoundChat {
  return {
    ...hit,
    said: conversationExcerpt(excerpt, query, { before: moreBefore, after: moreAfter }),
    name: maskedText(conversationTitle(hit)),
  };
}
