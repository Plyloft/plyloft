/**
 * UX P-F (UX P1 point 8, and point 5's bypass edge case): a live Builder
 * session stopped where only the person can move it on, beside the
 * folder-trust question (`trustQuestion.ts`):
 *
 *   - `usageLimit` — Claude's usage limit, read by the backend from the
 *     Builder's own transcript (Claude's API error entry, the turn it ended)
 *     or from its limit menu on screen (`builder::session_blocks`);
 *   - `bypass` — Claude's Bypass Permissions warning, before the first
 *     session that runs without asking;
 *   - `account` — Claude's "This session belongs to another account", when a
 *     conversation goes on on an account it wasn't started on (Continue on).
 *     Its preselected choice ends the session.
 *
 * This is how the card, the Board and the Inbox say it: one word on every
 * surface. Plyloft never answers either screen and never types "continue"
 * by itself: the person does, in the Builder session. Pure — no React, no
 * store.
 */
import { parseLaneKey } from "./buildBoth.ts";
import type { Vendor } from "./trustQuestion.ts";
import { pausedLabel } from "./deliveryWords.ts";

export type SessionBlockKind = "bypass" | "usageLimit" | "account";

/** Session key → what stops it, in which workspace (trust is
 *  `TrustAsking`'s). */
export type SessionBlocks = Record<
  string,
  {
    workspaceId: string;
    vendor: Vendor;
    kind: SessionBlockKind;
    resetsAt: string | null;
    /** 1.179.0 (C2): the Claude account the stopped session runs on;
     *  absent: Main. */
    account?: string;
  }
>;

/** The backend's list (`builder_session_blocks`), its non-trust kinds. */
export function sessionBlocksFrom(
  list: readonly {
    key: string;
    workspaceId: string;
    vendor: string;
    kind?: string;
    resetsAt?: string | null;
    intake?: boolean;
    account?: string | null;
  }[],
): SessionBlocks {
  const out: SessionBlocks = {};
  for (const b of list) {
    if (b.intake || (b.kind !== "bypass" && b.kind !== "usageLimit" && b.kind !== "account")) continue;
    out[b.key] = {
      workspaceId: b.workspaceId,
      vendor: b.vendor === "codex" ? "codex" : "claude",
      kind: b.kind,
      resetsAt: b.resetsAt?.trim() ? b.resetsAt.trim() : null,
      ...(b.account ? { account: b.account } : {}),
    };
  }
  return out;
}

export function sameSessionBlocks(a: SessionBlocks, b: SessionBlocks): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every(
    (k) =>
      b[k] != null &&
      b[k].vendor === a[k].vendor &&
      b[k].workspaceId === a[k].workspaceId &&
      b[k].kind === a[k].kind &&
      b[k].resetsAt === a[k].resetsAt &&
      b[k].account === a[k].account,
  );
}

/** What stops a card's Builder: its own session's block, else either of
 *  SL-6's two builds' (build a first). Null when none is stopped. */
export function cardSessionBlock(
  cardId: string,
  blocks: SessionBlocks,
): { vendor: Vendor; kind: SessionBlockKind; resetsAt: string | null } | null {
  const own = blocks[cardId];
  if (own) return { vendor: own.vendor, kind: own.kind, resetsAt: own.resetsAt };
  let found: SessionBlocks[string] | null = null;
  for (const [key, b] of Object.entries(blocks)) {
    const lane = parseLaneKey(key);
    if (lane?.cardId !== cardId) continue;
    if (lane.lane === "a") return { vendor: b.vendor, kind: b.kind, resetsAt: b.resetsAt };
    found = b;
  }
  return found ? { vendor: found.vendor, kind: found.kind, resetsAt: found.resetsAt } : null;
}

const NAME: Record<Vendor, string> = { claude: "Claude", codex: "Codex" };

/** Rule 8's headlines (the Board's, the card's, the session's word).
 *  1.171.0 C2 (CF8): the usage limit is the fifth session word, Paused,
 *  with the time it resets when Claude said it (`pausedLabel`); this is
 *  its form when the time is not known. */
export const USAGE_LIMIT_HEADLINE = pausedLabel(null);
export const BYPASS_HEADLINE = "Asks to work without asking";
export const ACCOUNT_HEADLINE = "Asks about the account";

/** The one line on Claude's question about the account: the tile, the card
 *  and the Inbox say the same. No address: Claude's own screen shows it. */
export const ACCOUNT_LINE = "Claude asks before it continues on another account. Choose “Copy to …” to go on here.";

/** Whether a headline is the usage limit's, with or without its time. */
export function isPausedHeadline(headline: string): boolean {
  return headline.startsWith("Paused · your plan's limit resets");
}

/** The card's sentence while the usage limit holds it. */
export function usageLimitSentence(vendor: Vendor, resetsAt: string | null): string {
  const after = resetsAt ? `After it resets at ${resetsAt}` : "After it resets";
  return `${NAME[vendor]}'s usage limit is reached. ${after}, tell the Builder to continue.`;
}

/** The card's sentence while Claude's Bypass Permissions warning waits. */
export function bypassSentence(vendor: Vendor): string {
  return `${NAME[vendor]} asks you to accept that it works without asking. In the session, choose “Yes, I accept”. “No, exit” ends the session.`;
}

/** Why Finish and check waits meanwhile (`builder::ACCOUNT_QUESTION_HOLDS`). */
export const ACCOUNT_HOLDS =
  "Claude asks before it continues on another account. Answer it in the Builder session first; then Finish and check saves the work.";

export function sessionBlockHeadline(kind: SessionBlockKind, resetsAt: string | null = null): string {
  return kind === "usageLimit" ? pausedLabel(resetsAt) : kind === "account" ? ACCOUNT_HEADLINE : BYPASS_HEADLINE;
}

export function sessionBlockSentence(kind: SessionBlockKind, vendor: Vendor, resetsAt: string | null): string {
  return kind === "usageLimit" ? usageLimitSentence(vendor, resetsAt) : kind === "account" ? ACCOUNT_LINE : bypassSentence(vendor);
}

/** The Inbox row's words: "Claude · Paused · your plan's limit resets at
 *  3pm" · "In “<card>”"; "Claude asks to work without asking". */
export function sessionBlockWords(
  vendor: Vendor,
  kind: SessionBlockKind,
  where: string,
  resetsAt: string | null,
  /** P3: a Terminals tile is no card's Builder. */
  place: "builder" | "tile" = "builder",
): { title: string; detail: string } {
  if (kind === "usageLimit") {
    return {
      title: `${NAME[vendor]} · ${pausedLabel(resetsAt)}`,
      detail: `In “${where}”`,
    };
  }
  if (kind === "account") return { title: "Claude asks about the account", detail: `In “${where}” — ${ACCOUNT_LINE}` };
  return {
    title: `${NAME[vendor]} asks to work without asking`,
    detail: `In “${where}” — answer it in ${place === "tile" ? "the session" : "the Builder session"}`,
  };
}
