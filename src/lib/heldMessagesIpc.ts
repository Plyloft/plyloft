import { invoke } from "@tauri-apps/api/core";

/** `held_messages.rs`: a message of Plyloft's no session has taken yet. */
export type HeldMessage = {
  id: string;
  workspaceId: string;
  /** The card's id, or the key of one of its two builds. */
  sessionKey: string;
  ptyId: string;
  text: string;
  origin: string;
  at: number;
  /** Why nobody took it: its session `ended`, or typing it `failed`. Absent
   *  or empty: it was waiting when Plyloft closed. */
  why?: "" | "ended" | "failed";
  /** Plyloft had started to type it: it may have arrived. */
  tried?: boolean;
  follow?: MessageFollow | null;
};

/** What else is true once the message is in, whoever sends it in the end. */
export type MessageFollow = {
  /** The person's own words, for the Reviewer (`laterRequests`). */
  requests?: { text: string; source: "notRight" | "changes" | "chat" }[];
  /** The line comments it carries. */
  comments?: string[];
  /** The changes are with the Builder: Ship waits for the next check. */
  changesSent?: boolean;
  /** The fix round it starts (`noteFixRoundSent`); empty: the person's own. */
  round?: "" | "checks" | "pr";
  /** The state of the pull request it answers (`prFixKey`). */
  pr?: string;
  /** The checks' run it is about. */
  run?: string;
};

export function heldMessagesLoad() {
  return invoke<HeldMessage[]>("held_messages_load");
}
/** Answers with the ids of the ones too long to keep. */
export function heldMessagesSave(messages: HeldMessage[]) {
  return invoke<string[] | null>("held_messages_save", { messages });
}
/** Of these projects, the ones whose cards hold something unsent. */
export function heldMessagesProjects(ids: string[]) {
  return invoke<string[] | null>("held_messages_projects", { ids });
}
