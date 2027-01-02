import type { ClaudeAccountRow, TerminalHistorySession } from "../ipc";
import { MAIN_ACCOUNT_ID } from "./claudeAccountNames";
import { SECTION_TITLE as CLAUDE_ACCOUNTS } from "./claudeAccounts";
import type { Provider, RunConsent, RunPick, RunSlot } from "./connectIpc";

// The account of each chat of a team, in words. Only what Plyloft already
// reads: the list in Settings, whether each is signed in, and a usage limit
// seen on this computer. Codex has one account now: with more, `accountsOf`
// gives its list too and nothing else changes here.

export interface TeamAccount { id: string; name: string; current: boolean; signedOut: boolean }
/** `resets`: as the AI said it, or null. `until`: when that is, and null where
 *  it can't be told: then it is said and stops nothing. */
export interface AccountLimit { resets: string | null; until: number | null }
/** By `limitKey`. The ones that are over aren't there. */
export type AccountLimits = ReadonlyMap<string, AccountLimit>;
export type AccountRows = readonly ClaudeAccountRow[] | null | undefined;

export const limitKey = (p: Provider, id: string) => `${p} ${id}`;
export const accountsOf = (rows: AccountRows, p: Provider): TeamAccount[] =>
  p === "Claude" ? (rows ?? []).map((r) => ({ id: r.id ?? MAIN_ACCOUNT_ID, name: r.name, current: r.isCurrent, signedOut: r.signedIn === "no" })) : [];

type On = { provider: Provider; account?: string | null };
/** Where it runs, or starts: with none chosen, where new chats start. */
export const accountIn = (rows: AccountRows, pick: On): string =>
  pick.account ?? accountsOf(rows, pick.provider).find((a) => a.current)?.id ?? MAIN_ACCOUNT_ID;
/** Chosen or run on once, and not in Settings any more. */
export const isRemoved = (rows: AccountRows, pick: On): boolean =>
  pick.provider === "Claude" && !!rows && !!pick.account && !accountsOf(rows, pick.provider).some((a) => a.id === pick.account);
export const REMOVED_ACCOUNT = "Removed account";
/** Null where there is nothing to tell apart. */
export function accountWords(rows: AccountRows, pick: On): string | null {
  if (isRemoved(rows, pick)) return REMOVED_ACCOUNT;
  const all = accountsOf(rows, pick.provider);
  return all.length > 1 ? (all.find((a) => a.id === accountIn(rows, pick))?.name ?? null) : null;
}

/** The account new chats start on is the same choice as none. */
export function settled<T extends Pick<RunConsent, "lead" | "workers" | "reviewer">>(rows: AccountRows, c: T): T {
  const plain = (pick: RunPick): RunPick => {
    if (!pick.account || !accountsOf(rows, pick.provider).some((a) => a.current && a.id === pick.account)) return pick;
    const { account: _, ...rest } = pick;
    return rest;
  };
  return { ...c, lead: plain(c.lead), workers: c.workers.map(plain), reviewer: c.reviewer && plain(c.reviewer) };
}

export interface AccountTrouble {
  why: "removed" | "astray" | "signedOut" | "limit";
  words: string;
  /** For `limit`: what "Use it anyway" answers, for this limit only. */
  key: string;
  /** For `signedOut`: its row in Settings › Claude & Codex. None: Setup signs it in. */
  row?: string;
}
const Upper = (words: string) => words.replace(/^./, (c) => c.toUpperCase());
/** "the Planner, Worker 1 and the Reviewer". */
export const inWords = (who: readonly string[]) => (who.length > 1 ? `${who.slice(0, -1).join(", ")} and ${who[who.length - 1]}` : who[0]);
const until = (limit: AccountLimit) => (limit.resets ? ` until ${limit.resets}` : "");

/** Why this chat's account can't be used, or not now. `instead`: what the
 *  person can choose in its place where that AI has one account. */
