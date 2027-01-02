import { useEffect } from "react";
import { useClosedCards } from "../../hooks/useClosedCards";
import { useWallClock } from "../../hooks/useWallClock";
import { useWallItems } from "../../hooks/useWallItems";
import { useWallTiles } from "../../hooks/useWallTiles";
import { wallOn } from "../../lib/settingsShape";
import { sameSaid, wallSaid } from "../../lib/wallWaits";
import { useShownFeed } from "../../store/inboxStore";
import { useSettings } from "../../store/settingsStore";
import { useWallWaits } from "../../store/wallWaits";
import { useWorkspaces } from "../../store/workspaceStore";

/** Draws nothing. Who waits is seen with the Wall closed, and with the window
 *  closed (the menu bar, the Dock): what every tile says is kept here. */
export function WallWatch() {
  return useSettings((s) => wallOn(s.settings)) ? <Watch /> : null;
}

function Watch() {
  const now = useWallClock();
  // Only for the projects not opened yet: their rows are as the feed has them.
  const { closed, said, behind, reading } = useClosedCards(useShownFeed());
  const unread = useWorkspaces((s) => s.workspaces).some((w) => reading(w.id) !== "read");
  const tiles = useWallTiles(useWallItems(now, closed, undefined, said, true, behind), now);
  useEffect(() => {
    const was = useWallWaits.getState().all;
    const all = sameSaid(was, tiles.map(({ spoken, tile }) => wallSaid(spoken, tile)));
    if (all !== was || unread !== useWallWaits.getState().unread) useWallWaits.setState({ all, unread });
  }, [tiles, unread]);
  useEffect(() => () => useWallWaits.setState({ all: null, unread: false }), []);
  return null;
}
