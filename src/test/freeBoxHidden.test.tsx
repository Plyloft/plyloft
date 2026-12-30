// 1.191.0: a chat under which something always changes (a clock in the person's
// status line, Codex's moving dots) is known to be free also where the window's
// timers come late or the page was held, and never while a turn is drawn, or
// waits to be drawn. The real xterm, the PTY's own id, and the pieces both CLIs
// really print at rest (`fixtures/printsAtRest.json`).
import { afterEach, describe, expect, it, vi } from "vitest";
import { Terminal } from "../components/Terminal";
import { tileScreenNow } from "../lib/tileScreen";
import { useTiles, type Tile } from "../store/tileStore";
import { act, renderUi } from "./render";
import recorded from "./fixtures/printsAtRest.json";

vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: class { constructor() { throw new Error("no WebGL here"); } } }));
vi.mock("@xterm/addon-image", () => ({ ImageAddon: class { activate() {} dispose() {} } }));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    term?: { resize(cols: number, rows: number): void };
    activate(term: { resize(cols: number, rows: number): void }) { this.term = term; }
    fit() { this.term?.resize(recorded.cols, recorded.screenRows); }
    proposeDimensions() { return { cols: recorded.cols, rows: recorded.screenRows }; }
    dispose() {}
  },
}));

type Cli = "claude" | "codex";
const enc = new TextEncoder();
const bytes = (text: string) => Array.from(enc.encode(text));
const rest = (cli: Cli) => recorded[cli].pieces.map((p) => ({ at: p.at, data: Array.from(atob(p.b64), (c) => c.charCodeAt(0)) }));
/** COMPOSED: a turn's row above the box, and that row as it was. */
const turnRow = { claude: 11, codex: 37 };
const drawRow = (cli: Cli, text: string) => bytes(`\x1b7\x1b[${turnRow[cli]};1H\x1b[0m${text}\x1b[K\x1b8`);
const work = (cli: Cli) => drawRow(cli, cli === "claude" ? "✳ Pondering… (3s · esc to interrupt)" : "• Working (2s • esc to interrupt)");
const over = (cli: Cli) => drawRow(cli, recorded[cli].rows[turnRow[cli] - 1]);

const undo: (() => void)[] = [];
afterEach(() => {
  undo.splice(0).reverse().forEach((f) => f());
  vi.useRealTimers();
  act(() => useTiles.setState({ byWorkspace: {} }));
});

/** A window nobody sees: nothing for the next frame, and timers only on every
 *  `step` ms. */
function hidden(step: number) {
  const [raf, timer] = [window.requestAnimationFrame, window.setTimeout];
  undo.push(() => {
    window.requestAnimationFrame = globalThis.requestAnimationFrame = raf;
    window.setTimeout = globalThis.setTimeout = timer as never;
  });
  window.requestAnimationFrame = globalThis.requestAnimationFrame = (() => 1) as never;
  const late = (run: () => void, ms = 0, ...rest: unknown[]) =>
    (timer as (...a: unknown[]) => unknown)(run, Math.ceil((Date.now() + Math.max(ms, 1)) / step) * step - Date.now(), ...rest);
  window.setTimeout = globalThis.setTimeout = late as never;
}

async function start(cli: Cli, step = 0, phase = 0) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame", "Date"], now: 1_800_000_000_000 + phase });
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const tile = { id: "t1", kind: cli, title: cli, ptyId: null, status: "running" } as unknown as Tile;
  act(() => useTiles.setState({ byWorkspace: { ws: { tiles: [tile], expandedTileId: null, detailTileId: null } } }));
  let id = "";
  const view = renderUi(<Terminal cmd={cli} cli={cli} workspaceId="ws" readiness={cli} screenTileId="t1" />, {
    fixtures: { pty_spawn: (args: Record<string, unknown>) => (id = String(args.id)), cli_fresh_check: null, pty_resize: null, pty_write: null, tile_screen_block: null, terminal_tile_title: null },
  });
  undo.push(() => view.unmount());
  view.tauri.allowUnhandled();
  for (let i = 0; i < 100 && !id; i++) await pass(10);
  await pass(20);
  act(() => useTiles.setState({ byWorkspace: { ws: { tiles: [{ ...tile, ptyId: id }], expandedTileId: null, detailTileId: null } } }));
  let offset = 0;
  const emit = (data: number[]) => { view.tauri.emit("pty://data", { id, data, offset }); offset += data.length; };
  const { rows, cursor } = recorded[cli];
  // Codex's own words in its empty box are dim.
  const drawn = rows.map((row) => (row.startsWith("›") ? `›\x1b[2m${row.slice(1)}\x1b[0m` : row));
  act(() => emit([...bytes(`\x1b[2J\x1b[H${drawn.join("\r\n")}\x1b[${cursor[0]};${cursor[1]}H`), ...work(cli)]));
  await pass(300);
  if (step) hidden(step);
  const free = () => useTiles.getState().getTileByPtyId(id)?.promptBoxIdle === true;
  return { emit, pass, free };
}
type Chat = Awaited<ReturnType<typeof start>>;

