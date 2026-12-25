// 1.184.2: whether a screen, read right now, is the CLI's own prompt box,
// free for a message of Plyloft's. Plyloft answers no screen of an AI: a
// message goes in with its Enter, so it is typed only on positive proof of
// the box. The proof is Compare's (`tileScreen.boxProof`); what it adds is
// what a Builder's session needs and Compare doesn't: words like "esc to
// interrupt" quoted in an answer above the box don't hold a message.
//
// - `free`: the box is drawn at the bottom, one row, with the CLI's idle
//   footer (or, under a footer this doesn't know, with nothing typed in it),
//   nothing asked and no turn running.
// - `asking`: a menu, a question or a search has the keys.
// - `unknown`: anything else, a turn at work included. Never typed into.
//
// Pure: rows in, a word out. Nothing is kept or logged.
import {
  choiceMenuInView,
  claudeTurnRunning,
  codexComposerHoldsPaste,
  codexOverlayOpen,
  decisionMatcherFor,
  settledTail,
} from "./attention.ts";
import { boxProof, claudePickerOpen, claudeQuietBox, codexPickerOpen } from "./tileScreen.ts";

export type PromptBoxState = "free" | "asking" | "unknown";

/** A question's own key hint, on the last rows of the screen. Never the
 *  running turn's "esc to interrupt". */
const ASK_FOOTER =
  /\b(?:press )?enter (?:to (?:confirm|select|continue|save|submit)|continue|select)\b|\besc (?:to (?:cancel|exit|go back)|back|cancel)\b|press enter\b/i;
/** Codex's box is drawn with its one-dot animation around and in it (0.180.0),
 *  or with 0.154's moving glyphs. */
const CODEX_GLYPHS = /[⠁⠂⠄⡀⠈⠐⠠⢀·.•*+˙]/g;
const CODEX_EMPTY = /^›\s*(?:Ask Codex to do anything)?\s*$/;
const CODEX_STATUS = /^\s*[^\s\w›]\s.*\besc to interrupt\b/i;
/** A draft that starts with `!` or `/`: text after it would run in the shell. */
const ESCAPED = /^[\s│|]*[>❯›]\s*[!/]/;
/** Claude's placeholder in an empty box. */
const CLAUDE_EMPTY = /^[\s│|]*[>❯]\s*(?:Try ".*)?[\s│|]*$/;

/** The screen ends on a question's key hint, with no input box around it. */
export function endsOnKeyHint(rows: readonly string[]): boolean {
  const last = rows.slice(-3).join(" ").replace(/\s+/g, " ");
  return ASK_FOOTER.test(last);
}

function asks(vendor: "claude" | "codex", rows: readonly string[], tail: string): boolean {
  if (decisionMatcherFor(vendor)(tail) || choiceMenuInView(vendor, tail)) return true;
  if (vendor === "codex") return codexPickerOpen(rows) || codexOverlayOpen(tail);
  return claudePickerOpen(rows);
}

/** Codex's composer row with its moving glyphs taken off a row that holds
 *  nothing else, so 0.154's animated box reads as the empty box it is. */
function withoutGlyphs(rows: readonly string[]): string[] {
  return rows.map((r) => (r.startsWith("›") && r.slice(1).replace(CODEX_GLYPHS, "").trim() === "" ? "›" : r));
}

export function promptBoxState(vendor: string, screen: readonly string[]): PromptBoxState {
  if (vendor !== "claude" && vendor !== "codex") return "unknown";
  const rows = settledTail(vendor === "codex" ? withoutGlyphs(screen) : screen, screen.length);
  if (rows.length === 0) return "unknown";
  const tail = settledTail(rows, 20).join("\n");
  if (asks(vendor, rows, tail)) return "asking";
  if (vendor === "claude") {
    const box = claudeQuietBox(rows);
    if (!box) return endsOnKeyHint(rows) ? "asking" : "unknown";
    if (box.asks || ASK_FOOTER.test(box.footer)) return "asking";
    if (!box.quiet || ESCAPED.test(box.input) || claudeTurnRunning(tail)) return "unknown";
    return box.known || CLAUDE_EMPTY.test(box.input) ? "free" : "unknown";
  }
  const box = boxProof("codex", rows);
  if (!box.drawn) return endsOnKeyHint(rows) ? "asking" : "unknown";
  let at = rows.length - 1;
  while (!rows[at].startsWith("›")) at--;
  if (rows.slice(Math.max(0, at - 12), at).some((r) => CODEX_STATUS.test(r))) return "unknown";
  const footer = rows.slice(at + 1).filter((r) => r.replace(CODEX_GLYPHS, "").trim() !== "");
  // The splash Codex draws right before its trust question has the hints
  // alone, no model row over them.
  if (footer.length === 0 || ESCAPED.test(rows[at]) || /\? for shortcuts/i.test(footer[0])) return "unknown";
  return /\? for shortcuts/i.test(footer[footer.length - 1]) || CODEX_EMPTY.test(rows[at]) ? "free" : "unknown";
}

/** Codex on Windows takes the Enter apart from the paste: whether the screen,
 *  read right now, is still Codex's box with that text in it, so the Enter
 *  sends the text and answers nothing. */
export function mayEnterAfterPaste(screen: readonly string[], text: string): boolean {
  const rows = settledTail(screen, screen.length);
  if (promptBoxState("codex", rows) === "asking") return false;
  return codexComposerHoldsPaste(rows.join("\n"), text) || boxProof("codex", rows).drawn;
}

/** Whether a command Plyloft typed is still in the CLI's input row, on a
 *  screen that asks nothing. Its suggestions may be listed under the box. */
export function rowHoldsCommand(tail: string, command: string): boolean {
  const rows = settledTail(tail.split("\n"), 40);
  if (endsOnKeyHint(rows)) return false;
  return rows.some((r) => /^[\s│|]*[>❯›]\s/.test(r) && r.includes(command));
}
