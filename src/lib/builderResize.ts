/**
 * Windows port: the Builder terminal's resizes, and a tile's. ConPTY repaints the whole
 * screen on every resize, even to the size it already has, and that repaint
 * is output (it restarts the self-check's silence in the backend's stamp),
 * so a box that moved without changing the grid sends nothing. On the Mac a
 * same-size resize was a no-op anyway.
 *
 * A size is remembered only once the PTY took it: a resize that failed is
 * sent again the next time, not skipped as if it had landed. Of two resizes
 * in flight, the later request is the one remembered, and the one a new
 * request is compared with: back to the first size while the second is on
 * its way is sent, or the PTY would stay at the second.
 * Pure — no Tauri import — so it is unit-tested under node.
 */
export interface GridSize {
  cols: number;
  rows: number;
}

export interface GridSender {
  /** Send this grid unless the PTY already has it. Resolves true when it
   *  was sent and taken, false when skipped; rejects when the send failed. */
  (cols: number, rows: number): Promise<boolean>;
  /** The grid the PTY last took, or null before any. */
  sent(): GridSize | null;
}

/** `has`: the grid the PTY already has (a tile's was given at its spawn). */
export function gridSender(send: (cols: number, rows: number) => Promise<unknown>, has: GridSize | null = null): GridSender {
  let sent = has;
  // The last one asked for, on its way or taken; null once it failed.
  let asked = has;
  let requests = 0;
  const sender = ((cols: number, rows: number) => {
    if (asked && asked.cols === cols && asked.rows === rows) return Promise.resolve(false);
    const mine = ++requests;
    asked = { cols, rows };
    return send(cols, rows).then(
      () => {
        if (mine === requests) sent = { cols, rows };
        return true;
      },
      (error: unknown) => {
        if (mine === requests) asked = null;
        throw error;
      },
    );
  }) as GridSender;
  sender.sent = () => sent;
  return sender;
}
