// 1.180.0 (E5): Continue on {name} — the words (STRINGS-1180 S1–S18) and the
// pure decisions: which lines the tile's account menu shows, and which
// sheets a press asks first. The steps themselves are
// `store/continueOnActions.ts`; the checks are Rust's (`continue_on.rs`).
// Pure, so node tests it:
//
//     node --experimental-strip-types src/lib/continueOn.test.ts

import type { ClaudeAccountRow } from "../ipc.ts";
import { MAIN_ACCOUNT_ID, accountNamesShown } from "./claudeAccountNames.ts";

/** S1: one verb everywhere (menu line, sheet buttons, the tile's line). */
export function continueOnLabel(name: string): string {
  return `Continue on ${name}`;
}

/** S2: the small line at the top of the chip's menu. */
export const CONTINUE_ON_HINT = "Same conversation, on another of your Claude accounts.";

/** S3: under a line whose account isn't signed in. */
export function notSignedInHint(name: string): string {
  return `${name} isn't signed in.`;
}

/** S4: under every line, while Claude has no conversation yet. */
export const NO_CONVERSATION_YET = "This session has no conversation yet.";

/** S9–S12, S5–S8: the cancel words of each sheet. */
export const CANCEL = "Cancel";
export const NOT_NOW = "Not now";

/** The menu's accessible name (its trigger is the chip, S21's title). */
export const ACCOUNT_MENU_LABEL = CONTINUE_ON_HINT;

/** One line of the chip's menu. */
export interface ContinueChoice {
  label: string;
  /** What the press sends as the target (`MAIN_ACCOUNT_ID` for the primary). */
  account: string;
  name: string;
  disabled: boolean;
  /** Why it is off (S3, S4), drawn under the line. */
  hint?: string;
}

/** The id a tile's account is known by (`"main"`, null or absent: the primary). */
export function accountIdOf(account: string | null | undefined): string | null {
  return account === MAIN_ACCOUNT_ID ? null : (account ?? null);
}

/**
 * The chip's menu: one line per **other** Claude account, in the list's
 * order (primary first). Nothing with one account (the chip isn't shown
 * then). An account not signed in is off with S3; with no conversation yet
 * every line is off with S4 (S3 first where both are true). `busy`: a
 * Continue on of this tile is under way, every line off.
 */
export function continueOnChoices(
  rows: readonly ClaudeAccountRow[] | null | undefined,
  tileAccount: string | null | undefined,
  hasConversation: boolean,
  busy = false,
): ContinueChoice[] {
  if (!rows || !accountNamesShown(rows)) return [];
  const own = accountIdOf(tileAccount);
  return rows
    .filter((r) => r.id !== own)
    .map((r) => {
      const notIn = r.signedIn === "no";
      const hint = notIn ? notSignedInHint(r.name) : !hasConversation ? NO_CONVERSATION_YET : undefined;
      return {
        label: continueOnLabel(r.name),
        account: r.id ?? MAIN_ACCOUNT_ID,
        name: r.name,
        disabled: busy || notIn || !hasConversation,
        ...(hint ? { hint } : {}),
      };
    });
}

/** What a confirm sheet shows (`confirmSheet`'s request). */
export interface SheetWords {
  title: string;
  body: string;
  hint?: string;
  confirmLabel: string;
  cancelLabel: string;
  cautious?: boolean;
}

/** S56 (1.180.1): the target has other sessions open, so only this
 *  conversation is shared with it for now (`ContinueOnChecked.alone`).
 *  Added to the first-time sheet's hint, on a tile and on a card. */
export function aloneSentence(secondary: string): string {
  return `${secondary} has other sessions open, so only this conversation is shared for now; until they are closed, it uses ${secondary}'s own memory for this project.`;
}

