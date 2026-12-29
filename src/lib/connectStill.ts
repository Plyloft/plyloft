import { useMemo, useRef } from "react";
import type { ConnectState } from "./connectIpc";
import { isListening, openTasksOf } from "./connectTeam";
import { tasksIn } from "./connectRunView";
import { leadOfRun, runOn } from "./teamRun";
import type { WakeHeld } from "../components/connect/Waking";

/** Longer than Plyloft takes to wake a chat a second time. */
export const STILL_MS = 6 * 60_000;
export const STILL = "It has something open and nothing has moved for some minutes";
type Seen = { id: string; chat?: string; attention?: string | null };
/** The chat that plans, at its prompt with no task given: it asked in plain
 *  words, or stopped. Nobody else has anything to do. */
export const NO_PLAN_MS = 60_000;
export const NO_PLAN = "It ended its turn and gave no task. It may wait for your answer";
/** Only something it started still runs there: a server left on, or tests. */
export const STILL_ON = "It has something open, and only something in the background still runs";
type Since = Map<string, { what: string; at: number }>;
const PLAN = "plan";
const waitOf = (s: { what: string }) => s.what === PLAN ? NO_PLAN_MS : STILL_MS;

/** Since when each chat of a team that is on has the same thing open without
 *  being seen at work. A question it asks has its own row. */
export function stillSince(before: Since, state: ConnectState, nodes: readonly Seen[], now: number): Since {
  const next: Since = new Map();
  if (!runOn(state)) return next;
  const rests = (chat?: string) => chat === "yourTurn" || chat === "background";
  const idle = !state.run!.ready && !tasksIn(state.run!, state);
  for (const { chat: id, part, state: at } of state.run!.slots) {
    if (!id) continue;
    const node = nodes.find((n) => n.id === id);
    const notes = state.items.filter((i) => i.kind === "note" && i.status === "sent" && i.to[0] === id && !i.received.includes(id));
    const open = [...openTasksOf(state, id), ...notes];
    const plans = part === "lead" && at === "on" && idle && !open.length && rests(node?.chat);
    if (!node || (!open.length && !plans) || node.attention || node.chat === "working" || isListening(state, id)) continue;
    // An orchestrator may go on by itself from what it left running.
    const what = plans ? (node.chat === "background" ? `${PLAN} later` : PLAN) : open.map((i) => `${i.id} ${i.status}`).join();
    const was = before.get(id);
    next.set(id, was?.what === what && was.at <= now ? was : { what, at: now });
  }
  return next;
}

/** A team never stands still in silence: what `held` doesn't name yet. */
export function useStill(held: WakeHeld[], state: ConnectState, nodes: readonly Seen[]): WakeHeld[] {
  const since = useRef<Since>(new Map());
  const now = Date.now();
  since.current = stillSince(since.current, state, nodes, now);
  const still = [...since.current].filter(([, s]) => now - s.at >= waitOf(s)).map(([id, s]) => `${s.what.startsWith(PLAN) ? "plan" : nodes.find((n) => n.id === id)?.chat === "background" ? "on" : "still"} ${id}`).join();
  return useMemo(() => {
    const lead = leadOfRun(state);
    if (!still || !lead) return held;
    const words: Record<string, string> = { plan: NO_PLAN, on: STILL_ON, still: STILL };
    const by = new Map(still.split(",").map((x) => [x.slice(x.indexOf(" ") + 1), words[x.slice(0, x.indexOf(" "))]]));
    const ids = [...by.keys()];
    const named = (h: WakeHeld) => h.why === "draft" || h.why === "unsent" || h.why === "changed" || h.why === "unverified";
    return [...held.filter((h) => named(h) || !ids.includes(h.to)),
      ...ids.filter((id) => !held.some((h) => h.to === id && named(h))).map((to) => ({ lead, to, words: by.get(to)!, why: "still" as const }))];
  }, [held, still, state]);
}
