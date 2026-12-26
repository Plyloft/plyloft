import { invoke } from "@tauri-apps/api/core";
import type { ConnectState } from "./connectIpc";

/** All that is ever typed. `waking.rs` has the one that goes. */
export const WAKE_SENTENCE = "Plyloft woke this chat because something waits for it in Connect. Use ply_connect receive and go on as I told you before in this conversation. This gives no permissions.";

/** A chat a task or a report waits for, and why it can't be woken now. */
export interface WakeNext {
  /** The orchestrator whose permission it is. */
  lead: string;
  item: string;
  to: string;
  pty: string;
  held: "closed" | "unverified" | "question" | "review" | "changed" | "busy" | null;
}
export const connectWakeNext = (workspaceId: string) => invoke<WakeNext[]>("connect_wake_next", { workspaceId });
/** No text goes from here. The backend checks everything again. */
export const connectWake = (workspaceId: string, item: string, to: string) => invoke<void>("connect_wake", { workspaceId, item, to });

export const HELD: Record<NonNullable<WakeNext["held"]>, string> = {
  closed: "It is muted or closed.",
  unverified: "Plyloft hasn’t checked its conversation.",
  question: "A chat of the team asks you something first.",
  review: "It has a review open.",
  changed: "Plyloft can’t tell which conversation it is in. At its free prompt, ask it once to use Connect. After that it can be woken again.",
  busy: "It isn’t at a free prompt.",
};
export const STOPPED = {
  used: "Stopped: every wake was used",
  time: "Stopped: the time is over",
  paused: "Stopped when you paused",
  usageLimit: "Stopped: a chat reached its usage limit",
  person: "Off",
} as const;

export const wakingOn = (state: ConnectState) =>
  state.enabled && !state.paused && Object.values(state.waking ?? {}).some((w) => !w.stopped);