/** S5–S8 (plus STRINGS-1180 §4's added sentence, and S57's wording,
 *  1.180.1): the first Continue on involving a secondary
 *  ([`showsFirstTimeSheet`]). `secondary` is the secondary involved
 *  (the source when the target is the primary, plan §3.8). `alone`: the
 *  check's `alone`, which adds S56 ([`aloneSentence`]). */
export function firstTimeSheet(to: string, main: string, secondary: string, alone = false): SheetWords {
  return {
    title: continueThisTitle(to),
    body: `Plyloft closes this session and opens the same conversation on ${to}, here. From then on it uses ${to}'s subscription. Claude may ask you to confirm: choose “Copy to …”.`,
    hint:
      `For this, ${main} and ${secondary} share the conversations of the projects you use ${secondary} in: they are kept in ${main}'s folder. Sign-ins stay separate, and Plyloft never reads or copies a login.` +
      ` While you work on ${secondary}, Claude writes this project's memory and plans in ${main}'s folder, as it would on ${main}. Plyloft keeps a safety copy before each switch.` +
      (alone ? ` ${aloneSentence(secondary)}` : ""),
    confirmLabel: continueOnLabel(to),
    cancelLabel: CANCEL,
  };
}

/** A secondary a Continue on involves (its source or its target), and
 *  whether the person already confirmed the first-time sheet for it. */
export interface InvolvedSecondary {
  id: string;
  explained: boolean;
}

/** The secondaries a move from `from` to `to` involves (ids; `"main"`, null
 *  or absent: the primary, never listed), each once, with its
 *  `continueOnExplained` from `rows`, or listed in `alsoExplained` (confirmed
 *  since launch). An id the rows don't list reads as not explained. */
export function involvedSecondaries(
  rows: readonly ClaudeAccountRow[] | null | undefined,
  from: string | null | undefined,
  to: string | null | undefined,
  alsoExplained: readonly string[] = [],
): InvolvedSecondary[] {
  const out: InvolvedSecondary[] = [];
  for (const raw of [from, to]) {
    const id = accountIdOf(raw);
    if (id === null || out.some((s) => s.id === id)) continue;
    const row = rows?.find((r) => r.id === id);
    out.push({ id, explained: row?.continueOnExplained === true || alsoExplained.includes(id) });
  }
  return out;
}

/** 1.180.1 (owner, 2026-12-07): the first-time sheet shows once per
 *  secondary: while any secondary the move involves hasn't had it confirmed,
 *  whether or not its folders are linked yet; and always when `alone` (S56
 *  must be read each time it applies). The check's `firstTime` no longer
 *  decides: a first link for secondaries all explained is made without a
 *  sheet, as at a session's start. */
export function showsFirstTimeSheet(facts: {
  firstTime?: boolean;
  alone?: boolean;
  secondaries: readonly InvolvedSecondary[];
}): boolean {
  return facts.alone === true || facts.secondaries.some((s) => !s.explained);
}

/** S5's title. */
function continueThisTitle(to: string): string {
  return `Continue this conversation on ${to}?`;
}

/** S11. */
const TYPED_NOT_SENT = "What you typed in the box isn't sent.";

/** S9–S12: Claude is working, or text is typed in its box. S11 only with
 *  typed text. */
export function workingSheet(to: string, typed: boolean): SheetWords {
  return {
    title: `Claude is still working. Continue on ${to} now?`,
    body: `The answer it is writing stops, and a command it is running is interrupted. On ${to}, Claude knows it didn't finish.`,
    ...(typed ? { hint: TYPED_NOT_SENT } : {}),
    confirmLabel: continueOnLabel(to),
    cancelLabel: NOT_NOW,
    cautious: true,
  };
}

/** What the tile's live screen says of its box at the press
 *  (`tileScreen.ts::TileScreenNow`): never its text. */
export interface ScreenDraft {
  draft: boolean | null;
  boxDrawn?: boolean | null;
  /** A question, permission or numbered menu is drawn (`TileScreenNow.decision`). */
  decision?: boolean | null;
}

