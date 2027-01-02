import { useState, type DragEvent, type HTMLAttributes } from "react";
import { acceptsAttr, acceptsDrag, type DragPayloadKind } from "../../lib/dropGuard";
import type { WallItem } from "../../lib/wallItems";
import { showTile } from "../../store/tileActions";
import { useTiles } from "../../store/tileStore";
import { dropOnChat } from "../../store/wallChatDrop";
import { setChatView } from "../../store/wallChatView";

const KINDS: readonly DragPayloadKind[] = ["files", "path"];

/** The one Claude or Codex chat of an item that is open now, or null: then the tile
 *  takes nothing, and the app says so. */
function chatOf(item: WallItem): string | null {
  const all = useTiles.getState().byWorkspace[item.workspaceId]?.tiles ?? [];
  const its = item.members.flatMap((m) => all.filter((t) => t.id === m.tileId && (t.kind === "claude" || t.kind === "codex") && t.status === "running" && !t.pendingClose));
  return its.length === 1 ? its[0].id : null;
}

/** A file on a tile of the Wall goes in the box of its chat, which opens to
 *  show it there. Nothing is sent, and nothing is taken by one that shows the
 *  past. */
export function useTileDrop(item: WallItem, past: boolean): HTMLAttributes<HTMLElement> {
  const [over, setOver] = useState(false);
  const chat = past ? null : chatOf(item);
  if (!chat) {
    // What is over it isn't heard leaving any more.
    if (over) setOver(false);
    return {};
  }
  const zone = { "data-drop-zone": "wall-tile", "data-drop-accepts": acceptsAttr(KINDS), "data-over": over || undefined };
  return {
    ...zone,
    onDragOver: (e: DragEvent) => {
      if (!acceptsDrag(e, KINDS)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setOver(true);
    },
    onDragLeave: (e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false),
    onDrop: (e: DragEvent) => {
      setOver(false);
      if (!acceptsDrag(e, KINDS)) return;
      e.preventDefault();
      e.stopPropagation();
      dropOnChat(chat, e.dataTransfer);
      setChatView(chat, { wanted: "chat" });
      showTile(item.workspaceId, chat);
    },
  };
}
