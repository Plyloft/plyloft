/**
 * 1.187.0: whether the person has a session's own chat in front of them now:
 * Plyloft in front, nothing over it, and the keyboard in that tile, or the
 * tile over the whole grid, or the card's page with that session on it. One
 * reading for every way there: a press in the Inbox, the sidebar, ⌘K, a
 * notification, the Board, or a click on the tile.
 */
import { visibleModalOpen } from "../lib/visibleModal";
import { onScreenNow } from "./onScreen";
import { useUi } from "./uiStore";

/** `session` as the Inbox names it: `tile:<id>`, `builder:<session key>`. */
export function lookedAt(session: string): boolean {
  const on = onScreenNow();
  if (!on || useUi.getState().settingsOverlayOpen || visibleModalOpen()) return false;
  if (session.startsWith("tile:")) {
    if (on.mode !== "terminals") return false;
    const id = session.slice("tile:".length);
    if (on.expandedTileId === id) return true;
    const tile = document.activeElement?.closest<HTMLElement>("[data-tile-id]");
    return tile?.dataset.tileId === id && tile.dataset.tileWorkspace === on.workspaceId;
  }
  if (!session.startsWith("builder:") || on.cardId == null) return false;
  const key = session.slice("builder:".length);
  return [...document.querySelectorAll<HTMLElement>(`[data-ply-builder-host][data-ply-card-id="${CSS.escape(key)}"]`)].some(
    // The other build of a card built by both is there, but not shown.
    (host) => !host.closest("[inert]") && (typeof host.checkVisibility !== "function" || host.checkVisibility({ visibilityProperty: true })),
  );
}
