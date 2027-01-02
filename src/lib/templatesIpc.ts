import { invoke } from "@tauri-apps/api/core";
import type { LibraryScope } from "../ipc";

// User-defined workspace templates (v0.8.0): their backend calls, moved out
// of `ipc.ts` (1.193.0, to make room under its cap) without the three wrappers
// nothing called.

export type UserTileSeedKind = "shell" | "claude";

export interface UserTileSeed {
  kind: UserTileSeedKind;
}

export interface UserTemplate {
  id: string;
  label: string;
  description: string;
  tiles: UserTileSeed[];
  createdAt: number;
  updatedAt: number;
  /** v1.49.0 (Team Mode Phase 0): see AgentConfig docs. */
  author?: string | null;
  lastEditedBy?: string | null;
  /** v1.51.0 (Team Mode Phase 2.2): runtime-only scope tag. See
   *  `Prompt.scope` for the contract. */
  scope?: LibraryScope;
}

/** v1.51.0 (Team Mode Phase 2.2): pass `projectCwd` to additively merge
 *  `<cwd>/.atelier/library/templates.json` (tagged `scope: "shared"`)
 *  into the result. Omit for personal-only. */
export function templatesList(projectCwd?: string | null) {
  return invoke<UserTemplate[]>("templates_list", {
    projectCwd: projectCwd ?? null,
  });
}

export function templatesCreate(template: UserTemplate) {
  return invoke<UserTemplate>("templates_create", { template });
}

export function templatesUpdate(template: UserTemplate) {
  return invoke<UserTemplate>("templates_update", { template });
}

export function templatesDelete(id: string) {
  return invoke<void>("templates_delete", { id });
}
