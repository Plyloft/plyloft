import { useEffect, useRef } from "react";
import { visibleModalOpen } from "../../lib/visibleModal";
import { allowNotifications, leaveNotifications, useNotifyAsk } from "../../store/notifyAsk";
import { setupIsOpen } from "../../store/setupStore";
import { showTile } from "../../store/tileActions";
import { useTiles } from "../../store/tileStore";
import { boxOf, useBox } from "../../store/wallBox";
import { WallButton } from "../wall";

/** What is asked where it is needed (card 6.3). */

/** The ones that had their turn: the page goes and comes back. */
const opened = new Set<string>();

/** Of its own, so the page isn't drawn again at each letter in the box. A project's first chat asks whether the folder is trusted: it opens by
 *  itself on that question, once, which only the person answers. Not over what
 *  they are writing, nor in the place of something else they opened. */
export function TrustOpens({ workspaceId, free }: { workspaceId: string; free: boolean }): null {
  const asks = useBox(workspaceId).unsent.find((u) => u.why === "trust");
  const { id, tileId } = asks ?? {};
  useEffect(() => {
    if (!id || !tileId || opened.has(id)) return;
    opened.add(id);
    const chats = useTiles.getState().byWorkspace[workspaceId]?.tiles.filter((t) => t.kind === "claude" || t.kind === "codex") ?? [];
    if (!free || chats.length !== 1 || boxOf(workspaceId).text.trim() || setupIsOpen() || visibleModalOpen()) return;
    showTile(workspaceId, tileId);
  }, [workspaceId, id, tileId, free]);
  return null;
}

/** Over the terminal where that question is. It keeps its row until the
 *  message is in: the terminal under it isn't drawn again at each step. */
export function WallTrustLine({ workspaceId, tileId, who }: { workspaceId: string; tileId: string; who: string }) {
  const its = useBox(workspaceId).unsent.find((u) => u.tileId === tileId && !u.back);
  const asked = useRef(false);
  if (!its) asked.current = false;
  else if (its.why === "trust") asked.current = true;
  if (!its || !asked.current) return null;
  const asks = its.why === "trust";
  return (
    <div className="wall wall-trust" role="status">
      <p>{asks ? `${who} asks if you trust this folder.` : `${who} is starting.`}</p>
      <p>{asks ? "Answer below, and your message goes in." : "Your message goes in by itself."}</p>
    </div>
  );
}

/** One line over the tiles, while nothing else is said there. */
export function WallNotifyLine() {
  const { due, asking } = useNotifyAsk();
  if (!due) return null;
  return (
    <div className="wall-notice" role="status">
      <p>Something needed you while you were away. Plyloft can tell you with a notification.</p>
      <WallButton look="quiet" disabled={asking} onClick={leaveNotifications}>Not now</WallButton>
      <WallButton disabled={asking} onClick={() => void allowNotifications()}>Allow notifications</WallButton>
    </div>
  );
}
