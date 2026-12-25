// A hidden workspace's terminals: moved out of the window (what makes xterm
// pause), nothing drawn while paused, and the last output drawn at the switch.
// Real xterm with a stand-in observer; the drawing in a real engine is
// measured by scripts/perf/hidden-draw (the Mac's WebKit).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Terminal } from "@xterm/xterm";
import { drawShown, holdHiddenDraws } from "../lib/hiddenDraw";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function opened(hold = true) {
  let answer: (entries: { isIntersecting: boolean }[]) => void = () => {};
  const observer = class {
    constructor(callback: typeof answer) { answer = callback; }
    observe() {}
    disconnect() {}
  };
  vi.stubGlobal("IntersectionObserver", observer);
  const host = document.body.appendChild(document.createElement("div"));
  const term = new Terminal({ allowProposedApi: true, cols: 40, rows: 5 });
  term.open(host);
  if (hold) holdHiddenDraws(term);
  return {
    term,
    seen: (isIntersecting: boolean) => answer([{ isIntersecting }]),
    text: () => [...host.querySelectorAll(".xterm-rows > div")].map((row) => row.textContent).join("\n"),
    print: async (data: string) => {
      await new Promise<void>((done) => term.write(data, done));
      await new Promise((r) => setTimeout(r, 60));
    },
  };
}
const scrolls = Array.from({ length: 9 }, (_, i) => `line ${i}\r\n`).join("");

describe("a hidden workspace's terminal", () => {
  it("is out of the window at its own size, by the host's rule", () => {
    const css = readFileSync(resolve(__dirname, "../App.css"), "utf8");
    const rule = /\n\.tile-grid-host\.hidden \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toContain("visibility: hidden;");
    expect(rule).toContain("transform: translateX(-200vw);");
    expect(rule).not.toMatch(/display|width|inset|left|right/);
  });

  it("draws nothing while hidden, also when its output scrolls, and everything at the switch", async () => {
    const t = opened();
    await t.print("before\r\n");
    expect(t.text()).toContain("before");
    t.seen(false);
    await t.print(scrolls);
    expect(t.text()).toContain("before");
    expect(t.text()).not.toContain("line");
    expect(t.term.buffer.active.length).toBeGreaterThan(5); // kept, not drawn
    drawShown(t.term);
    expect(t.text()).toContain("line 8");
    t.seen(true);
    await t.print("after");
    expect(t.text()).toContain("after");
    t.term.dispose();
  });

  // Why the module exists: were xterm to stop doing this, it could go.
  it("xterm by itself redraws a paused terminal at every scroll", async () => {
    const t = opened(false);
    await t.print("before\r\n");
    t.seen(false);
    await t.print(scrolls);
    expect(t.text()).toContain("line 8");
    t.term.dispose();
  });

  it("keeps what was selected while hidden, and waits for a frame still being sent", async () => {
    const t = opened();
    await t.print("one two\r\n");
    t.seen(false);
    t.term.select(0, 0, 3);
    await new Promise((r) => setTimeout(r, 60));
    expect(t.term.getSelection()).toBe("one");
    await t.print("\x1b[?2026hhalf"); // synchronized output, not ended
    drawShown(t.term);
    expect(t.text()).not.toContain("half");
    await t.print("\x1b[?2026l");
    drawShown(t.term);
    expect(t.text()).toContain("half");
    expect(document.querySelectorAll(".xterm-selection > div").length).toBeGreaterThan(0);
    t.term.dispose();
  });

  // Another workspace opened on its Board: the Terminals are `display: none`
  // while WebGL goes, and every character measured there is 0 wide.
  it("comes back with its letters at their own width, idle too", async () => {
    let laidOut = true;
    const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => (laidOut ? 7 * 32 : 0));
    const t = opened();
    const core = (t.term as any)._core;
    Object.assign(core._charSizeService, { width: 7, height: 14 });
    const spacing = () => parseFloat(document.querySelector<HTMLElement>(".xterm-rows")!.style.letterSpacing);
    for (const [paused, shown] of [[true, "drawShown"], [false, "drawShown"], [true, "xterm"]] as const) {
      await t.print("idle");
      laidOut = false;
      core._renderService.setRenderer(core._createRenderer()); // the WebGL addon's dispose
      await new Promise((r) => setTimeout(r, 60));
      expect(spacing()).toBe(7);
      if (paused) t.seen(false);
      laidOut = true;
      if (shown === "drawShown") drawShown(t.term);
      t.seen(true); // Terminals chosen later: only xterm's own observer hears
      await new Promise((r) => setTimeout(r, 60));
      expect(spacing()).toBe(0);
      expect(t.text()).toContain("idle");
    }
    t.term.dispose();
    width.mockRestore();
  });

  it("leaves an xterm it doesn't know alone", () => {
    const service = { handleSelectionChanged: () => {} };
    const { handleSelectionChanged } = service;
    holdHiddenDraws({ _core: { _renderService: service } });
    expect(service.handleSelectionChanged).toBe(handleSelectionChanged);
    expect(() => { holdHiddenDraws({}); drawShown({}); drawShown({ _core: { _renderService: service } }); }).not.toThrow();
  });
});
