// A Claude tile keeps Compare's two times only while Compare is on in its
// workspace; turned on later, what isn't known is told the careful way, so a
// write is refused rather than let through.
import { afterEach, describe, expect, it, vi } from "vitest";
import { Terminal } from "../components/Terminal";
import { useCompare } from "../store/compareStore";
import { tileScreenNow } from "../lib/tileScreen";
import { setPlatformForTests } from "../lib/platform";
import { renderUi, act, waitFor } from "./render";

vi.mock("@xterm/xterm", async (original) => {
  const real = await original<typeof import("@xterm/xterm")>();
  return { ...real, Terminal: class extends real.Terminal { open() {} focus() {} } };
});
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { activate() {} fit() {} dispose() {} proposeDimensions() { return undefined; } } }));
vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: class { activate() {} dispose() {} onContextLoss() { return { dispose() {} }; } } }));
vi.mock("@xterm/addon-image", () => ({ ImageAddon: class { activate() {} dispose() {} } }));

afterEach(() => {
  setPlatformForTests(null);
  act(() => useCompare.setState({ byWorkspace: {} }));
});

async function tile() {
  let id = "";
  const view = renderUi(
    <Terminal cmd="claude" cli="claude" workspaceId="ws" readiness="claude" screenTileId="t1" onPtyId={(got) => (id = got)} />,
    { fixtures: { pty_spawn: (args: Record<string, unknown>) => args.id } },
  );
  view.tauri.allowUnhandled();
  await waitFor(() => expect(id).not.toBe(""));
  const print = async (text: string) => {
    act(() => view.tauri.emit("pty://data", { id, data: Array.from(new TextEncoder().encode(text)), offset: 0 }));
    await act(async () => new Promise((r) => setTimeout(r, 80)));
  };
  return { view, print, now: () => tileScreenNow("t1")! };
}
const setOn = (on: boolean) => act(() => useCompare.getState().setOn("ws", on));

describe("Compare's times of a tile", () => {
  it("on the Mac, start when Compare is turned on, the careful way", async () => {
    setPlatformForTests("mac");
    const { print, now } = await tile();
    await print("prompt");
    expect(now().lastDrawnAt).toBeNull();
    expect(now().lastWorkOutputAt).toBe(now().lastOutputAt);
    act(() => useCompare.getState().setOn("other", true)); // another workspace's
    expect(now().lastDrawnAt).toBeNull();

    setOn(true);
    const quietSince = now().lastOutputAt;
    expect(now().lastWorkOutputAt).toBe(quietSince);
    await print("\rprompt"); // the same screen painted again: no echo, no work
    expect(now().lastDrawnAt).toBeNull();
    expect(now().lastWorkOutputAt).toBe(quietSince);
    await print(" x");
    expect(now().lastDrawnAt).toBeGreaterThan(quietSince!);
    expect(now().lastWorkOutputAt).toBe(now().lastDrawnAt);

    setOn(false);
    expect(now().lastDrawnAt).toBeNull();
    expect(now().lastWorkOutputAt).toBe(now().lastOutputAt);
  });

  it("on Windows, are kept from the start, on the reading its stamp makes", async () => {
    setPlatformForTests("windows");
    const { print, now } = await tile();
    await print("prompt");
    const drawn = now().lastDrawnAt;
    expect(drawn).not.toBeNull();
    await print("\rprompt");
    expect(now().lastDrawnAt).toBe(drawn);
    expect(now().lastWorkOutputAt).toBe(drawn);
  });
});
