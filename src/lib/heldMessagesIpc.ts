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
};

export function heldMessagesLoad() {
  return invoke<HeldMessage[]>("held_messages_load");
}
export function heldMessagesSave(messages: HeldMessage[]) {
  return invoke<void>("held_messages_save", { messages });
}
