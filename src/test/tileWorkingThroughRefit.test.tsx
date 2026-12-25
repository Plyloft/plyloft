// "Working · 21s" started over at 0 about 3 s after Compare was turned on
// during a Codex turn. Its bar refits the tiles, and refits them again when
// the reason row ("Codex is working…") comes: nothing the turn printed in the
// two redraw windows counted, so the tile read Ready for a moment (Codex
// shows its box, and no status row, while it streams an answer).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Terminal } from "../components/Terminal";
import { factsOfTile, tileReady } from "../store/compareActions";
import { useCompare } from "../store/compareStore";
import { useTiles } from "../store/tileStore";
import { useWorkspaces } from "../store/workspaceStore";
import { setPlatformForTests } from "../lib/platform";
import { tileScreenNow } from "../lib/tileScreen";
import { act, renderUi } from "./render";

const grid = vi.hoisted(() => ({ cols: 56, rows: 42 }));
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
beforeEach(() => {
  setPlatformForTests("mac");
  Object.assign(grid, { cols: 56, rows: 42 });
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { moved = () => act(callback); }
    observe() {}
    disconnect() {}
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setPlatformForTests(null);
});

const settle = async (ms: number) => {
  for (let t = 0; t < ms; t += 20) await act(async () => void (await vi.advanceTimersByTimeAsync(20)));
};
const refit = (rows: number) => { grid.rows = rows; moved(); };
const compare = (on: boolean, workspaceId = "ws") => act(() => useCompare.getState().setOn(workspaceId, on));

/** A Codex tile that has streamed an answer for 8 s. */
async function streaming() {
  act(() => useWorkspaces.setState({ activeId: "ws" } as never));
  let id = "";
  const view = renderUi(
    <Terminal cmd="codex" cli="codex" workspaceId="ws" readiness="codex" screenTileId="t1" onPtyId={(got) => (id = got)} />,
    { fakeTimers: true, fixtures: { pty_spawn: (args: Record<string, unknown>) => args.id, pty_resize: null } },
  );
  view.tauri.allowUnhandled();
  await settle(100);
  const started = { id: "t1", ptyId: id, kind: "codex", cmd: "codex", args: [], label: "codex 1", status: "running", startedAt: Date.now() };
  act(() => useTiles.setState({ byWorkspace: { ws: { tiles: [started], expandedTileId: null, detailTileId: null } } } as never));
  const words: string[] = [];
  const draw = (footer = "  ← for agents · esc to interrupt", status = "") => {
    const lines: string[] = [];
    for (let i = 0; i < words.length; i += 6) lines.push(`  ${words.slice(i, i + 6).join(" ")}`);
    const screen = ["\x1b[H\x1b[2J› Write 40 lines", "", ...lines.slice(10 - grid.rows), status, "", "› Ask Codex to do anything", "", "  gpt low · ~/x", footer];
    act(() => view.tauri.emit("pty://data", { id, data: Array.from(new TextEncoder().encode(screen.join("\r\n"))), offset: 0 }));
  };
  const tile = () => useTiles.getState().byWorkspace.ws.tiles[0];
  let wasReady = false;
  const stream = async (ms: number) => {
    for (let t = 0; t < ms; t += 100) {
      words.push(`word${words.length}`);
      draw();
      await settle(100);
      wasReady ||= tileReady(tile(), Date.now()) === true || factsOfTile(tile(), tileScreenNow("t1")).working !== true;
    }
  };
  await stream(8_000);
  const since = tile().readiness!.leftReadyAt;
  wasReady = false;
  const reset = () => { wasReady = false; };
  return { tile, draw, stream, since, reset, wasReady: () => wasReady };
}

describe("a tile that is working", () => {
  for (const gap of [300, 800, 1_400]) {
    it(`keeps its time when Compare's bar refits it twice, ${gap} ms apart`, async () => {
      const t = await streaming();
      compare(true);
      refit(40);
      await t.stream(gap);
      refit(38);
      await t.stream(5_000);
      expect(t.tile().readiness!.leftReadyAt).toBe(t.since);
      expect(t.wasReady()).toBe(false); // nor could Compare write into it
    });
  }

  it("keeps the time of a turn that starts while the refit is redrawn", async () => {
    const t = await streaming();
    t.draw("  ? for shortcuts");
    await settle(8_000);
    expect(tileReady(t.tile(), Date.now())).toBe(true);
    compare(false);
    refit(40);
    await settle(100);
    for (let s = 0; s < 3; s++) {
      t.draw("  ? for shortcuts", `• Working (${s}s • esc to interrupt)`);
      await settle(200);
    }
    const since = t.tile().readiness!.leftReadyAt;
    expect(tileReady(t.tile(), Date.now())).toBe(false);
    t.reset();
    await t.stream(5_000);
    expect(t.wasReady()).toBe(false);
    expect(t.tile().readiness!.leftReadyAt).toBe(since);
  });

  it("keeps it when Compare goes off and on again, here and in another workspace", async () => {
    const t = await streaming();
    for (const on of [true, false, true, false]) {
      compare(on);
      refit(on ? 40 : 42);
      await t.stream(900);
    }
    compare(true, "other");
    act(() => useWorkspaces.setState({ activeId: "other" } as never));
    refit(39); // the window moved while it was hidden
    await t.stream(700);
    act(() => useWorkspaces.setState({ activeId: "ws" } as never));
    refit(42);
    await t.stream(4_000);
    expect(t.tile().readiness!.leftReadyAt).toBe(t.since);
    expect(t.wasReady()).toBe(false);
  });

  it("still reads Ready soon after its turn ends, and stays so through a refit's redraw", async () => {
    const t = await streaming();
    t.draw("  ? for shortcuts");
    refit(40); // the bar's reason row goes as the turn ends
    t.draw("  ? for shortcuts");
    await settle(3_000);
    expect(tileReady(t.tile(), Date.now())).toBe(true);
    for (const rows of [38, 36, 40]) {
      refit(rows);
      t.draw("  ? for shortcuts");
      await settle(700);
      expect(tileReady(t.tile(), Date.now())).toBe(true);
    }
  });
});
