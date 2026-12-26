// What the person types into a tile before its terminal is there: opening one
// is prepared beside the window, so the tile shows first. Pure: node runs it
// (`src/lib/earlyTyping.test.ts`).
//
// A shell gets it as it was typed, Enter included, once it has started: what
// any terminal does with typing ahead. Claude, Codex and a card's Try it get
// none of it: they can open on a question nobody has seen yet, where a letter
// or a digit is an answer as much as Enter is. Keeping the text until their
// empty prompt shows was tried and left: whatever is typed meanwhile must
// wait too, to stay in order, and a program that shows something Plyloft
// doesn't recognise would then not hear the person's keys.

/** More than this and nothing is kept: half a command is worse than none. */
export const EARLY_MAX_CHARS = 4096;

export interface EarlyTyping {
  /** The person's keys (never xterm's own replies) while the terminal is
   *  being prepared. */
  add(data: string): void;
  /** The terminal is there: what to send, once. */
  take(): string;
  /** Closed, or the start failed: nothing is sent any more. */
  drop(): void;
}

export function earlyTyping(shell: boolean): EarlyTyping {
  let held = "";
  let ended = !shell;
  return {
    add(data) {
      if (ended) return;
      held += data;
      if (held.length > EARLY_MAX_CHARS) this.drop();
    },
    take() {
      const text = held;
      this.drop();
      return text;
    },
    drop() {
      held = "";
      ended = true;
    },
  };
}
