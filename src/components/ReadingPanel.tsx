import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { onFileChange } from "../ipc";
import { samePath } from "../lib/paths";
import { isMarkdownPath } from "../lib/markdownPath";
import { pathCrumbs } from "../lib/workspacePath";
import {
  CANT_SHOW,
  clampReadingWidth,
  CLOSE_READING,
  fitsReading,
  isNeverText,
  OPEN_IN_CODE,
  READ_ONLY_NOTE,
  READING_DEFAULT_SHARE,
  READING_GRID_MIN,
  READING_GRIP_WIDTH,
  READING_KEY_STEP,
  READING_MIN_WIDTH,
  READING_UNMEASURED,
  readingLayout,
  readingPanelWidthOf,
  rowWindow,
} from "../lib/readingPanel";
import { useSettings } from "../store/settingsStore";
import { saveReadingPanelWidth, useUi, type ReadingTarget } from "../store/uiStore";
import { keyboardInCodeBeside, keyboardInPanel, useWallPanel } from "../store/chatFiles";
import { keyboardHeld } from "../store/tileActions";
import { useWallOpen } from "../store/wallOpen";
import { isUnder } from "../lib/wallPlace";
import { openFileAtLine } from "./terminalLinkProvider";
import { MarkdownText } from "./MarkdownText";
import { ChatFiles } from "./chatFiles/ChatFiles";
import { ChatChangesPanel } from "./chatChanges/ChatChangesPanel";
import { CBtn, CIcon } from "./ui/primitives";
import { useEscapeFirst } from "./ux/useEscapeFirst";

/**
 * 1.180.1 (a file beside the chat): the Terminals area of one workspace, as
 * a row — the tiles (`children`, always this element's first child, so they
 * are never remounted) and, while a link opened a file, a grip and the
 * reading panel on their right. Under a 900 px area the panel lies over the
 * whole area instead; the tiles stay mounted underneath, hidden by
 * visibility (AGENTS.md), at their full size, so no terminal is resized or
 * restarted. Beside the panel the tiles get narrower and refit through
 * their own ResizeObserver (`Terminal.tsx`).
 */
