// Plyloft types only on a screen that shows all the terminal printed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { drawnAll, drawnNow, followDrawn, HeldBack, PTY_MOVED, writeWhenDrawn, type DrawnStream } from "../lib/ptyDrawn";
import { ptyWriteOwn } from "../lib/ptyOwnWrite";
import { pageWait } from "../lib/connectTick";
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
