import { invoke } from "@tauri-apps/api/core";
import type { LastTeam } from "../lib/newTeam";

// The team a project started last (`last_team.rs`), for the next one made on
// the Wall. As the disk has it: `teamFrom` reads it.

export const loadLastTeam = (workspaceId: string): Promise<unknown> => invoke("last_team_load", { workspaceId });
/** The team is already on: nothing to tell the person if this fails. */
export const saveLastTeam = (workspaceId: string, team: LastTeam): void => {
  void invoke("last_team_save", { workspaceId, team }).catch((e) => console.warn("the last team wasn't kept:", e));
};
