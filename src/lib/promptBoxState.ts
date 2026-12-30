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
  CODEX_PASTED_BLOCK,
  codexComposerHoldsPaste,
  codexComposerHoldsPastedText,
  codexMenuAboveComposer,
  codexOverlayOpen,
  decisionMatcherFor,
  settledTail,
  withoutCodexRules,
} from "./attention.ts";
import { boxProof, claudeFooterBusy, claudePickerOpen, claudeQuietBox, codexPickerOpen, codexTextUnder } from "./tileScreen.ts";

export type PromptBoxState = "free" | "asking" | "unknown";

/** A question's own key hint, on the last rows of the screen. Never the
 *  running turn's "esc to interrupt". */
const ASK_FOOTER =
  /\b(?:press )?enter (?:to (?:confirm|select|continue|save|submit|view)|continue|select)\b|\besc (?:to (?:cancel|exit|go back)|back|cancel)\b|press enter\b/i;
/** Codex's box is drawn with its one-dot animation around and in it (0.180.0),
 *  or with 0.154's moving glyphs. */
const CODEX_GLYPHS = /[⠁⠂⠄⡀⠈⠐⠠⢀·.•*+˙]/g;
/** The moving ones that are no character of a text: 0.180.0's. */
const CODEX_DOTS = /[⠁⠂⠄⡀⠈⠐⠠⢀]/g;
const CODEX_EMPTY = /^›\s*(?:Ask Codex to do anything)?\s*$/;
const CODEX_STATUS = /^\s*[^\s\w›]\s.*\besc to interrupt\b/i;
/** A draft that starts with `!` or `/`: text after it would run in the shell. */
const ESCAPED = /^[\s│|]*[>❯›]\s*[!/]/;
/** Claude's placeholder in an empty box. */
const CLAUDE_EMPTY = /^[\s│|]*[>❯]\s*(?:Try ".*)?[\s│|]*$/;

const NUMBERED = /^[\s│|]*[❯›>]*\s*\d+\.\s/;

const STATUS_MAX = 12;
const CLAUDE_IDLE_HINT = /\(shift\+tab to cycle\)|\? for shortcuts/i;
export const RULE_ROW = /^\s*╰?[─━]{8,}╯?\s*$/;
export const TOP_RULE_ROW = /^\s*╭?[─━]{8,}(?:.*[─━])?╮?\s*$/;
const CHOICE_ROW = /^[\s│|]*(?:[❯›>]|\d+\.\s)/;
/** Without the rows of the person's own status line (Claude's `statusLine`)
 *  that could be anything: a prompt sign, a number, a rule, or more rows than
 *  a footer has. Only where the box is drawn whole and Claude's idle hint is
 *  the last row, and nothing between them asks or shows a turn: a question
 *  takes the hint's place. `typed_box.rs::without_status_rows`, the same. */
function withoutStatusRows(rows: readonly string[]): readonly string[] {
  const last = rows.length - 1;
  if (last < 3 || !CLAUDE_IDLE_HINT.test(rows[last])) return rows;
  for (let at = last - 1; at >= Math.max(2, last - 1 - STATUS_MAX); at--) {
    if (!RULE_ROW.test(rows[at]) || !/^[\s│|]*[>❯](?:\s|$)/.test(rows[at - 1]) || !TOP_RULE_ROW.test(rows[at - 2])) continue;
    const status = rows.slice(at + 1, last);
    const words = rows.slice(at + 1).join(" ").replace(/\s+/g, " ");
    const choices = status.filter((r) => CHOICE_ROW.test(r)).length;
    const odd = choices > 0 || status.length >= 4 || status.some((r) => RULE_ROW.test(r));
    const question = status.some((r) => /\?(?:\s|$)|:\s*$/.test(r));
    // A sign among other rows may be a menu's: only alone is it a status line's.
    if (!odd || (choices > 0 && status.length > 1) || question || ASK_FOOTER.test(words) || /\benter to\b|[↑↓]/i.test(words) || claudeFooterBusy(rows.slice(at + 1))) return rows;
    return [...rows.slice(0, at + 1), rows[last]];
  }
  return rows;
}

/** Codex's own end of a turn, the last thing above its box. */
function codexTurnEndedAbove(rows: readonly string[], at: number): boolean {
  const last = rows.slice(0, at).filter((r) => r.replace(CODEX_GLYPHS, "").trim() !== "").pop();
  return last !== undefined && /^[\s─]*Worked for /.test(last);
}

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
  const drawn = settledTail(vendor === "codex" ? withoutGlyphs(screen) : screen, screen.length);
  const rows = vendor === "claude" ? withoutStatusRows(drawn) : withoutCodexRules(drawn);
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
  if (footer.length === 0 || ESCAPED.test(rows[at])) return "unknown";
  // A numbered row under it is a menu's: `typed_box.rs::codex_box`, the same.
  if (rows.slice(at).some((r) => NUMBERED.test(r)) || codexMenuAboveComposer(rows, at, true)) return "unknown";
  // The splash Codex draws right before its trust question has the hints
  // alone, no model row over them: they prove the box only under a turn that
  // ended.
  if (/\? for shortcuts/i.test(footer[0]) && !codexTurnEndedAbove(rows, at)) return "unknown";
  return /\? for shortcuts/i.test(footer[footer.length - 1]) || (CODEX_EMPTY.test(rows[at]) && codexTextUnder(rows, at) === "") ? "free" : "unknown";
}

