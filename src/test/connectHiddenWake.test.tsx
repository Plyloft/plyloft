// A window nobody sees slows its timers to one a second, and draws nothing.
// The end of a chat's turn came there in one piece (a real team, 2026-12-29):
// what the tile keeps of its screen was read before xterm had parsed it, and
// nothing read it again until the terminal was shown. Real xterm, the rows of
// that screen, and a terminal that is never shown.
import { Terminal as XTerm } from "@xterm/xterm";
import { afterEach, expect, it, vi } from "vitest";
import { Terminal } from "../components/Terminal";
import { chatState } from "../lib/connectTeam";
import { promptFree } from "../store/connectSend";
import { useTiles, type Tile } from "../store/tileStore";
import { act, renderUi } from "./render";

vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: class { constructor() { throw new Error("no WebGL here"); } } }));
vi.mock("@xterm/addon-image", () => ({ ImageAddon: class { activate() {} dispose() {} } }));

const RULE = "─".repeat(78);
const box = (inside: string, footer: string) => [RULE, `❯ ${inside}`, RULE, `  ${footer}`];
const draw = (rows: string[]) => `\x1b[H\x1b[2J${rows.join("\r\n")}`;
const WORKING = draw(["⏺ Bash(git status --short)", "  ⎿  ?? side.txt", "", "✽ Cogitating… (12s · ↓ 310 tokens)", "", ...box("", "⏵⏵ auto mode on · 1 shell · esc to interrupt")]);
const OVER = draw(["  Quando Plyloft mi sveglia per il report su after.txt, verifico il file.", "", "✻ Cogitated for 13s · done 9:59 PM · 1 shell still running", "",
  ...box("\x1b[2mI allowed the side.txt commit in the Codex chat\x1b[22m", "⏵⏵ auto mode on · 1 shell · ↓ to manage")]);

const SECOND = 1000;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  useTiles.setState({ byWorkspace: {} });
});

/** A page nobody sees gets no frame. `slowed`: a timer comes at the next whole
 *  second. `suspended`: none comes at all, and only events and the answers of
 *  the backend run anything (`connect/tick.rs`). */
type Page = "slowed" | "suspended";
let wait: (run: () => void, ms: number) => unknown;
function hidePage(page: Page) {
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  const timer = globalThis.setTimeout;
  wait = timer;
  const late = (run: () => void, ms = 0) => page === "suspended" ? 0
    : timer(run, Math.ceil((Date.now() + Math.max(ms, 1)) / SECOND) * SECOND - Date.now());
  vi.stubGlobal("setTimeout", late);
  window.setTimeout = late as never;
  vi.stubGlobal("requestAnimationFrame", () => 1);
}

async function team(page: Page, prints: string[]) {
  vi.useFakeTimers({ now: 1_798_000_000_000 });
  const plain = window.setTimeout;
  let id = "";
  const at = Date.now();
  useTiles.setState({ byWorkspace: { ws: { tiles: [{ id: "t1", workspaceId: "ws", kind: "claude", label: "claude", cwd: "/code", startedAt: at - 60_000, status: "running", pendingClose: false, expanded: false } as Tile] } } } as never);
  const view = renderUi(<Terminal cmd="claude" cli="claude" workspaceId="ws" screenTileId="t1" readiness="claude" />, {
    fixtures: {
      pty_spawn: (args: Record<string, unknown>) => (id = String(args.id)), tile_screen_block: null, connect_refused: null, connect_page_wait: ({ ms }: { ms: number }) => new Promise((done) => wait(() => done(null), ms)),
      compare_tile_answer: { vendor: "claude", conversation: "known", turn: "done", cut: false },
    },
  });
  view.tauri.allowUnhandled();
  await act(() => vi.advanceTimersByTimeAsync(100));
  useTiles.getState().setPtyId("t1", id);
  hidePage(page);
  let offset = 0;
  for (const text of prints) {
    const data = Array.from(new TextEncoder().encode(text));
    await act(async () => {
      view.tauri.emit("pty://data", { id, data, offset });
      await vi.advanceTimersByTimeAsync(5 * SECOND);
    });
    offset += data.length;
  }
  const next = (length: number) => (offset += length) - length;
  return { ...view, id, next, restore: () => { window.setTimeout = plain; } };
}

