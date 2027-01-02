// What WebGL drew on is given back whenever a tile lets it go: xterm only
// takes its canvases off the page, and WebKit keeps 16 such contexts alive.
// Real xterm; the addon stands in with its canvases, its listener and its
// order, the real one's (`WebglRenderer`).
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { Terminal } from "../components/Terminal";
import { useSettings } from "../store/settingsStore";
import { useWorkspaces } from "../store/workspaceStore";
import { act, renderUi, waitFor } from "./render";

interface Made { gl: HTMLCanvasElement; link: HTMLCanvasElement; log: string[]; lost: boolean; told: number; lose: () => void }
const s = vi.hoisted(() => ({ made: [] as Made[], terms: [] as unknown[], broken: false, parked: false }));
vi.mock("../hooks/useWallPlace", async (real) => ({ ...(await real<object>()), useWallPlace: () => (s.parked ? "parked" : null) }));
vi.mock("@xterm/addon-webgl", () => ({
  WebglAddon: class {
    its!: Made;
    told: () => void = () => {};
    heard = () => { this.its.told += 1; this.told(); };
    onContextLoss(told: () => void) { this.told = told; return { dispose() {} }; }
    activate(term: { element: HTMLElement }) {
      const [gl, link] = ["webgl", "xterm-link-layer"].map((name) => Object.assign(document.createElement("canvas"), { className: name, width: 1600, height: 1200 }));
      const its: Made = { gl, link, log: [], lost: false, told: 0, lose: () => { its.lost = true; gl.dispatchEvent(new Event("webglcontextlost")); } };
      const context = {
        isContextLost: () => its.lost,
        getExtension: (name: string) => (name === "WEBGL_lose_context" ? { loseContext: () => { its.log.push("lose"); its.lose(); } } : null),
      };
      gl.getContext = ((kind: string) => { if (s.broken) throw new Error("no context"); return kind === "webgl2" ? context : null; }) as never;
      link.getContext = ((kind: string) => (kind === "2d" ? {} : null)) as never;
      gl.addEventListener("webglcontextlost", this.heard);
      term.element.querySelector(".xterm-screen")!.append(link, gl);
      this.its = its;
      s.terms.push(term);
      s.made.push(its);
    }
    dispose() {
      if (this.its.log.includes("dispose")) return;
      this.its.log.push("dispose");
      this.its.gl.removeEventListener("webglcontextlost", this.heard);
      this.its.gl.remove();
      this.its.link.remove();
    }
  },
}));
vi.mock("@xterm/addon-image", () => ({
  ImageAddon: class {
    activate(term: { element: HTMLElement }) {
      const layer = Object.assign(document.createElement("canvas"), { className: "xterm-image-layer", width: 1600, height: 1200 });
      const at = () => (term.element ? term.element.append(layer) : setTimeout(at, 5));
      at();
    }
    dispose() {}
  },
}));

beforeEach(() => {
  Object.assign(s, { made: [], terms: [], broken: false, parked: false });
  act(() => useWorkspaces.setState({ activeId: "ws" } as never));
});
afterEach(() => vi.unstubAllGlobals());

const tile = () => <Terminal cmd="zsh" workspaceId="ws" readiness="shell" />;
async function open() {
  let id = "";
  const view = renderUi(tile(), { fixtures: { pty_spawn: (a: Record<string, unknown>) => (id = String(a.id)), pty_resize: null, pty_kill: null } });
  view.tauri.allowUnhandled();
  await waitFor(() => expect(id).not.toBe(""));
  await loads(1);
  return view;
}
const loads = (n: number) => waitFor(() => expect(s.made.length).toBe(n), { timeout: 2000 });
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const sizes = (m: Made) => [m.gl.width, m.gl.height, m.link.width, m.link.height];
const freed = (m: Made) => {
  expect(m.log).toEqual(["dispose", "lose"]); // after it, and once
  expect(m.told).toBe(0); // never taken for a lost GPU
  expect(sizes(m)).toEqual([0, 0, 0, 0]);
};

it.each([
  ["another project is shown", (_: ReturnType<typeof renderUi>, away: boolean) => { act(() => useWorkspaces.setState({ activeId: away ? "other" : "ws" } as never)); }],
  ["its tile is parked on the Wall", (v: ReturnType<typeof renderUi>, away: boolean) => { s.parked = away; v.rerender(tile()); }],
])("gives it back when %s, and the same terminal draws again when it is back", async (_, go) => {
  const view = await open();
  const term = s.terms[0] as { select(c: number, r: number, n: number): void; getSelection(): string; write(d: string, done: () => void): void };
  await act(() => new Promise<void>((done) => term.write("one two", done)));
  term.select(0, 0, 3);
  const element = view.container.querySelector(".xterm");
  for (let round = 1; round <= 3; round++) {
    const its = s.made[round - 1]!;
    expect(sizes(its)).toEqual([1600, 1200, 1600, 1200]);
    go(view, true);
    freed(its);
    go(view, false);
    await loads(round + 1);
  }
  await wait(350);
  expect(s.made.length).toBe(4);
  expect(new Set(s.terms).size).toBe(1);
  expect(view.container.querySelector(".xterm")).toBe(element);
  expect(term.getSelection()).toBe("one");
  expect(s.made[3]!.gl.isConnected).toBe(true);
  expect(view.container.querySelector<HTMLCanvasElement>(".xterm-image-layer")!.width).toBe(1600);
});

it("gives it back when the tile is closed", async () => {
  const view = await open();
  view.unmount();
  freed(s.made[0]!);
});

it("gives back one the GPU lost, doesn't load again by itself, and does at the next switch", async () => {
  await open();
  const its = s.made[0]!;
  act(() => its.lose());
  expect([its.log, its.told, sizes(its)]).toEqual([["dispose"], 1, [0, 0, 0, 0]]);
  await wait(350);
  expect(s.made.length).toBe(1);
  act(() => useWorkspaces.setState({ activeId: "other" } as never));
  act(() => useWorkspaces.setState({ activeId: "ws" } as never));
  await loads(2);
});

it("a change of theme or text size keeps the one it has", async () => {
  await open();
  act(() => useSettings.setState((st) => ({ settings: { ...st.settings, appearance: { ...st.settings.appearance, theme: "light" } } }) as never));
  await wait(350);
  expect([s.made.length, s.made[0]!.log]).toEqual([1, []]);
});

it("a context that can't be read stops nothing", async () => {
  const view = await open();
  s.broken = true;
  view.unmount();
  expect(s.made[0]!.log).toEqual(["dispose"]);
  expect(sizes(s.made[0]!)).toEqual([0, 0, 0, 0]);
});
