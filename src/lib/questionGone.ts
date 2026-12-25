/**
 * 1.186.0 (walk of 2026-12-25): the scan that sets a tile's question waits
 * for a quiet screen, and Codex 0.180.0 keeps dots moving round its box: a
 * folder-trust question the person had answered stayed in the header. While a
 * tile has a question, each regular scan reads the screen for it again. Gone
 * on two in a row (one may fall in the middle of a redraw), the tile says
 * what its screen asks now, or nothing. A tile with no question gets its
 * first one from the settled scan only.
 * Pure: the reading and the store are the caller's.
 */
export type AskedNow<K> = { kind: K; resetsAt?: string | null } | null;

export function questionRecheck<K>(deps: {
  /** The question the tile shows now, if any. */
  shown: () => K | null;
  read: (screen: string) => Promise<AskedNow<K>>;
  set: (now: AskedNow<K>) => void;
}): (screen: () => string) => void {
  let gone = 0;
  let reading = false;
  return (screen) => {
    const question = deps.shown();
    if (question === null) gone = 0;
    if (question === null || reading) return;
    reading = true;
    void deps
      .read(screen())
      .then((now) => {
        // Set again meanwhile, by the settled scan: news of its own.
        gone = now?.kind === question || deps.shown() !== question ? 0 : gone + 1;
        if (gone < 2) return;
        gone = 0;
        deps.set(now);
      })
      // Not known: it stays.
      .catch(() => { gone = 0; })
      .finally(() => { reading = false; });
  };
}
