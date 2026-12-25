// A terminal whose program stopped reading keeps what is typed into it, up to
// 1 MiB; past that a write is refused whole (`pty_io.rs`). The person hears
// it: the text they typed or pasted is not on its way.
import { pushToast } from "../store/toastStore";

/** Rust's words (`pty_io.rs`). */
const PTY_INPUT_FULL = "pty input full";
/** A burst of refusals is one message. */
const AGAIN_MS = 10_000;
const told = new Map<string, number>();

/** Whether `error` is that refusal, now said. For a write's `catch`. */
export function tellInputFull(ptyId: string, error: unknown): boolean {
  if (error !== PTY_INPUT_FULL) return false;
  const now = Date.now();
  if (now - (told.get(ptyId) ?? -Infinity) >= AGAIN_MS) {
    told.set(ptyId, now);
    pushToast({
      kind: "error",
      title: "What you typed didn't reach this terminal",
      body: "The program running there isn't reading its input, so this wasn't kept. What you typed before still waits for it. If it doesn't start reading again, close the terminal.",
    });
  }
  return true;
}
