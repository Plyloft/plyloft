// The settled scan (`Terminal.tsx`) reads a chat's box once its terminal has
// been silent. One under which something always changes (a clock in the
// person's own status line, Codex's moving dots) is never silent, and nothing
// ever said that its box is free. This says it, by the screen instead of the
// silence: only a box positively seen free at every reading for as long as the
// silence would have lasted. It never says that one isn't.
// Pure, no Tauri: node-testable.
import type { TileScreenNow } from "./tileScreen.ts";

export const FREE_BOX_MS = 700;

type Facts = Pick<TileScreenNow, "promptIdle" | "draft" | "working" | "decision" | "readyBox" | "boxIdle" | "boxMode">;

/** The CLI's own idle box, nothing in it, nothing asked, nothing running. */
export const provenFree = (s: Facts): boolean =>
  s.promptIdle === true && s.draft === false && s.decision === false && s.working !== true &&
  (s.readyBox === true || s.boxIdle === true || s.boxMode === true);

/** Told each reading of the screen; whether the box has been free long enough. */
export function freeBoxWatch(settle = FREE_BOX_MS): (free: boolean, now: number) => boolean {
  let since: number | null = null;
  return (free, now) => {
    if (!free) since = null;
    else if (since === null || now < since) since = now;
    return since !== null && now - since >= settle;
  };
}
