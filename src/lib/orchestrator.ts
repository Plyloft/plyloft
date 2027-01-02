import { invoke } from "@tauri-apps/api/core";
import type { AccountRows } from "./connectAccounts";
import { accountsOf } from "./connectAccounts";
import type { WallChatRead } from "./wallChat";
import type { ProposedTeam } from "./newTeam";
import type { WallItem, WallMember } from "./wallItems";

// The orchestrator of a project (`src-tauri/src/orchestrator`): one Claude
// chat with no tool but Plyloft's. What the person agreed to, in words, and
// the calls. The backend writes its argv from that and from nothing else.

/** In place of any argument (`launch.rs`, MARK): Claude has no such flag, so
 *  one that reached it would open nothing. */
export const ORCHESTRATOR_MARK = "--plyloft-orchestrator";
export const ORCHESTRATOR = "Orchestrator";

/** An AI, and for Claude the account, whose answers it may read. */
export type Reads = { provider: "claude" | "codex"; account?: string };
export type OrchestratorConsent = { account: string; model?: string; reads: Reads[]; at?: number };
export type Proposal = { id: string; pty: string; /** Whom it is for: a terminal can go on in another one. */ conversation: string; text: string };
/** First line of it, in view with the rest. */
export const FROM_IT = "From my orchestrator:";
export type OrchestratorView = {
  noThanks: boolean;
  consent: OrchestratorConsent | null;
  /** A message it proposes to one chat: nothing is sent without a press. */
  proposal?: Proposal | null;
  /** A team it proposes: nothing starts without the person's Start team. One
   *  of the two waits at a time. */
  team?: ProposedTeam | null;
  /** Chats the person left out: a conversation, or a terminal with none yet. */
  leftOut: string[];
  /** The one it is, or was last, in. */
  conversation: string | null;
  /** Its terminal, while it has one. */
  pty: string | null;
};

export const orchestratorLoad = (workspaceId: string) => invoke<OrchestratorView>("orchestrator_load", { workspaceId });
export const orchestratorNoThanks = (workspaceId: string) => invoke<OrchestratorView>("orchestrator_no_thanks", { workspaceId });
export const orchestratorTurnOn = (workspaceId: string, consent: OrchestratorConsent) => invoke<OrchestratorView>("orchestrator_turn_on", { workspaceId, consent });
export const orchestratorTurnOff = (workspaceId: string) => invoke<OrchestratorView>("orchestrator_turn_off", { workspaceId });

export const orchestratorLetRead = (workspaceId: string, reads: Reads) => invoke<OrchestratorView>("orchestrator_let_read", { workspaceId, reads });
export const orchestratorLeaveOut = (workspaceId: string, ptyId: string, conversation: string | null, out: boolean) => invoke<OrchestratorView>("orchestrator_leave_out", { workspaceId, ptyId, conversation, out });
export const orchestratorChats = (request: string, chats: AskedChat[]) => invoke<void>("orchestrator_chats", { request, chats });
export const orchestratorProposalDone = (workspaceId: string, id: string) => invoke<OrchestratorView>("orchestrator_proposal_done", { workspaceId, id });
/** Right before it is sent. Refused, in words, when its chat is in another conversation. */
export const orchestratorProposalCheck = (workspaceId: string, id: string) => invoke<void>("orchestrator_proposal_check", { workspaceId, id });
/** What was said in a conversation of it that is only read now. */
export const orchestratorPast = (conversation: string, account: string | null, last: number) => invoke<WallChatRead>("orchestrator_past", { conversation, account, last });
/** Counted in its own conversations; `tokens` without what was read again
 *  from Claude's cache. */
export type UsedCount = { questions: number; tokens: number };
export type OrchestratorUsage = { today: UsedCount; accounts: { account: string; today: UsedCount; week: UsedCount }[]; limit: number; more: boolean };
export const orchestratorUsage = (workspaceId: string) => invoke<OrchestratorUsage>("orchestrator_usage", { workspaceId });
/** Null: "Go on today". */
export const orchestratorLimit = (workspaceId: string, limit: number | null) => invoke<OrchestratorUsage>("orchestrator_limit", { workspaceId, limit });
/** Said from here on: before, a number would only be a worry. */
const SAID_FROM = 0.75;
export const limitReached = (u: OrchestratorUsage | undefined): boolean => !!u && !u.more && u.today.questions >= u.limit;
export const limitWords = (u: OrchestratorUsage | undefined): string | null =>
  !u ? null : limitReached(u) ? (u.limit === 1 ? "That’s today’s question." : `That’s today’s ${u.limit} questions.`)
    : !u.more && u.today.questions >= u.limit * SAID_FROM ? `${u.today.questions} of ${u.limit} questions today` : null;

/** Its tile, open or paused. */
export const isOrchestrator = (view: OrchestratorView | undefined, item: WallItem): boolean =>
  !!view && item.members.some((m) => (m.ptyId ? m.ptyId === view.pty : !!view.consent && !!m.conversation && m.conversation === view.conversation));

const sameReads = (a: Reads, b: Reads) => a.provider === b.provider && (a.account ?? "") === (b.account ?? "");

/** One chat it can be told of. `state`: as `news.rs` has it. */
export type AskedChat = { name: string; pty: string | null; state: "working" | "asks" | "done" | "limit" | "unknown"; team?: true };
/** `reads`: what it runs on, null where the window doesn't know it: Plyloft
 *  looks again, and reads it only on an account that was agreed to. `never`: a
 *  card's Codex Builder, whose conversation nobody tells. */
