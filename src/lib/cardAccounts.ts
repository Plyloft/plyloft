import type { BuilderReview } from "../ipc";
import { accountIn, accountsOf, accountWords, isRemoved, limitKey, type AccountLimits, type AccountRows, type TeamAccount } from "./connectAccounts";
import { MAIN_ACCOUNT_ID } from "./claudeAccountNames";
import type { Provider } from "./connectIpc";
import type { AgentRole, AgentVendor } from "./roleModels";

// The account chosen for one card's Builder or Reviewer, beside its model
// (`card_accounts.rs`). None chosen: where new chats start. Codex has one
// account now; each AI has its own choices, so more would need nothing here.

export interface RoleAccounts { builder?: string | null; challenger?: string | null }
export interface CardAccounts { claude?: RoleAccounts; codex?: RoleAccounts }
type OfCard = { accounts?: CardAccounts | null };

export interface AccountPick { provider: Provider; account: string | null }
export const cardPick = (card: OfCard, vendor: AgentVendor, role: AgentRole): AccountPick => ({
  provider: vendor === "codex" ? "Codex" : "Claude",
  account: card.accounts?.[vendor]?.[role] ?? null,
});

export const withCardAccount = (accounts: CardAccounts | null | undefined, vendor: AgentVendor, role: AgentRole, account: string | null): CardAccounts =>
  ({ ...accounts, [vendor]: { ...accounts?.[vendor], [role]: account } });

/** Where Claude's step in the checks runs (`card_accounts::for_checks`): the
 *  account its Builder is on, which may no longer be the one chosen on the
 *  card; without a Claude Builder, the card's choice. */
export function checksPick(card: OfCard & { builder?: { vendor: string; account?: string | null } | null }): { pick: AccountPick; ofBuilder: boolean } {
  return card.builder?.vendor === "claude"
    ? { pick: { provider: "Claude", account: card.builder.account ?? MAIN_ACCOUNT_ID }, ofBuilder: true }
    : { pick: cardPick(card, "claude", "builder"), ofBuilder: false };
}

/** Its name, only where one was chosen and there is more than one. */
export function chosenAccountWords(rows: AccountRows, card: OfCard, vendor: AgentVendor, role: AgentRole): string | null {
  const pick = cardPick(card, vendor, role);
  return pick.account ? accountWords(rows, pick) : null;
}

/** What a review that didn't start for its account says, word for word:
 *  `card_accounts::REVIEW_STOP_REASON` (a Rust test reads this line). It
 *  names no account: a pull request can quote it. */
export const REVIEW_ACCOUNT_STOP = "The Reviewer's account wasn't ready.";
export const reviewWaitsForAccount = (review: Pick<BuilderReview, "status" | "failureReason"> | null | undefined): boolean =>
  review?.status === "failed" && review.failureReason === REVIEW_ACCOUNT_STOP;

/** The name of the account a review ran on, where there are several. */
export const reviewAccountName = (rows: AccountRows, review: Pick<BuilderReview, "account"> | null | undefined): string | null =>
  review?.account ? accountWords(rows, { provider: "Claude", account: review.account }) : null;

/** What a review that stopped at its AI's usage limit says, word for word:
 *  `ProviderFailure::UsageLimit` (a Rust test reads this line). */
export const REVIEW_USAGE_LIMIT = "The Reviewer's plan reached its usage limit.";
/** A limit no reset time was read for is over after this, at the latest
 *  Claude's five-hour window; a longer one is met again and said again. */
export const REVIEW_LIMIT_MS = 5 * 3_600_000;
type LimitedReview = Pick<BuilderReview, "status" | "failureReason" | "provider" | "account" | "at">;
export const reviewMetLimit = (review: LimitedReview | null | undefined): boolean =>
  review?.status === "failed" && review.provider === "claude" && !!review.account && review.failureReason === REVIEW_USAGE_LIMIT;

/** The accounts whose last review, on any card, stopped at the limit, and
 *  until when that counts. A review that finished there since ends it. */
export function reviewLimits(reviews: Iterable<LimitedReview | null | undefined>): [account: string, until: number][] {
  const last = new Map<string, LimitedReview>();
  for (const r of reviews) {
    if (!r || r.provider !== "claude" || !r.account || (r.status !== "done" && !reviewMetLimit(r))) continue;
    const was = last.get(r.account);
    if (!was || r.at > was.at) last.set(r.account, r);
  }
  return [...last].filter(([, r]) => r.status === "failed").map(([id, r]) => [id, r.at + REVIEW_LIMIT_MS]);
}

/** The account the next session of `role` runs on, where the work of that
 *  role was last on another one: said on the press that would leave it.
 *  Null for one account, for another AI, and for one that was removed (the
 *  press says that itself). */
export function movesTo(
  rows: AccountRows,
  card: OfCard & { builder?: { vendor: string; account?: string | null; review?: Pick<BuilderReview, "provider" | "account"> | null } | null },
  vendor: AgentVendor,
  role: AgentRole,
): { name: string; from: string | null; chosen: boolean } | null {
  const last = role === "builder" ? card.builder && { provider: card.builder.vendor, account: card.builder.account ?? MAIN_ACCOUNT_ID } : card.builder?.review;
  const pick = cardPick(card, vendor, role);
  if (vendor !== "claude" || last?.provider !== "claude" || !last.account || isRemoved(rows, pick) || accountIn(rows, pick) === last.account) return null;
  const name = accountWords(rows, pick);
  const was = { provider: "Claude" as const, account: last.account };
  return name ? { name, from: isRemoved(rows, was) ? null : accountWords(rows, was), chosen: !!pick.account } : null;
}

/** What the trust step of a card's reviews is about (`ClaudeReviewTrustStep`). */
export const reviewTrust = (card: OfCard & { workspaceId: string; builder?: { review?: Pick<BuilderReview, "account"> | null } | null }) => ({
  workspaceId: card.workspaceId,
  account: cardPick(card, "claude", "challenger").account,
  ranOn: card.builder?.review?.account ?? null,
});

/** "Claude (Work)" where the card chose its account, else "Claude": what
 *  works for the card in `role`'s place follows the same choice. */
export function namedOn(rows: AccountRows, card: OfCard | null | undefined, vendor: AgentVendor, role: AgentRole): string {
  const word = vendor === "codex" ? "Codex" : "Claude";
  const on = card ? chosenAccountWords(rows, card, vendor, role) : null;
  return on ? `${word} (${on})` : word;
}

/** The account a card's chat began on, when a new one would start on another. */
export function chatStaysOn(rows: AccountRows, card: OfCard, began: string | null | undefined): string | null {
  const its = { provider: "Claude" as const, account: began ?? null };
  if (!began || isRemoved(rows, its) || began === accountIn(rows, cardPick(card, "claude", "builder"))) return null;
  return accountWords(rows, its);
}

/** The role Claude or Codex has on a card: its Builder's AI is the Builder,
 *  the other one the Reviewer (`discussion.rs::leg_role`). */
export const roleOf = (card: { builder?: { vendor: string } | null; builderVendorPref?: string | null } | null | undefined, vendor: AgentVendor, settings: string | null | undefined): AgentRole =>
  (card?.builder?.vendor ?? card?.builderVendorPref ?? settings ?? "claude") === vendor ? "builder" : "challenger";

/** One that can be used now, the one new chats start on first. */
export function readyAccount(rows: AccountRows, limits: AccountLimits, provider: Provider): TeamAccount | null {
  const ready = accountsOf(rows, provider).filter((a) => !a.signedOut && !limits.has(limitKey(provider, a.id)));
  return ready.find((a) => a.current) ?? ready[0] ?? null;
}
