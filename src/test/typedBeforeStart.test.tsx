// What the person types into a tile while its terminal is still being
// prepared (Mac walk 2026-12-26: a Claude lost all of it, a shell all but the
// Enter), through the real component. The rules are `lib/earlyTyping`'s.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Terminal } from "../components/Terminal";
import { drawnNow } from "../lib/ptyDrawn";
import { runInShellTile } from "../lib/runInTile";
import { useTiles } from "../store/tileStore";
import { act, renderUi, waitFor } from "./render";

const fake = vi.hoisted(() => ({ rows: [] as string[], keys: [] as ((data: string) => void)[] }));
vi.mock("@xterm/xterm", () => {
  const deep = (): unknown =>
    new Proxy(function () {}, {
      get: (_t, prop) => (prop === "dispose" ? () => {} : deep()),
      apply: () => deep(),
    });
  class FakeTerm {
    cols = 120;
    rows = 40;
    options: Record<string, unknown> = {};
    buffer = {
      active: {
        baseY: 0,
        length: 40,
        type: "normal",
        getLine: (i: number) => ({
          length: 120,
          isWrapped: false,
          translateToString: () => fake.rows[i] ?? "",
          getCell: (x: number) => ({
            getChars: () => fake.rows[i]?.[x] ?? "",
            getWidth: () => 1,
            isDim: () => 0,
            isInverse: () => 0,
            isFgDefault: () => true,
          }),
        }),
      },
    };
    constructor() {
      return new Proxy(this, {
        get(target, prop, receiver) {
          if (prop in target) return Reflect.get(target, prop, receiver);
          if (prop === "then") return undefined;
          return deep();
        },
      });
    }
    onData(listener: (data: string) => void) {
      fake.keys.push(listener);
      return { dispose: () => void (fake.keys = fake.keys.filter((l) => l !== listener)) };
    }
    write(_data: string | Uint8Array, done?: () => void) {
      done?.();
    }
  }
  return { Terminal: FakeTerm };
});
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} dispose() {} proposeDimensions() { return undefined; } } }));
vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: class { dispose() {} onContextLoss() { return { dispose() {} }; } } }));
vi.mock("@xterm/addon-search", () => ({ SearchAddon: class { dispose() {} } }));
vi.mock("@xterm/addon-image", () => ({ ImageAddon: class { dispose() {} } }));

