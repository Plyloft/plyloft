// 1.179.0 (C1): the words and the small decisions of Settings › AI and
// models › Claude accounts (`ClaudeAccountsSection.tsx`). The rows, their
// state and every rule about names are Rust's (`ai_accounts.rs`); this only
// says them. Pure, so node tests every sentence:
//
//     node --experimental-strip-types src/lib/claudeAccounts.test.ts

import type { ClaudeAccountRow, ClaudeAccountSignedIn, SetupOutcome, SetupPhase } from "../ipc.ts";
import type { SafetyCopy } from "./claudeAccountsIpc.ts";
import { machineWords, type Platform } from "./platform.ts";

export const SECTION_TITLE = "Claude accounts";

/** Written for the Mac; `machineWords` says "this PC" on Windows.
 *  1.180.0 (S24): a running session keeps its account unless continued. */
const INTRO_MAC =
  "Use more than one Claude subscription on this Mac. Each account signs in with Claude's own login and keeps its own folder. New sessions start on the account you choose; a running session keeps its account unless you continue it on another.";

export function introLine(p: Platform): string {
  return machineWords(INTRO_MAC, p);
}

export const MAIN_DETAIL = "The account Claude uses on its own.";
export const CURRENT_MARK = "New sessions";

export const MENU = {
  use: "Use for new sessions",
  rename: "Rename…",
  signIn: "Sign in again",
  show: "Show folder",
  remove: "Remove…",
  // 1.180.0 (E4): S28 (its words name the primary: `useMainLabel`), S29, S38.
  useMain: "Use Main's skills and settings",
  useOwn: "Use its own skills and settings",
  safetyCopies: "Safety copies…",
} as const;

export const ADD_BUTTON = "Add a Claude account…";
export const ADD_TITLE = "Add a Claude account";
export const NAME_LABEL = "Name";
export const NAME_PLACEHOLDER = "Work";
export const ADD_BODY =
  "Plyloft makes a folder for this account and opens Claude's own sign-in. Sign in with the subscription you want this account to use. Plyloft never sees your password or your login.";
/** S25 (1.180.0): a new account uses the primary's things. */
export function addNote(main: string): string {
  return `This account uses ${main}'s skills, instructions and settings. Its sign-in and folder trust are its own.`;
}
export const ADD_CONFIRM = "Make the folder and sign in";

/** S23 (1.180.0): what Remove deletes, and what it never does. */
export function removeBody(main: string): string {
  return `Plyloft deletes this account's folder. Conversations it shares with ${main} stay in ${main}'s folder; ones kept only here go with it. Signing out first lets Claude remove its own login for this account.`;
}
export const REMOVE_SIGN_OUT = "Sign out and remove";
export const REMOVE_ONLY = "Remove without signing out";

/** The row's state. "unknown" is its own sentence, never "Not signed in". */
export function stateWords(signedIn: ClaudeAccountSignedIn): string {
  switch (signedIn) {
    case "yes":
      return "Signed in";
    case "no":
      return "Not signed in";
    case "unknown":
      return "Plyloft can't tell whether this account is signed in.";
  }
}

/** The dot beside the state: filled only for a sign-in that was seen. */
export function stateDot(signedIn: ClaudeAccountSignedIn): "done" | "empty" {
  return signedIn === "yes" ? "done" : "empty";
}

export function signInTitle(name: string): string {
  return `Sign in to Claude account ${name}`;
}

export function removeTitle(name: string): string {
  return `Remove ${name}?`;
}

/** Said after a removal only when Claude's login for it is still saved. */
export function removedLine(name: string, p: Platform): string {
  // The machine word is turned on the fixed words only, never on the name.
  return `${name} ${machineWords("is removed. Claude's own login for it is still saved on this Mac.", p)}`;
}

/** New strings (not in the approved table; listed in the C1 report). */
export function renameTitle(name: string): string {
  return `Rename ${name}`;
}
export const RENAME_CONFIRM = "Rename";

