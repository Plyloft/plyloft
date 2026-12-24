// A tile tells its PTY the size only when the PTY doesn't have it: not at
// every step of a window drag, and never leaving it at an old one. The
// redraw window around a refit opens either way.
import { afterEach, describe, expect, it, vi } from "vitest";
import { Terminal } from "../components/Terminal";
import { useTiles } from "../store/tileStore";
import { renderUi, act, waitFor } from "./render";

const grid = vi.hoisted(() => ({ cols: 100, rows: 30 }));
vi.mock("@xterm/xterm", async (original) => {
  const real = await original<typeof import("@xterm/xterm")>();
  return { ...real, Terminal: class extends real.Terminal { open() {} focus() {} } };
});
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    term: { resize(c: number, r: number): void } | null = null;
    activate(term: never) { this.term = term; }
    proposeDimensions() { return { ...grid }; }
    fit() { this.term?.resize(grid.cols, grid.rows); }
    dispose() {}
  },
}));
vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: class { activate() {} dispose() {} onContextLoss() { return { dispose() {} }; } } }));
vi.mock("@xterm/addon-image", () => ({ ImageAddon: class { activate() {} dispose() {} } }));

let moved: () => void = () => {};
afterEach(() => vi.unstubAllGlobals());

async function mounted(resize: (args: Record<string, unknown>) => unknown = () => null, beforeSpawnAnswers = () => {}) {
  Object.assign(grid, { cols: 100, rows: 30 });
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { moved = () => act(callback); }
    observe() {}
    disconnect() {}
  });
  const stamped = vi.spyOn(useTiles.getState(), "noteResize");
  let ready = false;
  const view = renderUi(<Terminal cmd="zsh" workspaceId="ws" readiness="shell" onPtyId={() => (ready = true)} />, {
    fixtures: {
      pty_spawn: (args: Record<string, unknown>) => {
        beforeSpawnAnswers();
        return args.id;
      },
      pty_resize: resize,
    },
  });
  view.tauri.allowUnhandled();
  await waitFor(() => expect(ready).toBe(true));
  await act(async () => {});
  const sent = () => view.tauri.callsOf("pty_resize").map((c) => `${c.args.cols}x${c.args.rows}`);
  return { view, sent, stamped };
}

describe("a tile's size", () => {
  it("is sent when it changes, not at every step", async () => {
    const { view, sent, stamped } = await mounted();
    expect(view.tauri.callsOf("pty_spawn")[0].args).toMatchObject({ cols: 100, rows: 30 });
    moved(); // the observer's first call: the size of the spawn
    moved();
    expect(sent()).toEqual([]);
    expect(stamped).toHaveBeenCalledTimes(2);
    grid.cols = 101;
    moved();
    moved();
    grid.rows = 31;
    moved();
    expect(sent()).toEqual(["101x30", "101x31"]);
  });

  it("reaches the PTY when the pane changed while it was being spawned", async () => {
    const { sent } = await mounted(undefined, () => (grid.cols = 90));
    moved();
    expect(sent()).toEqual(["90x30"]);
  });

  it("goes back too, before the PTY answered the way out", async () => {
    const answers: (() => void)[] = [];
    const { sent } = await mounted(() => new Promise<void>((done) => answers.push(done)));
    grid.cols = 101;
    moved();
    grid.cols = 100;
    moved();
    expect(sent()).toEqual(["101x30", "100x30"]);
    await act(async () => answers.forEach((done) => done()));
  });
});
