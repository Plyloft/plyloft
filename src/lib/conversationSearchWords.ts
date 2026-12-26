import type { ConversationResults } from "../hooks/useConversationSearch";

/** 1.188.0: what the status line of ⌘⇧H adds about the past chats: that some
 *  weren't read, that there are more, and, `alone` (the rest of History
 *  wasn't searched, as without ripgrep), how it went with them. */
export function chatsLine(chats: Pick<ConversationResults, "state" | "done" | "hits">, alone: boolean): string | null {
  const parts: string[] = [];
  if (chats.state === "failed") return "Plyloft couldn't search your past chats.";
  if (alone && chats.state === "running") parts.push("Searching your chats…");
  if (alone && chats.state === "done") {
    const n = chats.hits.length;
    parts.push(n === 0 ? "No chat matches." : n === 1 ? "1 chat matches." : `${n} chats match.`);
  }
  const done = chats.done;
  if (done?.status === "capped") parts.push(`Only the ${done.total} most recent chats are shown: add a word to find others.`);
  if (done?.folderUnread) parts.push("Plyloft couldn't open a folder of chats, so those weren't searched.");
  if (done && done.unread > 0) {
    parts.push(
      done.unread === 1
        ? "Plyloft couldn't read all of 1 chat, so it may be missing here."
        : `Plyloft couldn't read all of ${done.unread} chats, so some may be missing here.`,
    );
  }
  return parts.length ? parts.join(" ") : null;
}