/**
 * The guided terminal's line for an account's sign-in once it has ended, in
 * the section's own words, or null to keep the terminal's (`setupLine`):
 * while it runs, and for the endings the table has no words for.
 */
export function signInEnd(
  name: string,
  phase: SetupPhase | null,
  outcome: SetupOutcome | null,
): { state: "done" | "empty"; text: string } | null {
  if (phase !== "done") return null;
  if (outcome === "succeeded") return { state: "done", text: `${name} is signed in.` };
  if (outcome === "not-observed") {
    return {
      state: "empty",
      text: `Plyloft didn't see a sign-in for ${name}. Try again, or close the window if you signed in elsewhere.`,
    };
  }
  return null;
}

export type AccountAction = keyof typeof MENU;

/** Whether a row is the primary's (Claude's own folder). A row from before
 *  1.180.0 carries no mark: the one with no id is. */
export function isPrimary(row: ClaudeAccountRow): boolean {
  return row.primary ?? row.id === null;
}

/**
 * What a row's ⋯ offers. Main has no id: Rust can neither remove it nor run
 * an account step on it, so it has no Remove and no Sign in again. The
 * current row is not offered to itself again. 1.180.0 (E4): a secondary can
 * switch to the primary's skills and settings (S28) or back to its own
 * (S29); the primary keeps the Safety copies (S38).
 */
export function rowActions(row: ClaudeAccountRow): AccountAction[] {
  const out: AccountAction[] = [];
  if (!row.isCurrent) out.push("use");
  out.push("rename");
  if (row.id !== null) out.push("signIn");
  if (row.id !== null && !isPrimary(row)) out.push(row.usesMain === true ? "useOwn" : "useMain");
  out.push("show");
  if (isPrimary(row)) out.push("safetyCopies");
  if (row.id !== null) out.push("remove");
  return out;
}

// ── 1.180.0 (E4): primary and secondary ────────────────────────────────

/** S35: the mark on each row. */
export const PRIMARY_MARK = "Primary";
export const SECONDARY_MARK = "Secondary";

/** S36: the primary's row, after its own detail. */
export const PRIMARY_DETAIL =
  "Secondary accounts use this account's skills and settings. Nothing a secondary account's own sync or settings do reaches it. Work you do while on a secondary account is kept here, as it would be on this account.";

/** S37: the Primary mark's tooltip ("this PC" on Windows). */
export function primaryTip(p: Platform): string {
  return machineWords(
    "The primary account is the one Claude itself uses on this Mac. To change which subscription that is, sign in with Claude's own login.",
    p,
  );
}

/**
 * A secondary nobody has chosen for yet (a 1.179.0 account: `usesMain`
 * absent): its row asks once, with S27 and the S28 button. One that chose its
 * own, or was found detached (`false`), is not asked again; its ⋯ still has
 * S28.
 */
export function asksToUseMain(row: ClaudeAccountRow): boolean {
  return row.id !== null && !isPrimary(row) && (row.usesMain === null || row.usesMain === undefined);
}

/** S28: the button and the ⋯ item of a secondary on its own things. */
export function useMainLabel(main: string): string {
  return `Use ${main}'s skills and settings`;
}

/** S26: a secondary that uses the primary's things. */
export function usesMainDetail(main: string): string {
  return `Uses ${main}'s skills and settings.`;
}

/** S34: the small line under S26. */
export function settingsCopyLine(name: string, main: string): string {
  return `${name} starts each session with a copy of ${main}'s settings. A setting you change on ${name} lasts until its next session.`;
}

/** S20: how many projects a secondary shares conversations in; nothing for none. */
export function sharesLine(main: string, n: number): string | null {
  if (n <= 0) return null;
  return n === 1
    ? `Shares conversations with ${main} in 1 project.`
    : `Shares conversations with ${main} in ${n} projects.`;
}

