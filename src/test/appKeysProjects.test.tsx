// The app itself, with its keys: what is behind Projects doesn't answer them.
import { beforeEach, expect, it, vi } from "vitest";
import App from "../App";
import { openProjects, projectsShown, useProjectsPage } from "../store/projectsPage";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useSetup } from "../store/setupStore";
import { onTileCloseRequest, showTile } from "../store/tileActions";
import { noteWallOrder, wallOpenOf } from "../store/wallOpen";
import { useTiles } from "../store/tileStore";
import { goToCenterMode, useUi } from "../store/uiStore";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { act, fireEvent, renderUi, tauri } from "./render";

vi.mock("../components/NewWorkspaceShell", () => ({ NewWorkspaceShell: () => <div /> }));

vi.mock("../components/UpdatePrompt", async (real) => ({ ...(await real<object>()), UpdatePrompt: () => null }));
vi.mock("../components/CommandPalette", () => ({ CommandPalette: () => null }));

const project = (id: string): Workspace => ({ id, name: id, cwd: `/tmp/${id}`, createdAt: 0, lastOpenedAt: 0, openFiles: [], activeFile: null });
const settings = { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } };

beforeEach(() => {
  tauri().allowUnhandled();
  tauri().fixture("settings_get", () => settings);
  tauri().fixture("settings_set", ({ settings: next }: Record<string, unknown>) => next);
  tauri().fixture("workspace_list", () => ({ workspaces: [project("w1"), project("w2")], activeId: "w1" }));
  act(() => useProjectsPage.setState({ open: false }));
});

it("⌘W and the tiles' keys act on Terminals, and on nothing behind Projects", async () => {
  renderUi(<App />);
  act(() => {
    useSettings.setState({ settings, loaded: true });
    useWorkspaces.setState({ workspaces: [project("w1"), project("w2")], activeId: "w1", loaded: true });
    goToCenterMode("w1", "terminals");
  });
  // A first launch opens Setup, which takes every key.
  act(() => useSetup.setState({ open: false }));
  const tile = useTiles.getState().addShellTile("w1", "/tmp/w1").id;
  const big = () => useTiles.getState().byWorkspace.w1!.expandedTileId;
  const closeTab = () => fireEvent.keyDown(document.body, { key: "w", code: "KeyW", metaKey: true });
  const expand = () => fireEvent.keyDown(document.body, { key: "Enter", code: "Enter", metaKey: true, shiftKey: true });

  act(() => useTiles.getState().setExpanded("w1", tile));
  act(() => void closeTab());
  expect(big()).toBeNull();
  act(() => void expand());
  expect(big()).toBe(tile);

  act(openProjects);
  expect(projectsShown()).toBe(true);
  act(() => void closeTab());
  expect(big()).toBe(tile);
  act(() => void expand());
  expect(big()).toBe(tile);
  expect(useTiles.getState().byWorkspace.w1!.tiles).toHaveLength(1);
  expect(useUi.getState().centerMode.w1).toBe("terminals");
});

it("the same keys act on the Wall's chats", async () => {
  renderUi(<App />);
  act(() => {
    useSettings.setState({ settings, loaded: true });
    useWorkspaces.setState({ workspaces: [project("w1"), project("w2")], activeId: "w1", loaded: true });
    goToCenterMode("w1", "wall");
  });
  act(() => useSetup.setState({ open: false }));
  const [one, two] = [1, 2].map(() => useTiles.getState().addShellTile("w1", "/tmp/w1").id);
  act(() => noteWallOrder("w1", [[one], [two]]));
  const key = (key: string, code: string) => act(() => void fireEvent.keyDown(document.body, { key, code, metaKey: true, shiftKey: true }));
  const asked: string[] = [];
  const stop = onTileCloseRequest((id) => void asked.push(id));
  act(() => showTile("w1", one));
  key("}", "BracketRight");
  expect(wallOpenOf("w1")).toEqual([two]);
  key("{", "BracketLeft");
  expect(wallOpenOf("w1")).toEqual([one]);
  // Closed the way its own button closes it, which asks when it works.
  key("w", "KeyW");
  expect([asked, useTiles.getState().byWorkspace.w1!.tiles.length]).toEqual([[one], 2]);
  key("Enter", "Enter");
  expect([wallOpenOf("w1"), useUi.getState().centerMode.w1]).toEqual([[], "wall"]);
  stop();
});
