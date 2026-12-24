// Load measures of the terminal tiles, run by hand (scripts/perf): the real
// `Terminal` component on the real xterm buffer (never opened: jsdom has no
// layout, so nothing is drawn here — drawing is measured in WebKit by
// scripts/perf/hidden-draw). What it counts holds on any machine; the times
// are this process's, to compare before and after on the same one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { Terminal } from "../../components/Terminal";
import { useCompare } from "../../store/compareStore";
import { useWorkspaces } from "../../store/workspaceStore";
import { setPlatformForTests } from "../../lib/platform";
import { act, renderUi, waitFor } from "../render";

const ROUNDS = Number(process.env.PLY_PERF_ROUNDS ?? 3);

const grid = vi.hoisted(() => ({ cols: 120, rows: 40, fits: 0, lineReads: 0 }));
vi.mock("@xterm/xterm", async (original) => {
  const real = await original<typeof import("@xterm/xterm")>();
  class Unopened extends real.Terminal {
    constructor(options?: ConstructorParameters<typeof real.Terminal>[0]) {
      super({ ...options, cols: grid.cols, rows: grid.rows });
    }
    open() {}
    focus() {}
  }
  return { ...real, Terminal: Unopened };
});
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    term: { cols: number; rows: number; resize(c: number, r: number): void } | null = null;
    activate(term: never) {
      this.term = term;
    }
    proposeDimensions() {
      return { cols: grid.cols, rows: grid.rows };
    }
    fit() {
      grid.fits += 1;
      if (this.term && (this.term.cols !== grid.cols || this.term.rows !== grid.rows)) this.term.resize(grid.cols, grid.rows);
    }
    dispose() {}
  },
}));
vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: class { activate() {} dispose() {} onContextLoss() { return { dispose() {} }; } } }));
vi.mock("@xterm/addon-image", () => ({ ImageAddon: class { activate() {} dispose() {} } }));

