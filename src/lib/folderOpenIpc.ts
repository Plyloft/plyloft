import { invoke } from "@tauri-apps/api/core";
import type { ProjectInspection, ProjectWorkspaceRef } from "../ipc";

/** A chosen folder, from the file system alone (`folder_open.rs`): no Git is
 *  run and no file counted. */
export type FolderLook =
  | { kind: "refused"; words: string }
  | { kind: "already-open"; workspace: ProjectWorkspaceRef }
  | { kind: "inside"; path: string; name: string; top: string; topName: string }
  | { kind: "open"; path: string; name: string; git: boolean };

export const folderOpenLook = (path: string) => invoke<FolderLook>("folder_open_look", { path });
/** Where an empty one called `name` goes, as shown; or why it can't (thrown). */
export const folderOpenNewLook = (name: string, parent?: string) => invoke<string>("folder_open_new_look", { name, parent });
export const folderOpenNew = (name: string, parent?: string) => invoke<FolderLook>("folder_open_new", { name, parent });

/** `none`: nothing to bring files back from. `no-git`: a Git project, and Git
 *  doesn't work on this computer. */
export type FolderVersions = "kept" | "none" | "no-git" | "unknown";
export const folderVersions = (workspaceId: string) => invoke<FolderVersions>("folder_versions", { workspaceId });
/** Setup's look at what a first version would save, for an open project. */
export const folderVersionsLook = (workspaceId: string) => invoke<ProjectInspection>("folder_versions_look", { workspaceId });
export const folderVersionsStart = (workspaceId: string, choices: { leaveOut: string[]; acceptIncomplete: boolean }) => invoke<unknown>("folder_versions_start", { workspaceId, choices });
