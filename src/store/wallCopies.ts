import { create } from "zustand";
import { stopReplay } from "./wallReplay";
import { focusWallItem, focusWallMap } from "./tileActions";
import { showPairs } from "./wallLink";
import { showWallMap } from "./wallMap";
import { setWallOpen } from "./wallOpen";
import { goToCenterMode, useUi } from "./uiStore";
import { useWorkspaces } from "./workspaceStore";

/** The project whose Wall shows its Copies in the place of its tiles; null:
 *  none. `from`: the tile it was opened from. In memory. */
export const useWallCopies = create<{ of: string | null; from: string | null }>(() => ({ of: null, from: null }));

export const closeWallCopies = (): void => {
  if (useWallCopies.getState().of !== null) useWallCopies.setState({ of: null, from: null });
};

/** Back to the tiles, and the keyboard to the one it was opened from. */
export function leaveWallCopies(workspaceId: string): void {
  const { from } = useWallCopies.getState();
  closeWallCopies();
  focusWallItem(workspaceId, from);
}

/** The Wall's Copies. The open chats and the team's Map go back to the tiles,
 *  also from another place: they would stand in front of it, or after it. */
export function openWallCopies(workspaceId: string, from: string | null = null): void {
  stopReplay();
  goToCenterMode(workspaceId, "wall");
  setWallOpen(workspaceId, null);
  showWallMap(workspaceId, false);
  useWallCopies.setState({ of: workspaceId, from });
}

/** A team's Map, in front of whatever its Wall shows, the linked chats too. */
export function openTeamMap(workspaceId: string): void {
  stopReplay();
  closeWallCopies();
  showPairs(workspaceId, false);
  showWallMap(workspaceId, true, true);
  setWallOpen(workspaceId, null);
  focusWallMap(workspaceId);
}

// Every way to a place sets a mode, the same one again included.
useUi.subscribe((now, was) => {
  if (now.centerMode !== was.centerMode) closeWallCopies();
});
useWorkspaces.subscribe((now, was) => {
  if (now.activeId !== was.activeId) closeWallCopies();
});
