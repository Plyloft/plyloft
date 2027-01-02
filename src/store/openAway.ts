/** Where something that happened while the person was away is: its card, its
 *  chat, its run. */
import type { AwayEvent } from "../lib/whileAway";
import { useKanban } from "./kanbanStore";
import { showTile } from "./tileActions";
import { useTiles } from "./tileStore";
import { openCenterMode, useUi } from "./uiStore";
import { useWorkspaces } from "./workspaceStore";

type Place = Pick<AwayEvent, "workspaceId" | "target">;

export function openAway(r: Place): void {
  if (r.target.kind === "run") {
    useUi.getState().openHistorySheet({ kind: "run", workspaceId: r.workspaceId, runId: r.target.runId });
    return;
  }
  const ws = useWorkspaces.getState();
  if (ws.activeId !== r.workspaceId) void ws.setActive(r.workspaceId);
  if (r.target.kind === "card") return useUi.getState().selectCard(r.workspaceId, r.target.cardId, true);
  const { tileId } = r.target;
  // Closed since: its project's Terminals.
  if (useTiles.getState().byWorkspace[r.workspaceId]?.tiles.some((t) => t.id === tileId)) showTile(r.workspaceId, tileId);
  else openCenterMode(r.workspaceId, "terminals");
}

/** Whether it is still there. A run always is, in History. */
export function awayThere({ workspaceId, target }: Place): boolean {
  if (target.kind === "card") return useKanban.getState().byWorkspace[workspaceId]?.cards.some((c) => c.id === target.cardId && !c.archived) === true;
  return target.kind === "run" || useTiles.getState().byWorkspace[workspaceId]?.tiles.some((t) => t.id === target.tileId) === true;
}
