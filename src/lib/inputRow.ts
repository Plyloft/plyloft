/**
 * The CLI's input row as xterm draws it, cell by cell: what tells the member's
 * own typing from the CLI's placeholder (`attention::inputRowHasDraft`).
 */
import type { Terminal as XTerm } from "@xterm/xterm";
import { faintFg } from "./attention";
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
  return null;
}
