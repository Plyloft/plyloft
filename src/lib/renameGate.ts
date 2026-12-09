/**
 * 1.181.0 (review S1-2): whether Plyloft may type a name into a CLI's input
 * row now (`/rename <name>`, `cliRename.ts`). Only two cases are recognised:
 * the row holds nothing, or it holds only the CLI's own grey text (Claude's
 * suggestion after a turn, its `Try "…"` placeholder). Anything else could
 * be the member's, and nothing is typed:
 * - the cells can't be read (the text alone said the row isn't empty);
 * - any character drawn plain (typed text);
 * - any visible character under the inverse cursor block (it may be the
 *   member's: a character they moved the cursor onto);
 * - any bracket, whatever its colour: a paste or image placeholder
 *   (`[Pasted text #1 +40 lines]`, `[Image #1]`) or another attachment.
 */
import type { InputCell } from "./attention";

/** A cell as `inputRow::inputRowCells` reads it. */
export type RowCell = InputCell & { inverse?: boolean };

const CHEVRONS = new Set(["❯", ">", "›"]);

function visible(c: RowCell): boolean {
  return c.ch.trim() !== "" && c.ch !== "│" && c.ch !== "|";
}

export function renameMayType(emptyNow: boolean, cells: readonly RowCell[] | null): boolean {
  if (emptyNow) return true;
  if (!cells) return false;
  const at = cells.findIndex((c) => CHEVRONS.has(c.ch));
  if (at < 0) return false;
  const rest = cells.slice(at + 1);
  if (rest.some((c) => c.ch.includes("[") || c.ch.includes("]"))) return false;
  if (rest.some((c) => c.inverse === true && visible(c))) return false;
  if (rest.some((c) => c.plain && visible(c))) return false;
  // Positively the CLI's grey text: something visible, none of it plain.
  return rest.some((c) => visible(c) && !c.plain);
}

/** 1.181.0 (review S2-1): a name as it may be typed — escape sequences
 *  (CSI, OSC, and ESC with one character) gone, every other control
 *  character (C0, DEL, C1) a space, spaces folded. An automatic name is a
 *  conversation's first words, which can hold anything a paste brought;
 *  typed as keys, an Esc or a Ctrl-C would act in the CLI. Empty: nothing
 *  to type. */
export function typableName(name: string): string {
  return name
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, " ")
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g, " ")
    .replace(/\u001b[\s\S]?/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