/** The recorded pieces, again and again, for `ms`; `each` before every one.
 *  `every`: one each so many ms, not as recorded. When the box was first known
 *  to be free, else null. */
async function play(chat: Chat, cli: Cli, ms: number, each?: (at: number) => void, every?: number): Promise<number | null> {
  const pieces = rest(cli).map((p, i) => (every ? { ...p, at: i * every } : p));
  const loop = pieces[pieces.length - 1].at + 150;
  let known: number | null = null;
  let at = 0;
  for (let n = 0; at < ms; n++) {
    const next = Math.floor(n / pieces.length) * loop + pieces[n % pieces.length].at;
    if (next > at) await chat.pass(next - at);
    at = next;
    if (known === null && chat.free()) known = at;
    act(() => { each?.(at); chat.emit(pieces[n % pieces.length].data); });
  }
  return known;
}

// macOS slows a hidden window's timers to one a second; five is a page that
// only wakes for the backend's tick.
const TIMERS = [["shown", 0], ["hidden", 1000], ["hidden, woken every five seconds", 5000]] as const;

describe.each(["claude", "codex"] as const)("%s, never still", (cli) => {
  it.each(TIMERS)("is known to be free, %s", async (_name, step) => {
    // Wherever the late timers fall between two pieces.
    for (const phase of [0, 150, 300, 450, 600, 750, 900, 2500, 4900]) {
      const chat = await start(cli, step, phase);
      act(() => chat.emit(over(cli)));
      const known = await play(chat, cli, 21_000);
      expect(tileScreenNow("t1")).toMatchObject({ promptIdle: true, draft: false });
      expect(known, `from ${phase} ms`).not.toBeNull();
      expect(known!, `from ${phase} ms`).toBeLessThan(step === 5000 ? 10_000 : step === 1000 ? 5_000 : 2_000);
      undo.splice(0).reverse().forEach((f) => f());
    }
  }, 60_000);

  it.each(TIMERS)("isn't, with a turn drawn for a moment now and then, %s", async (_name, step) => {
    // Free for 600 ms at most. A piece every 100 ms: a second of silence is
    // the settled scan's, and says free by itself.
    for (const gap of [200, 300, 500]) {
      const chat = await start(cli, step);
      let last = -Infinity;
      const known = await play(chat, cli, 12_000, (at) => {
        if (at - last < gap) return;
        last = at;
        chat.emit(work(cli));
        chat.emit(over(cli));
      }, 100);
      expect(known !== null || chat.free(), `every ${gap} ms`).toBe(false);
      undo.splice(0).reverse().forEach((f) => f());
    }
  }, 60_000);

  it.each(["before the output that waited", "after it"])("isn't, where the page was held for two seconds and looks %s", async (order) => {
    const chat = await start(cli);
    act(() => chat.emit(over(cli)));
    await play(chat, cli, 400, undefined, 100);
    expect(chat.free()).toBe(false);
    vi.setSystemTime(Date.now() + 2000);
    // A turn began and ended meanwhile, and another goes on.
    const waited = () => act(() => { chat.emit(work(cli)); chat.emit(over(cli)); chat.emit(work(cli)); chat.emit(over(cli)); });
    if (order === "after it") waited();
    await chat.pass(310);
    expect(chat.free()).toBe(false);
    if (order !== "after it") waited();
    await chat.pass(310);
    expect(chat.free()).toBe(false);
  }, 30_000);
});
