import { invoke } from "@tauri-apps/api/core";

/** A team ended: the name to show for the chat in this terminal, or for a
 *  closed one's conversation. Nothing is typed in it. */
export function terminalTeamName(workspaceId: string, ptyId: string | null, conversation: string | null, name: string) {
  return invoke<boolean>("terminal_team_name", { workspaceId, ptyId, conversation, name });
}
