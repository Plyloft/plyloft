// Walk of 2026-12-25: Codex 0.180.0 keeps dots moving round its box, so the
// scan that waits for a quiet screen never runs. A question the person has
// answered must leave the tile all the same.
import { afterEach, expect, it, vi } from "vitest";
import { Terminal } from "../components/Terminal";
import { useTiles } from "../store/tileStore";
import { renderUi, act, waitFor } from "./render";

vi.mock("@xterm/xterm", async (original) => {
  const real = await original<typeof import("@xterm/xterm")>();
  return { ...real, Terminal: class extends real.Terminal { open() {} focus() {} } };
});
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { activate() {} fit() {} dispose() {} proposeDimensions() { return undefined; } } }));
vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: class { activate() {} dispose() {} onContextLoss() { return { dispose() {} }; } } }));
vi.mock("@xterm/addon-image", () => ({ ImageAddon: class { activate() {} dispose() {} } }));

afterEach(() => act(() => useTiles.setState({ byWorkspace: {} })));

const TRUST = ["Trust this folder? Codex can read, edit, and run files here.", "", "› 1. Trust and continue", "  2. Quit", "", "  enter continue · esc quit"];
const RECAP = [
  ">_ OpenAI Codex (v0.180.0)", "     ~/code/app", "", "  Local  ^x b cycle", "", "  Your 2026 Codex Recap", "", "› Watch now",
  "  Don’t ask again for 2026", "", "  ↑↓ choose · enter select · esc dismiss · type to continue", "", "› Ask Codex to do anything", "",
  "  GPT-6.3 Astra low · ~/code/app",
];

async function codexTile() {
  const tile = useTiles.getState().addCodexTile("ws", "/p", { label: "codex 1" });
  let id = "";
  const view = renderUi(
    <Terminal cmd="codex" cli="codex" workspaceId="ws" readiness="codex" screenTileId={tile.id}
      onPtyId={(got) => { id = got ?? ""; useTiles.getState().setPtyId(tile.id, got); }} />,
    { fixtures: {
      pty_spawn: (args: Record<string, unknown>) => args.id,
      tile_screen_block: ({ text }: { text: string }) => (text.includes("Trust this folder?") ? { kind: "trust" } : null),
    } },
  );
  view.tauri.allowUnhandled();
  await waitFor(() => expect(id).not.toBe(""));
  const print = (text: string) =>
    act(() => view.tauri.emit("pty://data", { id, data: Array.from(new TextEncoder().encode(text)), offset: 0 }));
  /** Something is drawn every 100 ms: never quiet for the settled scan. */
  const keepPrinting = async (ms: number, frame: (n: number) => string) => {
    for (let n = 0; n < ms / 100; n += 1) {
      print(frame(n));
      await act(async () => new Promise((r) => setTimeout(r, 100)));
    }
  };
  const question = () => useTiles.getState().getTileByPtyId(id)?.question ?? null;
  const menu = () => useTiles.getState().getTileByPtyId(id)?.menuInView ?? false;
  return { print, keepPrinting, question, menu };
}
const draw = (rows: string[]) => "\x1b[2J\x1b[H" + rows.join("\r\n");
const dot = (n: number) => `\x1b[20;${(n % 40) + 1}H${n % 2 ? "·" : " "}`;

it("lets go of the trust question once it is answered, while the screen keeps moving", async () => {
  const t = await codexTile();
  t.print(draw(TRUST));
  await waitFor(() => expect(t.question()).toBe("trust"), { timeout: 3000 });
  t.print(draw(RECAP));
  await t.keepPrinting(2000, dot);
  expect(t.question()).toBeNull();
}, 15_000);

it("keeps the question while it is on a screen that moves", async () => {
  const t = await codexTile();
  t.print(draw(TRUST));
  await waitFor(() => expect(t.question()).toBe("trust"), { timeout: 3000 });
  await t.keepPrinting(2000, dot);
  expect(t.question()).toBe("trust");
}, 15_000);

// Neither Codex's start screen nor a running turn: those let go of a menu by rules of their own.
const BOX = ["• Done.", "", "› Ask Codex to do anything", "", "  GPT-6.3 Astra low · ~/code/app"];
it("stops saying there is a menu with the question, unless one is still drawn", async () => {
  const t = await codexTile();
  t.print(draw(TRUST));
  await waitFor(() => expect([t.question(), t.menu()]).toEqual(["trust", true]), { timeout: 3000 });
  t.print(draw(RECAP));
  await t.keepPrinting(2000, dot);
  expect([t.question(), t.menu()]).toEqual([null, true]);
  t.print(draw(TRUST));
  await waitFor(() => expect(t.question()).toBe("trust"), { timeout: 3000 });
  t.print(draw(BOX));
  await t.keepPrinting(2000, dot);
  expect([t.question(), t.menu()]).toEqual([null, false]);
}, 20_000);
