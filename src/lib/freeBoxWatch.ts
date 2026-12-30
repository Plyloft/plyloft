// The settled scan (`Terminal.tsx`) reads a chat's box once its terminal has
// been silent. One under which something always changes (a clock in the
// person's own status line, Codex's moving dots) is never silent, and nothing
// ever said that its box is free. This says it, by the screen instead of the
// silence: only a box positively seen free in all that was drawn for as long as
// the silence would have lasted. It never says that one isn't.
// Pure, no Tauri: node-testable.
import type { TileScreenNow } from "./tileScreen.ts";

export const FREE_BOX_MS = 700;
/** Nothing heard for longer than this, neither output nor a look: the page may
 *  have been held, with output still on its way to it. More than a second, the
 *  pace of a hidden window's timers and of a clock. */
export const HELD_MS = 1500;

type Facts = Pick<TileScreenNow, "promptIdle" | "draft" | "working" | "decision" | "readyBox" | "boxIdle" | "boxMode">;

/** The CLI's own idle box, nothing in it, nothing asked, nothing running. */
export const provenFree = (s: Facts): boolean =>
  s.promptIdle === true && s.draft === false && s.decision === false && s.working !== true &&
  (s.readyBox === true || s.boxIdle === true || s.boxMode === true);

export interface FreeBoxWatch {
  /** Output came in, drawn or not. */
  heard(now: number): void;
  /** A look at the screen; whether the box has been free long enough. */
  look(free: boolean, now: number): boolean;
  /** Whether it counts: then every drawing is told ({@link drawn}), since one
   *  of work can be drawn over before the next look. */
  counting(): boolean;
  drawn(free: boolean): void;
}

export function freeBoxWatch(settle = FREE_BOX_MS): FreeBoxWatch {
  let since: number | null = null;
  let last = 0;
  const heard = (now: number) => {
    // Time that nobody watched counts for nothing.
    if (now - last > HELD_MS || now < last) since = null;
    last = now;
  };
  return {
    heard,
    look: (free, now) => {
      heard(now);
      if (!free) since = null;
      else if (since === null) since = now;
      return since !== null && now - since >= settle;
    },
    counting: () => since !== null,
    drawn: (free) => {
      if (!free) since = null;
    },
  };
}
