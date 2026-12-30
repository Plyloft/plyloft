// Plyloft types only on a screen that shows all the terminal printed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { drawnAll, drawnNow, followDrawn, HeldBack, PTY_MOVED, writeWhenDrawn, type DrawnStream } from "../lib/ptyDrawn";
import { ptyWriteOwn } from "../lib/ptyOwnWrite";
import { pageWait } from "../lib/connectTick";
import { createWriteBatcher, parseAtOnce } from "../lib/xtermBatch";
import { Terminal } from "@xterm/xterm";
import { tauri } from "./tauri";

let s: DrawnStream | null = null;
afterEach(() => {
  s?.end();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a screen that is behind", () => {
  it("is waited for: what a menu shows is asked once it is drawn", async () => {
    let menu = false;
    s = followDrawn("p", () => void setTimeout(() => { menu = true; s!.drew(30); }, 20));
    s.arrived(30, 100);
    expect(drawnNow("p")).toBeUndefined();
    const write = vi.fn(async () => {});
    await expect(writeWhenDrawn("p", () => (menu ? "It asks" : null), write)).rejects.toThrow("It asks");
    expect(write).not.toHaveBeenCalled();
    menu = false;
    await writeWhenDrawn("p", () => null, write);
    expect(write).toHaveBeenCalledExactlyOnceWith(130);
  });

  it("gets nothing when it never draws", async () => {
    vi.useFakeTimers();
    s = followDrawn("p", () => {});
    s.arrived(5, 0);
    const drawn = drawnAll("p");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await drawn).toBe(false);
  });

  it("holds up the others in the line once, not at every look, until it draws again", async () => {
    vi.useFakeTimers();
    s = followDrawn("p", () => {});
    s.arrived(5, 0);
    const look = async () => {
      const from = Date.now();
      let took = -1;
      const drawn = drawnAll("p").then((ok) => { took = Date.now() - from; return ok; });
      await vi.advanceTimersByTimeAsync(10_000);
      return [await drawn, took];
    };
    expect(await look()).toEqual([false, 6000]);
    for (let i = 0; i < 3; i++) expect(await look()).toEqual([false, 500]);
    s.drew(5);
    s.arrived(5, 5);
    expect(await look()).toEqual([false, 6000]);
  });

  it("is looked at again when more was printed as the bytes went", async () => {
    s = followDrawn("p", () => s!.drew(4));
    s.arrived(10, 0);
    s.drew(10);
    tauri().fixture("pty_write", () => {
      if (tauri().callsOf("pty_write").length > 1) return null;
      s!.arrived(4, 10);
      throw PTY_MOVED;
    });
    const looks = vi.fn(() => null);
    await ptyWriteOwn("p", new Uint8Array([13]), looks);
    expect(tauri().callsOf("pty_write").map((c) => c.args)).toEqual([
      { id: "p", data: [13], own: true, drawn: 10 }, { id: "p", data: [13], own: true, drawn: 14 },
    ]);
    expect(looks).toHaveBeenCalledTimes(2);
    tauri().fixture("pty_write", () => { throw PTY_MOVED; });
    await expect(ptyWriteOwn("p", new Uint8Array([13]), looks)).rejects.toBe(PTY_MOVED);
    expect(tauri().callsOf("pty_write")).toHaveLength(8);
    await expect(writeWhenDrawn("p", () => "No", async () => {})).rejects.toBeInstanceOf(HeldBack);
  });
});

it("a terminal that prints often is up to date at once in a hidden window, whose timers come late", async () => {
  vi.useFakeTimers();
  const term = new Terminal({ allowProposedApi: true, cols: 20, rows: 4 });
  // As a hidden page's: on the next whole second.
  const own = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", ((f: () => void, ms = 0) => own(f, ms + 1000 - ((Date.now() + ms) % 1000))) as typeof setTimeout);
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  try {
    const batcher = createWriteBatcher((data) => term.write(data, () => s!.drew(data.length)));
    s = followDrawn("p", () => {
      parseAtOnce(term);
      batcher.flush();
    });
    let at = 0;
    const print = () => {
      const data = new TextEncoder().encode("\rmenu " + (at % 10));
      s!.arrived(data.length, at);
      at += data.length;
      batcher.push(data);
    };
    const prints = setInterval(print, 100);
    await vi.advanceTimersByTimeAsync(1950);
    print();
    const up = drawnAll("p", (ms) => new Promise((done) => own(done, ms)));
    await vi.advanceTimersByTimeAsync(1100);
    expect(await up).toBe(true);
    print();
    // Nothing waits in xterm now: no timer at all.
    expect(await Promise.race([drawnAll("p"), Promise.resolve().then(() => Promise.resolve()).then(() => "late")])).toBe(true);
    expect(drawnNow("p")).toBe(at);
    expect(term.buffer.active.getLine(0)?.translateToString(true)).toBe("menu " + ((at - 7) % 10));
    clearInterval(prints);
  } finally {
    vi.unstubAllGlobals();
    term.dispose();
  }
});

it("what already waits in xterm is drawn too, where no timer comes any more", async () => {
  const term = new Terminal({ allowProposedApi: true, cols: 20, rows: 4 });
  vi.stubGlobal("setTimeout", () => 0);
  const parsed: string[] = [];
  try {
    term.write("one ", () => parsed.push("one"));
    term.write("two ", () => parsed.push("two"));
    expect(parsed).toEqual([]);
    parseAtOnce(term);
    expect(parsed).toEqual(["one", "two"]);
    term.write("three", () => parsed.push("three"));
    expect(parsed).toEqual(["one", "two", "three"]);
    expect(term.buffer.active.getLine(0)?.translateToString(true)).toBe("one two three");
  } finally {
    vi.unstubAllGlobals();
    term.dispose();
  }
});

it("a hidden window waits by the backend's clock, a visible one by its own", async () => {
  vi.useFakeTimers();
  tauri().fixture("connect_page_wait", () => undefined);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  await pageWait(250);
  expect(tauri().callsOf("connect_page_wait").map((c) => c.args)).toEqual([{ ms: 250 }]);
  hidden.mockReturnValue(false);
  const own = pageWait(250);
  await vi.advanceTimersByTimeAsync(250);
  await own;
  expect(tauri().callsOf("connect_page_wait")).toHaveLength(1);
});
