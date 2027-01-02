// A key pressed on Codex's own permission question, or on the one about its
// folder as it starts, answers it, and sends
// nothing. Connect counts every Enter in a Codex chat as something sent, which
// may be `/new`, and then can't say which conversation the chat is in: so the
// window says when the key was an answer (`pty_answers.rs` judges the rest).
// The question is recognised whole; in doubt nothing is said, and the key
// counts as before.
import { settledTail } from "./attention.ts";
import { promptBoxState } from "./promptBoxState.ts";
import { drawnSoFar } from "./ptyDrawn.ts";
import { boxProof } from "./tileScreen.ts";

/** What the screen showed as the key was pressed. */
export interface KeySeen {
  /** How much of what the terminal printed is on it: the backend knows
   *  whether the rest changes the screen. */
  drawn: number;
  /** The permission's marked choice; 0: Codex's own box, and no question. */
  marked: number;
  /** It is the question about the folder. */
  starts?: true;
}

const ASKS = /^(?:Would you like to (?:run the following command|make the following edits|grant these permissions)\?|Do you want to approve network access to "[^"]+"\?) /;
const STARTS = /^\s*(?:Would you like to|Do you want to approve)\b/;
/** The first choices those questions have. Another question's under words quoted
 *  from one of them is none. */
const ENDS = / 1\. (?:Yes, proceed|Yes, just this once|Yes, grant these permissions for this turn)(?: \([a-z]\))? 2\. .* Press enter to confirm or esc to cancel$/;
const MARKED = /^\s*›\s*([1-9])\.\s/;
const TRUST_STARTS = /^\s*Trust this folder\?/;
/** With its first choice marked. The other one leaves, or opens a list of
 *  conversations: what comes after that isn't known. */
const TRUSTS = /^Trust this folder\? Codex can read, edit, and run files .* › 1\. Trust and continue 2\. (?:Quit|Back to Agent Command Center) enter continue · esc (?:back|quit)$/;
/** Enter, a choice by its number, Codex's own letters for yes, Up and Down. */
const KEYS = /^(?:\r|[1-9yp]|\x1b[[O][AB])$/;

/** The screen from the last row that begins like this. */
function lastAsked(screen: readonly string[], starts: RegExp): string[] {
  const rows = settledTail(screen, screen.length);
  const from = rows.map((row) => starts.test(row)).lastIndexOf(true);
  return from < 0 ? [] : rows.slice(from);
}
const oneLine = (rows: readonly string[]) => rows.join(" ").replace(/\s+/g, " ").trim();

/** Codex asks about its folder, and Enter would trust it. */
export const trustMarked = (screen: readonly string[]) => TRUSTS.test(oneLine(lastAsked(screen, TRUST_STARTS)));

/** The marked choice of the permission Codex asks for, when that question is
 *  what the screen ends on. */
export function permissionMarked(screen: readonly string[]): number | null {
  const asked = lastAsked(screen, STARTS);
  const flat = oneLine(asked);
  if (!ASKS.test(flat) || !ENDS.test(flat.replace("› ", ""))) return null;
  const marks = asked.flatMap((row) => MARKED.exec(row)?.[1] ?? []);
  return marks.length === 1 ? Number(marks[0]) : null;
}

/** Codex's box is what the screen shows: an Enter sends what is in it. */
const atBox = (rows: readonly string[]) => boxProof("codex", rows).drawn && promptBoxState("codex", rows) !== "asking";

/** A button of the mouse pressed, as Codex asks to be told of it. */
const CLICK = /^\x1b\[<(?:[0-9]|1\d|2\d);\d+;\d+M$/;

/** For a key about to be written to a Codex terminal. */
export function keySeen(pty: string, key: string, rows: () => readonly string[]): KeySeen | undefined {
  const click = CLICK.test(key);
  if (!click && !KEYS.test(key)) return undefined;
  const drawn = drawnSoFar(pty);
  if (drawn === undefined) return undefined;
  const screen = rows();
  if ((click || key === "\r") && trustMarked(screen)) return { drawn, marked: 1, starts: true };
  if (click) return undefined;
  const marked = permissionMarked(screen) ?? (key === "\r" && atBox(screen) ? 0 : null);
  return marked === null ? undefined : { drawn, marked };
}
