import { terminalTileNamePassed } from "../ipc";
import { useTiles } from "../store/tileStore";
import { HeldBack, PTY_MOVED } from "./ptyDrawn";
import { ptyWriteRename } from "./ptyOwnWrite";
import { typableName } from "./renameGate";
import { endsOnKeyHint, rowHoldsCommand } from "./promptBoxState";
import { tileScreenNow, type TileScreenNow } from "./tileScreen";

/**
 * Terminals block P2, walk of blocks A+B: the member's name typed into the
 * CLI as `/rename <name>`. The Enter is its own write a moment later —
 * Codex 0.163's composer takes text and `\r` in one write as a paste and
 * leaves it unsent; the intake's priming does the same for Claude
 * (`intake.rs` PRIMING_SUBMIT_DELAY_MS). The record learns the name was
 * passed only once it was submitted (`passedName`).
 */
export const SUBMIT_DELAY_MS = 400;
/** 1.184.2: a loaded computer draws the command late: looked for this often. */
const SUBMIT_LOOKS = 12;

/** 1.184.2: the tile's screen now; null when it can't be read, or asks. */
function screenAsksNothing(ptyId: string): TileScreenNow | null {
  const tile = useTiles.getState().getTileByPtyId(ptyId);
  const live = tile ? tileScreenNow(tile.id) : null;
  return live && !live.decision && !live.overlay && !endsOnKeyHint(live.tail.split("\n")) ? live : null;
}

export async function passNameToCli(
  ptyId: string,
  name: string,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  current: () => boolean = () => true,
  generation?: number,
): Promise<"deferred" | "unsent" | void> {
  const clean = typableName(name);
  if (!clean) return;
  // Only into the CLI's own box: a menu or a question would take the keys.
  const free = () => {
    const before = screenAsksNothing(ptyId);
    return !before || before.boxDrawn === false ? "deferred" : null;
  };
  if (free()) return "deferred";
  const enc = new TextEncoder();
  let typed = false;
  try {
    await ptyWriteRename(ptyId, enc.encode(`/rename ${clean}`), free);
    typed = true;
    // Its Enter goes once the command is seen in the box, its suggestions
    // under it. A question drawn since: it stays there, unsent, and the name
    // is still to be passed.
    const held = () => {
      const after = screenAsksNothing(ptyId);
      return current() && after && rowHoldsCommand(after.blockTail, "/rename") ? null : "unsent";
    };
    for (let look = 1; ; look++) {
      await wait(SUBMIT_DELAY_MS);
      if (!current()) return "unsent";
      if (!held()) break;
      if (look >= SUBMIT_LOOKS) return "unsent";
    }
    await ptyWriteRename(ptyId, enc.encode("\r"), held);
    if (current()) await terminalTileNamePassed(ptyId, clean, generation);
  } catch (error) {
    // Only retry a refusal before any text was written. If a review
    // started during the delay, leave the draft alone and never replay Enter.
    if (error === "connect-rename-deferred" || error === PTY_MOVED || error instanceof HeldBack) return typed ? "unsent" : "deferred";
  }
}
