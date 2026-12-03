import { invoke } from "@tauri-apps/api/core";
import type { ClaudeAccountRemoved, ClaudeAccountRow } from "../ipc";

// The Claude accounts' backend calls (`ai_accounts.rs`, 1.179.0 C1), moved
// out of `ipc.ts` unchanged (1.180.0 E4, to keep it under its ceiling), with
// E4's own beside them (`ai_account_use_main`, `safety_copy_commands.rs`).
// An account is named by its id only: Rust derives its folder, and no path
// or command ever crosses from here. `aiAccounts` in settings is Rust's,
// never written through `settings_set`.

/** Main first, then the accounts in the order they were added. */
export function aiAccountsList() {
  return invoke<ClaudeAccountRow[]>("ai_accounts_list");
}

/** Makes the account's folder and lists it (signed in "no" until Setup's
 *  `login-account.claude` runs for it). 1.180.0: it uses the primary's
 *  skills and settings from the start. */
export function aiAccountAdd(name: string) {
  return invoke<ClaudeAccountRow>("ai_account_add", { name });
}

/** `id` null renames Main. */
export function aiAccountRename(id: string | null, name: string) {
  return invoke<ClaudeAccountRow>("ai_account_rename", { id, name });
}

/** The account new sessions start on (`id` null: Main); every row back. */
export function aiAccountUseForNew(id: string | null) {
  return invoke<ClaudeAccountRow[]>("ai_account_use_for_new", { id });
}

/** Main has no id, so it is never removed. `signOut`: the window ran
 *  `logout-account.claude` first. */
export function aiAccountRemove(id: string, signOut: boolean) {
  return invoke<ClaudeAccountRemoved>("ai_account_remove", { id, signOut });
}

/** Remove's refusal while sessions run on the account, or null (the removal checks again). */
export const aiAccountRemoveBlocked = (id: string) => invoke<string | null>("ai_account_remove_blocked", { id });

/** Opens the account's folder in Finder or File Explorer (`id` null: Main's). */
export function aiAccountShowFolder(id: string | null) {
  return invoke<null>("ai_account_show_folder", { id });
}

/** 1.180.0 (E4): a secondary uses the primary's skills and settings (`on`,
 *  S28) or its own again (S29). Refused while sessions run on it (S33);
 *  S32 or S46 when it can't. Every row back. */
export function aiAccountUseMain(id: string, on: boolean) {
  return invoke<ClaudeAccountRow[]>("ai_account_use_main", { id, on });
}

/** One safety copy (`safety_copies::SafetyCopy`: its stamp and manifest). */
export interface SafetyCopy {
  stamp: string;
  version: number;
  workspaceId: string;
  projectName: string;
  /** The project's keys under Claude's `projects/`. */
  keys: string[];
  /** The secondary account's id the Continue on went to. */
  account: string | null;
  /** RFC 3339, UTC. */
  madeAt: string;
  /** "continueOn": made before a Continue on; "putBack": what a Put back replaced. */
  reason: string;
  memory: string[];
  skills: string[];
  bytes: number;
}

/** Every safety copy, newest first. */
export function safetyCopiesList() {
  return invoke<SafetyCopy[]>("safety_copies_list");
}

/** Puts copy `stamp` back. Refused while sessions run in its project; S47
 *  when it didn't work. `kept`: the new copy of what it replaced. */
export function safetyCopyPutBack(stamp: string) {
  return invoke<{ kept: string }>("safety_copy_put_back", { stamp });
}
