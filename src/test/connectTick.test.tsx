import { act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { everyBeat, TICK } from "../lib/connectTick";
import { tauri } from "./render";

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("a beat that goes on in a window nobody sees", () => {
  it("runs at the backend's tick when the page's own timers stand still, and not twice", async () => {
    vi.useFakeTimers();
    const beat = vi.fn();
    const stop = everyBeat(2000, beat);
    await vi.advanceTimersByTimeAsync(2000);
    expect(beat).toHaveBeenCalledTimes(1);
    act(() => tauri().emit(TICK, null));
    expect(beat).toHaveBeenCalledTimes(1);
    // Suspended: the clock goes on, no timer runs.
    vi.setSystemTime(Date.now() + 5000);
    act(() => tauri().emit(TICK, null));
    expect(beat).toHaveBeenCalledTimes(2);
    stop();
    vi.setSystemTime(Date.now() + 5000);
    act(() => tauri().emit(TICK, null));
    expect(beat).toHaveBeenCalledTimes(2);
  });
});