it.each(["slowed", "suspended"] as const)("a chat whose turn ended in a window nobody sees can be written to, with its terminal never shown: %s", async (page) => {
  const view = await team(page, [WORKING, OVER]);
  try {
    const free = promptFree(view.id, () => null, true);
    await act(() => vi.advanceTimersByTimeAsync(8 * SECOND));
    expect(await free).toMatchObject({ ok: true });
    expect(view.tauri.callsOf("connect_refused")).toEqual([]);
  } finally {
    view.restore();
    view.unmount();
  }
});

it.each(["slowed", "suspended"] as const)("and one whose turn still runs there can't, and says why once: %s", async (page) => {
  const view = await team(page, [OVER, WORKING]);
  try {
    for (let i = 0; i < 2; i++) {
      const free = promptFree(view.id, () => null, true);
      await act(() => vi.advanceTimersByTimeAsync(8 * SECOND));
      expect((await free).ok).toBe(false);
    }
    expect(view.tauri.callsOf("connect_refused").map((c) => c.args)).toEqual([{ workspaceId: "ws", pty: view.id, why: "working" }]);
  } finally {
    view.restore();
    view.unmount();
  }
});

it("a chat whose output xterm refused is not written to until its program draws the whole screen again", async () => {
  const view = await team("slowed", [OVER]);
  const print = async (text: string) => act(async () => {
    const data = Array.from(new TextEncoder().encode(text));
    view.tauri.emit("pty://data", { id: view.id, data, offset: view.next(data.length) });
    await vi.advanceTimersByTimeAsync(5 * SECOND);
  });
  const free = async () => {
    const asked = promptFree(view.id, () => null, true);
    await act(() => vi.advanceTimersByTimeAsync(8 * SECOND));
    return (await asked).ok;
  };
  const state = () => chatState(useTiles.getState().getTileByPtyId(view.id)!, undefined, Date.now());
  try {
    expect(await free()).toBe(true);
    expect(state()).toBe("background");
    const refuse = vi.spyOn(XTerm.prototype, "write").mockImplementation(() => { throw new Error("write data discarded"); });
    await print("\x1b[HA question that is never drawn");
    expect(refuse).toHaveBeenCalled();
    refuse.mockRestore();
    // The old screen still looks free.
    expect(await free()).toBe(false);
    await print("\x1b[1;1Ha row");
    expect(await free()).toBe(false);
    expect(state()).toBe("unknown");
    expect(view.tauri.callsOf("connect_refused").map((c) => c.args.why)).toEqual(["notDrawn"]);
    await print(OVER);
    expect(await free()).toBe(true);
    expect(state()).toBe("background");
  } finally {
    view.restore();
    view.unmount();
  }
});

it("looking whether a chat is free writes nothing there, also with a name that waits to be typed", async () => {
  // No timer runs: only the look itself could.
  const view = await team("suspended", [OVER]);
  try {
    act(() => useTiles.setState((s) => ({ byWorkspace: { ws: { ...s.byWorkspace.ws, tiles: s.byWorkspace.ws.tiles.map((t) => ({ ...t, pendingCliRename: "Search" })) } } })));
    for (let i = 0; i < 3; i++) {
      const free = promptFree(view.id, () => null, true);
      await act(() => vi.advanceTimersByTimeAsync(8 * SECOND));
      expect(await free).toMatchObject({ ok: true });
    }
    expect(view.tauri.callsOf("pty_write")).toEqual([]);
    expect(useTiles.getState().getTileByPtyId(view.id)?.pendingCliRename).toBe("Search");
  } finally {
    view.restore();
    view.unmount();
  }
});
