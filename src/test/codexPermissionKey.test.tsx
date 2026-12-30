// A permission answered with Enter in a Codex tile sends nothing. The tile says
// so with the key (a real team, 2026-12-30: each answered permission left
// Connect unable to wake the chat). Real xterm, the question as Codex drew it.
import { Terminal as XTerm } from "@xterm/xterm";
import { afterEach, expect, it, vi } from "vitest";
import { Terminal } from "../components/Terminal";
import { useTiles, type Tile } from "../store/tileStore";
import { act, renderUi } from "./render";

vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: class { constructor() { throw new Error("no WebGL here"); } } }));
vi.mock("@xterm/addon-image", () => ({ ImageAddon: class { activate() {} dispose() {} } }));

const draw = (rows: string[]) => `\x1b[H\x1b[2J${rows.join("\r\n")}`;
const ASKS = draw(["  Would you like to run the following command?", "", "  $ git status --short", "", "› 1. Yes, proceed (y)",
  "  2. No, and tell Codex what to do differently (esc)", "", "  Press enter to confirm or esc to cancel"]);
const FREE = draw(["• Done.", "", "› Ask Codex to do anything", "", "  GPT-6.3 Astra low"]);

afterEach(() => {
  vi.useRealTimers();
  useTiles.setState({ byWorkspace: {} });
});

async function keys(kind: "codex" | "claude", shown: string, pressed: string[]) {
  vi.useFakeTimers({ now: 1_798_000_000_000 });
  const opened: XTerm[] = [];
  const open = XTerm.prototype.open;
  const spy = vi.spyOn(XTerm.prototype, "open").mockImplementation(function (this: XTerm, el) { opened.push(this); open.call(this, el); });
  let id = "";
  useTiles.setState({ byWorkspace: { ws: { tiles: [{ id: "t1", workspaceId: "ws", kind, label: kind, cwd: "/code", startedAt: Date.now() - 60_000, status: "running", pendingClose: false, expanded: false } as Tile] } } } as never);
  const view = renderUi(<Terminal cmd={kind} cli={kind} workspaceId="ws" screenTileId="t1" readiness={kind} />, {
    fixtures: { pty_spawn: (args: Record<string, unknown>) => (id = String(args.id)), pty_write: null, tile_screen_block: null },
  });
  view.tauri.allowUnhandled();
  try {
    await act(() => vi.advanceTimersByTimeAsync(100));
    act(() => useTiles.getState().setPtyId("t1", id));
    const data = Array.from(new TextEncoder().encode(shown));
    await act(async () => {
      view.tauri.emit("pty://data", { id, data, offset: 0 });
      await vi.advanceTimersByTimeAsync(2_000);
    });
    const before = view.tauri.callsOf("pty_write").length;
    act(() => pressed.forEach((key) => opened[opened.length - 1].input(key)));
    await act(() => vi.advanceTimersByTimeAsync(100));
    const said = view.tauri.callsOf("pty_write").slice(before).map(({ args }) => ({
      key: new TextDecoder().decode(new Uint8Array(args.data as number[])), seen: args.seen,
    }));
    return { said, printed: data.length };
  } finally {
    view.unmount();
    spy.mockRestore();
  }
}

it("says with the key that Codex's permission was on the screen", async () => {
  const { said, printed } = await keys("codex", ASKS, ["\r", "y", "/"]);
  const seen = { drawn: printed, marked: 1 };
  expect(said).toEqual([{ key: "\r", seen }, { key: "y", seen }, { key: "/", seen: undefined }]);
});

it("says that Codex's box was there, and nothing of a question in another program", async () => {
  const { said, printed } = await keys("codex", FREE, ["\r"]);
  expect(said).toEqual([{ key: "\r", seen: { drawn: printed, marked: 0 } }]);
  expect((await keys("claude", ASKS, ["\r"])).said).toEqual([{ key: "\r", seen: undefined }]);
});
