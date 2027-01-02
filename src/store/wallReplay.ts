/**
 * The Wall's replay while it plays (card 4.3): which moment is shown. Its
 * steps are the ones it began with (`lib/wallReplay.ts`), so what happens
 * meanwhile changes none of them. Nothing is saved.
 */
import { create } from "zustand";
import type { AwayEvent } from "../lib/whileAway";
import { replayMs, type ReplayNews, type ReplayStep } from "../lib/wallReplay";

/** `i`: the step shown, -1 before the first. */
export type Replaying = { workspaceId: string; since: number; steps: readonly ReplayStep[]; i: number };
/** The plain list, open: what it began with, as well. */
export type ReplayList = { workspaceId: string; since: number; back: number; events: readonly AwayEvent[] };
/** `seen`: by project, the absence that was seen to its end. */
export const useReplay = create<{ run: Replaying | null; list: ReplayList | null; seen: Readonly<Record<string, string>> }>(() => ({ run: null, list: null, seen: {} }));

let timer: ReturnType<typeof setInterval> | undefined;

export const absenceKey = ({ since, back }: { since: number; back: number }): string => `${since}:${back}`;
export const replaySeen = (workspaceId: string, absence: string): void =>
  useReplay.setState(({ seen }) => ({ seen: { ...seen, [workspaceId]: absence } }));

export function startReplay(workspaceId: string, absence: { since: number; back: number }, steps: readonly ReplayStep[]): void {
  stopReplay();
  if (!steps.length) return;
  useReplay.setState({ run: { workspaceId, since: absence.since, steps, i: -1 } });
  timer = setInterval(() => {
    const { run } = useReplay.getState();
    if (run && run.i + 1 < run.steps.length) return useReplay.setState({ run: { ...run, i: run.i + 1 } });
    replaySeen(workspaceId, absenceKey(absence));
    stopReplay();
  }, replayMs(steps.length));
}

/** At once, wherever it is: the tiles are as they are now. */
export function stopReplay(): void {
  clearInterval(timer);
  if (useReplay.getState().run) useReplay.setState({ run: null });
}

/** What a tile says at this moment. Undefined: nothing yet, or nothing happened
 *  to it, and it stays as it is now. */
export function replayedOf({ steps, i }: Replaying, key: string): (ReplayNews & { just: boolean }) | undefined {
  const step = steps[i];
  const its = step?.tiles[key];
  return its && { ...its, just: step.changed.includes(key) };
}

export function resetReplayForTest(): void {
  stopReplay();
  useReplay.setState({ list: null, seen: {} });
}