export type ReadChat = AskedChat & { conversation: string | null; reads: Reads | null; never?: true };

const stateOf = ({ kind, question }: WallMember["state"]): AskedChat["state"] =>
  question === "usageLimit" ? "limit" : kind === "working" || kind === "starting" ? "working" : kind === "asks" ? "asks" : kind === "yourTurn" || kind === "idle" ? "done" : "unknown";

/** The project's open chats, each once; of a team, only who leads it. */
export function chatsItReads(items: readonly WallItem[], view: OrchestratorView | undefined): ReadChat[] {
  return items.filter((i) => !isOrchestrator(view, i)).flatMap((item) => {
    const open = item.members.filter((m) => (m.ai === "claude" || m.ai === "codex") && (m.ptyId || (item.kind === "team" && m.role === "lead")));
    const its = item.kind === "team" ? open.filter((m) => m.role === "lead").slice(0, 1) : open;
    return its.map((m): ReadChat => ({
      name: its.length > 1 && m.name && m.name !== item.name ? `${item.name}, ${m.name}` : item.name,
      pty: m.ptyId,
      state: stateOf(item.kind === "team" ? item.state : m.state),
      ...(item.kind === "team" ? { team: true as const } : {}),
      conversation: m.conversation,
      reads: m.ai === "codex" ? { provider: "codex" } : m.account?.known ? { provider: "claude", account: m.account.id } : null,
      ...(m.ai === "codex" && m.role === "builder" && !m.tileId ? { never: true as const } : {}),
    }));
  });
}
export const isLeftOut = (view: OrchestratorView | undefined, c: Pick<ReadChat, "pty" | "conversation">): boolean =>
  !!view?.leftOut.some((l) => l === c.pty || l === c.conversation);
/** Open on an AI or an account nobody agreed to: not read until they do. */
export const notAgreed = (items: readonly WallItem[], view: OrchestratorView | undefined): ReadChat[] =>
  view?.consent ? chatsItReads(items, view).filter((c) => c.reads && !c.never && !isLeftOut(view, c) && !view.consent!.reads.some((r) => sameReads(r, c.reads!))) : [];

/** The AIs and accounts of the project's open chats, each once, its own
 *  first. One whose account isn't known is left out: it can't be named. */
export function readsOf(items: readonly WallItem[], view: OrchestratorView | undefined, account: string): Reads[] {
  const all: Reads[] = [{ provider: "claude", account }];
  for (const { reads, never } of chatsItReads(items, view)) if (reads && !never && !all.some((r) => sameReads(r, reads))) all.push(reads);
  return all;
}

/** The open ones it can be told of, left out or not: what its sheets name. */
export const namedChats = (items: readonly WallItem[], view: OrchestratorView | undefined): ReadChat[] => chatsItReads(items, view).filter((c) => c.pty && !c.never);
const NOT_KNOWN_YET = "Claude · account not known yet";
export const UNKNOWN_IS_READ = "A chat whose account isn’t known yet is read only if it runs on an account named here.";
export const chatOn = (rows: AccountRows, c: ReadChat, always = false): string => (c.reads ? readsName(rows, c.reads, always) : NOT_KNOWN_YET);

export const openChats = (items: readonly WallItem[], view: OrchestratorView | undefined): number => chatsItReads(items, view).filter((c) => c.pty).length;

/** "Claude · Work", or "Claude" with one account: never for an account that
 *  isn't there any more. `always`: a consent names the account also where
 *  there is one. */
export function readsName(rows: AccountRows, r: Reads, always = false): string {
  if (r.provider === "codex") return "Codex";
  const all = accountsOf(rows, "Claude");
  const its = all.find((a) => a.id === r.account);
  if (!its) return rows ? "Claude · an account that isn’t here any more" : "Claude";
  return always || all.length > 1 ? `Claude · ${its.name}` : "Claude";
}

const listed = (names: string[]) => (names.length < 2 ? names.join() : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
/** What "Turn on" agrees to, under the project, the account, the model and the
 *  chats by name. All that Anthropic receives is in `receives`, and `receives`
 *  and `says` are always in view; `more` is under Details. */
export function consentWords(rows: AccountRows, { account, reads }: Pick<OrchestratorConsent, "account" | "reads">): { receives: { who: string; what: string }[]; says: string[]; more: string[] } {
  return {
    receives: [{ who: "Anthropic", what: "your questions, and the name, state and last answer of each chat it reads. Answers can hold parts of your code." }],
    says: [
      `New chats here on ${listed(reads.map((r) => readsName(rows, r, true)))} are read too, until you leave them out.`,
      "It reads them when you ask, without a permission each time. It can’t open files or run commands. You send every message and start every team.",
      `It uses your plan on ${readsName(rows, { provider: "claude", account }, true)}, most when you turn it on.`,
    ],
    more: [
      "The answers it read stay in its conversation, which Claude keeps on this computer. After you turn it off, Plyloft only lets you read it, in History. What you open yourself in Claude Code is up to you.",
      "It starts without your CLAUDE.md, Claude’s memory, the state of git, and your connectors.",
      "After an hour without questions, the next one uses about as much as turning it on.",
      "After 20 questions a day it gets nothing more from your chats until tomorrow. You can change the number, or go on for the day. What you write in its terminal counts, and still reaches Claude.",
    ],
  };
}
