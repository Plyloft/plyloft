import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { HistoryScope, TileTitle } from "../ipc";
import type { ConversationKind } from "./terminalConversations";

/** 1.188.0: the search inside past Claude and Codex chats
 *  (`conversation_search`). Every message carries the window's own number
 *  for its search, so one of an older search is dropped. */
export interface ConversationHit {
  searchId: number;
  kind: ConversationKind;
  cliSessionId: string;
  workspaceId: string;
  /** The folder it ran in, where it resumes. */
  cwd: string;
  /** `cwd` is one of the project's copies. */
  inCopy: boolean;
  title: string | null;
  titleSource: TileTitle["titleSource"] | null;
  who: "you" | "ai";
  /** The whole message unless very long, not masked yet: only `foundChat`
   *  reads it, and keeps the masked line alone. */
  excerpt: string;
  /** The message was too long to come whole. */
  moreBefore: boolean;
  moreAfter: boolean;
  /** When it was said, if the chat's file says it. */
  saidAt: number | null;
  /** When the chat was last written. */
  updatedAt: number;
  /** The Claude account it resumes on (null: Main, and Codex). */
  account: string | null;
  livePtyId: string | null;
}

export interface ConversationSearchDone {
  searchId: number;
  status: "completed" | "capped";
  total: number;
  /** Chats that couldn't be read, or not to the end. */
  unread: number;
  /** A folder of chats couldn't be opened at all. */
  folderUnread: boolean;
}

export function conversationSearchStart(searchId: number, query: string, scope: HistoryScope) {
  return invoke<void>("conversation_search_start", { searchId, query, scope });
}

/** Stops that search and any older one, never a newer one. */
export function conversationSearchCancel(searchId: number) {
  return invoke<void>("conversation_search_cancel", { searchId });
}

export function onConversationHit(handler: (hit: ConversationHit) => void): Promise<UnlistenFn> {
  return listen<ConversationHit>("conversation-search://hit", (e) => handler(e.payload));
}

export function onConversationSearchDone(handler: (done: ConversationSearchDone) => void): Promise<UnlistenFn> {
  return listen<ConversationSearchDone>("conversation-search://done", (e) => handler(e.payload));
}
