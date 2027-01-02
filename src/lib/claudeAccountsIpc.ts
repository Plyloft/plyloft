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

/** 1.180.1: the person confirmed Continue on's first-time sheet for these
 *  secondaries (ids; `"main"` and unknown ids are ignored), so it isn't
 *  shown for them again (except with S56). Every row back. */
export function continueOnMarkExplained(accounts: string[]) {
  return invoke<ClaudeAccountRow[]>("continue_on_mark_explained", { accounts });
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

/** 1.180.0 (E5): what Continue on {name} sends at each step
 *  (`continue_on.rs::ContinueRequest`). Accounts are ids (`"main"` or null:
 *  the primary); the tile's own folder is the only path. */
export interface ContinueOnRequest {
  workspaceId: string;
  cwd: string;
  /** The live session; null for an ended tile. */
  ptyId: string | null;
  /** The conversation the tile knows of (a live tile's is read again). */
  conversationId: string | null;
  from: string | null;
  to: string | null;
  /** At the link, for a conversation nothing opens right away: Terminals'
   *  record then says where it is now. */
  record?: boolean;
}

/** What a check and a close answer. */
export interface ContinueOnChecked {
  /** The conversation to resume on the target, read at that step. */
  conversationId: string;
  /** A secondary involved has no link for this project yet (S5–S8). */
  firstTime: boolean;
  /** The account the session is on (null: the primary). */
  from: string | null;
  /** 1.180.1: the target has other sessions open and its folders aren't
   *  linked yet, so only this conversation is shared with it for now: the
   *  first-time sheet adds S56. */
  alone?: boolean;
  /** Only from the close: the old session was ended, but the move stops
   *  here (S15 or S45 found after the end). These are the words; the tile
   *  offers the way back. */
  stopped?: string;
}

/** Whether the tile's conversation has a transcript yet (S4 when not). */
export function continueOnHasConversation(request: ContinueOnRequest) {
  return invoke<boolean>("continue_on_has_conversation", { request });
}

/** Step 1: checks only. Rejects with the words to show (S3, S4, S15, S17). */
export function continueOnCheck(request: ContinueOnRequest) {
  return invoke<ContinueOnChecked>("continue_on_check", { request });
}

/** Step 2: the checks again, the safety copy, the old session ended and
 *  waited for. Rejects with S44, S16 or a check's words: nothing changed. */
export function continueOnClose(request: ContinueOnRequest) {
  return invoke<ContinueOnChecked>("continue_on_close", { request });
}

/** Step 3: the links for the secondaries involved (or, while other sessions
 *  of one run, the conversation alone). Rejects with S17 or S54. */
export function continueOnLink(request: ContinueOnRequest) {
  return invoke<null>("continue_on_link", { request });
}

/** Before a resume on the account the tile already ran on (`to`). */
export interface ContinueOnResumable {
  /** That account's folder reaches the conversation; when not, the
   *  primary's does (the window offers it instead). */
  reachable: boolean;
}

/** Rejects with S15 (open in another session) or S4. Changes nothing. */
export function continueOnResumeCheck(request: ContinueOnRequest) {
  return invoke<ContinueOnResumable>("continue_on_resume_check", { request });
}

/** 1.180.0 (E6): Continue on {name} for a card's Builder
 *  (`builder_continue_on.rs`). `to` is an account id, or `"main"`. */
export interface BuilderContinueRequest {
  workspaceId: string;
  cardId: string;
  to: string;
}

/** How a card's move went once it started. A refusal before anything
 *  changed rejects with its words instead. */
export type BuilderContinued =
  | { kind: "moved"; ptyId: string; conversationId: string }
  /** The old session ended, but something else took the conversation up (S15). */
  | { kind: "stopped"; words: string; from: string | null }
  /** The old session ended; the links (S17, S54) or the new session (S18,
   *  `retry`) failed. The card stays on `from`. */
  | { kind: "failed"; words: string; from: string | null; retry: boolean };

/** Heard when the card's old session is gone and the new one is opening. */
export const BUILDER_CONTINUE_OPENING = "builder://continue-on-opening";

/** Step 1 for a card: checks only (S3, S4, S15, S17). */
export function builderContinueOnCheck(request: BuilderContinueRequest) {
  return invoke<ContinueOnChecked>("builder_continue_on_check", { request });
}

/** The move: safety copy, the Builder ended and waited for, the links, the
 *  Builder resumed on the target. Rejects (S16, S44, …) when nothing changed. */
export function builderContinueOn(request: BuilderContinueRequest) {
  return invoke<BuilderContinued>("builder_continue_on", { request });
}

/** Before a way back resumes the card's Builder on its own account (`to`):
 *  rejects with S15 or S4; `reachable` false offers the primary instead. */
export function builderContinueOnResumeCheck(request: BuilderContinueRequest) {
  return invoke<ContinueOnResumable>("builder_continue_on_resume_check", { request });
}
