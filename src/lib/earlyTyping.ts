// What the person types into a tile before its terminal is there: opening one
// is prepared beside the window, so the tile shows first. Pure: node runs it
// (`src/lib/earlyTyping.test.ts`).
//
// - A shell gets it as it was typed, Enter included, once it has started: what
//   any terminal does with typing ahead.
// - Claude and Codex can open on a question (trust this folder, sign in, a
//   permission) nobody has seen yet, where a letter or a digit is an answer as
//   much as Enter is. So theirs is kept as text only, never an Enter, and goes
//   in once the screen proves their own empty prompt. If a question shows
//   first it is dropped, and the person's keys go straight to the program.
// - Anything else (a card's Try it, whose command may ask something) gets
//   none of it.

export type EarlyKind = "shell" | "agent" | "none";

/** What an agent's screen shows: nothing yet, its own empty prompt, a
 *  question or a menu, or something else. */
export type EarlyScreen = "blank" | "prompt" | "question" | "other";

/** More than this and nothing is kept: half a text is worse than none. */
export const EARLY_MAX_CHARS = 4096;
/** How long an agent's text waits for its prompt once the terminal is there. */
export const EARLY_WAIT_MS = 20_000;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f-\x9f]/;

export interface EarlyTyping {
  /** The person's keys (never xterm's own replies) while the terminal is
   *  being prepared. */
  before(data: string): void;
  /** The terminal is there. What to send now: a shell's text, else "". */
  started(now: number): string;
  /** Text still waits for an agent's prompt. */
  waiting(): boolean;
  /** The agent's screen was drawn: the text to send now, once, else "". */
  drawn(screen: EarlyScreen, now: number): string;
  /** A key while text waits: what to send now ("" when it was kept, or
   *  belongs to no screen yet). */
  key(data: string, screen: EarlyScreen, now: number): string;
  /** Closed, or the start failed: nothing is sent any more. */
  drop(): void;
}

export function earlyTyping(kind: EarlyKind): EarlyTyping {
  let held = "";
  /** Nothing more is kept: an Enter ended the text, or it was too long. */
  let ended = kind === "none";
  let startedAt: number | null = null;

  const add = (data: string) => {
    if (ended) return;
    if (held.length + data.length > EARLY_MAX_CHARS) {
      held = "";
      ended = true;
    } else held += data;
  };
  const addText = (data: string) => {
    if (ended) return;
    if (data === "\x7f") held = Array.from(held).slice(0, -1).join("");
    else if (data === "\x03" || data === "\x15") held = "";
    else if (CONTROL.test(data)) ended = true;
    else add(data);
  };
  const take = () => {
    const text = held;
    held = "";
    ended = true;
    return text;
  };
  const late = (now: number) => startedAt === null || now - startedAt > EARLY_WAIT_MS;
  const waiting = () => kind === "agent" && startedAt !== null && held !== "";

  return {
    before(data) {
      if (kind === "agent") addText(data);
      else add(data);
    },
    started(now) {
      startedAt = now;
      return kind === "shell" ? take() : "";
    },
    waiting,
    drawn(screen, now) {
      if (!waiting()) return "";
      if (screen === "question" || late(now)) {
        take();
        return "";
      }
      return screen === "prompt" ? take() : "";
    },
    key(data, screen, now) {
      if (!waiting()) return data;
      if (screen === "prompt" && !late(now)) return take() + data;
      if (screen === "question" || late(now)) {
        take();
        return data;
      }
      // Still the same text being typed, on a screen that isn't there yet.
      if (screen === "blank" && data !== "\x03" && data !== "\x1b" && data !== "\x04") {
        addText(data);
        return "";
      }
      if (screen === "other" && !CONTROL.test(data) && Array.from(data).length === 1 && !/\d/.test(data)) {
        addText(data);
        return "";
      }
      // A key for what the person sees: theirs goes, the text doesn't follow.
      take();
      return data;
    },
    drop() {
      take();
    },
  };
}
