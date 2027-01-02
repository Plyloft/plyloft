import "../wallPage/wallFiles.css";
import { useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { ALL_FILES, CLOSE_FILES, inChatFolder, NEW_FILE, NOT_SAVED } from "../../lib/chatFiles";
import { changedWords } from "../../lib/chatChanges";
import { basename, dirname, relativeTo } from "../../lib/paths";
import { OPEN_IN_CODE } from "../../lib/readingPanel";
import type { PanelPlace } from "../../lib/wallPlace";
import { escapeFiles, openChatFile, placeCode, useFilesWhere, useUnsavedIn } from "../../store/chatFiles";
import { useChatChanges } from "../../store/chatChanges";
import { useEditor } from "../../store/editorStore";
import { useTiles, type Tile } from "../../store/tileStore";
import { effectiveCenterMode, openCenterMode, useUi, type ReadingTarget } from "../../store/uiStore";
import { useChangedWhere } from "../chatChanges/ChatChanges";
import { FILES_NEW_EVENT, FilesPanel, type FilesNewDetail } from "../FilesPanel";
import { CBtn, CIcon } from "../ui/primitives";
import { useEscapeFirst } from "../ux/useEscapeFirst";
import { WallRow, WallRows } from "../wall";

type Props = { workspaceId: string; target: ReadingTarget; place: PanelPlace; width: number; whole: boolean; half?: "left" | "right"; style?: CSSProperties };

/** Beside a chat of the Wall, where what changed opens too: the files of its
 *  folder, then the one pressed, in Code's own editor (`placeCode`). */
export function ChatFiles({ workspaceId, target, ...rest }: Props) {
  const tile = useTiles((s) => s.byWorkspace[workspaceId]?.tiles.find((t) => t.id === target.filesOf));
  const where = useFilesWhere(tile ?? { workspaceId, cwd: "" });
  const gone = !tile || !where;
  useEffect(() => {
    if (gone) useUi.getState().closeReadingPanel(workspaceId);
  }, [gone, workspaceId]);
  return gone ? null : <Files key={tile.id} tile={tile} where={where} target={target} {...rest} />;
}

function Files({ tile, where, target, place, width, whole, half, style }: Omit<Props, "workspaceId"> & { tile: Tile; where: string }) {
  const { id: tileId, workspaceId, cwd: folder } = tile;
  const root = useRef<HTMLElement | null>(null);
  const from = useRef<Element | null>(null);
  const active = useEditor((s) => s.byWorkspace[workspaceId]?.activePath ?? null);
  // The last of its tabs closed, or another folder's came in front: the list.
  const file = target.path !== "" && active !== null && inChatFolder(active, folder);
  const unsaved = useUnsavedIn(workspaceId, folder);
  const changed = useChatChanges((s) => s.byTile[tileId]?.count ?? 0);
  const changedIn = useChangedWhere(tile);

  const { kind } = place;
  const side = place.kind === "half" ? place.side : null;
  useLayoutEffect(() => {
    if (!file) return;
    placeCode(workspaceId, { tileId, folder, at: kind === "beside" ? { kind, width } : kind === "half" ? { kind, side: side! } : { kind } });
  }, [file, workspaceId, tileId, folder, kind, side, width]);
  useLayoutEffect(() => (file ? () => placeCode(workspaceId, null) : undefined), [file, workspaceId]);

  const close = () => {
    useUi.getState().closeReadingPanel(workspaceId);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-chat-files-open="${CSS.escape(tileId)}"]`)?.focus());
  };
  // A tab closed, or another folder's came in front: the next one of this.
  const next = useEditor((s) => (target.path && !file ? (s.byWorkspace[workspaceId]?.openFiles.filter((f) => inChatFolder(f.path, folder)).slice(-1)[0]?.path ?? null) : null));
  const onWall = useUi((s) => effectiveCenterMode(s.centerMode, workspaceId) === "wall");
  useLayoutEffect(() => {
    if (next && onWall) useEditor.getState().setActive(workspaceId, next);
  }, [next, onWall, workspaceId]);

  const back = () => useUi.getState().openChatFiles(workspaceId, tileId);
  useEscapeFirst(true, root, () => escapeFiles(workspaceId));

  // The keyboard comes to the list, and back to the row it left. Not when a
  // word of the chat opened the file: it stays in the chat.
  const listed = useRef(false);
  useLayoutEffect(() => {
    if (file) return;
    const row = from.current?.isConnected ? (from.current as HTMLElement) : null;
    if (listed.current || !document.activeElement?.closest(".xterm, textarea, input")) (row ?? root.current)?.focus();
    listed.current = true;
  }, [file]);

  const open = (path: string) => {
    from.current = root.current?.contains(document.activeElement) ? document.activeElement : null;
    void openChatFile(workspaceId, tileId, path, { focus: true });
  };
  return (
    <aside ref={root} className={whole ? "wall wall-files-side ux-reading-panel ux-reading-panel--whole" : "wall wall-files-side ux-reading-panel"} data-half={half} style={style} aria-label={where} tabIndex={-1} data-chat-files={tileId}>
      <div className="ux-reading-head">
        {file && <CIcon icon="back" aria-label={ALL_FILES} title={ALL_FILES} onClick={back} />}
        <span className="ux-reading-name" title={folder}>{where}</span>
        <span className="ux-reading-gap" />
        {file ? (
          <CBtn size="sm" onClick={() => openCenterMode(workspaceId, "code")}>{OPEN_IN_CODE}</CBtn>
        ) : (
          <CBtn size="sm" onClick={() => window.dispatchEvent(new CustomEvent<FilesNewDetail>(FILES_NEW_EVENT, { detail: { workspaceId, kind: "file", beside: tileId } }))}>
            {NEW_FILE}
          </CBtn>
        )}
        <CIcon icon="close" aria-label={CLOSE_FILES} title={CLOSE_FILES} onClick={close} />
      </div>
      <div className={file ? "ux-reading-body wall-files wall-files--behind" : "ux-reading-body wall-files"}>
        {changed > 0 && (
          <WallRows label="What changed">
            <WallRow label={changedWords(changed, changedIn)} onPress={() => useUi.getState().openChatChanges(workspaceId, tileId)} />
          </WallRows>
        )}
        {unsaved.length > 0 && (
          <WallRows label={NOT_SAVED}>
            {unsaved.map((f) => {
              const under = dirname(relativeTo(f.path, folder) ?? "");
              return <WallRow key={f.path} label={basename(f.path)} detail={under || undefined} value={NOT_SAVED} title={f.path} onPress={() => open(f.path)} />;
            })}
          </WallRows>
        )}
        <FilesPanel workspaceId={workspaceId} cwd={folder} beside={tileId} onOpen={open} />
      </div>
    </aside>
  );
}
