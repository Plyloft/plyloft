import { useMemo } from "react";
import type { ConnectState, RunStill } from "./connectIpc";
import { leadOfRun, runOn } from "./teamRun";
import type { WakeHeld } from "../components/connect/Waking";

/** What the backend found standing still, in words (`run/still.rs` says
 *  where, whatever the reason). */
export const STILL = "It has something open and nothing has moved for some minutes";
/** The chat that plans, at its prompt with no task given: it asked in plain
 *  words, or stopped. Nobody else has anything to do. */
export const NO_PLAN = "It ended its turn and gave no task. It may wait for your answer";
/** Only something it started still runs there: a server left on, or tests. */
export const STILL_ON = "It has something open, and only something in the background still runs";
export const STILL_WORDS: Record<RunStill["what"], string> = {
  open: STILL,
  background: STILL_ON,
  plan: NO_PLAN,
  start: "It hasn’t started, and nothing has moved for some minutes",
  check: "Its finished work still waits to be checked, and nothing has moved for some minutes",
  line: "Its checks still wait for their turn, or for free memory",
  copy: "Its copy of the project is still being prepared",
  rest: "Nothing has moved in this team for some minutes",
};

/** A team never stands still in silence: what `held` doesn't name yet. A place
 *  with no chat has its row in `runNeeds`. */
export function useStill(held: WakeHeld[], state: ConnectState): WakeHeld[] {
  return useMemo(() => {
    const lead = leadOfRun(state);
    const run = runOn(state) ? state.run : null;
    const still = (run?.still ?? []).flatMap((s) => {
      const to = run!.slots.find((x) => x.slot === s.slot && x.state === "on")?.chat;
      return to ? [{ to, words: STILL_WORDS[s.what] }] : [];
    });
    if (!still.length || !lead) return held;
    const named = (h: WakeHeld) => h.why === "draft" || h.why === "unsent" || h.why === "changed" || h.why === "unverified";
    return [...held.filter((h) => named(h) || !still.some((s) => s.to === h.to)),
      ...still.filter((s) => !held.some((h) => h.to === s.to && named(h))).map(({ to, words }) => ({ lead, to, words, why: "still" as const }))];
  }, [held, state]);
}
