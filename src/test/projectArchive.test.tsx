// Archive a project: what is asked first, what is stopped and when, and how it
// comes back.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ArchiveSheets } from "../components/ArchiveSheets";
import { CommandPalette } from "../components/CommandPalette";
import { ProjectsBoard } from "../components/projectsPage/ProjectsPage";
import { WallSidebar } from "../components/wallPage/WallSidebar";
import { WorkspaceSwitcher } from "../components/WorkspaceSwitcher";
import { archiveAsked, askArchive, atRest, bringBack, readArchived, useArchive } from "../store/archiveStore";
import { resetCardRunForTests, useCardRun } from "../store/cardRunStore";
import { useEditor } from "../store/editorStore";
import { openExistingProject } from "../store/firstProjectStore";
import { resetPausedForTests, usePaused } from "../store/pausedStore";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useTiles } from "../store/tileStore";
import { resetToastsForTests, useToasts } from "../store/toastStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { act, fireEvent, renderUi, screen, tauri, waitFor, within } from "./render";

const project = (id: string): Workspace => ({ id, name: `project ${id}`, cwd: `/tmp/${id}`, createdAt: 0, lastOpenedAt: 0, openFiles: [], activeFile: null });
const W1 = { id: "w1", name: "project w1" };
const LOOK = { held: null, chats: [], answering: 0, terminals: 0, shells: 0, team: false, merges: 0 };
let away: string[] = [];
let calls: string[] = [];
let look: object = LOOK;

const setWall = (wall: boolean) => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall } }, loaded: true });
const names = () => useWorkspaces.getState().workspaces.map((w) => w.id);
const toasts = () => useToasts.getState().toasts;

beforeEach(async () => {
  away = [];
  calls = [];
  look = LOOK;
  resetPausedForTests();
  resetToastsForTests();
  setWall(true);
  useTiles.setState({ byWorkspace: {} });
  useEditor.setState({ byWorkspace: {} });
  useArchive.setState({ projects: [], ask: null, listOpen: false, busy: null });
  const all = ["w1", "w2", "w3"].map(project);
  const t = tauri();
  t.fixture("workspace_list", () => ({ workspaces: all.filter((w) => !away.includes(w.id)), activeWorkspaceId: all.find((w) => !away.includes(w.id))?.id ?? null }));
  t.fixture("workspace_cwd_exists", () => true);
  t.fixture("workspace_set_active", () => null);
  t.fixture("workspace_archived", () => all.filter((w) => away.includes(w.id)).map((w) => ({ ...w, archivedAt: 1 })));
  t.fixture("workspace_archive_look", () => look);
  t.fixture("workspace_archive", (a: Record<string, unknown>) => {
    calls.push(`archive ${a.id}`);
    away.push(a.id as string);
    return null;
  });
  t.fixture("workspace_bring_back", (a: Record<string, unknown>) => {
    calls.push(`back ${a.id}`);
    away = away.filter((id) => id !== a.id);
    return null;
  });
  t.fixture("terminal_paused", () => ({}));
  t.fixture("builder_session_screens", () => []);
  t.fixture("plan_exchange_open_cards", () => []);
  await act(() => useWorkspaces.getState().refresh());
});

