import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import {
  ALL_CHANGED, CLOSE_CHANGES, FROM_BEFORE, KIND_WORDS, NO_LINES, NONE_CHANGED, notShownWords, showAllWords, UNDATED,
  type ChatChanged, type ChatFileChange, type FromBefore,
} from "../../lib/chatChanges";
import { OPEN_IN_CODE } from "../../lib/readingPanel";
import { DiffFiles } from "../CardReviewPanel";
import { CBtn, CIcon } from "../ui/primitives";
import { useEscapeFirst } from "../ux/useEscapeFirst";
import { WallButton, WallRow, WallRows } from "../wall";

export interface ChangesViewProps {
  /** Over the list, and its name. */
  title: string;
  /** Under it, one line. */
  intro?: string;
  /** Under that, when there is something to say of the reading. */
  note?: string;
  files: readonly ChatChanged[];
  /** Gone, not known when: a last group. */
  undated?: readonly string[];
  /** Files that are not in `files`. */
  more?: number;
  /** The file open; null: the list. */
  path: string | null;
  /** Null: back to the list. */
  onPath: (path: string | null) => void;
  /** What changed in it. Null: it couldn't be read. */
  readFile: (path: string) => Promise<ChatFileChange | null>;
  /** Another one reads the open file again. */
  version: unknown;
  /** Whether what the file shows includes edits from before the chat. */
  fromBefore?: (path: string) => FromBefore;
  onOpenInCode?: (path: string) => void;
  openLabel?: string;
  onClose: () => void;
  whole: boolean;
  /** Over this half of several chats. */
  half?: "left" | "right";
  style?: CSSProperties;
}

/** The files that changed, then what changed in the one pressed, where a file
 *  opens too. It doesn't know whose they are nor where they come from. */
export function ChangesView({ title, intro, note, files, undated = [], more = 0, path, onPath, readFile, version, fromBefore, onOpenInCode, openLabel = OPEN_IN_CODE, onClose, whole, half, style }: ChangesViewProps) {
  const root = useRef<HTMLElement | null>(null);
  const from = useRef<string | null>(null);
  const back = () => onPath(null);
  useEscapeFirst(true, root, path ? back : onClose);

  // The keyboard goes along: to the file, and back to its row.
  useLayoutEffect(() => {
    const row = !path && from.current ? root.current?.querySelector<HTMLElement>(`.wall-row[title="${CSS.escape(from.current)}"]`) : null;
    (row ?? root.current)?.focus();
    from.current = path;
  }, [path]);

  const name = path?.slice(path.lastIndexOf("/") + 1);
  // One that was put back stays open, and says so.
  const removed = path !== null && (undated.includes(path) || files.find((f) => f.path === path)?.kind === "removed");
  return (
    <aside
      ref={root}
      className={whole ? "wall ux-reading-panel ux-reading-panel--whole" : "wall ux-reading-panel"}
      data-half={half}
      style={style}
      aria-label={name ?? title}
      tabIndex={-1}
    >
      <div className="ux-reading-head">
        {path && <CIcon icon="back" aria-label={ALL_CHANGED} title={ALL_CHANGED} onClick={back} />}
        <span className="ux-reading-name" title={path ?? undefined}>{name ?? title}</span>
        <span className="ux-reading-gap" />
        {path && !removed && onOpenInCode && <CBtn size="sm" onClick={() => onOpenInCode(path)}>{openLabel}</CBtn>}
        <CIcon icon="close" aria-label={CLOSE_CHANGES} title={CLOSE_CHANGES} onClick={onClose} />
      </div>
      {path ? (
        <OneFile key={path} path={path} readFile={readFile} version={version} before={removed ? undefined : fromBefore?.(path)} />
      ) : (
        <div className="ux-reading-body wall-changes-list">
          {intro && <p>{intro}</p>}
          {note && <p role="status">{note}</p>}
          {files.length === 0 ? <p>{NONE_CHANGED}</p> : <ChangedFiles files={files} label={title} onPress={onPath} />}
          {more > 0 && <p>{notShownWords(more)}</p>}
          {undated.length > 0 && (
            <>
              <h3>{UNDATED}</h3>
              <WallRows label={UNDATED}>
                {undated.map((p) => <FileRow key={p} path={p} onPress={onPath} />)}
              </WallRows>
            </>
          )}
        </div>
      )}
    </aside>
  );
}

/** A row a file. With `limit`, the first ones and a button for all. */
export function ChangedFiles({ files, label, onPress, limit }: { files: readonly ChatChanged[]; label: string; onPress: (path: string) => void; limit?: number }) {
  const [all, setAll] = useState(false);
  const cut = !all && limit !== undefined && files.length > limit;
  return (
    <>
      <WallRows label={label}>
        {(cut ? files.slice(0, limit) : files).map((f) => <FileRow key={f.path} path={f.path} value={KIND_WORDS[f.kind]} onPress={onPress} />)}
      </WallRows>
      {cut && <WallButton look="quiet" onClick={() => setAll(true)}>{showAllWords(files.length)}</WallButton>}
    </>
  );
}

function FileRow({ path, value, onPress }: { path: string; value?: string; onPress: (path: string) => void }) {
  const cut = path.lastIndexOf("/");
  return <WallRow label={path.slice(cut + 1)} detail={cut > 0 ? path.slice(0, cut) : undefined} value={value} title={path} onPress={() => onPress(path)} />;
}

function OneFile({ path, readFile, version, before }: Pick<ChangesViewProps, "readFile" | "version"> & { path: string; before?: FromBefore }) {
  const [shown, setShown] = useState<ChatFileChange | { kind: "failed" } | null>(null);
  const read = useRef(readFile);
  read.current = readFile;
  useEffect(() => {
    let over = false;
    void read.current(path)
      .catch(() => null)
      .then((got) => {
        // What was read stays when it can't be read again.
        if (!over) setShown((last) => got ?? last ?? { kind: "failed" });
      });
    return () => {
      over = true;
    };
  }, [path, version]);
  const says = before && FROM_BEFORE[before];
  return (
    <>
      <div className="ux-reading-body" tabIndex={0}>
        {shown?.kind === "lines" ? <DiffFiles cardId="changes" files={[shown.file]} /> : shown && <p className="ux-reading-cant">{NO_LINES[shown.kind]}</p>}
      </div>
      {shown?.kind === "lines" && says && <div className="ux-reading-note">{says}</div>}
    </>
  );
}
