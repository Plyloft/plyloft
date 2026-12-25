// A terminal whose program stopped reading keeps what is typed into it, up to
// 1 MiB; past that a write is refused whole, and so is what is typed on right
// after it (`pty_io.rs`). The person hears it: the text isn't on its way.
import { dismissToast, pushToast } from "../store/toastStore";
import { isTerminalReport } from "./builderInject";
import { onPtyClosing } from "./ptyGone";

/** Rust's words (`pty_io.rs`), and the person's. */
const REFUSED = new Map([
  ["pty input full", "The program running there isn't reading its input, so this wasn't kept. What you typed before still waits for it. If it doesn't start reading again, close the terminal."],
  ["pty input continues a refused one", "It was the rest of something this terminal couldn't take, so it wasn't kept. Look at what the terminal shows, then type all of it again."],
]);
/** A burst of refusals is one message. */
const AGAIN_MS = 10_000;
const told = new Map<string, number>();
const shown = new Map<string, string[]>();

// A terminal that closes: nothing is left to do about its notices.
onPtyClosing((ptyId) => {
  shown.get(ptyId)?.forEach((toast) => dismissToast(toast));
  shown.delete(ptyId);
});

/** Whether `error` is such a refusal of `data`, now said — but for the
 *  terminal's own answers, which nobody typed. For a write's `catch`. */
export function tellInputFull(ptyId: string, error: unknown, data: string | Uint8Array): boolean {
  const body = REFUSED.get(error as string);
  if (!body) return false;
  if (isTerminalReport(typeof data === "string" ? data : new TextDecoder().decode(data))) return true;
  const now = Date.now();
  const key = `${ptyId} ${error}`;
  if (now - (told.get(key) ?? -Infinity) >= AGAIN_MS) {
    told.set(key, now);
    const toast = pushToast({ kind: "error", title: "What you typed didn't reach this terminal", body });
    shown.set(ptyId, [...(shown.get(ptyId) ?? []), toast]);
  }
  return true;
}
