// Two tiles, one `pty://data` listener: each tile writes only its own PTY's
// output, a packet is turned into bytes once, the last bytes land before the
// exit line, and a tile that closes leaves the other listening.
import { describe, expect, it, vi } from "vitest";
import { Terminal } from "../components/Terminal";
import { renderUi, act, waitFor } from "./render";

const written = vi.hoisted(() => [] as { term: number; text: string }[]);
vi.mock("@xterm/xterm", () => {
  const deep = (): unknown =>
    new Proxy(function () {}, { get: (_t, prop) => (prop === "dispose" ? () => {} : deep()), apply: () => deep() });
  let terms = 0;
  class FakeTerm {
    n = ++terms;
    cols = 80;
    rows = 24;
    options: Record<string, unknown> = {};
    buffer = { active: { baseY: 0, length: 1, type: "normal", getLine: () => ({ translateToString: () => "" }) } };
    constructor() {
      return new Proxy(this, {
        get: (target, prop, receiver) =>
          prop in target ? Reflect.get(target, prop, receiver) : prop === "then" ? undefined : deep(),
      });
    }
    write(data: string | Uint8Array, done?: () => void) {
      written.push({ term: this.n, text: typeof data === "string" ? data : new TextDecoder().decode(data) });
      done?.();
    }
    writeln(text: string) {
      this.write(text);
    }
  }
  return { Terminal: FakeTerm };
});
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} dispose() {} proposeDimensions() { return undefined; } } }));
vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: class { dispose() {} onContextLoss() { return { dispose() {} }; } } }));
vi.mock("@xterm/addon-search", () => ({ SearchAddon: class { dispose() {} } }));
vi.mock("@xterm/addon-image", () => ({ ImageAddon: class { dispose() {} } }));

const bytes = (text: string) => Array.from(new TextEncoder().encode(text));

function Pair({ second }: { second: boolean }) {
  return (
    <>
      <Terminal key="a" cmd="zsh" workspaceId="ws" readiness="shell" />
      {second && <Terminal key="b" cmd="zsh" workspaceId="ws" readiness="shell" />}
    </>
  );
}

describe("PTY output reaches the tile it is for", () => {
  it("through one listener, converted once, in order with the exit", async () => {
    written.length = 0;
    const ids: string[] = [];
    const view = renderUi(<Pair second />, {
      fixtures: {
        pty_spawn: (args: Record<string, unknown>) => {
          const id = String(args.id);
          ids.push(id);
          // Printed before the spawn has answered: held, never lost.
          view.tauri.emit("pty://data", { id, data: bytes(`early-${ids.length} `), offset: 0 });
          return id;
        },
      },
    });
    view.tauri.allowUnhandled();
    await waitFor(() => expect(ids).toHaveLength(2));
    const [a, b] = ids;
    const text = (n: number) => written.filter((w) => w.term === n).map((w) => w.text).join("");
    await waitFor(() => expect(written.map((w) => w.text).join("")).toContain("early-2"));
    const [termA, termB] = ["early-1", "early-2"].map((mark) => written.find((w) => w.text.includes(mark))!.term);
    expect(view.tauri.listeners("pty://data")).toBe(1);

    let conversions = 0;
    const data = bytes("only-a");
    Object.defineProperty(data, Symbol.iterator, { get: () => (conversions++, Array.prototype[Symbol.iterator]) });
    act(() => {
      view.tauri.emit("pty://data", { id: a, data, offset: 8 });
      view.tauri.emit("pty://data", { id: "nobody", data, offset: 0 });
      view.tauri.emit("pty://exit", { id: a, code: 0 });
    });
    expect(conversions).toBe(1);
    expect(text(termA)).toMatch(/early-1 only-a[\s\S]*process exited/);
    expect(text(termB)).not.toContain("only-a");

    view.rerender(<Pair second={false} />);
    expect(view.tauri.listeners("pty://data")).toBe(1);
    act(() => view.tauri.emit("pty://data", { id: b, data: bytes("after-close"), offset: 8 }));
    expect(text(termB)).not.toContain("after-close");
    view.unmount();
    expect(view.tauri.listeners("pty://data")).toBe(0);
  });
});