/** Whether a free box (`promptBoxState`) has text in it. The backend's rows
 *  hold no suggestion of the CLI's own (`ScreenGrids::box_rows`). */
export function boxHoldsText(vendor: string, screen: readonly string[]): boolean {
  const drawn = settledTail(vendor === "codex" ? withoutGlyphs(screen) : screen, screen.length);
  const rows = vendor === "claude" ? withoutStatusRows(drawn) : withoutCodexRules(drawn);
  if (vendor === "claude") {
    const box = claudeQuietBox(rows);
    return box !== null && !CLAUDE_EMPTY.test(box.input);
  }
  let at = rows.length - 1;
  while (at >= 0 && !rows[at].startsWith("›")) at--;
  return at >= 0 && (!CODEX_EMPTY.test(rows[at]) || codexTextUnder(rows, at) !== "");
}

/** Codex on Windows takes the Enter apart from the paste: whether the screen,
 *  read right now, is still Codex's box and shows that text in it (its first
 *  words, its end, or the `[Pasted …]` block), so the Enter sends the text and
 *  answers nothing. */
export function mayEnterAfterPaste(screen: readonly string[], text: string): boolean {
  const rows = settledTail(screen, screen.length);
  if (promptBoxState("codex", rows) === "asking") return false;
  if (codexComposerHoldsPaste(rows.join("\n"), text) || codexBoxLines(rows).some((line) => CODEX_BLOCK.test(line))) return true;
  const compact = (words: string) => words.replace(CODEX_GLYPHS, "").replace(/[\s│|]+/g, "");
  let at = rows.length - 1;
  while (at >= 0 && !rows[at].startsWith("›")) at--;
  const start = compact(text).slice(0, 24);
  return at >= 0 && start !== "" && compact(rows.slice(at).join(" ")).startsWith(`›${start}`);
}

/** Codex's `[Pasted Content N chars]`, N as it counts it: characters. */
const CODEX_BLOCK = /\[Pasted Content ([\d,]+) char(?:s|acters)\]/;

/** What Codex's box may hold, in one line, a blank for each row's end: a narrow
 *  terminal wraps the block over two rows, and a moving dot may be drawn in it.
 *  An empty row may be the box's end or a line of the text: one line for each
 *  place it can end. Under it stands no more than Codex's footer. */
function codexBoxLines(rows: readonly string[]): string[] {
  let at = rows.length - 1;
  while (at >= 0 && !rows[at].startsWith("›")) at--;
  if (at < 0) return [];
  const bare = rows.map((r, i) => (i === at ? r.slice(1).replace(SCROLLED, "") : r).replace(CODEX_DOTS, " ").trim());
  const rule = (i: number) => bare[i] !== "" && bare[i].replace(/[\s─]+/g, "") === "";
  const lines: string[] = [];
  for (let end = at + 1; end <= rows.length; end++) {
    const last = end === rows.length || rule(end);
    if (!last && bare[end] !== "") continue;
    const below = bare.slice(end).filter((r, i, all) => r !== "" && !rule(end + i) && (i === 0 || all[i - 1] === "" || rule(end + i - 1)));
    if (bare[end - 1] !== "" && below.length <= 1) lines.push(bare.slice(at, end).join(" "));
    if (last) break;
  }
  return lines;
}
/** The box's first row, when rows of its text are above it. */
const SCROLLED = /\s↑\s*$/;

/** Whether a box line with `[Pasted Content N chars]` in it is `text` and no
 *  more. A slow console can split a paste: the blocks and the words around
 *  them, one after the other, have to make up the whole of it. Of a scrolled
 *  box all that is seen has to be its end, and enough words say from where.
 *  `firstPart`: no more than its first part need be there. */
