// Who has the keyboard after the page changes, and that a chat coming in sight
// beside another never takes it by itself: a held Enter would answer it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as WallOpenStore from "../store/wallOpen";
import type * as UiStore from "../store/uiStore";

vi.mock("../components/CardDetailPanel", () => ({ CardDetailPanel: () => null }));
vi.mock("../components/KanbanBoard", () => ({ KanbanBoard: () => <h1>the board</h1> }));
vi.mock("../components/wallPage/WallPage", () => ({ WallPage: () => <h1>the wall</h1> }));
vi.mock("../components/CodeModeHost", () => ({ CodeModeHost: () => <p>code</p> }));
// The terminals of two chats, drawn where the real page draws them.
vi.mock("../components/TileGrid", async () => {
  const { useWallOpen } = await vi.importActual<typeof WallOpenStore>("../store/wallOpen");
  const { useUi } = await vi.importActual<typeof UiStore>("../store/uiStore");
  return {
    TileGridEmpty: () => null,
    TileGrid: () => {
      const mode = useUi((s) => s.centerMode.w1);
      const open = useWallOpen((s) => s.byWorkspace.w1);
      const shown = (id: string) => mode === "terminals" || (mode === "wall" && !!open?.includes(id));
      return ["A", "B"].map((id) => <textarea key={id} aria-label={id} style={{ visibility: shown(id) ? "visible" : "hidden" }} />);
    },
  };
});

import { NewWorkspaceShell } from "../components/NewWorkspaceShell";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useUi, type CenterMode } from "../store/uiStore";
import { useWallOpen } from "../store/wallOpen";
import type { Workspace } from "../store/workspaceStore";
import { act, renderUi, tauri, waitFor } from "./render";

const ws: Workspace = { id: "w1", name: "one", cwd: "/tmp/one", createdAt: 0, lastOpenedAt: 0, openFiles: [], activeFile: null };
const chat = (id: string) => document.querySelector<HTMLElement>(`textarea[aria-label="${id}"]`)!;
const open = (...ids: string[]) => act(() => useWallOpen.setState({ byWorkspace: { w1: ids } }));
const go = (mode: CenterMode) => act(() => useUi.setState({ centerMode: { w1: mode } }));

beforeEach(async () => {
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  tauri().allowUnhandled();
  tauri().fixture("drain_status", { draining: false, startedAt: null });
  tauri().fixture("ship_pending_count", 0);
  tauri().fixture("ship_pending_cards", null);
  tauri().fixture("ship_unverified_count", 0);
  act(() => {
    useSettings.setState({ settings: DEFAULT_SETTINGS, loaded: true });
    useUi.setState({ centerMode: { w1: "wall" }, selectedCardId: { w1: null } });
    useWallOpen.setState({ byWorkspace: { w1: ["A", "B"] } });
  });
  renderUi(<NewWorkspaceShell env={null} warmed={new Set(["w1"])} workspaces={[ws]} activeId="w1" />);
  await waitFor(() => expect(chat("B")).toBeTruthy());
});

describe("the keyboard as the chats of the Wall change", () => {
  it("a chat that comes back beside another waits to be given it", () => {
    act(() => chat("B").focus());
    open("A");
    expect(document.activeElement).toBe(document.body);
    open("A", "B");
    expect(document.activeElement).toBe(document.body);
  });

  it("back from the Board, the one that had it has it again", () => {
    act(() => chat("B").focus());
    go("board");
    expect(document.activeElement).not.toBe(chat("B"));
    go("wall");
    expect(document.activeElement).toBe(chat("B"));
  });
});
