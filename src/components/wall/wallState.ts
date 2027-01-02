import { durationWords } from "../../lib/terminalConversations.ts";

/** The four states the Wall draws, one shape each. */
export type WallState =
  /** A filled dot: it is the person's turn. */
  | "needs-you"
  /** An open ring that turns. */
  | "working"
  /** A tick: checked and fine. */
  | "ready"
  /** A closed ring: nothing is moving. Paused, shipped, or done but not checked. */
  | "quiet";

/** How long it has been going on ("4 min"), or how long ago it ended
 *  ("4 min ago"). Only the caller knows which. */
export type WallTime = { forMs: number } | { agoMs: number };

/** What a piece is told about a state, and the one sentence that goes with it. */
export type WallStateInput = {
  time?: WallTime;
  /** One more line under `say`, in a tile only: what failed. */
  more?: string;
} & (
  | { state: "needs-you" | "working" | "ready"; stateWords?: string; say?: string }
  | {
      state: "quiet";
      /** "Paused", "Not checked yet". Always the caller's, as `quiet` covers
       *  several situations; and always **shown**, after `say`: the ring alone
       *  doesn't tell done from done and checked. */
      stateWords: string;
      /** What it did, without its state: "Codex says it's done." */
      say?: string;
      /** `say` holds the state too, or there is nothing to check: it is shown
       *  alone, and the state's words are for screen readers. */
      alone?: boolean;
    }
);

const WORDS = { "needs-you": "Needs you", working: "Working", ready: "Ready" } as const;

export function wallStateWords(input: WallStateInput): string {
  return input.stateWords ?? WORDS[input.state as keyof typeof WORDS];
}

/** "Working · 4 min", "Paused · 1 h ago"; the words alone under a minute,
 *  when a time says nothing yet. */
export function wallStateLine(input: WallStateInput): string {
  const words = wallStateWords(input);
  const { time } = input;
  if (!time) return words;
  const ago = "agoMs" in time;
  const ms = ago ? time.agoMs : time.forMs;
  if (!(ms >= 60_000)) return words;
  // In the past, whole hours are enough.
  const shown = ago ? `${durationWords(ms).replace(/ h .*/, " h")} ago` : durationWords(ms);
  // A line too narrow for both breaks before the time, never inside it.
  return `${words} · ${shown.replace(/ /g, "\u00a0")}`;
}

/** Longer than this, a sentence can lose its end in a tile's four lines. */
const SURELY_WHOLE = 100;

/** The one sentence shown, in a tile or a row; null when there is none and
 *  the state line takes its place. */
export function wallSentence(input: WallStateInput): string | null {
  const say = input.say?.trim();
  if (!say) return null;
  if (input.state !== "quiet" || input.alone) return say;
  const state = `${input.stateWords}.`;
  const done = /[.!?…]$/.test(say) ? say : `${say}.`;
  // The state is never the part that is cut.
  return done.length + state.length < SURELY_WHOLE ? `${done} ${state}` : `${state} ${done}`;
}
