import { afterEach, describe, expect, it, vi } from "vitest";
import { MachineCpu } from "../components/MachineCpu";
import { act, renderUi, screen } from "./render";

const command = "machine_cpu_percent";
const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Computer CPU", () => {
  it("uses whole-computer readings and leaves invalid or failed samples unknown", async () => {
    const { tauri } = renderUi(<MachineCpu />, {
      fakeTimers: true, fixtures: { [command]: null },
    });
    await tick();
    expect(screen.getByRole("img", { name: "Computer CPU unavailable" })).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    for (const [value, expected] of [
      [0, "0%"], [79, "79%"], [100, "100%"], [-1, "—"],
      [101, "—"], [42.5, "—"], ["25", "—"], [null, "—"],
    ] as const) {
      tauri.fixture(command, value);
      await tick(3000);
      expect(screen.getByText(expected)).toBeTruthy();
      if (expected !== "—") {
        expect(screen.getByRole("meter", { name: "Computer CPU" }).getAttribute("aria-valuenow")).toBe(String(value));
      }
    }
    tauri.fixture(command, () => { throw new Error("offline"); });
    await tick(3000);
    expect(screen.getByText("—")).toBeTruthy();
    expect(tauri.callsOf(command)).toHaveLength(10);
  });

  it("suppresses hidden reads and discards late results after a visibility change", async () => {
    let finish!: (n: number) => void;
    const pending = new Promise<number>((resolve) => { finish = resolve; });
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    function show(visible: boolean) {
      hidden.mockReturnValue(!visible);
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    }
    const { tauri, unmount } = renderUi(<MachineCpu />, {
      fakeTimers: true, fixtures: { [command]: () => pending },
    });
    await tick(9000);
    expect(tauri.callsOf(command)).toHaveLength(0);
    show(true);
    await tick(300);
    show(false);
    show(true);
    finish(99);
    await tick();
    expect(screen.getByText("—")).toBeTruthy();
    tauri.fixture(command, 31);
    await tick(3000);
    expect(screen.getByText("31%")).toBeTruthy();
    show(false);
    await tick(9000);
    expect(screen.getByText("—")).toBeTruthy();
    expect(tauri.callsOf(command)).toHaveLength(2);
    show(true);
    await tick();
    expect(screen.getByText("31%")).toBeTruthy();
    unmount();
    show(true);
    await tick(9000);
    expect(tauri.callsOf(command)).toHaveLength(3);
  });

  it("expires the display even if a request stalls and never piles up requests", async () => {
    const { tauri } = renderUi(<MachineCpu />, {
      fakeTimers: true, fixtures: { [command]: 12 },
    });
    await tick();
    expect(screen.getByText("12%")).toBeTruthy();
    let finish!: (n: number) => void;
    tauri.fixture(command, () => new Promise<number>((resolve) => { finish = resolve; }));
    await tick(12000);
    expect(screen.getByText("—")).toBeTruthy();
    expect(tauri.callsOf(command)).toHaveLength(2);
    finish(90);
    await tick();
    expect(screen.getByText("—")).toBeTruthy();
  });
});
