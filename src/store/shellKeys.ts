import { closeTabAction } from "../lib/editorKeys";
import { visibleModalOpen } from "../lib/visibleModal";
import { keyboardInCodeBeside, keyboardInPanel } from "./chatFiles";
import { useEditor } from "./editorStore";
import { projectsShown } from "./projectsPage";
import { chatsOnScreen } from "./tileActions";
import { useTiles } from "./tileStore";
import { effectiveCenterMode, useUi } from "./uiStore";
import { wallOpenOf } from "./wallOpen";

const nothingOver = () => !projectsShown() && !useUi.getState().settingsOverlayOpen && !visibleModalOpen();

/** Terminals is what the person sees: its keys act on its tiles only then,
 *  never on one behind Settings, a sheet or Projects. */
export const terminalsInFront = (workspaceId: string | null): boolean =>
  !!workspaceId && effectiveCenterMode(useUi.getState().centerMode, workspaceId) === "terminals" && nothingOver();

/** The same for the tiles' keys, which also act on the Wall (`chatsOnScreen`). */
export const chatsInFront = (workspaceId: string | null): boolean => !!workspaceId && chatsOnScreen(workspaceId) && nothingOver();

/** ⌘⇧W and ⌘⇧Enter are the chat's: not with the keyboard in a file beside it. */
export const chatTakesKey = (workspaceId: string | null): boolean =>
  chatsInFront(workspaceId) && !(effectiveCenterMode(useUi.getState().centerMode, workspaceId!) === "wall" && (keyboardInCodeBeside() || keyboardInPanel()));

/** What ⌘W closes now. */
export function closeTabNow(workspaceId: string): ReturnType<typeof closeTabAction> {
  const ui = useUi.getState();
  return closeTabAction({
    mode: effectiveCenterMode(ui.centerMode, workspaceId),
    settingsOpen: ui.settingsOverlayOpen,
    modalOpen: visibleModalOpen() || projectsShown(),
    expandedTile: !!useTiles.getState().byWorkspace[workspaceId]?.expandedTileId,
    activeFile: !!useEditor.getState().byWorkspace[workspaceId]?.activePath,
    inCodeBeside: keyboardInCodeBeside(),
    inFiles: keyboardInPanel(),
    wallChat: wallOpenOf(workspaceId).length > 0,
  });
}
