import "../wallPage/chatChanges.css";
import { changedWhere, type ChangedWhere } from "../../lib/chatChanges";
import type { Tile } from "../../store/tileStore";
import { useWorkspaces } from "../../store/workspaceStore";

/** Where its files changed. */
export function useChangedWhere(tile: Pick<Tile, "workspaceId" | "cwd">): ChangedWhere {
  const project = useWorkspaces((s) => s.workspaces.find((w) => w.id === tile.workspaceId)?.cwd ?? "");
  return changedWhere(tile.cwd, project);
}
