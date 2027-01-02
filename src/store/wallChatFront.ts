import { onScreenNow, wallChatsInView } from "./onScreen";
import { useProjectsPage } from "./projectsPage";
import { effectiveCenterMode, useUi } from "./uiStore";
import { putChatInFront } from "./wallChatView";
import { useWallOpen } from "./wallOpen";
import { useWorkspaces } from "./workspaceStore";

/** The person can read this chat now: Plyloft in front, the chat large on its
 *  Wall, and neither a file, another page nor Settings over it. */
function inFrontNow(workspaceId: string, tileId: string): boolean {
  const ui = useUi.getState();
  return onScreenNow()?.workspaceId === workspaceId && !ui.settingsOverlayOpen
    && effectiveCenterMode(ui.centerMode, workspaceId) === "wall" && wallChatsInView(workspaceId).includes(tileId);
}

/** While a chat is large on the Wall: says each time the person comes to it or
 *  leaves it, for another window too. */
export function watchChatInFront(workspaceId: string, tileId: string): () => void {
  let was = false;
  const look = () => {
    const now = inFrontNow(workspaceId, tileId);
    if (now === was) return;
    was = now;
    putChatInFront(tileId, now);
  };
  look();
  const offs = [useUi, useWallOpen, useProjectsPage, useWorkspaces].map((store) => (store.subscribe as (f: () => void) => () => void)(look));
  window.addEventListener("focus", look);
  window.addEventListener("blur", look);
  document.addEventListener("visibilitychange", look);
  return () => {
    offs.forEach((off) => off());
    window.removeEventListener("focus", look);
    window.removeEventListener("blur", look);
    document.removeEventListener("visibilitychange", look);
    if (was) putChatInFront(tileId, false);
  };
}
