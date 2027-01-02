import type { OnScreen } from "../lib/seenOnScreen";
import { useWorkspaces } from "./workspaceStore";
import { effectiveCenterMode, useUi } from "./uiStore";
import { projectsShown } from "./projectsPage";
import { useTiles } from "./tileStore";
import { inView, wallPanelAt } from "../lib/wallPlace";
import { onWallGoing, useWallOpen, wallChatOf, wallOpenOf } from "./wallOpen";

/** The chats of a project's Wall that can be seen now: open large, and not
 *  under a file or what changed. The one reading of it, for what counts as a
 *  look, for a question's way back to its chat, and for "Next one waiting". */
export function wallChatsInView(workspaceId: string): readonly string[] {
  const front = wallOpenOf(workspaceId);
  const target = useUi.getState().readingPanel[workspaceId];
  return inView(front, wallPanelAt(target, front, wallChatOf(workspaceId), useWallOpen.getState().panelSide !== null));
}

/** Open already, under a file or what changed. */
export const isWallChatCovered = (workspaceId: string, tileId: string): boolean => wallOpenOf(workspaceId).includes(tileId) && !wallChatsInView(workspaceId).includes(tileId);
// Somebody goes to it, from the Inbox, the sidebar, ⌘K, a notice or its tile:
// the panel closes, or going there would show nothing. Also one left open, that
// would come back over it. Text not saved stays.
onWallGoing((ws, tileId) => {
  const left = !wallOpenOf(ws).includes(tileId) && useWallOpen.getState().panelSide === null;
  if (left || isWallChatCovered(ws, tileId)) useUi.getState().closeReadingPanel(ws);
});

/**
 * QoL 1.168 (F6, D7): what the person is looking at — the active workspace's
 * mode, its open card and its expanded tile (`tileStore`'s
 * `expandedTileId`, the one Terminals draws over the grid) — while Plyloft
 * is in front and visible; null otherwise.
 */
export function onScreenNow(): OnScreen {
  if (typeof document !== "undefined" && (!document.hasFocus() || document.hidden)) return null;
  const activeId = useWorkspaces.getState().activeId;
  if (!activeId) return null;
  const ui = useUi.getState();
  if (ui.allSkillsOpen || projectsShown()) return null;
  const mode = effectiveCenterMode(ui.centerMode, activeId);
  // Chats open on the Wall are as one enlarged in Terminals: these alone.
  if (mode === "wall" && wallOpenOf(activeId).length) return { workspaceId: activeId, mode: "terminals", cardId: null, tileIds: wallChatsInView(activeId) };
  const expanded = useTiles.getState().byWorkspace[activeId]?.expandedTileId;
  return {
    workspaceId: activeId,
    mode,
    cardId: mode === "board" ? (ui.selectedCardId[activeId] ?? null) : null,
    tileIds: expanded ? [expanded] : null,
  };
}
