import { useEffect, useState, type CSSProperties } from "react";
import { CHANGED_SINCE, chatChangeFile, NOT_READ_AGAIN, WHERE_WORDS } from "../../lib/chatChanges";
import { EDIT_FILE } from "../../lib/chatFiles";
import { joinPath } from "../../lib/paths";
import { fromBefore, useChatChanges, type ReadChanges } from "../../store/chatChanges";
import { openChatFile } from "../../store/chatFiles";
import { useTiles, type Tile } from "../../store/tileStore";
import { useUi } from "../../store/uiStore";
import { ChangesView } from "./ChangesView";
import { useChangedWhere } from "./ChatChanges";

type Props = { workspaceId: string; tileId: string; whole: boolean; half?: "left" | "right"; style?: CSSProperties };

/** Beside the chat: what changed since it began. It goes with its chat. */
export function ChatChangesPanel({ workspaceId, tileId, ...rest }: Props) {
  const tile = useTiles((s) => s.byWorkspace[workspaceId]?.tiles.find((t) => t.id === tileId));
  const changes = useChatChanges((s) => s.byTile[tileId]);
  const gone = !tile || !changes;
  useEffect(() => {
    if (gone) useUi.getState().closeReadingPanel(workspaceId);
  }, [gone, workspaceId]);
  return gone ? null : <Panel tile={tile} changes={changes} {...rest} />;
}

function Panel({ tile, changes, ...rest }: { tile: Tile; changes: ReadChanges } & Pick<Props, "whole" | "half" | "style">) {
  const [path, setPath] = useState<string | null>(null);
  const where = useChangedWhere(tile);
  const close = () => {
    useUi.getState().closeReadingPanel(tile.workspaceId);
    // Not drawn under the panel when that lies over everything.
    requestAnimationFrame(() => {
      const id = CSS.escape(tile.id);
      // With nothing left there is no line: to the chat.
      // Hidden where the header is narrow: then it was opened from Files.
      for (const at of [`[data-chat-files-open="${id}"]`, `[data-tile-id="${id}"] textarea`]) {
        const el = document.querySelector<HTMLElement>(at);
        el?.focus();
        if (el && document.activeElement === el) break;
      }
    });
  };
  return (
    <ChangesView
      title={CHANGED_SINCE}
      intro={WHERE_WORDS[where]}
      note={changes.old ? NOT_READ_AGAIN : undefined}
      files={changes.files}
      undated={changes.undated}
      more={changes.count - changes.files.length}
      path={path}
      onPath={setPath}
      readFile={(p) => chatChangeFile(tile.cwd, changes.base, p)}
      version={changes}
      fromBefore={(p) => fromBefore(tile.id, p)}
      openLabel={EDIT_FILE}
      onOpenInCode={(p) => void openChatFile(tile.workspaceId, tile.id, joinPath(tile.cwd, p), { focus: true })}
      onClose={close}
      {...rest}
    />
  );
}
