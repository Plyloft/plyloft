/**
 * 1.187.0: whether the person has a session's own chat in front of them now:
 * Plyloft in front, nothing over it, and the keyboard in that tile, or the
 * tile over the whole grid, or the card's page with that session on it. One
 * reading for every way there: a press in the Inbox, the sidebar, ⌘K, a
 * notification, the Board, or a click on the tile.
 */
import { visibleModalOpen } from "../lib/visibleModal";
import { cardKey } from "../lib/wallItems";
import { onScreenNow, wallChatsInView } from "./onScreen";
import { setupIsOpen } from "./setupStore";
import { useTiles } from "./tileStore";
import { effectiveCenterMode, useUi } from "./uiStore";

/** `session` as the Inbox names it: `tile:<id>`, `builder:<session key>`. */
export function lookedAt(session: string): boolean {
  const on = onScreenNow();
  if (!on || useUi.getState().settingsOverlayOpen || visibleModalOpen()) return false;
  if (session.startsWith("tile:")) {
    if (on.mode !== "terminals") return false;
    const id = session.slice("tile:".length);
    if (on.tileIds?.includes(id)) return true;
    // On the Wall those are all: the keyboard can still be in one that a file
    // has just covered.
    if (effectiveCenterMode(useUi.getState().centerMode, on.workspaceId) === "wall") return false;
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

const shown = (el: HTMLElement) => typeof el.checkVisibility !== "function" || el.checkVisibility({ visibilityProperty: true });

/** What is in front of the person with the Wall on: chats open large, by
 *  `tileId`, or the one thing (`WallItem.id`) whose own page it is. */
export type WallFront = { workspaceId: string; tileIds: readonly string[]; key: string | null };

/**
 * What can be looked at on the Wall, for `wallLook.ts`: with Plyloft in front
 * and nothing over it, a chat open large there or enlarged in Terminals, a card's page, a team's page. A tile
 * among the others says one sentence, and that is no look.
 */
export function wallFrontNow(): WallFront | null {
  const ws = onScreenNow()?.workspaceId;
  const ui = useUi.getState();
  // ⌘K isn't a sheet, and covers as one.
  if (!ws || ui.settingsOverlayOpen || setupIsOpen() || visibleModalOpen() || document.querySelector(".palette-backdrop")) return null;
  const page = (key: string) => ({ workspaceId: ws, tileIds: [], key });
  switch (effectiveCenterMode(ui.centerMode, ws)) {
    case "wall": {
      const tileIds = wallChatsInView(ws);
      return tileIds.length ? { workspaceId: ws, tileIds, key: null } : null;
    }
    case "board": {
      const card = ui.selectedCardId[ws];
      return card ? page(`card:${cardKey(ws, card)}`) : null;
    }
    case "terminals": {
      const team = [...document.querySelectorAll<HTMLElement>("[data-wall-run]")].find((el) => el.dataset.wallRun?.startsWith(`${ws}:`) && shown(el));
      if (team) return page(`run:${team.dataset.wallRun}`);
      // Enlarged, and not under Connect or the copies. The others of the grid
      // are side by side, as the tiles of the Wall.
      const id = useTiles.getState().byWorkspace[ws]?.expandedTileId;
      const large = id ? document.querySelector<HTMLElement>(`[data-tile-id="${CSS.escape(id)}"]`) : null;
      return id && large && !large.closest(".tile-grid--behind") && shown(large) ? { workspaceId: ws, tileIds: [id], key: null } : null;
    }
    default:
      return null;
  }
}