const observers = new Set<{ run: () => void }>();
class FakeResizeObserver {
  private targets = new Set<Element>();
  private readonly entry: { run: () => void };
  constructor(callback: ResizeObserverCallback) {
    this.entry = { run: () => { if (this.targets.size) callback([], this as unknown as ResizeObserver); } };
    observers.add(this.entry);
  }
  observe(el: Element) {
    this.targets.add(el);
  }
  unobserve(el: Element) {
    this.targets.delete(el);
  }
  disconnect() {
    this.targets.clear();
    observers.delete(this.entry);
  }
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const ms = (x: number) => Math.round(x * 100) / 100;
function report(name: string, facts: Record<string, unknown>) {
  process.stdout.write(`PERF ${JSON.stringify({ name, ...facts })}\n`);
}
const settle = (n = 0) => act(async () => { await new Promise((r) => setTimeout(r, n)); });

/** `count` tiles of one kind, each spawned under the id it asked for. */
async function tiles(count: number, kind: "shell" | "claude") {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  grid.cols = 120;
  grid.rows = 40;
  act(() => useWorkspaces.setState({ activeId: "ws" } as never));
  const ids: string[] = [];
  const view = renderUi(
    <>
      {Array.from({ length: count }, (_, i) => (
        <Terminal
          key={i}
          cmd={kind === "claude" ? "claude" : "zsh"}
          cli={kind === "claude" ? "claude" : undefined}
          screenTileId={kind === "claude" ? `tile-${i}` : undefined}
          workspaceId="ws"
          readiness={kind}
        />
      ))}
    </>,
    {
      fixtures: {
        pty_spawn: (args: Record<string, unknown>) => {
          const id = String(args.id);
          ids.push(id);
          return id;
        },
        cli_fresh_check: null,
        pty_resize: null,
        pty_kill: null,
        pty_prompt_state: null,
        pty_prompt_idle: false,
        tile_screen_block: null,
      },
    },
  );
  view.tauri.allowUnhandled();
  await waitFor(() => expect(ids).toHaveLength(count));
  await settle(20);
  return { view, ids };
}

/** A packet as Tauri hands it over: a plain array of numbers. */
function packet(bytes: number, seed: number): number[] {
  let text = "";
  for (let n = 0; text.length < bytes; n++) text += `\x1b[32mline ${seed}-${n}\x1b[0m the quick brown fox jumps over the lazy dog\r\n`;
  return Array.from(new TextEncoder().encode(text.slice(0, bytes)));
}

/** The same packet, counting each time somebody turns it into bytes. */
function counted(data: number[], onConvert: () => void): number[] {
  const copy = data.slice();
  Object.defineProperty(copy, Symbol.iterator, {
    get() {
      onConvert();
      return Array.prototype[Symbol.iterator];
    },
  });
  return copy;
}

afterEach(() => {
  setPlatformForTests(null);
  act(() => useCompare.setState({ byWorkspace: {} }));
  vi.unstubAllGlobals();
});

describe("terminals under load", () => {
  // Every tile prints: PACKETS packets of 4 KB each, handed over one by one.
  it.each([1, 5, 15, 30])("output delivery, %i tiles all printing", async (count) => {
    const PACKETS = 40;
    const { view, ids } = await tiles(count, "shell");
    const data = packet(4096, 1);
    let conversions = 0;
    act(() => { for (const id of ids) view.tauri.emit("pty://data", { id, data: counted(data, () => conversions++), offset: 0 }); });
    await settle(60);
    const times: number[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      const started = performance.now();
      act(() => {
        for (let p = 0; p < PACKETS; p++) for (const id of ids) view.tauri.emit("pty://data", { id, data, offset: 0 });
      });
      times.push(performance.now() - started);
      await settle(120);
    }
    const packets = PACKETS * count;
    report("delivery", {
      tiles: count,
      conversionsPerPacket: conversions / count,
      msPer100Packets: ms((median(times) / packets) * 100),
      rounds: times.map(ms),
    });
    view.unmount();
    await settle(20);
  });

  // The screen read after each drawn batch (Compare's clocks; Windows' stamp).
  it.each([
    ["mac", false],
    ["mac", true],
    ["windows", false],
    ["windows", true],
  ] as const)("screen reads per drawn batch, %s, Compare on: %s", async (platform, on) => {
    setPlatformForTests(platform);
    if (on) act(() => useCompare.getState().setOn("ws", true));
    const { BufferLineProbe } = await import("./lineReads");
    const { view, ids } = await tiles(5, "claude");
    const data = packet(1024, 2);
    const BATCHES = 20;
    const perBatch: number[] = [];
    const times: number[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      const probe = BufferLineProbe.start();
      const started = performance.now();
      for (let b = 0; b < BATCHES; b++) {
        act(() => { for (const id of ids) view.tauri.emit("pty://data", { id, data, offset: 0 }); });
        await act(async () => { await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))); });
      }
      times.push(performance.now() - started);
      perBatch.push(probe.stop() / (BATCHES * ids.length));
    }
    report("screenReads", {
      platform,
      compareOn: on,
      rowsReadPerBatch: ms(median(perBatch)),
      rounds: perBatch.map(ms),
      wallMs: times.map(ms),
    });
    view.unmount();
    await settle(20);
  });

  // A window dragged wider: 60 steps, the grid gains a column every 8 (a
  // step is ~1 px, a column ~8 px).
  it("window drag, 15 tiles, 60 steps", async () => {
    const { view } = await tiles(15, "shell");
    act(() => { for (const o of [...observers]) o.run(); });
    const before = view.tauri.callsOf("pty_resize").length;
    grid.fits = 0;
    const started = performance.now();
    for (let step = 1; step <= 60; step++) {
      if (step % 8 === 0) grid.cols += 1;
      act(() => { for (const o of [...observers]) o.run(); });
    }
    const took = performance.now() - started;
    await settle(20);
    report("windowDrag", {
      tiles: 15,
      steps: 60,
      firstSizeSends: before,
      refits: grid.fits,
      ptyResizes: view.tauri.callsOf("pty_resize").length - before,
      neededResizes: 7 * 15,
      wallMs: ms(took),
    });
    view.unmount();
    await settle(20);
  });
});