export function accountTrouble(rows: AccountRows, limits: AccountLimits, pick: On, who: string, instead: "AI" | null, anyway: ReadonlySet<string> = new Set(), codexOut = false): AccountTrouble | null {
  const id = accountIn(rows, pick);
  if (isRemoved(rows, pick)) return { why: "removed", key: "", words: `The account of ${who} was removed from Plyloft. Choose another one.` };
  const all = accountsOf(rows, pick.provider);
  const its = all.find((a) => a.id === id);
  const name = all.length > 1 && its ? its.name : pick.provider;
  // Codex has one, and a team can't go on while it waits at its sign-in.
  if (pick.provider === "Codex" && codexOut) return { why: "signedOut", key: "", words: `Codex isn’t signed in. Sign in to it, or choose another AI for ${who}.` };
  // With one account its own chat asks for the sign-in, as any other does.
  if (all.length > 1 && its?.signedOut) return { why: "signedOut", key: "", row: id === MAIN_ACCOUNT_ID ? CLAUDE_ACCOUNTS : name, words: `${name} isn’t signed in. Sign in to it in Settings, or choose another account for ${who}.` };
  const limit = limits.get(limitKey(pick.provider, id));
  const key = `${limitKey(pick.provider, id)} ${limit?.resets ?? ""}`;
  if (!limit || limit.until === null || anyway.has(key)) return null;
  const choice = all.length > 1 ? "account" : instead;
  return { why: "limit", key, words: choice
    ? `${name} is at its usage limit${until(limit)}. Choose another ${choice} for ${who}, or use it anyway.`
    : `${Upper(who)} runs on ${name}, which is at its usage limit${until(limit)}.` };
}
/** The limits that stop nothing, once for each account, with its chats. */
export function openLimits(rows: AccountRows, limits: AccountLimits, chats: readonly { pick: On; who: string }[]): string[] {
  const by = new Map<string, { name: string; who: string[] }>();
  for (const { pick, who } of chats) {
    const key = limitKey(pick.provider, accountIn(rows, pick));
    if (limits.get(key)?.until !== null || isRemoved(rows, pick)) continue;
    const its = by.get(key) ?? { name: accountWords(rows, pick) ?? pick.provider, who: [] };
    by.set(key, { ...its, who: [...its.who, who] });
  }
  return [...by.values()].map(({ name, who }) => {
    return `${name} reached its usage limit, and Plyloft can’t tell when it resets. ${Upper(inWords(who))} ${who.length > 1 ? "run" : "runs"} on it.`;
  });
}
/** A chat whose terminal is open on one: it is moved from there. Its own
 *  terminal says a limit whose end can't be told. */
export function openAtLimit(rows: AccountRows, limits: AccountLimits, pick: On, who: string): string | null {
  // Which of several it runs on isn't known before its chat is here.
  if (!pick.account && accountsOf(rows, pick.provider).length > 1) return null;
  const limit = limits.get(limitKey(pick.provider, accountIn(rows, pick)));
  if (!limit || limit.until === null) return null;
  const name = accountWords(rows, pick);
  return `${Upper(who)} is open on ${name ?? pick.provider}, which is at its usage limit${until(limit)}.${name ? " To go on now, use Continue on in its terminal." : ""}`;
}

type Row = Pick<TerminalHistorySession, "kind" | "cliSessionId" | "startedAt" | "account" | "movedTo" | "resumeAccount" | "resumeLastRanOn">;
/** The one row that says where a conversation is: the newest of any project,
 *  as `resume_account_in` has it. A move with Continue on is in it too. */
export const lastRun = <T extends Row>(rows: readonly T[] | null | undefined, conversation: string | null | undefined): T | undefined =>
  rows?.filter((r) => r.kind === "claude" && !!conversation && r.cliSessionId === conversation).reduce<T | undefined>((a, b) => (a && a.startedAt >= b.startedAt ? a : b), undefined);
const placeOf = (row: Pick<Row, "account" | "movedTo">): string => row.movedTo ?? row.account ?? MAIN_ACCOUNT_ID;
/** Opened now, it would run on another account than the one it is on. */
export const isAstray = (row: Row | undefined): boolean => row?.resumeLastRanOn === false && (row.resumeAccount ?? MAIN_ACCOUNT_ID) !== placeOf(row);
/** Where a chat of a paused team is: the record first, then the team. */
export const whereItRuns = (slot: { account?: string | null }, row: Pick<Row, "account" | "movedTo"> | undefined): string | null =>
  row ? placeOf(row) : (slot.account ?? null);
/** Its terminal is there, also one that asks something and has no chat yet. */
export const hasTerminal = (s: Pick<RunSlot, "chat" | "pty" | "state">): boolean => s.state !== "gone" && !!(s.chat || s.pty);
