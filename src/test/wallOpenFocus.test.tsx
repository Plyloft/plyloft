// "Open a folder and write": a project just made or opened, with no chat yet,
// has the keyboard in the Wall's box. Nothing else gives it up.
import { beforeEach, expect, it, vi } from "vitest";
import { AddProjectSheetHost } from "../components/AddProjectSheet";
import { NewWorkspaceShell } from "../components/NewWorkspaceShell";
import type { ShellEnvInfo } from "../ipc";
import { useAddProject } from "../store/addProjectStore";
import { useDoctor } from "../store/doctorStore";
import { useKanban } from "../store/kanbanStore";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { resetWallBoxForTest } from "../store/wallBox";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { act, renderUi, screen, tauri, waitFor } from "./render";

const picked = vi.hoisted(() => ({ path: null as string | null }));
vi.mock("../lib/nativeDialog", async (real) => ({ ...(await real<object>()), openDialog: async () => picked.path }));
vi.mock("../components/TileGrid", async (real) => ({ ...(await real<object>()), TileGrid: () => null }));

const ws = (id: string): Workspace => ({ id, name: id, cwd: `/code/${id}`, createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null });
const board = (id: string) => useKanban.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [id]: { ...s.byWorkspace[id], cards: [], loaded: true } as never } }));
const field = () => screen.queryByRole("textbox", { name: "What do you want to get done?" });
const frames = (ms = 400) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

function App() {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  return (
    <>
      <button type="button" onClick={() => useAddProject.getState().openAddProject()}>add</button>
      <NewWorkspaceShell env={null} warmed={new Set(workspaces.map((w) => w.id))} workspaces={workspaces} activeId={activeId} />
      <AddProjectSheetHost />
    </>
  );
}

function start(all: Workspace[]) {
  act(() => {
    useWorkspaces.setState({ workspaces: all, activeId: all[0]?.id ?? null, loaded: true } as never);
    useUi.setState({ centerMode: all[0] ? { [all[0].id]: "board" } : {}, selectedCardId: {}, allSkillsOpen: false });
    board("old");
  });
  return renderUi(<App />).user;
}

beforeEach(() => {
  picked.path = null;
  resetWallBoxForTest();
  act(() => {
    useTiles.setState({ byWorkspace: {} });
    useKanban.setState({ byWorkspace: {} });
    useAddProject.setState({ open: false, way: null });
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true } as never);
    useDoctor.setState({ env: { claudePath: "/c", codexPath: "/x" } as unknown as ShellEnvInfo } as never);
  });
  const t = tauri();
  t.allowUnhandled();
  t.fixture("drain_status", { draining: false, startedAt: null });
  t.fixture("terminal_sessions_history_all", { sessions: [], unreadable: [] });
  t.fixture("worktree_list", []);
  t.fixture("worktree_kept_list", []);
  t.fixture("folder_open_new_look", "/code/new");
  t.fixture("folder_open_new", { kind: "open", path: "/code/new", name: "new", git: false });
  t.fixture("folder_open_look", { kind: "open", path: "/code/new", name: "new", git: false });
  t.fixture("workspace_create", () => ws("new"));
  t.fixture("workspace_list", () => ({ workspaces: [...useWorkspaces.getState().workspaces.filter((w) => w.id !== "new"), ws("new")], activeId: "new" }));
});

it("an empty project started on the first screen: its name, Enter, and the next words go in the box", async () => {
  const user = start([]);
  await user.click(screen.getByRole("button", { name: "Start an empty one" }));
  await user.type(screen.getByRole("textbox", { name: "Name" }), "new");
  await waitFor(() => expect(screen.getByText("It goes in /code/new")).toBeTruthy());
  await user.keyboard("{Enter}");
  await frames(100);
  // The board is read after the page is there.
  act(() => board("new"));
  await waitFor(() => expect(document.activeElement).toBe(field()));
  expect(field()).toBeTruthy();
});

it("a folder opened from Add a project: in the box, not back on the button that opened the sheet", async () => {
  picked.path = "/code/new";
  const user = start([ws("old")]);
  await user.click(screen.getByRole("button", { name: "add" }));
  await user.click(screen.getByRole("button", { name: "Open a folder…" }));
  await frames(100);
  act(() => board("new"));
  await frames();
  expect(field()).toBeTruthy();
  expect(document.activeElement).toBe(field());
});

it("who writes in another field meanwhile keeps the keyboard there", async () => {
  picked.path = "/code/new";
  const user = start([]);
  const other = document.body.appendChild(document.createElement("input"));
  await user.click(screen.getByRole("button", { name: "Open a folder…" }));
  await frames(100);
  await user.click(other);
  act(() => board("new"));
  await frames();
  expect(field()).toBeTruthy();
  expect(document.activeElement).toBe(other);
  other.remove();
});

it("under a sheet opened meanwhile the box doesn't take the keyboard", async () => {
  picked.path = "/code/new";
  const user = start([]);
  // jsdom draws nothing: a sheet is in sight here because it says so.
  const rects = vi.spyOn(Element.prototype, "getClientRects").mockImplementation(() => [{}] as unknown as DOMRectList);
  await user.click(screen.getByRole("button", { name: "Open a folder…" }));
  await frames(100);
  act(() => useAddProject.getState().openAddProject());
  act(() => board("new"));
  await frames();
  expect(field()).toBeTruthy();
  expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
  rects.mockRestore();
});

it("a project already open with a chat in it: the box doesn't ask for the keyboard", async () => {
  picked.path = "/code/new";
  tauri().fixture("folder_open_look", { kind: "already-open", workspace: ws("new") });
  const user = start([ws("old"), ws("new")]);
  act(() => { board("new"); useTiles.getState().addClaudeTile("new", "/code/new"); });
  await user.click(screen.getByRole("button", { name: "add" }));
  await user.click(screen.getByRole("button", { name: "Open a folder…" }));
  await frames();
  expect(document.querySelector(".wall-tile-open")).toBeTruthy();
  expect(field()).toBeTruthy();
  expect(document.activeElement).not.toBe(field());
});
