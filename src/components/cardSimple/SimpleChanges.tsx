import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cardReviewDiff, type FileDiff, type KanbanCard } from "../../ipc";
import { CHANGES_NOT_READ, changedFilesOf, changeOf, FILES_SHOWN, NOT_RIGHT, WHAT_CHANGED } from "../../lib/cardSimple";
import { NOT_READ_AGAIN } from "../../lib/chatChanges";
import { EMPTY_ARRAY } from "../../lib/empties";
import { clampReadingWidth, readingLayout, readingPanelWidthOf } from "../../lib/readingPanel";
import { useSettings } from "../../store/settingsStore";
import { reviewDiffKey } from "../CardReviewPanel";
import { ChangedFiles, ChangesView } from "../chatChanges/ChangesView";
import { WallButton } from "../wall";

export type CardChanges = {
  /** What Ship would send, as last read. */
  files: readonly FileDiff[];
  /** The last reading failed: these are of the one before. */
  old: boolean;
  /** The file open beside. */
  path: string | null;
  open: (path: string | null) => void;
};

/** The card's own change, read when its work moves. `on` false reads nothing. */
export function useCardChanges(card: KanbanCard, on: boolean, branchTip: string | null): CardChanges {
  const [read, setRead] = useState<{ cardId: string; files: readonly FileDiff[]; old: boolean } | null>(null);
  const [path, open] = useState<string | null>(null);
  const { workspaceId, id } = card;
  const key = on && card.worktreePath ? reviewDiffKey(card, branchTip) : null;
  useEffect(() => {
    if (!key) return setRead(null);
    let over = false;
    void cardReviewDiff(workspaceId, id)
      .then((diff) => {
        const files = diff.files;
        if (!over) setRead({ cardId: id, files, old: false });
      })
      // What was read stays, and says so.
      .catch(() => {
        if (!over) setRead((was) => ({ cardId: id, files: [], ...(was?.cardId === id ? was : null), old: true }));
      });
    return () => {
      over = true;
    };
  }, [workspaceId, id, key]);
  useEffect(() => open(null), [id, on]);
  const mine = on && read?.cardId === id ? read : null;
  return { files: mine?.files ?? (EMPTY_ARRAY as readonly FileDiff[]), old: mine?.old ?? false, path: mine ? path : null, open };
}

/** The files, each opening beside. Nothing at all when nothing changed. */
export function SimpleChanges({ changes: { files, old, open }, notRight }: { changes: CardChanges; notRight: { title: string; disabled: boolean; onPress: () => void } | null }) {
  if (files.length === 0) return old ? <p className="wall-card-line" role="status">{CHANGES_NOT_READ}</p> : null;
  return (
    <section className="wall-card-changes" aria-label={WHAT_CHANGED} data-ply-what-changed="">
      <div className="wall-card-changes-head">
        <h2>{WHAT_CHANGED}</h2>
        {notRight && <WallButton look="quiet" title={notRight.title} disabled={notRight.disabled} onClick={notRight.onPress}>{NOT_RIGHT}</WallButton>}
      </div>
      {old && <p className="wall-card-line" role="status">{NOT_READ_AGAIN}</p>}
      <div className="wall-card-changes-list"><ChangedFiles files={changedFilesOf(files)} label={WHAT_CHANGED} limit={FILES_SHOWN} onPress={open} /></div>
    </section>
  );
}

/** The file open, beside the page, or over it where there is no room. */
export function SimpleChangesPanel({ changes: { files, old, path, open } }: { changes: CardChanges }) {
  const at = useRef<HTMLDivElement | null>(null);
  const saved = useSettings((s) => readingPanelWidthOf(s.settings.windows));
  const [{ area, top }, setRoom] = useState({ area: 0, top: 0 });
  const from = useRef<string | null>(null);
  useEffect(() => {
    const page = at.current?.parentElement;
    if (!path || !page) return;
    const measure = () => setRoom({ area: page.clientWidth, top: page.querySelector<HTMLElement>(":scope > .ux-page")?.offsetTop ?? 0 });
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(page);
    return () => seen.disconnect();
  }, [path]);
  // The keyboard goes back to the file's row.
  useEffect(() => {
    if (!path && from.current) document.querySelector<HTMLElement>(`[data-ply-what-changed] .wall-row[title="${CSS.escape(from.current)}"]`)?.focus();
    from.current = path;
  }, [path]);
  const layout = readingLayout(area, saved);
  const whole = layout.kind === "whole";
  const width = layout.kind === "beside" ? clampReadingWidth(layout.width, area || 1200) : 0;
  // The page makes room: its column stands beside the file, not under it.
  useLayoutEffect(() => {
    const page = at.current?.parentElement;
    page?.style.setProperty("--card-beside", `${width}px`);
    return () => void page?.style.removeProperty("--card-beside");
  }, [path, width]);
  if (!path) return null;
  const close = () => open(null);
  return (
    <div className="wall-card-changes-beside" ref={at} style={{ top }} data-whole={whole || undefined}>
      <ChangesView
        title={WHAT_CHANGED}
        note={old ? NOT_READ_AGAIN : undefined}
        files={changedFilesOf(files)}
        path={path}
        onPath={(next) => open(next)}
        readFile={async (p) => changeOf(files, p)}
        version={files}
        onClose={close}
        whole={whole}
        style={whole ? undefined : { width }}
      />
    </div>
  );
}