function blocksMakeUp(row: string, text: string, scrolled: boolean, firstPart = false): boolean {
  const message = [...text];
  // Codex's moving dots are drawn among the words, and look like some.
  const drawnOut = (char: string) => char.replace(CODEX_GLYPHS, "").replace(/[\s│|]/g, "") === "";
  const parts = row.split(CODEX_BLOCK);
  const from = (start: number): boolean => {
    let at = start;
    for (let i = 0; i < parts.length; i++) {
      if (i % 2 === 1) {
        at += Number(parts[i].replace(/,/g, ""));
        continue;
      }
      for (const char of parts[i]) {
        if (drawnOut(char)) {
          // A blank or a dot of ours, drawn: one of the characters before a block.
          if (at < message.length && drawnOut(message[at])) at++;
          continue;
        }
        while (at < message.length && drawnOut(message[at])) at++;
        if (message[at++] !== char) return false;
      }
    }
    if (firstPart) return at <= message.length;
    // Ending on a block, its count decides; on words, a dot can't be told.
    if ([...parts[parts.length - 1]].every(drawnOut)) return at === message.length;
    return at <= message.length && message.slice(at).every(drawnOut);
  };
  if (!scrolled) return from(0);
  return [...parts[0]].filter((c) => !drawnOut(c)).length >= 24 && message.some((c, i) => c === parts[0][0] && from(i));
}

/** The same, and all of that text is there, not only its first words: Codex
 *  has read the whole paste (its `[Pasted …]` block comes once the burst is
 *  over), and nothing more than it: an Enter read as part of the paste is one
 *  character more. A long text drawn as text is scrolled to its end. */
export function boxShowsWholePaste(screen: readonly string[], text: string): boolean {
  if (!mayEnterAfterPaste(screen, text)) return false;
  const rows = settledTail(screen, screen.length);
  let at = rows.length - 1;
  while (at >= 0 && !rows[at].startsWith("›")) at--;
  if (at < 0) return false;
  const boxes = codexBoxLines(rows).filter((line) => CODEX_BLOCK.test(line));
  if (boxes.length > 0) return boxes.some((line) => blocksMakeUp(line, text, SCROLLED.test(rows[at])));
  if (CODEX_PASTED_BLOCK.test(rows[at])) return false;
  if (codexComposerHoldsPastedText(rows.join("\n"), text)) return true;
  const compact = (words: string) => words.replace(CODEX_GLYPHS, "").replace(/[\s│|]+/g, "");
  // From its first word to its last, and the box ends there.
  const ours = `›${compact(text)}`;
  let drawn = "";
  for (let i = at; i < rows.length; i++) {
    drawn += compact(rows[i]);
    if (drawn === ours) return (rows[i + 1] ?? "").replace(CODEX_GLYPHS, "").replace(/[\s─]+/g, "") === "";
    if (!ours.startsWith(drawn)) return false;
  }
  return false;
}

/** Whether the box shows the first part of that text, or all of it, and nothing
 *  else: Codex on a busy computer is still reading it, also while it draws
 *  nothing. It says nothing of an Enter. */
export function boxShowsPartOfPaste(screen: readonly string[], text: string): boolean {
  const rows = settledTail(screen, screen.length);
  if (promptBoxState("codex", rows) === "asking") return false;
  let at = rows.length - 1;
  while (at >= 0 && !rows[at].startsWith("›")) at--;
  if (at < 0) return false;
  const scrolled = SCROLLED.test(rows[at]);
  const compact = (words: string) => words.replace(CODEX_GLYPHS, "").replace(/[\s│|]+/g, "");
  const ours = compact(text);
  return codexBoxLines(rows).some((line) => {
    if (CODEX_BLOCK.test(line)) return blocksMakeUp(line, text, scrolled, true);
    const drawn = compact(line);
    return scrolled ? drawn.length >= 24 && ours.includes(drawn) : drawn.length >= 8 && ours.startsWith(drawn);
  });
}

/** Whether a command Plyloft typed is still in the CLI's input row, on a
 *  screen that asks nothing. Its suggestions may be listed under the box. */
export function rowHoldsCommand(tail: string, command: string): boolean {
  const rows = settledTail(tail.split("\n"), 40);
  if (endsOnKeyHint(rows)) return false;
  // At the box's start: behind other text it is no command.
  return rows.some((r) => /^[\s│|]*[>❯›]\s/.test(r) && r.replace(/^[\s│|]*[>❯›]\s+/, "").startsWith(command));
}
