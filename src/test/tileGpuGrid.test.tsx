// A tile tells its program one size, not a passing one: the renderer that
// stands in while WebGL is away has wider cells, and an AI redraws its whole
// screen at every size. The cells are the real ones of 12 px text on a Retina
// screen; what WebKit really measures: scripts/perf/renderer-grid.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Terminal } from "../components/Terminal";
import { fitGrid, gpuCell, gridFor } from "../lib/gpuGrid";
import { useWorkspaces } from "../store/workspaceStore";
import { act, renderUi, waitFor } from "./render";

const s = vi.hoisted(() => ({ box: 400, webgl: true, dom: { width: 7.224, height: 14 }, gpu: { width: 7, height: 14 }, loaded: 0, lose: () => {} }));
type Cells = { _core: { _renderService: { dimensions: { css: { cell: { width: number; height: number } } } } } };
vi.mock("@xterm/xterm", async (original) => {
  const real = await original<typeof import("@xterm/xterm")>();
  class Measured extends real.Terminal {
    open() {
      Object.assign((this as unknown as Cells)._core, {
        _charSizeService: { ...s.dom, hasValidSize: true, measure() {} },
        _coreBrowserService: { dpr: 2 },
        _renderService: new Proxy({ dimensions: { css: { cell: { ...s.dom } } } }, { get: (of, key) => Reflect.get(of, key) ?? (() => {}) }),
      });
    }
    focus() {}
  }
  return { ...real, Terminal: Measured };
});
const cellOf = (term: unknown) => (term as Cells)._core._renderService.dimensions.css.cell;
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    term: unknown;
    activate(term: unknown) { this.term = term; }
    proposeDimensions() {
      const cell = cellOf(this.term);
      return { cols: Math.floor(s.box / cell.width), rows: Math.floor(280 / cell.height) };
    }
    dispose() {}
  },
}));
vi.mock("@xterm/addon-webgl", () => ({
  WebglAddon: class {
    term: unknown;
    activate(term: unknown) {
      if (!s.webgl) throw new Error("no WebGL");
      this.term = term;
      Object.assign(cellOf(term), s.gpu);
      s.loaded += 1;
    }
    dispose() { if (this.term) Object.assign(cellOf(this.term), s.dom); }
    onContextLoss(lost: () => void) { s.lose = lost; return { dispose() {} }; }
  },
}));
vi.mock("@xterm/addon-image", () => ({ ImageAddon: class { activate() {} dispose() {} } }));

let moved: () => void = () => {};
beforeEach(() => {
  Object.assign(s, { box: 400, webgl: true, loaded: 0 });
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { moved = () => act(callback); }
    observe() {}
    disconnect() {}
  });
});
afterEach(() => vi.unstubAllGlobals());

const show = (activeId: string) => act(() => useWorkspaces.setState({ activeId } as never));
async function mounted() {
  show("ws");
  let ready = false;
  let spawn: Record<string, unknown> = {};
  const view = renderUi(<Terminal cmd="zsh" workspaceId="ws" readiness="shell" onPtyId={() => (ready = true)} />, {
    fixtures: { pty_spawn: (args: Record<string, unknown>) => (spawn = args).id, pty_resize: null },
  });
  view.tauri.allowUnhandled();
  await waitFor(() => expect(ready).toBe(true));
  await act(async () => {});
  const sizes = () => view.tauri.callsOf("pty_resize").filter((c) => c.args.id === spawn.id).map((c) => c.args.cols);
  return { spawnedAt: spawn.cols, sizes };
}
const settled = () => act(async () => { await new Promise((r) => setTimeout(r, 350)); });

describe("the size a tile's program hears", () => {
  it("is one through a start, a switch away and back, and a layout change meanwhile", async () => {
    const { spawnedAt, sizes } = await mounted();
    expect(spawnedAt).toBe(57); // 400 / 7, WebGL's cell, before WebGL is there
    moved();
    await settled();
    expect(s.loaded).toBe(1);
    show("other");
    moved();
    show("ws");
    moved(); // before WebGL is back
    await settled();
    expect(s.loaded).toBe(2);
    expect(sizes()).toEqual([]);
    s.box = 360;
    show("other");
    moved(); // the window got narrower while the tile was hidden
    show("ws");
    moved();
    await settled();
    expect(sizes()).toEqual([51]);
  });

  it("is the DOM renderer's where WebGL is lost or doesn't load", async () => {
    const first = await mounted();
    await settled();
    act(() => s.lose());
    expect(first.sizes()).toEqual([55]); // 400 / 7.224
    s.webgl = false;
    const second = await mounted();
    await settled();
    expect(second.sizes()).toEqual([55]);
    // The next tile knows: right from its start.
    const third = await mounted();
    expect(third.spawnedAt).toBe(55);
    await settled();
    expect(third.sizes()).toEqual([]);
  });
});

describe("the WebGL cell", () => {
  const term = (dpr: number, width: number, height: number) => ({
    cols: 80, rows: 24, options: { letterSpacing: 0, lineHeight: 1.2 }, resize: vi.fn(),
    _core: {
      _charSizeService: { width, height }, _coreBrowserService: { dpr },
      _renderService: { dimensions: { css: { cell: { width, height } } }, clear: vi.fn() },
    },
  });
  it("is whole device pixels", () => {
    expect(gpuCell(term(2, 7.224, 14.1))).toEqual({ width: 7, height: 17 });
    expect(gpuCell(term(1, 7.224, 14.1))).toEqual({ width: 7, height: 18 });
    expect(gpuCell(term(1.5, 7.224, 14))!.width).toBeCloseTo(10 / 1.5);
  });
  it("is lent to the fit addon and given back, also when it throws", () => {
    const t = term(2, 7.224, 14.1);
    const cell = t._core._renderService.dimensions.css.cell;
    expect(gridFor(t, { proposeDimensions: () => ({ cols: Math.floor(400 / cell.width), rows: 9 }) }, true)).toEqual({ cols: 57, rows: 9 });
    expect(() => gridFor(t, { proposeDimensions: () => { throw new Error("x"); } }, true)).toThrow();
    expect(cell).toEqual({ width: 7.224, height: 14.1 });
  });
  it("is left out with an xterm that hasn't these fields, and nothing is set with no box", () => {
    const plain = { cols: 80, rows: 24, options: {}, resize: vi.fn() };
    fitGrid(plain, { proposeDimensions: () => ({ cols: 90, rows: 20 }) }, true);
    expect(plain.resize).toHaveBeenCalledWith(90, 20);
    fitGrid(plain, { proposeDimensions: () => ({ cols: NaN, rows: NaN }) }, true);
    fitGrid(plain, { proposeDimensions: () => undefined }, true);
    expect(plain.resize).toHaveBeenCalledOnce();
  });
});
