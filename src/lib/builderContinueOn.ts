// 1.180.0 (E6): Continue on {name} on a card — the words only a card says
// (S19) and the pure decisions: which accounts the usage-limit line offers,
// and whether the "still working" sheet is asked. The other words are the
// tile's (`continueOn.ts`); the steps are `store/builderContinueOnActions.ts`;
// the checks are Rust's (`builder_continue_on.rs`). Pure, so node tests it:
//
//     node --experimental-strip-types src/lib/builderContinueOn.test.ts

import type { ClaudeAccountRow } from "../ipc.ts";
import { MAIN_ACCOUNT_ID, accountName, accountNamesShown } from "./claudeAccountNames.ts";
import { accountIdOf, continueOnLabel } from "./continueOn.ts";

/** Rust's code for a card the move isn't offered on (it changed since the
 *  button was drawn). Not words: never shown; the card is read again. */
export const NOT_ON_THIS_CARD = "continue-on:not-on-this-card";

/** S19: the tooltip of S1 on the card. */
export function continueOnCardTitle(name: string): string {
  return `Closes this session and opens the same conversation on ${name} in the same copy. The files and the conversation stay.`;
}

/** An account, as the card's line names it and a press sends it. */
export interface CardSide {
  /** An `ai_accounts_list` id, or `MAIN_ACCOUNT_ID`. */
  account: string;
  name: string;
}

/** The side an account id is (absent or null: the primary). */
export function cardSideOf(rows: readonly ClaudeAccountRow[], account: string | null | undefined): CardSide {
  const id = accountIdOf(account);
  return { account: id ?? MAIN_ACCOUNT_ID, name: accountName(rows, id) ?? accountName(rows, null) ?? "Main" };
}

/** What the card's facts are, for the offer. */
export interface CardOfferFacts {
  vendor: string;
  /** The Builder's account (absent or null: the primary). */
  account?: string | null;
  /** The conversation it runs; none (a Builder from before UX P-F): no offer. */
  claudeSessionId?: string | null;
  ptyId?: string | null;
  /** A pull request review card's Builder is never moved. */
  prReview: boolean;
  /** A card still built by both (SL-6) isn't moved either. */
  buildBothUndecided?: boolean;
  /** The card's copy; none: nothing to continue in. */
  worktreePath?: string | null;
  /** What stops the Builder now (`builder_session_blocks`). */
  block?: { kind: string; vendor: string; account?: string } | null;
}

/**
 * The accounts the usage-limit line offers to continue on: every other
 * Claude account that is signed in, in the list's order (primary first).
 * Only for a live Claude Builder stopped at its usage limit, with its
 * conversation known, on a card that isn't a pull request review. The
 * limit must be the Builder's own account's: one read from the session
 * before a switch doesn't count. Nothing with one account.
 */
export function continueOnCardChoices(
  rows: readonly ClaudeAccountRow[] | null | undefined,
  facts: CardOfferFacts,
): { label: string; title: string; side: CardSide }[] {
  if (!rows || !accountNamesShown(rows)) return [];
  // The same cards Rust accepts (`builder_continue_on::request_for`), so
  // its `NOT_ON_THIS_CARD` is never reached from a button drawn now.
  if (facts.vendor !== "claude" || !facts.ptyId || facts.prReview || facts.buildBothUndecided || !facts.worktreePath) return [];
  if (!facts.claudeSessionId) return [];
  if (facts.block?.kind !== "usageLimit" || facts.block.vendor !== "claude") return [];
  if (!limitIsOwn(facts.block, facts.account)) return [];
  const own = accountIdOf(facts.account);
  return rows
    .filter((r) => r.id !== own && r.signedIn !== "no")
    .map((r) => ({
      label: continueOnLabel(r.name),
      title: continueOnCardTitle(r.name),
      side: { account: r.id ?? MAIN_ACCOUNT_ID, name: r.name },
    }));
}

/** The block was read from a session on the Builder's account (absent on
 *  either side: the primary). After a switch, an old block on the store
 *  until the next read names the old account, and isn't shown. */
export function limitIsOwn(block: { account?: string | null }, builderAccount: string | null | undefined): boolean {
  return accountIdOf(block.account) === accountIdOf(builderAccount);
}

/** The Builder session facts the sheet reads (`BuilderRuntime`). */
export interface CardSessionFacts {
  promptBoxIdle?: boolean;
  turnIdle?: boolean;
  questionInView?: boolean;
  composerDraft?: boolean;
}

/**
 * S9–S12: Claude is still working (no prompt in view and its turn isn't
 * over), or the person typed text it hasn't sent. A Builder stopped at its
 * limit's menu is asking, not working: no sheet. `resumedIdle`: resumed and
 * nothing went in since (`resumedWithoutTurn`).
 */
export function cardAsksFirst(
  rt: CardSessionFacts | null | undefined,
  resumedIdle = false,
): { asks: boolean; typed: boolean; working: boolean } {
  if (!rt) return { asks: false, typed: false, working: false };
  const typed = rt.composerDraft === true;
  const working = rt.promptBoxIdle !== true && rt.turnIdle !== true && rt.questionInView !== true && !resumedIdle;
  return { asks: working || typed, typed, working };
}
