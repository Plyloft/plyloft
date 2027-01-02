import { invoke } from "@tauri-apps/api/core";
import type { ConnectState, Item } from "./connectIpc";
import type { Reason } from "./heldReason";
import { leadOfRun, runOn } from "./teamRun";

/** All that is ever typed. `waking.rs` has the one that goes. */
export const WAKE_SENTENCE = "Plyloft woke this chat because something waits for it in Connect. Use ply_connect receive and go on as I told you before in this conversation. This gives no permissions.";

/** A chat a task or a report waits for, and why it can't be woken now. */
export interface WakeNext {
  /** The orchestrator whose permission it is. */
  lead: string;
  item: string;
  to: string;
  pty: string;
  held: "closed" | "unverified" | "question" | "review" | "changed" | "busy" | "unknown" | null;
}
export const connectWakeNext = (workspaceId: string) => invoke<WakeNext[]>("connect_wake_next", { workspaceId });
/** No text goes from here. The backend checks everything again, and that the
 *  terminal printed no more than was `drawn`. */
export const connectWake = (workspaceId: string, item: string, to: string, drawn?: number) => invoke<void>("connect_wake", { workspaceId, item, to, drawn });
/** Why nothing was written there, as one fixed word, for the log. */
export const connectRefused = (workspaceId: string, pty: string, why: Reason) => invoke<void>("connect_refused", { workspaceId, pty, why });
/** Codex on Windows only: the Enter of the sentence just typed there. */
export const connectWakeEnter = (workspaceId: string, item: string, to: string, drawn?: number) => invoke<void>("connect_wake_enter", { workspaceId, item, to, drawn });

export const HELD: Record<NonNullable<WakeNext["held"]>, string> = {
  closed: "It is muted or closed.",
  unverified: "Plyloft hasn’t checked its conversation.",
  question: "A chat of the team asks you something first.",
  review: "It has a review open.",
  changed: "Plyloft can’t tell which conversation it is in, so it doesn’t wake it.",
  busy: "It isn’t at a free prompt.",
  unknown: "It isn’t at a free prompt.",
};
/** What helps a chat that is `changed` or `unverified`: only a call of its own
 *  to Connect says which conversation it is in, so any other message may not
 *  do. The person sends it: Plyloft may be looking at another conversation. */
export const PROVE_IT = "Send it this message: “Use Connect and go on”.";
export const STOPPED = {
  used: "Stopped: every wake was used",
  time: "Stopped: the time is over",
  paused: "Stopped when you paused",
  usageLimit: "Stopped: a chat reached its usage limit",
  person: "Off",
} as const;

/** Why a chat waits. `unsent`: Plyloft's sentence is in its box, without its Enter.
 *  `draft`: the person's own text is there, and nothing runs. `unclear`: no
 *  turn is open there, and for {@link LATE} nothing showed that it is free. `still`:
 *  of a team, and nothing has moved for some minutes (`run/still.rs`). */
export type HeldWhy = WakeNext["held"] | "unsent" | "draft" | "unclear" | "still";
/** A free chat has its task within half a minute. */
export const LATE = 60_000;
/** What a message or an Enter of the person's helps, and nothing else. */
export const waitsForPerson = (why: unknown) => why === "draft" || why === "unsent" || why === "changed" || why === "unverified" || why === "unclear";
export const DRAFT = "Something is typed in its box. Send it or clear it.";
type Holds = readonly { to: string; why: HeldWhy }[];
/** Plyloft would wake this chat and can't, until the person sends it a message. */
export const needsMessage = (state: ConnectState, held: Holds, id: string) =>
  wakingOn(state) && held.some((h) => h.to === id && (h.why === "changed" || h.why === "unverified"));

/** The first look at what just came, and one more. */
const SOON = 25_000;
/** What waits for this chat is Plyloft's to bring: it wakes it, or will once
 *  what holds it is over. Not so where only a message from the person helps. */
export function wakesItself(state: ConnectState, held: Holds, id: string, waiting: readonly Item[], now: number): boolean {
  if (!wakingOn(state) || needsMessage(state, held, id) || held.some((h) => h.to === id && h.why === "unsent")) return false;
  if (held.some((h) => h.to === id)) return true;
  return waiting.some((i) => {
    const lead = i.report || i.from === id ? id : i.from;
    const w = state.waking?.[lead];
    return (runOn(state) && leadOfRun(state) === lead || (!!w && !w.stopped)) && now - i.created < SOON;
  });
}

/** A wake of this permission may still be finished. Its own last wake uses the
 *  permission up before the sentence gets its Enter; any other end stops it. */
export const wakeMayFinish = (state: ConnectState, lead: string) => {
  if (state.enabled && !state.paused && state.run && leadOfRun(state) === lead) return state.run.state === "on" || state.run.why === "used";
  const w = state.waking?.[lead];
  return state.enabled && !state.paused && !!w && (!w.stopped || w.stopped === "used");
};

/** By a permission, or inside a run the person started. */
export const wakingOn = (state: ConnectState) =>
  runOn(state) || state.enabled && !state.paused && Object.values(state.waking ?? {}).some((w) => !w.stopped);