/** 1.180.0 (W2, owner 2026-12-03): whether the member typed text in the
 *  box, for S11. The store's flag is refreshed only once output settles
 *  (700 ms), so during an answer the live screen is read too. The screen
 *  counts only when it shows Claude's box drawn and a draft in it: a
 *  half-drawn box or an unread screen is "no draft known".
 *
 *  W2 walk (Windows): while Claude asks one of its own questions or shows a
 *  numbered menu (`asking`: the tile's `question` or `menuInView`; or the
 *  screen's `decision`), no draft is known. The menu's marked row
 *  (`❯ 1. Yes, try it`) reads as typed text both to the settled scan that
 *  sets the stored flag (`Terminal.tsx`, `markPromptBox`) and to the live
 *  read, so neither can be trusted then. */
export function draftKnown(
  stored: boolean | undefined,
  screen: ScreenDraft | null,
  asking = false,
): boolean {
  if (asking || screen?.decision === true) return false;
  if (stored === true) return true;
  return screen?.boxDrawn === true && screen.draft === true;
}

/** 1.180.0 (W2, owner 2026-12-03): Claude has finished and the sheet asks
 *  only because of typed text: S5's title, S11 as the whole body, S9–S12's
 *  buttons. */
export function draftSheet(to: string): SheetWords {
  return {
    title: continueThisTitle(to),
    body: TYPED_NOT_SENT,
    confirmLabel: continueOnLabel(to),
    cancelLabel: NOT_NOW,
    cautious: true,
  };
}

/** Which sheets a press asks, in order. `first`: [`showsFirstTimeSheet`].
 *  `asks`: closing the tile would ask (Claude working, text typed:
 *  `tileCloseAsks`); an ended tile never does. */
export function sheetsFor(facts: { first: boolean; live: boolean; asks: boolean }): ("first" | "working")[] {
  const out: ("first" | "working")[] = [];
  if (facts.first) out.push("first");
  if (facts.live && facts.asks) out.push("working");
  return out;
}

/** S13, in the tile while it works. */
export function closingWords(from: string): string {
  return `Closing the session on ${from}…`;
}
export function openingWords(to: string): string {
  return `Opening it on ${to}…`;
}

/** S14: the Builder has moved to the selected account. */
export function nowOnToast(name: string): { title: string; body: string } {
  return {
    title: `Now on ${name}`,
    body: `The same conversation, on your Claude account ${name}. Tell Claude to continue.`,
  };
}

/** The terminal launch was requested. Claude may still need setup. */
export function accountSelectedToast(name: string): { title: string; body: string } {
  return {
    title: `${name} selected`,
    body: `Opening the conversation on your Claude account ${name}. If Claude asks something in its terminal, answer it before continuing.`,
  };
}

/** S16: the words a close that failed shows when the backend sent none. */
export function notClosedWords(from: string): string {
  return `Plyloft couldn't close the session on ${from}, so nothing changed. It is still running here.`;
}

/** S17: the same for the links. */
export function notSharedWords(name: string): string {
  return `Plyloft couldn't share this project's conversations with ${name}. Nothing was moved.`;
}

/** S18: the tile's line when Claude on the target didn't open it. */
export function didNotOpenWords(to: string): string {
  return `Claude didn't open this conversation on ${to}. It is still kept, and you can go back.`;
}

/** S18's second button. */
export function tryAgainLabel(to: string): string {
  return `Try ${to} again`;
}

/** A session on the target that ends this soon after it started didn't
 *  open the conversation (`claude --resume` with nothing to open exits at
 *  once; as the card's `RESUME_QUICK_EXIT_MS`). */
export const QUICK_EXIT_MS = 10_000;

/** The words a refusal came with: the backend's own, else `fallback`. */
export function refusalWords(error: unknown, fallback: string): string {
  return typeof error === "string" && error.trim() !== "" ? error : fallback;
}
