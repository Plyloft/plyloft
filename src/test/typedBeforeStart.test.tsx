// What the person types into a tile while its terminal is still being
// prepared (Mac walk 2026-12-26: a Claude lost all of it, a shell all but the
// Enter), through the real component. The rules are `lib/earlyTyping`'s.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Terminal } from "../components/Terminal";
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
            // Claude's own suggestion is drawn dim after its chevron.
            isDim: () => (x > 1 ? 1 : 0),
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
const EMPTY_PROMPT = screen("claude-fresh-idle");
const TRUST = [" Do you trust the files in this folder?", "", " ❯ 1. Yes, proceed", "   2. No, exit", "", " Enter to confirm · Esc to cancel"];

beforeEach(() => {
  fake.rows = [];
  fake.keys = [];
});

/** A tile whose spawn answers only when `start` (or `fail`) is called. */
async function opening(kind: "shell" | "claude" | "codex", props: { tryTarget?: { cardId: string; lane: null } } = {}) {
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

  it("Claude gets the text, without the Enter, once its own empty prompt is drawn", async () => {
    const t = await opening("claude");
    t.type("hello 1\r");
    await t.start();
    expect(t.sent()).toBe("");
    await t.draw(EMPTY_PROMPT);
    expect(t.sent()).toBe("hello 1");
    await t.draw(EMPTY_PROMPT);
    t.type("\r");
    expect(t.sent()).toBe("hello 1\r");
  });

  it("Codex does the same, and keeps the order with what is typed after the start", async () => {
    const t = await opening("codex");
    t.type("hel");
    await t.start();
    t.type("lo");
    expect(t.sent()).toBe("");
    await t.draw(screen("codex-fresh-idle"));
    expect(t.sent()).toBe("hello");
  });

  it("a folder-trust question the person hasn't seen gets nothing of it, then or later", async () => {
    const t = await opening("claude");
    t.type("1 yes\r");
    await t.start();
    await t.draw(TRUST);
    expect(t.sent()).toBe("");
    t.type("2");
    await t.draw(EMPTY_PROMPT);
    expect(t.sent()).toBe("2");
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
});
