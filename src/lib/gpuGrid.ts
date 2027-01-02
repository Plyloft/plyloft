// How many columns and rows a tile has, the same whichever renderer draws it.
//
// xterm's two renderers don't have the same cell: WebGL rounds the character's
// width down to whole device pixels, the DOM renderer keeps its fraction (at
// 12 px on a Retina screen about 7.0 and 7.2 px: 56 columns or 54). Only the
// workspace on screen has WebGL, back 60–300 ms after a switch, so a tile
// fitted meanwhile told its program a size that lasted a moment, then another:
// two redraws of every AI in the workspace, with pieces of the narrow one left
// in Claude's scrollback. So a tile is always fitted to the WebGL cell, which
// follows from the measured character alone (`WebglRenderer._updateDimensions`),
// unless WebGL is known not to work there.
//
// It reads xterm's own fields, as the fit addon does; without them the size
// is the fit addon's.

interface Cell {
  width: number;
  height: number;
}
interface Core {
  _charSizeService?: { width: number; height: number };
  _coreBrowserService?: { dpr: number };
  _renderService?: { dimensions?: { css?: { cell?: Cell } }; clear(): void };
}
interface Term {
  cols: number;
  rows: number;
  options: { letterSpacing?: number; lineHeight?: number };
  resize(cols: number, rows: number): void;
}
interface Fit {
  proposeDimensions(): { cols: number; rows: number } | undefined;
}

const coreOf = (term: object) => (term as { _core?: Core })._core;

/** The cell the WebGL renderer has, or will have, in CSS pixels. */
export function gpuCell(term: Term): Cell | null {
  const core = coreOf(term);
  const char = core?._charSizeService;
  const dpr = core?._coreBrowserService?.dpr;
  // An xterm without these fields (or not measured yet): not known.
  if (typeof char?.width !== "number" || typeof char.height !== "number" || typeof dpr !== "number") return null;
  const width = Math.floor(char.width * dpr) + Math.round(term.options.letterSpacing ?? 0);
  const height = Math.floor(Math.ceil(char.height * dpr) * (term.options.lineHeight ?? 1));
  return dpr > 0 && width > 0 && height > 0 ? { width: width / dpr, height: height / dpr } : null;
}

/** The grid that fits the tile's box; null when it has no size to fit. `gpu`:
 *  WebGL draws the tile or is on its way. */
export function gridFor(term: Term, fit: Fit, gpu: boolean): { cols: number; rows: number } | null {
  const cell = gpu ? coreOf(term)?._renderService?.dimensions?.css?.cell : undefined;
  const wanted = cell && gpuCell(term);
  let dims: ReturnType<Fit["proposeDimensions"]>;
  if (cell && wanted) {
    // The addon divides the box by this cell: lent for the one call.
    const { width, height } = cell;
    try {
      if (width && height) Object.assign(cell, wanted);
      dims = fit.proposeDimensions();
    } finally {
      Object.assign(cell, { width, height });
    }
  } else dims = fit.proposeDimensions();
  return dims && !Number.isNaN(dims.cols) && !Number.isNaN(dims.rows) ? dims : null;
}

/** `FitAddon.fit()`, to {@link gridFor}'s grid. */
export function fitGrid(term: Term, fit: Fit, gpu: boolean): void {
  const dims = gridFor(term, fit, gpu);
  if (!dims || (dims.cols === term.cols && dims.rows === term.rows)) return;
  coreOf(term)?._renderService?.clear();
  term.resize(dims.cols, dims.rows);
}

/** Runs now, and each time the window goes to a screen of another density:
 *  the cell is whole device pixels. */
export function onEachPixelRatio(run: () => void): () => void {
  let drop = () => {};
  const now = () => {
    drop();
    const same = window.matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`);
    same?.addEventListener("change", now);
    drop = () => same?.removeEventListener("change", now);
    run();
  };
  now();
  return () => drop();
}
