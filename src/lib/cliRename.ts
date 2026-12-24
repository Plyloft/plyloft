import { ptyWrite, terminalTileNamePassed } from "../ipc";
import { typableName } from "./renameGate";

/**
 * Terminals block P2, walk of blocks A+B: the member's name typed into the
 * CLI as `/rename <name>`. The Enter is its own write a moment later —
 * Codex 0.163's composer takes text and `\r` in one write as a paste and
 * leaves it unsent; the intake's priming does the same for Claude
 * (`intake.rs` PRIMING_SUBMIT_DELAY_MS). The record learns the name was
 * passed only once it was submitted (`passedName`).
 */
export const SUBMIT_DELAY_MS = 400;

export async function passNameToCli(
  ptyId: string,
  name: string,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  current: () => boolean = () => true,
  generation?: number,
): Promise<"deferred" | void> {
  const clean = typableName(name);
  if (!clean) return;
  const enc = new TextEncoder();
  let typed = false;
  try {
    await ptyWrite(ptyId, enc.encode(`/rename ${clean}`), true);
    typed = true;
    await wait(SUBMIT_DELAY_MS);
    if (!current()) return;
    await ptyWrite(ptyId, enc.encode("\r"), true);
    if (current()) await terminalTileNamePassed(ptyId, clean, generation);
  } catch (error) {
    // Only retry a refusal before any text was written. If a review
    // started during the delay, leave the draft alone and never replay Enter.
    if (!typed && error === "connect-rename-deferred") return "deferred";
  }
}
