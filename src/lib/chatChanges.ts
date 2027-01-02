import { invoke } from "@tauri-apps/api/core";
import type { FileDiff } from "../ipc";
import { folderKey } from "../store/folderChanges";

/** `chat_changes.rs`: the files that changed in a chat's folder since it began. */
export interface ChatChanged {
  /** From the chat's folder, with `/`. */
  path: string;
  kind: "added" | "modified" | "removed";
}
export interface ChatChanges {
  /** The commit the folder was at then. */
  base: string;
  count: number;
  /** The first 500. */
  files: ChatChanged[];
  /** Gone, and Git can't say since when. */
  undated: string[];
  /** Already changed when the chat began, and not since. */
  before: string[];
  /** When it began. */
  since: number;
  /** Nothing was left out of the lists. */
  whole: boolean;
}
export type ChatFileChange =
  | { kind: "lines"; file: FileDiff }
  | { kind: "secret" | "notText" | "tooLarge" | "empty" | "same" };

/** Null: no Git there, or it couldn't say this time. */
export const chatChanges = (workspaceId: string, ptyId: string, cwd: string, since: number) =>
  invoke<ChatChanges | null>("chat_changes", { workspaceId, ptyId, cwd, since });
export const chatChangeFile = (cwd: string, base: string, path: string) => invoke<ChatFileChange | null>("chat_change_file", { cwd, base, path });

export type ChangedWhere = "project" | "copy" | "card";

/** Whose folder it is. Who changed a file there can't be known, and is never
 *  said: a chat closed since, or the person, may have. */
export function changedWhere(cwd: string, project: string): ChangedWhere {
  const at = folderKey(cwd);
  const root = folderKey(project);
  const copy = at.startsWith(root) && /^[\\/]\.(?:plyloft|atelier)-worktrees[\\/](copy-)?/i.exec(at.slice(root.length));
  return copy ? (copy[1] ? "copy" : "card") : "project";
}

export const changedWords = (count: number, where: ChangedWhere): string =>
  `${changedShort(count)} in this ${where}`;
/** Where the header is short of room. */
export const changedShort = (count: number): string => `${count === 0 ? "No files" : count === 1 ? "1 file" : `${count} files`} changed`;

export const CHANGED_SINCE = "Changed since this chat started";
export const WHERE_WORDS: Record<ChangedWhere, string> = {
  project: "In this project’s folder",
  copy: "In this copy",
  card: "In this card’s copy",
};
export const NONE_CHANGED = "No files changed";
export const UNDATED = "Deleted, not known when";
export const NOT_READ_AGAIN = "Plyloft couldn’t read them again just now";
/** Under one file. Known; Plyloft can’t tell; known that there are none. */
export type FromBefore = "yes" | "maybe" | "no";
export const FROM_BEFORE: Record<FromBefore, string | undefined> = {
  yes: "Includes edits from before this chat",
  maybe: "May include edits from before this chat",
  no: undefined,
};
export const ALL_CHANGED = "All files";
export const CLOSE_CHANGES = "Close what changed";
export const KIND_WORDS: Record<ChatChanged["kind"], string | undefined> = { added: "New", modified: undefined, removed: "Deleted" };
export const notShownWords = (more: number): string => `${more} more, not shown`;

export const showAllWords = (count: number): string => `Show all ${count}`;

/** Why there are no lines to show. */
export const NO_LINES: Record<Exclude<ChatFileChange["kind"], "lines"> | "failed", string> = {
  secret: "It may hold passwords or keys, so what changed in it isn’t shown.",
  notText: "It isn’t text, so there are no lines to show.",
  tooLarge: "Too much changed to show here.",
  empty: "The file is empty.",
  same: "Nothing in it is different now.",
  failed: "Plyloft couldn’t read what changed in it.",
};
