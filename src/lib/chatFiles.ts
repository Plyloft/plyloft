import { relativeTo } from "./paths.ts";

/** Card 3.6: files beside a chat of the Wall. Pure: `chatFiles.test.ts`. */
export const FILES = "Files";
export const NEW_FILE = "New file";
export const ALL_FILES = "All files";
export const CLOSE_FILES = "Close files";
export const NOT_SAVED = "Not saved";
export const EDIT_FILE = "Edit";

const COPY = /^\.(?:plyloft|atelier)-worktrees[\\/]/i;

/** The path is of the chat's own folder. A project's chat doesn't own the
 *  copies kept inside the project: one file has the same name in each. */
export function inChatFolder(path: string, folder: string, win?: boolean): boolean {
  const rel = relativeTo(path, folder, win);
  return !!rel && !COPY.test(rel);
}

/** Whose files they are, as the list's title says; null: the chat's folder
 *  isn't in the project, where Plyloft makes and watches no file. */
export function filesWhere(folder: string, project: string, win?: boolean): string | null {
  const same = folder.replace(/[\\/]+$/, "") === project.replace(/[\\/]+$/, "");
  const rel = same ? "" : relativeTo(folder, project, win);
  if (rel === null) return null;
  const copy = /^\.(?:plyloft|atelier)-worktrees[\\/](copy-)?/i.exec(rel);
  return `Files in this ${copy ? (copy[1] ? "copy" : "card") : "project"}`;
}

export const notSavedWords = (count: number): string => `${FILES} · ${count} not saved`;
