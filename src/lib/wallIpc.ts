import { invoke } from "@tauri-apps/api/core";
import type { Said, WallChatRead } from "./wallChat";
import { connectControl } from "./connectIpc";
import type { WallCard, WallCopy, WallTeam } from "./wallItems";

/** A project nobody opened, as it was when it was asked. Null: not known. */
export type WallProjectRead = { cards: WallCard[] | null; copies: WallCopy[] | null; team: WallTeam | null; /** When it was asked. */ at: number };

/**
 * The cards, the copies and the team of projects not opened yet
 * (`wall_read.rs`, which writes nothing). Git runs once a copy: to be asked
 * when the Wall opens, never on a beat. One project at a time, and `each` has
 * it at once: a slow one holds none of those before it. Their chats need no reading, the
 * paused ones are read for every project (`pausedStore.ts`).
 */
export async function readClosedProjects(workspaceIds: readonly string[], each?: (workspaceId: string, read: WallProjectRead) => void): Promise<Record<string, WallProjectRead>> {
  const all: Record<string, WallProjectRead> = {};
  for (const workspaceId of workspaceIds) {
    const at = Date.now();
    const [its, team] = await Promise.all([
      invoke<{ cards: WallCard[] | null; copies: WallCopy[] | null }>("wall_read", { workspaceId }).catch(() => null),
      connectControl(workspaceId, { op: "view" }, null).catch(() => null),
    ]);
    all[workspaceId] = { cards: its?.cards ?? null, copies: its?.copies ?? null, team, at };
    each?.(workspaceId, all[workspaceId]);
  }
  return all;
}

/** A Claude chat's conversation: its `last` items (`fresh`), else what changed. */
export const wallChatRead = (ptyId: string, fresh: boolean, last: number) => invoke<WallChatRead>("wall_chat_read", { ptyId, fresh, last });

/** Where the conversation's file ends now; null while it isn't known. */
export type ChatMark = { conversation: string; at: number };
export const filesGone = (paths: readonly string[]) => invoke<string[]>("wall_box_gone", { paths });
export const wallChatMark = (ptyId: string) => invoke<ChatMark | null>("wall_chat_mark", { ptyId });
/** What the person said there after it. */
export const wallChatSince = (ptyId: string, mark: ChatMark) => invoke<Said[]>("wall_chat_since", { ptyId, mark });
