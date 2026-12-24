// The tile's own use of `lib/hiddenDraw`: a workspace that is not shown has
// nothing drawn, and switching to it draws the last output at once, before
// xterm hears from its observer. The real xterm, opened; the module itself is
// tested in hiddenDraw.test.tsx.
import { afterEach, expect, it, vi } from "vitest";
import { Terminal } from "../components/Terminal";
import { useWorkspaces } from "../store/workspaceStore";
import { act, renderUi, waitFor } from "./render";

vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: class { constructor() { throw new Error("no WebGL here"); } } }));
vi.mock("@xterm/addon-image", () => ({ ImageAddon: class { activate() {} dispose() {} } }));

afterEach(() => vi.unstubAllGlobals());

it("a tile draws nothing while its workspace is hidden, and its last output at the switch", async () => {
  const answers = new Set<(entries: { isIntersecting: boolean }[]) => void>();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) { answers.add(callback); }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  const active = (activeId: string) => act(() => useWorkspaces.setState({ activeId } as never));
  active("ws");
  let id = "";
  const view = renderUi(<Terminal cmd="zsh" workspaceId="ws" readiness="shell" />, {
    fixtures: { pty_spawn: (args: Record<string, unknown>) => (id = String(args.id)) },
  });
  view.tauri.allowUnhandled();
  await waitFor(() => expect(id).not.toBe(""));
  let offset = 0;
  const print = async (text: string) => {
    const data = Array.from(new TextEncoder().encode(text));
    await act(async () => {
      view.tauri.emit("pty://data", { id, data, offset });
      await new Promise((r) => setTimeout(r, 120));
    });
    offset += data.length;
  };
  const drawn = () => [...view.container.querySelectorAll(".xterm-rows > div")].map((row) => row.textContent).join("\n");

  await print("shown\r\n");
  expect(drawn()).toContain("shown");
  active("other");
  act(() => answers.forEach((answer) => answer([{ isIntersecting: false }])));
  await print(Array.from({ length: 90 }, (_, i) => `hidden ${i}\r\n`).join("")); // scrolls
  expect(drawn()).toContain("shown");
  expect(drawn()).not.toContain("hidden");
  active("ws");
  expect(drawn()).toContain("hidden 89");
  view.unmount();
});
