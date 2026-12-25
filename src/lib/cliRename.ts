import { ptyWrite, terminalTileNamePassed } from "../ipc";
import { useTiles } from "../store/tileStore";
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
): Promise<"deferred" | void> {
  const clean = typableName(name);
  if (!clean) return;
  // Only into the CLI's own box: a menu or a question would take the keys.
  const before = screenAsksNothing(ptyId);
  if (!before || before.boxDrawn === false) return "deferred";
  const enc = new TextEncoder();
  let typed = false;
  try {
    await ptyWrite(ptyId, enc.encode(`/rename ${clean}`), true);
    typed = true;
    await wait(SUBMIT_DELAY_MS);
    // A question drawn since: the command stays in the box, unsent.
    const after = screenAsksNothing(ptyId);
    if (!current() || !after || !rowHoldsCommand(after.tail, "/rename")) return;
    await ptyWrite(ptyId, enc.encode("\r"), true);
    if (current()) await terminalTileNamePassed(ptyId, clean, generation);
  } catch (error) {
    // Only retry a refusal before any text was written. If a review
    // started during the delay, leave the draft alone and never replay Enter.
    if (!typed && error === "connect-rename-deferred") return "deferred";
  }
}
