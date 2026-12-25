// A hidden workspace's terminals draw nothing, and their last output is drawn
// as the workspace comes back, before the frame.
//
// `.tile-grid-host.hidden` (App.css) moves the host out of the window, so
// xterm 6 pauses its renderer. Three things are left, and xterm offers no
// public way to them:
//  - at every line that scrolls, xterm repaints the selection — all the rows —
//    without looking at the pause (`RenderService.handleSelectionChanged`);
//  - once back, it draws a frame late (its observer answers after the frame);
//  - a DOM renderer made where nothing has a size (WebGL let go as another
//    workspace opens on its Board: `.center-mode-host.hidden` is `display:
//    none`) measures its letters 0 wide and spaces them by a whole cell: an
//    idle terminal came back twice as wide until WebGL loaded.
//
// So this reaches into xterm's render service, as the fit addon does. Every
// field is checked first: with an xterm that no longer has them nothing is
// changed, the terminals are drawn as xterm draws them. To take the whole
// thing out: this file, its two uses in Terminal.tsx, the transform in App.css.

type Point = [number, number] | undefined;
interface DomRenderer {
  handleSelectionChanged(start: Point, end: Point, column: boolean): void;
  handleCharSizeChanged(): void;
  dimensions?: { css?: { cell?: { width: number } } };
  /** The DOM renderer's only. */
  _rowContainer?: HTMLElement;
}
interface RenderService {
  _isPaused: boolean;
  _needsFullRefresh: boolean;
  _needsSelectionRefresh: boolean;
  _selectionState: { start: Point; end: Point; columnSelectMode: boolean };
  _pausedResizeTask: { flush(): void };
  _renderer: { value?: DomRenderer };
  _handleIntersectionChange(entry: IntersectionObserverEntry): void;
  handleSelectionChanged(start: Point, end: Point, column: boolean): void;
}
interface Core {
  _renderService?: RenderService;
  coreService?: { decPrivateModes?: { synchronizedOutput?: boolean } };
}

function renderServiceOf(term: object): RenderService | null {
  const s = (term as { _core?: Core })._core?._renderService;
  return s &&
    typeof s._isPaused === "boolean" &&
    typeof s._needsFullRefresh === "boolean" &&
    typeof s._needsSelectionRefresh === "boolean" &&
    typeof s._selectionState === "object" &&
    typeof s._pausedResizeTask?.flush === "function" &&
    typeof s._renderer === "object" &&
    typeof s.handleSelectionChanged === "function" &&
    typeof s._handleIntersectionChange === "function"
    ? s
    : null;
}

/** Letters measured with no size to measure are measured again, and all rows
 *  wait to be drawn. */
function remeasure(service: RenderService): boolean {
  const renderer = service._renderer.value;
  const cell = renderer?.dimensions?.css?.cell?.width ?? 0;
  // The spacing is the cell less the letter: never a whole cell.
  const spacing = parseFloat(renderer?._rowContainer?.style.letterSpacing ?? "");
  if (!renderer || !(cell > 0) || !(spacing > cell * 0.9)) return false;
  renderer.handleCharSizeChanged();
  service._needsFullRefresh = true;
  return true;
}

/** After `open()`: while xterm is paused a selection repaint waits for the
 *  next real one, which xterm makes in full once the terminal is back. */
export function holdHiddenDraws(term: object): void {
  const service = renderServiceOf(term);
  if (!service) return;
  const draw = service.handleSelectionChanged;
  service.handleSelectionChanged = function (start, end, columnSelectMode) {
    if (!service._isPaused) return draw.call(service, start, end, columnSelectMode);
    service._selectionState = { start, end, columnSelectMode };
    service._needsSelectionRefresh = true;
    service._needsFullRefresh = true;
  };
  // Terminals chosen in a workspace that opened on its Board.
  const seen = service._handleIntersectionChange;
  service._handleIntersectionChange = function (entry) {
    if (entry.isIntersecting) remeasure(service);
    seen.call(service, entry);
  };
}

/** The workspace is shown again: what was printed meanwhile is drawn now,
 *  before the frame, rather than one frame after the old screen. */
export function drawShown(term: object): void {
  const service = renderServiceOf(term);
  if (!service || (!remeasure(service) && !service._isPaused) || !service._needsFullRefresh) return;
  // A frame the program is still sending is not shown half done (xterm's own
  // rule); its end draws it, or xterm's one-second limit when the program
  // died without ending it: until then the old screen stays.
  if ((term as { _core?: Core })._core?.coreService?.decPrivateModes?.synchronizedOutput) return;
  try {
    service._pausedResizeTask.flush();
    const { start, end, columnSelectMode } = service._selectionState;
    service._renderer.value?.handleSelectionChanged(start, end, columnSelectMode);
  } catch {
    // xterm draws it itself, a frame later.
  }
}