const screen = (name: string) =>
  readFileSync(`${process.cwd()}/src-tauri/src/compare_fixtures/screens/${name}.txt`, "utf8")
    .split(/^# ----\n/m)[1].replace(/\n$/, "").split("\n");
const TRUST = [" Do you trust the files in this folder?", "", " ❯ 1. Yes, proceed", "   2. No, exit", "", " Enter to confirm · Esc to cancel"];

beforeEach(() => {
  fake.rows = [];
  fake.keys = [];
});

/** What the backend compares a write of Plyloft's own with (`ptyDrawn.ts`). */
it("a tile counts what its terminal printed, once it is drawn", async () => {
  let pty = "";
  const t = await opening("claude", { tileId: "t1", onPtyId: (id) => (pty = id) });
  await t.start();
  expect(drawnNow(pty)).toBe(0);
  act(() => t.view.tauri.emit("pty://data", { id: pty, data: [120, 121], offset: 0 }));
  expect(drawnNow(pty)).toBeUndefined();
  await act(async () => new Promise<void>((r) => setTimeout(r, 80)));
  expect(drawnNow(pty)).toBe(2);
  t.view.unmount();
  expect(drawnNow(pty)).toBeUndefined();
});

/** A tile whose spawn answers only when `start` (or `fail`) is called. */
async function opening(kind: "shell" | "claude" | "codex", props: { tryTarget?: { cardId: string; lane: null }; tileId?: string; onPtyId?: (id: string) => void } = {}) {
  let id = "";
  let start = () => {};
  let fail = () => {};
  const view = renderUi(
    <Terminal cmd={kind === "shell" ? "zsh" : kind} cli={kind === "shell" ? undefined : kind} workspaceId="ws" readiness={kind} {...props} />,
    {
      fixtures: {
        pty_spawn: (args: Record<string, unknown>) =>
          new Promise((resolve, reject) => {
            id = String(args.id);
            start = () => resolve(id);
            fail = () => reject("no");
          }),
      },
    },
  );
  view.tauri.allowUnhandled();
  await waitFor(() => expect(id).not.toBe(""));
  const settle = () => act(async () => new Promise<void>((r) => setTimeout(r, 40)));
  return {
    view,
    type: (text: string) => act(() => { for (const c of text) for (const l of fake.keys) l(c); }),
    raw: (data: string) => act(() => { for (const l of fake.keys) l(data); }),
    start: async () => { start(); await settle(); },
    fail: async () => { fail(); await settle(); },
    draw: async (rows: string[]) => {
      fake.rows = rows;
      act(() => view.tauri.emit("pty://data", { id, data: [120] }));
      await settle();
    },
    sent: () =>
      view.tauri.callsOf("pty_write").map((c) => {
        const data = (c.args as Record<string, unknown>).data;
        return typeof data === "string" ? data : new TextDecoder().decode(Uint8Array.from(data as number[]));
      }).join(""),
  };
}

describe("typing before the terminal is there", () => {
  it("a shell gets all of it, in order, once, and none of xterm's own replies", async () => {
    const t = await opening("shell");
    t.type("echo hi\r");
    t.raw("\x1b[?1;2c");
    t.raw("\x1b[I");
    await t.start();
    expect(t.sent()).toBe("echo hi\r");
    t.type("ls");
    t.raw("\x1b[?1;2c");
    await t.draw(["$ "]);
    expect(t.sent()).toBe("echo hi\rls\x1b[?1;2c");
  });

  // Recorded screens: at the empty prompt, on a menu, and on Claude's trust
  // question. Windows walk 2026-12-26: text held for Codex's prompt was lost,
  // or would have kept the person's next keys from the program.
  it.each([
    ["claude", "claude-fresh-idle"],
    ["claude", "claude-35-model-picker"],
    ["claude", "trust"],
    ["codex", "codex-fresh-idle"],
    ["codex", "codex-model-picker"],
    ["codex", "codex-35-approval"],
  ] as const)("%s gets none of it, and every later key at once, in order (%s)", async (kind, name) => {
    const t = await opening(kind);
    t.type("1 yes\r");
    await t.start();
    expect(t.sent()).toBe("");
    t.type("tre ");
    expect(t.sent()).toBe("tre ");
    await t.draw(name === "trust" ? TRUST : screen(name));
    expect(t.sent()).toBe("tre ");
    t.raw("quattro");
    for (const key of ["2", "\x7f", "\x1b[A", "\x1b", "\x03", "\r"]) t.raw(key);
    expect(t.sent()).toBe("tre quattro2\x7f\x1b[A\x1b\x03\r");
  });

  it("nothing goes when the tile closes first, the start fails, or it runs a card's Try it", async () => {
    const closed = await opening("shell");
    closed.type("ls\r");
    closed.view.unmount();
    await closed.start();
    expect(closed.sent()).toBe("");

    const failed = await opening("shell");
    failed.type("ls\r");
    await failed.fail();
    expect(failed.sent()).toBe("");
    failed.view.unmount();

    const tried = await opening("shell", { tryTarget: { cardId: "c1", lane: null } });
    tried.type("y\r");
    await tried.start();
    expect(tried.sent()).toBe("");
  });

  // Diagnostics opens a shell and types `gh auth login` in it: keys typed
  // meanwhile made one word with it, or answered a question nobody had seen.
  it("a command Plyloft types is never joined to what was typed before it", async () => {
    const running = runInShellTile({ workspaceId: "ws", cwd: "/p", command: "gh auth login", reveal: false });
    const tile = useTiles.getState().byWorkspace.ws.tiles.find((t) => t.kind === "shell")!;
    const t = await opening("shell", { tileId: tile.id, onPtyId: (id) => useTiles.getState().setPtyId(tile.id, id) });
    t.type("abc");
    await t.start();
    t.type("def\r");
    t.raw("\x1b[?1;2c"); // xterm's own answer still goes
    await act(async () => { await running; });
    expect(t.sent()).toBe("\x1b[?1;2cgh auth login\r");
    t.type("y\r");
    expect(t.sent()).toBe("\x1b[?1;2cgh auth login\ry\r");
  });

  // Ctrl-C included: a step that never answers must not take the keyboard.
  it.each([
    ["a step before the command", { command: "ls -l", beforeType: () => new Promise<void>(() => {}) }],
    ["the command itself", { command: () => new Promise<string>(() => {}) }],
  ])("the keys are the person's again when %s never answers", async (_what, opts) => {
    const run = runInShellTile({ workspaceId: "ws", cwd: "/p", reveal: false, lineLimitMs: 300, ...opts });
    const ended = run.then(() => "typed", (e) => String(e));
    const tile = useTiles.getState().byWorkspace.ws.tiles.filter((x) => x.kind === "shell").slice(-1)[0];
    const t = await opening("shell", { tileId: tile.id, onPtyId: (id) => useTiles.getState().setPtyId(tile.id, id) });
    await t.start();
    let said = "";
    await act(async () => { said = await Promise.race([ended, new Promise<string>((r) => setTimeout(() => r("still waiting"), 4_000))]); });
    expect(said).toContain("did not take the command in time");
    t.type("\x03");
    expect(t.sent()).toBe("\x03");
  });

  it("a step that answers too late types nothing", async () => {
    let answer = (_: string) => {};
    const run = runInShellTile({ workspaceId: "ws", cwd: "/p", reveal: false, lineLimitMs: 300, command: () => new Promise<string>((r) => { answer = r; }) });
    const ended = run.catch(() => {});
    const tile = useTiles.getState().byWorkspace.ws.tiles.filter((x) => x.kind === "shell").slice(-1)[0];
    const t = await opening("shell", { tileId: tile.id, onPtyId: (id) => useTiles.getState().setPtyId(tile.id, id) });
    await t.start();
    await act(async () => { await ended; answer("rm late"); await new Promise((r) => setTimeout(r, 50)); });
    expect(t.sent()).toBe("");
  });

  it("the keys are the person's again when Plyloft's command could not be typed", async () => {
    const failed = runInShellTile({ workspaceId: "ws", cwd: "/p", command: "a\nb", reveal: false });
    failed.catch(() => {});
    const other = useTiles.getState().byWorkspace.ws.tiles.filter((x) => x.kind === "shell").slice(-1)[0];
    const u = await opening("shell", { tileId: other.id, onPtyId: (id) => useTiles.getState().setPtyId(other.id, id) });
    await u.start();
    await act(async () => { await failed.catch(() => {}); });
    u.type("ls");
    expect(u.sent()).toBe("ls");
  });
});
