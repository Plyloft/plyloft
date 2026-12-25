/**
 * The CLI's input row as xterm draws it, cell by cell: what tells the member's
 * own typing from the CLI's placeholder (`attention::inputRowHasDraft`).
 */
import type { IBufferLine, Terminal as XTerm } from "@xterm/xterm";
import { faintFg, settledTail } from "./attention";
import { RULE_ROW, TOP_RULE_ROW } from "./promptBoxState";
import type { RowCell } from "./renameGate";

/** QoL 1.168: the cells of the CLI's input row — the last visible row that
 *  starts with its chevron — as `inputRowHasDraft` reads them; null when the
 *  buffer cannot say (no such row, no cell API). */
export function inputRowCells(term: XTerm, vendor: "claude" | "codex"): RowCell[] | null {
  const buf = term.buffer.active;
  const chevron = vendor === "claude" ? /^[\s│|]*[>❯]/ : /^[\s│|]*›/;
  for (let i = buf.baseY + term.rows - 1; i >= buf.baseY; i--) {
    const line = buf.getLine(i);
    if (!line || !chevron.test(line.translateToString(true))) continue;
    return cellsOf(line);
  }
  return null;
}

function cellsOf(line: IBufferLine): RowCell[] | null {
  if (typeof line.getCell !== "function") return null;
  const cells: RowCell[] = [];
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x);
    if (!cell) continue;
    // 1.181.0 (S1-2): the cursor block, which may sit on the member's text.
    const inverse = !!cell.isInverse();
    cells.push({
      ch: cell.getChars(),
      inverse,
      plain:
        !cell.isDim() &&
        !inverse &&
        !faintFg(
          cell.isFgDefault()
            ? { kind: "default" }
            : cell.isFgRGB()
              ? { kind: "rgb", rgb: cell.getFgColor() }
              : { kind: "palette", index: cell.getFgColor() },
        ),
    });
  }
  return cells;
}

/** 1.184.2: whether all the row holds after its chevron is the CLI's own faint
 *  suggestion. Its first letter may be under the CLI's inverted cursor; one
 *  letter alone there is the person's (`chat_screen.rs`, the same). */
function onlySuggestion(cells: readonly RowCell[]): boolean {
  const at = cells.findIndex((c) => /[❯>›]/.test(c.ch));
  const shown = cells.slice(at + 1).filter((c) => !/^[\s│|\u2800-\u28ff]*$/.test(c.ch));
  const rest = shown[0]?.inverse ? shown.slice(1) : shown;
  return rest.length > 0 && rest.every((c) => !c.plain && !c.inverse);
}

/** 1.184.2: the visible screen as `scanTail` reads it, with a suggestion of the
 *  CLI's own taken off its input row, as the backend's rows never hold one. */
export function shownBox(term: XTerm, vendor: "claude" | "codex"): string {
  const buf = term.buffer.active;
  const rows = Array.from({ length: term.rows }, (_, i) => buf.getLine(buf.baseY + i)?.translateToString(true) ?? "");
  for (let i = rows.length - 1; i >= 0; i--) {
    const box =
      vendor === "codex"
        ? rows[i].startsWith("›")
        : /^[\s│|]*[>❯](?:\s|$)/.test(rows[i]) && RULE_ROW.test(rows[i + 1] ?? "") && TOP_RULE_ROW.test(rows[i - 1] ?? "");
    if (!box) continue;
    const line = buf.getLine(buf.baseY + i);
    const cells = line ? cellsOf(line) : null;
    if (cells && onlySuggestion(cells)) rows[i] = vendor === "codex" ? "›" : "❯";
    break;
  }
  return settledTail(rows, rows.length).join("\n");
}
