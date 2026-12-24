// A hidden workspace's terminals draw nothing, and their last output is drawn
// as the workspace comes back, before the frame.
//
// `.tile-grid-host.hidden` (App.css) moves the host out of the window, so
// xterm 6 pauses its renderer. Two things are left, and xterm offers no public
// way to either:
//  - at every line that scrolls, xterm repaints the selection — all the rows —
//    without looking at the pause (`RenderService.handleSelectionChanged`);
//  - once back, it draws a frame late (its observer answers after the frame).
//
// So this reaches into xterm's render service, as the fit addon does. Every
// field is checked first: with an xterm that no longer has them nothing is
// changed, the terminals are drawn as xterm draws them. To take the whole
// thing out: this file, its two uses in Terminal.tsx, the transform in App.css.

type Point = [number, number] | undefined;
interface RenderService {
  _isPaused: boolean;
  _needsFullRefresh: boolean;
  _needsSelectionRefresh: boolean;
  _selectionState: { start: Point; end: Point; columnSelectMode: boolean };
  _pausedResizeTask: { flush(): void };
  _renderer: { value?: { handleSelectionChanged(start: Point, end: Point, column: boolean): void } };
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
    typeof s.handleSelectionChanged === "function"
    ? s
    : null;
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
}

/** The workspace is shown again: what was printed meanwhile is drawn now,
 *  before the frame, rather than one frame after the old screen. */
export function drawShown(term: object): void {
  const service = renderServiceOf(term);
  if (!service?._isPaused || !service._needsFullRefresh) return;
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
