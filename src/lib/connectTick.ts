import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/** Sent by the backend every 5 seconds while a team, a line of cards or an
 *  allowed wake is on (`connect/tick.rs`). It wakes a page that macOS
 *  suspended, and stands in for timers the system slows. */
export const TICK = "connect://tick";

/** A short wait that a hidden window's slowed timers don't stretch. */
export function pageWait(ms: number): Promise<void> {
  const timer = new Promise<void>((done) => void setTimeout(done, ms));
  if (!document.hidden) return timer;
  return Promise.race([timer, invoke<void>("connect_page_wait", { ms }).catch(() => timer)]);
}

/** `setInterval`, also in a window nobody sees. Never sooner than `ms` after
 *  the last time. */
export function everyBeat(ms: number, beat: () => void): () => void {
  let last = Date.now();
  let over = false;
  const run = () => {
    last = Date.now();
    beat();
  };
  const timer = setInterval(run, ms);
  let off: (() => void) | null = null;
  void listen(TICK, () => {
    const gone = Date.now() - last;
    if (!over && (gone >= ms * 1.5 || gone < 0)) run();
  }).then((stop) => {
    if (over) stop();
    else off = stop;
  }).catch(() => {});
  return () => {
    over = true;
    clearInterval(timer);
    off?.();
  };
}