/** S27: an account added with 1.179.0, still on its own things. */
export function ownThingsLine(name: string, main: string): string {
  return `${name} has its own skills and settings. It can use ${main}'s instead.`;
}

/** S30: the confirm of S28. */
export function useMainTitle(name: string, main: string): string {
  return `Use ${main}'s skills and settings on ${name}?`;
}
export function useMainBody(name: string, main: string): string {
  return `${name} then uses ${main}'s skills, agents, commands, instructions, settings and plans. What ${name} has of its own is set aside in its folder, not deleted, and comes back if you switch this off. Its sign-in and folder trust stay its own.`;
}

/** S31: the confirm of S29. */
export function useOwnTitle(name: string): string {
  return `Use ${name}'s own skills and settings?`;
}
export function useOwnBody(name: string, main: string): string {
  return `${name} goes back to what it had before. The conversations it shares with ${main} stay shared.`;
}

/** The primary's name, from the rows ("Main" until they are read). */
export function mainNameOf(rows: readonly ClaudeAccountRow[] | null): string {
  return rows?.find(isPrimary)?.name ?? "Main";
}

// ── Safety copies (S39–S43, S47, S48) ──────────────────────────────────

export const SAFETY_TITLE = "Safety copies";

/** S39: the sheet's text. */
export function safetyIntro(main: string): string {
  return `Before each Continue on to a secondary account, Plyloft keeps a copy of that project's memory and of ${main}'s skills. Copies older than 30 days are deleted.`;
}

/** S43: the empty sheet. */
export const NO_COPIES = "No safety copies yet.";
/** S41: the button on each copy. */
export const PUT_BACK_BUTTON = "Put back…";
/** S42's confirm button, and S48's title. */
export const PUT_BACK_CONFIRM = "Put back";
/** S42: the second line of the confirm. */
export const PUT_BACK_BODY = "What they hold now is kept as a new safety copy first.";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A copy's time, in this computer's time zone: "3 Dec, 10:42", with the
 *  year when it isn't this year's ("3 Dec 2025, 10:42"). */
export function copyDate(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  const year = d.getFullYear() === now.getFullYear() ? "" : ` ${d.getFullYear()}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${year}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The project a copy is of: its name, else its first key. */
export function copyProject(copy: SafetyCopy): string {
  return copy.projectName || copy.keys[0] || copy.memory[0] || "";
}

/**
 * One copy's line: S40 for a copy made before a Continue on (the account it
 * went to; the line stops after the date once that account was removed),
 * S49 for a copy a Put back made of what it replaced.
 */
export function copyLine(copy: SafetyCopy, rows: readonly ClaudeAccountRow[] | null, now?: Date): string {
  const head = `${copyProject(copy)} · ${copyDate(copy.madeAt, now)}`;
  if (copy.reason === "putBack") return `${head} · before putting a copy back`;
  const account = copy.account ? rows?.find((r) => r.id === copy.account) : undefined;
  return account ? `${head} · before continuing on ${account.name}` : head;
}

/** S42: the confirm's title. */
export function putBackTitle(project: string, _main: string, date: string): string {
  return `Put ${project}'s memory and the skills in this copy back as they were on ${date}?`;
}

/** S48 (reworded): the notice after a Put back. Skills added after the
 *  copy stay, so it speaks of the skills in the copy only. */
export function putBackDone(project: string, date: string): { title: string; body: string } {
  return { title: PUT_BACK_CONFIRM, body: `${project}'s memory and the skills in this copy are as they were on ${date}.` };
}

/** `rows` with `next` in the place of the row of the same id. */
export function replaceRow(rows: readonly ClaudeAccountRow[], next: ClaudeAccountRow): ClaudeAccountRow[] {
  return rows.map((r) => (r.id === next.id ? next : r));
}

/** The text of a refused call, as Rust returned it. */
export function refusal(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return String(e);
}
