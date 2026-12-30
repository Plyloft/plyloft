// How much of what a terminal printed its xterm has drawn, by the backend's
// own count (`pty://data`'s offset). Plyloft types into a chat only on a
// screen that is up to date: a menu that arrived and isn't drawn yet, as in a
// hidden window with its slowed timers, would take the Enter. The backend
// compares the number once more as it writes (`pty_io.rs`, `push_at`).
// Pure module state, no Tauri: node-testable.

/** The backend's words when the terminal printed more meanwhile. */
export const PTY_MOVED = "The screen changed meanwhile, so nothing was written.";
/** And when something typed there may not be drawn yet (`pty_io.rs`). */
export const PTY_BUSY = "The session hasn't read what was typed before this, so nothing was written.";
/** Nothing was written, and why. */
export class HeldBack extends Error {}

/** `stuck`: it didn't catch up in the whole time once, and hasn't since.
 *  `lost`: xterm refused some output, so the screen is an old one. */
type Stream = { end: number; behind: number; stuck: boolean; lost: boolean; flush: () => void; wake: Set<() => void> };
const streams = new Map<string, Stream>();

export interface DrawnStream {
  /** Output came in; `offset`: where it starts in the terminal's own. */
  arrived(length: number, offset?: number): void;
  /** xterm has parsed this much more. `whole`: with it the program cleared the
   *  screen and drew it again (`clearsScreen`). */
  drew(length: number, whole?: boolean): void;
  /** xterm refused this much: it is never drawn. */
  refused(length: number): void;
  end(): void;
}

/** `flush` hands xterm what waits for the next frame. */
export function followDrawn(pty: string, flush: () => void): DrawnStream {
  const s: Stream = { end: 0, behind: 0, stuck: false, lost: false, flush, wake: new Set() };
  streams.set(pty, s);
  const tell = () => [...s.wake].forEach((f) => f());
  const less = (length: number) => {
    s.behind -= length;
    if (s.behind > 0) return;
    s.stuck = false;
    tell();
  };
  return {
    arrived(length, offset) {
      s.end = (offset ?? s.end) + length;
      s.behind += length;
    },
    drew(length, whole) {
      if (whole) s.lost = false;
      less(length);
    },
    refused(length) {
      s.lost = true;
      less(length);
    },
    end() {
      if (streams.get(pty) === s) streams.delete(pty);
      tell();
    },
  };
}

/** The bytes on the screen, when they are all there are; else undefined. */
export function drawnNow(pty: string): number | undefined {
  const s = streams.get(pty);
  return s && s.behind === 0 && !s.lost ? s.end : undefined;
}

/** How far the screen shows what was printed, also with more on its way;
 *  undefined when some of it is never drawn. */
export function drawnSoFar(pty: string): number | undefined {
  const s = streams.get(pty);
  return s && !s.lost ? s.end - s.behind : undefined;
}

/** The screen lacks output that will never be drawn: it says nothing of now,
 *  until its program draws it all again. */
export const screenLost = (pty: string | null | undefined): boolean => !!pty && streams.get(pty)?.lost === true;

/** The program clears the whole screen (or the terminal) in this output.
 *  Split between two pieces it isn't seen, and the screen stays lost. */
export function clearsScreen(data: Uint8Array): boolean {
  for (let i = data.indexOf(27); i >= 0; i = data.indexOf(27, i + 1)) {
    if (data[i + 1] === 99 || (data[i + 1] === 91 && data[i + 2] === 50 && data[i + 3] === 74)) return true;
  }
  return false;
}

/** Hands xterm all that came. False: some of it isn't on the screen yet, and
 *  what the screen shows is from before. */
export function drawNow(pty: string): boolean {
  const s = streams.get(pty);
  if (!s) return true;
  if (s.behind > 0) s.flush();
  return s.behind === 0 && !s.lost;
}

type Sleep = (ms: number) => Promise<void>;
const plainSleep: Sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Longer than one of the backend's ticks, which wake a suspended page. */
const DRAW_MS = 6000;
const STUCK_MS = 400;
/** Everything received is drawn now. False: not within the time. A terminal
 *  nobody follows has nothing to wait for; the backend refuses its writes. */
export async function drawnAll(pty: string, sleep: Sleep = plainSleep): Promise<boolean> {
  // One that already took all that time doesn't hold up the others each time.
  const until = Date.now() + (streams.get(pty)?.stuck ? STUCK_MS : DRAW_MS);
  for (;;) {
    const s = streams.get(pty);
    if (!s) return true;
    if (s.lost && s.behind === 0) return false;
    if (s.behind === 0) return true;
    if (Date.now() >= until) {
      s.stuck = true;
      return false;
    }
    s.flush();
    if (s.behind === 0) return !s.lost;
    let heard = () => {};
    const drew = new Promise<void>((done) => s.wake.add((heard = done)));
    await Promise.race([drew, sleep(500)]);
    s.wake.delete(heard);
  }
}

const TRIES = 6;
const AGAIN_MS = 60;
/** Writes once the screen is up to date and `refuse` finds nothing on it.
 *  With more printed on the way, it looks again. */
export async function writeWhenDrawn(pty: string, refuse: () => string | null, write: (drawn: number | undefined) => Promise<void>, sleep: Sleep = plainSleep): Promise<void> {
  for (let i = 1; ; i++) {
    if (!(await drawnAll(pty, sleep))) throw new HeldBack(PTY_MOVED);
    // From here to the call nothing else runs.
    const why = refuse();
    if (why) throw new HeldBack(why);
    try {
      return await write(drawnNow(pty));
    } catch (e) {
      if (e !== PTY_MOVED || i >= TRIES) throw e;
    }
    await sleep(AGAIN_MS);
  }
}