export function ReadingSplit({
  workspaceId,
  cwd,
  chats = null,
  front = null,
  children,
}: {
  workspaceId: string;
  cwd: string;
  /** The chats in front on the Wall; null: Terminals' own grid. */
  chats?: readonly string[] | null;
  /** The one the keyboard is in. */
  front?: string | null;
  children: ReactNode;
}) {
  const { target, place } = useWallPanel(workspaceId, chats, front);
  const least = useWallOpen((s) => s.least);
  const saved = useSettings((s) => readingPanelWidthOf(s.settings.windows));
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [area, setArea] = useState(0);
  const open = target !== null;

  // The area's width, while the panel is open (the window, the sidebar or a
  // drag can change it).
  useEffect(() => {
    if (!open) return;
    const el = rowRef.current;
    if (!el) return;
    const measure = () => setArea(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [open]);

  // While dragging, the width is local; it is remembered on release.
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const drag = useRef<{ x: number; w: number } | null>(null);
  // On the Wall the list beside makes room for it (`sideWithPanel`).
  const layout = place ?? readingLayout(area, saved);
  const whole = layout.kind === "whole";
  const beside = layout.kind === "beside";
  const changesOf = target?.changesOf;
  // Over the whole area, or over the one the person goes to, it doesn't cover
  // the next one. What changed since a chat began never stands beside another.
  const under = whole || isUnder(chats, place, front);
  const lastFront = useRef(front);
  useLayoutEffect(() => {
    if (!front || front === lastFront.current) return;
    lastFront.current = front;
    if (under || (changesOf && changesOf !== front)) useUi.getState().closeReadingPanel(workspaceId);
  }, [front, under, changesOf, workspaceId]);
  // Over the chat it takes the keyboard: what the person types would go where
  // they can't see. To the panel, never to a file's text.
  const covers = place?.kind === "whole";
  const nonce = target?.nonce;
  useLayoutEffect(() => {
    if (covers && !keyboardHeld() && !keyboardInPanel() && !keyboardInCodeBeside()) rowRef.current?.querySelector<HTMLElement>(":scope > aside")?.focus();
  }, [covers, nonce]);
  const room = area > 0 ? area : READING_UNMEASURED;
  const tiles = place ? least : READING_GRID_MIN;
  const clamp = (w: number) => clampReadingWidth(w, room, tiles);
  const width = beside ? clamp(dragWidth ?? saved ?? room * (place ? 0.5 : READING_DEFAULT_SHARE)) : 0;
  const widthRef = useRef(width);
  widthRef.current = width;

  function onGripDown(e: PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { x: e.clientX, w: width };
    setDragWidth(width);
  }
  function onGripMove(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d) return;
    // The grip is the panel's left edge: moving it left widens the panel.
    setDragWidth(clamp(d.w - (e.clientX - d.x)));
  }
  function onGripUp() {
    if (!drag.current) return;
    drag.current = null;
    saveReadingPanelWidth(widthRef.current);
    setDragWidth(null);
  }
  function onGripKey(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.key === "ArrowLeft" ? READING_KEY_STEP : e.key === "ArrowRight" ? -READING_KEY_STEP : 0;
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    saveReadingPanelWidth(clamp(width + step));
  }

  const behind = open && whole;
  const at = { whole, half: layout.kind === "half" ? layout.side : undefined, style: beside ? { width } : undefined };
  return (
    <div
      ref={rowRef}
      className={dragWidth != null ? "ux-reading-split ux-reading-split--resizing" : "ux-reading-split"}
      data-reading={open ? layout.kind : undefined}
    >
      <div
        className={behind ? "ux-reading-split-main ux-reading-split-main--under" : "ux-reading-split-main"}
        aria-hidden={behind || undefined}
      >
        {children}
      </div>
      {open && beside && (
        <div
          className="ux-reading-grip"
          role="separator"
          aria-orientation="vertical"
          aria-label="Panel width"
          aria-valuemin={READING_MIN_WIDTH}
          aria-valuemax={Math.max(READING_MIN_WIDTH, Math.round(room - tiles - READING_GRIP_WIDTH))}
          aria-valuenow={width}
          tabIndex={0}
          onPointerDown={onGripDown}
          onPointerMove={onGripMove}
          onPointerUp={onGripUp}
          onPointerCancel={onGripUp}
          onKeyDown={onGripKey}
        />
      )}
      {changesOf && (
        <ChatChangesPanel key={changesOf} workspaceId={workspaceId} tileId={changesOf} {...at} />
      )}
      {target?.filesOf && <ChatFiles workspaceId={workspaceId} target={target} place={place!} width={width} {...at} />}
      {target && !changesOf && !target.filesOf && (
        <ReadingPanel
          workspaceId={workspaceId}
          cwd={cwd}
          target={target}
          {...at}
        />
      )}
    </div>
  );
}

type Shown =
  | { path: string; state: "loading" }
  | { path: string; state: "text"; content: string }
  | { path: string; state: "cannot" };

/** The file `path` as the panel shows it: its text, or that it can't. */
async function readForPanel(path: string): Promise<Shown> {
  if (isNeverText(path)) return { path, state: "cannot" };
  try {
    // The editor's own read: binary, not UTF-8 and over 5 MB are refused
    // there; the panel's cap is 1 MB.
    const content = await invoke<string>("fs_read_text_file", { path });
    return fitsReading(content) ? { path, state: "text", content } : { path, state: "cannot" };
  } catch {
    return { path, state: "cannot" };
  }
}

/** The panel: header (folders, name, Open in Code, ×) and the file, read
 *  only. Plain DOM — never a second editor. */
function ReadingPanel({
  workspaceId,
  cwd,
  target,
  whole,
  half,
  style,
}: {
  workspaceId: string;
  cwd: string;
  target: ReadingTarget;
  whole: boolean;
  half?: "left" | "right";
  style?: CSSProperties;
}) {
  const rootRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [shown, setShown] = useState<Shown>({ path: target.path, state: "loading" });
  const path = target.path;
  const close = () => useUi.getState().closeReadingPanel(workspaceId);

  // Esc with the focus in the panel closes it, and goes no further: not to a
  // terminal, an expanded tile or anything else listening.
  useEscapeFirst(true, rootRef, close);

  // Read on a new file; read again when it changes on disk (the session
  // editing it) and when the window comes back. A later read wins.
  useEffect(() => {
    let cancelled = false;
    let seq = 0;
    const read = () => {
      const mine = ++seq;
      void readForPanel(path).then((next) => {
        if (cancelled || mine !== seq) return;
        setShown((cur) =>
          cur.path === next.path && cur.state === "text" && next.state === "text" && cur.content === next.content
            ? cur
            : next,
        );
      });
    };
    setShown((cur) => (cur.path === path ? cur : { path, state: "loading" }));
    read();
    let unlisten: (() => void) | null = null;
    onFileChange((e) => {
      if (e.workspaceId !== workspaceId || !samePath(e.path, path)) return;
      if (e.kind === "removed") {
        ++seq;
        setShown({ path, state: "cannot" });
        return;
      }
      read();
    })
      .then((u) => {
        if (cancelled) u();
        else unlisten = u;
      })
      .catch(() => {});
    window.addEventListener("focus", read);
    return () => {
      cancelled = true;
      unlisten?.();
      window.removeEventListener("focus", read);
    };
  }, [workspaceId, path]);

  const markdown = isMarkdownPath(path);
  const text = shown.path === path && shown.state === "text" ? shown.content : null;

  // To the line the link carried, once per open (a refresh keeps the place).
  const scrolledFor = useRef<number | null>(null);
  const ready = text !== null;
  useEffect(() => {
    if (!ready || scrolledFor.current === target.nonce) return;
    const body = bodyRef.current;
    if (!body) return;
    scrolledFor.current = target.nonce;
    const row = target.line && !markdown ? body.querySelector<HTMLElement>(`[data-line="${target.line}"]`) : null;
    body.scrollTop = row ? Math.max(0, row.offsetTop - body.clientHeight / 3) : 0;
  }, [ready, target.nonce, target.line, markdown]);

  const { folders, name } = pathCrumbs(path, cwd);
  let body: ReactNode = null;
  if (shown.path === path && shown.state === "cannot") {
    body = <p className="ux-reading-cant">{CANT_SHOW}</p>;
  } else if (text !== null && markdown) {
    // An agent wrote it: the strict renderer (no fetch, no form, no inline
    // style), as a reviewer's words are drawn.
    body = (
      <div className="ux-reading-md">
        <MarkdownText text={text} />
      </div>
    );
  } else if (text !== null) {
    body = <CodeRows content={text} line={target.line} />;
  }

  return (
    <aside
      ref={rootRef}
      className={whole ? "ux-reading-panel ux-reading-panel--whole" : "ux-reading-panel"}
      data-half={half}
      style={style}
      aria-label={name}
      tabIndex={-1}
      data-reading-panel={workspaceId}
    >
      <div className="ux-reading-head">
        {folders.length > 0 && <span className="ux-reading-crumb">{`${folders.join(" / ")} /`}</span>}
        <span className="ux-reading-name" title={path}>
          {name}
        </span>
        <span className="ux-reading-gap" />
        <CBtn size="sm" onClick={() => void openFileAtLine(workspaceId, path, target.line, target.col)}>
          {OPEN_IN_CODE}
        </CBtn>
        <CIcon icon="close" aria-label={CLOSE_READING} title={CLOSE_READING} onClick={close} />
      </div>
      <div ref={bodyRef} className="ux-reading-body" tabIndex={0}>
        {body}
      </div>
      {text !== null && !markdown && <div className="ux-reading-note">{READ_ONLY_NOTE}</div>}
    </aside>
  );
}

/** A text file as numbered rows, the link's line marked (a neutral
 *  background, no coloured edge). A long file draws only the rows around it. */
function CodeRows({ content, line }: { content: string; line?: number }) {
  const lines = content.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  const { first, last } = rowWindow(lines.length, line);
  const rows: ReactNode[] = [];
  for (let n = first; n <= last; n += 1) {
    const at = n === line;
    rows.push(
      <div key={n} className={at ? "ux-reading-row ux-reading-row--at" : "ux-reading-row"} data-line={n} aria-current={at || undefined}>
        <span className="ux-reading-ln" aria-hidden>
          {n}
        </span>
        <span className="ux-reading-text">{lines[n - 1].replace(/\r$/, "")}</span>
      </div>,
    );
  }
  return <div className="ux-reading-code">{rows}</div>;
}
