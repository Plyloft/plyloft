import { invoke } from "@tauri-apps/api/core";

// 1.184.2: a first prompt of Plyloft's (a planning conversation's, a terminal
// agent's) that found no empty prompt box for a while (`typed_prompt.rs`).
export type TypedPromptWaiting = {
  text: string;
  /** It is in the CLI's box: only its Enter is missing. */
  typed: boolean;
};

export function typedPromptWaiting(ptyId: string) {
  return invoke<TypedPromptWaiting | null>("typed_prompt_waiting", { ptyId });
}

/** The person sends it themselves. False: it is no longer waiting. */
export function typedPromptTake(ptyId: string) {
  return invoke<boolean>("typed_prompt_take", { ptyId });
}