describe("archive a project", () => {
  it("is done at once when nothing is at work, says so, and one press brings it back", async () => {
    await act(() => askArchive(W1));
    expect(calls).toEqual(["archive w1"]);
    expect(names()).toEqual(["w2", "w3"]);
    expect(useWorkspaces.getState().activeId).toBe("w2");
    const said = toasts().slice(-1)[0]!;
    expect(said.title).toBe("project w1 is archived");
    expect(said.action!.label).toBe("Bring back");
    act(() => said.action!.onClick());
    await waitFor(() => expect(useWorkspaces.getState().activeId).toBe("w1"));
    expect(calls).toEqual(["archive w1", "back w1"]);
    expect(useUi.getState().centerMode.w1).toBe("wall");
  });

  it("its message goes once the project is back, whichever way", async () => {
    for (const back of [() => bringBack(W1), async () => { away = []; await readArchived(); }]) {
      await act(() => askArchive(W1));
      expect(toasts().map((t) => t.title)).toContain("project w1 is archived");
      await act(back);
      expect(toasts()).toEqual([]);
      await act(() => useWorkspaces.getState().refresh());
    }
  });

  it("says the cards that would still start, not those of a line that is paused", async () => {
    let run: object | null = null;
    const line = (why: string | null) => useCardRun.setState({ lines: { w1: { version: 1, run: { proposal: "x", cards: [{ id: "a", step: "working" }, { id: "b", step: "waiting" }, { id: "c", step: "waiting" }], atOnce: 1, afterMerge: false, hours: 4, ms: 0, until: null, why } } } } as never);
    try {
      // The backend says a team also for a line alone.
      look = { ...LOOK, team: true };
      tauri().fixture("connect_control", () => ({ version: 1, run }));
      line(null);
      renderUi(<ArchiveSheets />);
      await act(() => askArchive(W1));
      screen.getByText("2 cards are waiting to start. They don’t start until you bring the project back and press Resume.");
      expect(screen.queryByText("The team pauses.")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      run = { state: "on" };
      await act(() => askArchive(W1));
      screen.getByText("The team pauses.");
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(calls).toEqual([]);
      look = LOOK;
      line("person");
      await act(() => askArchive(W1));
      expect(calls).toEqual(["archive w1"]);
    } finally {
      resetCardRunForTests();
    }
  });

  it("asks first with a chat at work, and stops nothing on Cancel", async () => {
    look = { ...LOOK, chats: [{ ptyId: "p", builder: null }], team: true };
    renderUi(<ArchiveSheets />);
    await act(() => askArchive(W1));
    const sheet = screen.getByRole("dialog");
    within(sheet).getByText("1 chat is working. It stops, and you can resume it later.");
    within(sheet).getByText("The team pauses.");
    fireEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls).toEqual([]);
    expect(names()).toContain("w1");
    await act(() => askArchive(W1));
    fireEvent.click(screen.getByRole("button", { name: "Stop and archive" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toEqual(["archive w1"]);
  });

  it("asks again when more has come up since the question", async () => {
    look = { ...LOOK, team: true };
    renderUi(<ArchiveSheets />);
    await act(() => askArchive(W1));
    look = { ...LOOK, team: true, terminals: 1 };
    await act(() => archiveAsked());
    expect(calls).toEqual([]);
    screen.getByText("1 terminal may be running a command. It closes.");
    await act(() => archiveAsked());
    expect(calls).toEqual(["archive w1"]);
  });

  it("can't be done while something can't be paused, and says what", async () => {
    look = { ...LOOK, held: "A review is running." };
    renderUi(<ArchiveSheets />);
    await act(() => askArchive(W1));
    screen.getByText("A review is running. Archive the project when that’s done.");
    expect(screen.queryByRole("button", { name: /and archive|^Archive$/ })).toBeNull();
    expect(calls).toEqual([]);
  });

  it("saves the unsaved files first, and stops nothing when one can't be saved", async () => {
    tauri().fixture("fs_write_text_file", () => { throw new Error("no room"); });
    useEditor.setState({ byWorkspace: { w1: { openFiles: [{ path: "/tmp/w1/a.txt", content: "new", savedContent: "old" }], activePath: null } } } as never);
    renderUi(<ArchiveSheets />);
    await act(() => askArchive(W1));
    fireEvent.click(screen.getByRole("button", { name: "Save and archive" }));
    await screen.findByText(/a\.txt couldn’t be saved, so nothing was stopped/);
    expect(calls).toEqual([]);
    screen.getByRole("dialog");
  });

  it("a refusal stays on the sheet, with the project where it was", async () => {
    look = { ...LOOK, team: true };
    tauri().fixture("workspace_archive", () => { throw "disk full"; });
    renderUi(<ArchiveSheets />);
    await act(() => askArchive(W1));
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await screen.findByText(/It couldn’t be archived, and nothing was stopped/);
    expect(names()).toContain("w1");
    // One that something holds since a moment ago says what.
    tauri().fixture("workspace_archive", () => {
      look = { ...LOOK, held: "A review is running." };
      throw "A review is running.";
    });
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await screen.findByText("A review is running. Archive the project when that’s done.");
  });

  it("archived with the lists unread: it is said so, never that nothing was stopped", async () => {
    look = { ...LOOK, team: true };
    renderUi(<ArchiveSheets />);
    await act(() => askArchive(W1));
    tauri().fixture("workspace_list", () => { throw "unreadable"; });
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(toasts().slice(-1)[0]!.title).toBe("project w1 is archived, but the list of projects couldn’t be read again");
    expect(atRest("w1")).toBe(true);
    // Still listed, it comes back for real.
    tauri().fixture("workspace_list", () => ({ workspaces: ["w1", "w2", "w3"].map(project), activeWorkspaceId: "w2" }));
    await act(() => bringBack(W1));
    expect(calls).toEqual(["archive w1", "back w1"]);
    expect(atRest("w1")).toBe(false);
  });

  it("a failure after it was archived is an archive; one nobody can read is said as that", async () => {
    tauri().fixture("workspace_archive", () => { away.push("w1"); throw "join archive"; });
    await act(() => askArchive(W1));
    expect(toasts().slice(-1)[0]!.title).toBe("project w1 is archived");
    look = { ...LOOK, team: true };
    renderUi(<ArchiveSheets />);
    await act(() => askArchive({ id: "w2", name: "project w2" }));
    tauri().fixture("workspace_archived", () => { throw "unreadable"; });
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await screen.findByText(/Plyloft couldn’t tell whether the project was archived/);
  });

  it("a chat that starts working while a file is saved is asked about", async () => {
    tauri().fixture("fs_write_text_file", () => { look = { ...LOOK, team: true }; return null; });
    useEditor.setState({ byWorkspace: { w1: { openFiles: [{ path: "/tmp/w1/a.txt", content: "new", savedContent: "old" }], activePath: null } } } as never);
    renderUi(<ArchiveSheets />);
    await act(() => askArchive(W1));
    fireEvent.click(screen.getByRole("button", { name: "Save and archive" }));
    await screen.findByText("The team pauses.");
    expect(calls).toEqual([]);
  });

  it("chats that were in a terminal are there to resume when it is back", async () => {
    const row = { id: "r", kind: "claude", cliSessionId: "talk", title: "One", workspaceId: "w1" };
    tauri().fixture("terminal_paused", () => ({ w1: [row] }));
    const tile = useTiles.getState().addShellTile("w1", "/tmp/w1");
    useTiles.setState((s) => ({ byWorkspace: { w1: { ...s.byWorkspace.w1!, tiles: s.byWorkspace.w1!.tiles.map((t) => (t.id === tile.id ? { ...t, kind: "claude", ptyId: "p", cliSessionId: "talk" } : t)) } } }) as never);
    const { readPaused } = await import("../store/pausedStore");
    await act(async () => void (await readPaused(["w1"])));
    expect(usePaused.getState().byWorkspace.w1).toBeUndefined();
    away = ["w1"];
    await act(() => useWorkspaces.getState().refresh());
    act(() => useTiles.setState({ byWorkspace: {} }));
    await act(() => bringBack(W1));
    expect(usePaused.getState().byWorkspace.w1?.map((r) => r.id)).toEqual(["r"]);
  });

  it("its folder added again opens it as it was", async () => {
    away = ["w3"];
    await act(() => useWorkspaces.getState().refresh());
    await act(() => openExistingProject("w3"));
    expect(calls).toEqual(["back w3"]);
    expect(useWorkspaces.getState().activeId).toBe("w3");
  });
});

describe("its doors", () => {
  it("Projects: Archive on each tile, and the archived ones at the foot, only when there are some", async () => {
    const tiles = [{ id: "w1", tile: { name: "project w1", state: "quiet" as const, stateWords: "Nothing running" } }];
    const { rerender } = renderUi(<ProjectsBoard tiles={tiles} onOpen={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /Archived projects/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^More for project w1/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));
    await waitFor(() => expect(calls).toEqual(["archive w1"]));
    rerender(<ProjectsBoard tiles={tiles} onOpen={vi.fn()} archived={1} />);
    fireEvent.click(screen.getByRole("button", { name: "Archived projects (1)" }));
    renderUi(<ArchiveSheets />);
    fireEvent.click(await screen.findByRole("button", { name: /project w1.*Bring back/ }));
    await waitFor(() => expect(calls).toEqual(["archive w1", "back w1"]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("⌘K has Archive with the Wall on, and the archived ones always; so has the switcher", async () => {
    for (const wall of [true, false]) {
      act(() => setWall(wall));
      act(() => useArchive.setState({ projects: [{ ...project("w9"), archivedAt: 1 }] }));
      const ui = renderUi(<><WorkspaceSwitcher now={1} /><CommandPalette activeWorkspaceId="w1" claudeAvailable onOpenInstalledSelfCheck={() => {}} /></>);
      fireEvent.click(screen.getAllByRole("button").find((b) => b.textContent?.includes("project w1"))!);
      await screen.findByRole("button", { name: "Archived projects (1)" });
      act(() => useUi.getState().openPalette("commands"));
      await screen.findByText("Archived projects");
      expect(!!screen.queryByText("Archive this project")).toBe(wall);
      act(() => useUi.getState().closePalette());
      ui.unmount();
    }
  });

  it("the open project's menu: Archive beside Remove, and the archived ones when there is no Projects page", async () => {
    act(() => useArchive.setState({ projects: [{ ...project("w9"), archivedAt: 1 }] }));
    // What its foot reads.
    tauri().allowUnhandled();
    tauri().fixture("drain_status", () => ({ draining: false, startedAt: null }));
    tauri().fixture("ship_pending_count", () => 0);
    tauri().fixture("ship_pending_cards", () => null);
    tauri().fixture("ship_unverified_count", () => 0);
    const view = renderUi(<WallSidebar env={null} />);
    fireEvent.click(screen.getByRole("button", { name: "More for project w1" }));
    await screen.findByRole("menuitem", { name: "Archive" });
    expect(screen.queryByRole("menuitem", { name: /Archived projects/ })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove…" }));
    screen.getByText(/To put it away and keep them, choose Archive instead/);
    view.unmount();
    act(() => useWorkspaces.setState({ workspaces: [project("w1")], activeId: "w1" }));
    renderUi(<WallSidebar env={null} />);
    fireEvent.click(screen.getByRole("button", { name: "More for project w1" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Archived projects (1)" }));
    expect(useArchive.getState().listOpen).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "More for project w1" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));
    await waitFor(() => expect(calls).toEqual(["archive w1"]));
  });
});
