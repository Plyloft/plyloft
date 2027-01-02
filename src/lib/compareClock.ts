// The two times Compare reads of a Claude or Codex tile before it writes into
// it: when its screen last changed by work (not by its own resize redraw),
// and when output last changed what it draws. Both need the screen read after
// every drawn batch, so they are kept only while Compare is on in the tile's
// workspace or the chat is open on the Wall (always on Windows, where the tile's own stamp reads the screen
// anyway).
//
// While they aren't kept, and at the start, what isn't known is told the
// careful way: any output may have been work (the quiet starts at the last
// byte), and no output is known to be drawn (keys just typed still wait for
// their echo). Compare then refuses where it could have written, never the
// other way round. Pure: node runs its test.
import { screenChangeTracker } from "./screenChange.ts";
import { workStamp } from "./tileScreen.ts";

export interface CompareClock {
  /** Keep the times, or stop. Starting reads the screen once: what is on it
   *  already is no change. `lastOutputAt`: the tile's last byte (0: none). */
  keep(on: boolean, lastOutputAt: number): void;
  keeping(): boolean;
  /** A batch xterm has drawn; nothing while the times aren't kept. */
  drew(batch: { at: number; screen: string; scrolled: boolean; rebaselineUntil: number; sizeChangedAt: number }): void;
  /** `TileScreenNow.lastWorkOutputAt`. */
  workAt(lastOutputAt: number): number | null;
  /** `TileScreenNow.lastDrawnAt`. */
  drawnAt(): number | null;
}

export function compareClock(readScreen: () => string): CompareClock {
  let watch: ReturnType<typeof screenChangeTracker> | null = null;
  let work = 0;
  let drawn = 0;
  const known = (at: number) => (at > 0 ? at : null);
  return {
    keep(on, lastOutputAt) {
      if (on === (watch !== null)) return;
      if (!on) {
        watch = null;
        return;
      }
      watch = screenChangeTracker();
      work = lastOutputAt;
      drawn = 0;
      // Nothing printed yet: the first batch is a change, whatever it draws.
      if (lastOutputAt > 0) watch.changed(readScreen());
    },
    keeping: () => watch !== null,
    drew({ at, screen, scrolled, rebaselineUntil, sizeChangedAt }) {
      if (!watch) return;
      const changed = watch.changed(screen, scrolled);
      work = workStamp(work, at, changed, rebaselineUntil, sizeChangedAt);
      // Drawn and changed, redraws included (Compare's echo check).
      if (changed) drawn = at;
    },
    workAt: (lastOutputAt) => known(watch ? work : lastOutputAt),
    drawnAt: () => (watch ? known(drawn) : null),
  };
}
