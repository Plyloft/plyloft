import { invoke } from "@tauri-apps/api/core";
import type { AwayCard } from "./whileAway";

/** `while_away.rs`: the cards of these projects reviewed or merged since. */
export function whileAwayCards(workspaceIds: readonly string[], since: number) {
  return invoke<AwayCard[]>("while_away_cards", { workspaceIds, since });
}
