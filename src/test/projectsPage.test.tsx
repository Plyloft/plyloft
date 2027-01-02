// Projects (the Wall, early version): a tile for each project, over the hosts,
// which stay mounted. It opens nothing before a press, and reads nothing of a
// project not opened yet.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "../components/CommandPalette";
import { NewWorkspaceShell } from "../components/NewWorkspaceShell";
import { HOLD_MS } from "../components/wallPage/WallBoard";
import { READ_AGAIN_MS } from "../hooks/useClosedCards";
import { resetClosedForTests } from "../store/closedProjects";
import { useAddProject } from "../store/addProjectStore";
import { useClaudeAccounts } from "../store/claudeAccountsStore";
import { resetWallRestForTest } from "../hooks/useWallRest";
import { useDoctor } from "../store/doctorStore";
import { useInbox } from "../store/inboxStore";
import { closeTabNow, terminalsInFront } from "../store/shellKeys";
import { onScreenNow } from "../store/onScreen";
import { READ_LIMIT_MS } from "../store/closedProjects";
import { useWhileAway } from "../store/presence";
import { endQuickTour, nextQuickMark, startQuickTour, useQuickTour } from "../store/quickTourStore";
import { openProjects, projectsShown, startOnProjects, useProjectsPage } from "../store/projectsPage";
import { resetPausedForTests } from "../store/pausedStore";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { tutorialSnapshotNow } from "../store/tutorialStore";
import { useKanban } from "../store/kanbanStore";
import { useTiles } from "../store/tileStore";
import { goToCenterMode, switchToWorkspace, useUi } from "../store/uiStore";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { act, fireEvent, renderUi, screen, tauri, waitFor, within } from "./render";

vi.mock("@xterm/xterm", () => {
  const noop = () => ({ dispose() {} });
  class FakeTerm {
    cols = 80;
    rows = 24;
    textarea = null;
    options: Record<string, unknown> = {};
    modes = { bracketedPasteMode: false };
    parser = { registerOscHandler: noop };
    buffer = { active: { type: "normal", length: 0, baseY: 0, viewportY: 0, getLine: () => undefined } };
    constructor() {
      return new Proxy(this, { get: (target, prop, receiver) => (prop in target ? Reflect.get(target, prop, receiver) : noop) });
    }
  }
  return { Terminal: FakeTerm };
});
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} dispose() {} proposeDimensions() { return undefined; } } }));
vi.mock("@xterm/addon-search", () => ({ SearchAddon: class { dispose() {} } }));
vi.mock("@xterm/addon-image", () => ({ ImageAddon: class { dispose() {} } }));
vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: class { onContextLoss() {} dispose() {} } }));
vi.mock("../components/KanbanBoard", () => ({ KanbanBoard: () => <h1>the board</h1> }));

const seen = vi.hoisted(() => vi.fn());
vi.mock("../store/presence", async (real) => ({ ...(await real<object>()), awaySeen: seen }));

const project = (id: string): Workspace => ({ id, name: `project ${id}`, cwd: `/tmp/${id}`, createdAt: 0, lastOpenedAt: 0, openFiles: [], activeFile: null });
const THREE = ["w1", "w2", "w3"].map(project);
const setWall = (wall: boolean) =>
  act(() => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall } }, loaded: true }));
const page = () => screen.queryByRole("group", { name: "Projects" });
const row = () => within(screen.getByRole("navigation", { name: "Navigation" })).queryByRole("button", { name: "Projects" });
const names = () => within(page()!).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
const Shell = () => {
  const { workspaces, activeId } = useWorkspaces();
  return <NewWorkspaceShell env={null} warmed={new Set(["w1"])} workspaces={workspaces} activeId={activeId} />;
};

const FEED = (events: object[]) => ({ generatedAt: 1, windowDays: 28, events, costRollup: [], cardSeen: {} }) as never;
const row1 = (ws: string, cardId: string, over: object = {}) => ({ id: `f:${ws}:${cardId}`, kind: "verify_failed", group: "needs_you", workspaceId: ws, workspaceName: ws, cardId, runId: null, title: cardId, detail: null, url: null, at: 1, seenAt: null, seenEligible: true, ...over });
const shut = (id: string, title: string) => ({ id, title, columnId: "complete", archived: false, worktreePath: `/tmp/${id}`, builder: { vendor: "claude", startedAt: 5, sessionLost: true } });

let started = 0;
beforeEach(() => {
  started = 0;
  useKanban.setState({ byWorkspace: {} });
  resetClosedForTests();
  useInbox.setState({ feed: FEED([]), error: null });
  tauri().fixture("wall_read", () => ({ cards: [], copies: [] }));
  tauri().fixture("connect_control", () => null);
  resetPausedForTests();
  tauri().allowUnhandled();
  tauri().fixture("terminal_paused", () => ({}));
  tauri().fixture("drain_status", { draining: false, startedAt: null });
  tauri().fixture("ship_pending_count", 0);
  tauri().fixture("ship_pending_cards", null);
  tauri().fixture("ship_unverified_count", 0);
  tauri().fixture("pty_spawn", () => `pty-${++started}`);
  act(() => {
    useProjectsPage.setState({ open: false });
    useTiles.setState({ byWorkspace: {} });
    useWorkspaces.setState({ workspaces: THREE, activeId: "w1", loaded: true });
    useUi.setState({ centerMode: { w1: "terminals" }, selectedCardId: {}, allSkillsOpen: false });
  });
  setWall(true);
});
afterEach(() => act(() => useProjectsPage.setState({ open: false })));

describe("Projects", () => {
  it("is there only while the Wall is on, with more than one project", () => {
    setWall(false);
    renderUi(<Shell />);
    expect(row()).toBeNull();
    act(openProjects);
    expect(page()).toBeNull();
    setWall(true);
    expect(row()).toBeTruthy();
    act(openProjects);
    expect(page()).toBeTruthy();
    // Down to one while it is open: its own place is behind.
    act(() => useWorkspaces.setState({ workspaces: THREE.slice(0, 1) }));
    expect([row(), page()]).toEqual([null, null]);
    act(() => useWorkspaces.setState({ workspaces: THREE }));
    expect(page()).toBeNull();
    act(openProjects);
    setWall(false);
    expect(page()).toBeNull();
  });

  it("shows a tile each, and a press opens that project's Wall", async () => {
    const { user } = renderUi(<Shell />);
    await user.click(row()!);
    expect(row()!.getAttribute("aria-current")).toBe("page");
    expect(names()).toEqual(["project w1", "project w2", "project w3"]);
    expect(await within(page()!).findAllByText("Nothing running")).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: "project w2" }));
    expect(page()).toBeNull();
    expect(useWorkspaces.getState().activeId).toBe("w2");
    expect(useUi.getState().centerMode.w2).toBe("wall");
    expect(screen.getByRole("heading", { name: "Wall" })).toBeTruthy();
  });

  /** w3 with no chat open: its board is read, and what its Wall lists is as given. */
  const quiet = (...sessions: object[]) => {
    tauri().fixture("wall_order_load", () => ({}));
    tauri().fixture("terminal_sessions_history_all", () => ({ sessions, unreadable: [] }));
    act(() => {
      useDoctor.setState({ env: { path: "/usr/bin", shell: "/bin/zsh", claudePath: "/c", codexPath: null } } as never);
      useClaudeAccounts.setState({ rows: [] });
      useKanban.setState({ byWorkspace: { w3: { cards: [], loaded: true } } as never });
    });
  };

  it("gives a project with no chat open its keyboard, once its box can be written in", async () => {
    resetWallRestForTest();
    quiet({ id: "r1", workspaceId: "w3", kind: "claude", cwd: "/tmp/w3", cliSessionId: "s1", startedAt: 1, endedAt: Date.now() - 3_600_000, title: "Old chat", live: false, resumable: true });
    let read = (_: unknown) => {};
    tauri().fixture("wall_box_load", () => new Promise((done) => { read = done; }));
    const { user } = renderUi(<Shell />);
    act(openProjects);
    await user.click(screen.getByRole("button", { name: "project w3" }));
    await screen.findByText("Old chat");
    await new Promise((done) => setTimeout(done, 100));
    await act(async () => read(null));
    await waitFor(() => expect(document.activeElement?.className).toBe("wall-box-text"));
  });

  it("Resume a chat opens this project's chats in History, with the keyboard there", async () => {
    resetWallRestForTest();
    quiet();
    const { user } = renderUi(<Shell />);
    act(openProjects);
    await user.click(screen.getByRole("button", { name: "project w3" }));
    await user.click(await screen.findByRole("button", { name: "Resume a chat" }));
    expect(useUi.getState().centerMode.w3).toBe("activity");
    expect(useUi.getState().historyView).toMatchObject({ tab: "sessions", workspaceId: "w3" });
    await waitFor(() => expect(document.activeElement?.closest(".center-mode-activity")).toBeTruthy());
  });

  it("adds a project from its header", async () => {
    const { user } = renderUi(<Shell />);
    act(openProjects);
    await user.click(within(document.querySelector<HTMLElement>(".center-mode-allskills")!).getByRole("button", { name: "Add a project" }));
    expect(useAddProject.getState().open).toBe(true);
    act(() => useAddProject.getState().closeAddProject());
  });

  it("goes back from a Wall with Esc, with the keyboard on that project", async () => {
    const { user } = renderUi(<Shell />);
    act(openProjects);
    await user.click(screen.getByRole("button", { name: "project w3" }));
    // In a field Esc is the field's.
    const field = document.body.appendChild(document.createElement("input"));
    fireEvent.keyDown(field, { key: "Escape" });
    // And so it is of what already used it, and of a menu.
    const used = (e: KeyboardEvent) => e.preventDefault();
    document.body.addEventListener("keydown", used);
    fireEvent.keyDown(document.body, { key: "Escape" });
    document.body.removeEventListener("keydown", used);
    field.remove();
    expect(page()).toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(page()).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "project w3" }));
    // It is the top: Esc there does nothing.
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(page()).toBeTruthy();
  });

  it("puts who waits first, with how many and what the first one asks", async () => {
    const card = { id: "k", workspaceId: "w3", title: "Prices", columnId: "complete", lastRunStatus: "success", verifyStatus: "failed", worktreePath: "/tmp/w3/.w/k", builder: { vendor: "claude", bypass: false, startedAt: 5, sessionLost: false, snapshots: [] } };
    act(() => useKanban.setState((x) => ({ byWorkspace: { ...x.byWorkspace, w3: { ...x.byWorkspace.w3, cards: [card], loaded: true } as never } })));
    renderUi(<Shell />);
    act(openProjects);
    await waitFor(() => expect(names()[0]).toBe("project w3"));
    const first = within(page()!).getAllByRole("article")[0];
    expect(first.querySelector(".wall-mark--needs-you")).toBeTruthy();
    expect(first.textContent).toContain("1 needs you");
    expect(first.textContent).toContain("Prices: ");
  });

  it("moves no tile under the mouse, and puts them in order after", () => {
    vi.useFakeTimers();
    try {
      renderUi(<Shell />);
      act(openProjects);
      fireEvent.mouseMove(document.querySelector(".center-mode-allskills .wall-board")!);
      const card = { id: "k", workspaceId: "w3", title: "Prices", columnId: "complete", lastRunStatus: "success", verifyStatus: "failed", worktreePath: "/tmp/w3/.w/k", builder: { vendor: "claude", bypass: false, startedAt: 5, sessionLost: false, snapshots: [] } };
      act(() => useKanban.setState((x) => ({ byWorkspace: { ...x.byWorkspace, w3: { ...x.byWorkspace.w3, cards: [card], loaded: true } as never } })));
      expect(names()).toEqual(["project w1", "project w2", "project w3"]);
      expect(within(page()!).getByText("1 needs you")).toBeTruthy();
      act(() => void vi.advanceTimersByTime(HOLD_MS + 50));
      expect(names()[0]).toBe("project w3");
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts nothing, stops nothing, and opens no project", async () => {
    act(() => void useTiles.getState().addShellTile("w1", "/tmp/w1"));
    renderUi(<Shell />);
    await waitFor(() => expect(tauri().callsOf("pty_spawn")).toHaveLength(1));
    const host = document.querySelector(".tile-grid-host");
    act(openProjects);
    act(() => goToCenterMode("w1", "terminals"));
    act(openProjects);
    expect(document.querySelector(".tile-grid-host")).toBe(host);
    expect(tauri().callsOf("pty_spawn")).toHaveLength(1);
    for (const cmd of ["pty_kill", "kanban_load", "workspace_set_active", "git_status"]) expect(tauri().callsOf(cmd), cmd).toHaveLength(0);
    expect(document.querySelector(".center-stage--app-page")).toBeTruthy();
  });

  describe("a project not opened since launch", () => {
    const boards = (of: Record<string, object[]>) => tauri().fixture("wall_read", ({ workspaceId }: Record<string, unknown>) => ({ cards: of[workspaceId as string] ?? [], copies: [] }));
    const words = (name: string) => within(page()!).getByRole("article", { name }).textContent;

    it("says who waits there, before anybody opens it", async () => {
      boards({ w3: [shut("k", "Prices"), shut("m", "Menu")] });
      act(() => useInbox.setState({ feed: FEED([row1("w3", "k", { kind: "review_needed", detail: "changes requested — needs you" }), row1("w3", "m", { group: "on_hold", kind: "card_running" })]) }));
      renderUi(<Shell />);
      act(openProjects);
      await waitFor(() => expect(names()[0]).toBe("project w3"));
      expect(words("project w3")).toContain("1 needs you");
      expect(words("project w3")).toContain("Prices: Changes requested");
      expect(tauri().callsOf("kanban_load")).toHaveLength(0);
    });

    it("never says nothing is there before it is read, one project at a time", async () => {
      const answers: (() => void)[] = [];
      tauri().fixture("wall_read", ({ workspaceId }: Record<string, unknown>) => new Promise((done) => answers.push(() => done({ cards: workspaceId === "w2" ? null : [], copies: [] }))));
      renderUi(<Shell />);
      act(openProjects);
      expect(within(page()!).getAllByText("Not read yet")).toHaveLength(3);
      for (const n of [1, 2, 3]) {
        await waitFor(() => expect(tauri().callsOf("wall_read")).toHaveLength(n));
        await act(async () => answers[n - 1]());
      }
      expect([words("project w1"), words("project w2"), words("project w3")]).toEqual([expect.stringContaining("Nothing running"), expect.stringContaining("Couldn’t be read"), expect.stringContaining("Nothing running")]);
    });

    it("isn't said to be empty when its copies can't be read", async () => {
      tauri().fixture("wall_read", () => ({ cards: [], copies: null }));
      renderUi(<Shell />);
      act(openProjects);
      await waitFor(() => expect(within(page()!).getAllByText("Couldn’t be read")).toHaveLength(3));
    });

    it("holds none of the others when one doesn't answer, and can be read again", async () => {
      vi.useFakeTimers();
      try {
        let stuck = true;
        tauri().fixture("wall_read", ({ workspaceId }: Record<string, unknown>) => (workspaceId === "w1" && stuck ? new Promise(() => {}) : { cards: [], copies: [] }));
        renderUi(<Shell />);
        act(openProjects);
        const again = () => screen.queryByRole("button", { name: "Read again" });
        await act(() => vi.advanceTimersByTimeAsync(READ_LIMIT_MS - 1_000));
        expect([words("project w1"), again()]).toEqual([expect.stringContaining("Not read yet"), null]);
        await act(() => vi.advanceTimersByTimeAsync(2_000));
        expect(words("project w1")).toContain("Couldn’t be read");
        expect(words("project w3")).toContain("Nothing running");
        stuck = false;
        fireEvent.click(again()!);
        expect([words("project w1"), again()]).toEqual([expect.stringContaining("Not read yet"), null]);
        await act(() => vi.advanceTimersByTimeAsync(100));
        expect(words("project w1")).toContain("Nothing running");
        expect(tauri().callsOf("wall_read")).toHaveLength(4);
      } finally {
        vi.useRealTimers();
      }
    });

    it("comes in the order of who waits longest", async () => {
      boards({ w2: [shut("k", "Prices")], w3: [shut("m", "Menu")] });
      act(() => useInbox.setState({ feed: FEED([row1("w2", "k", { at: 200 }), row1("w3", "m", { at: 100 })]) }));
      renderUi(<Shell />);
      act(openProjects);
      await waitFor(() => expect(names()).toEqual(["project w3", "project w2", "project w1"]));
    });

    it("reads first the projects where somebody waits", async () => {
      act(() => useInbox.setState({ feed: FEED([row1("w3", "k")]) }));
      renderUi(<Shell />);
      act(openProjects);
      await waitFor(() => expect(tauri().callsOf("wall_read").map((c) => c.args.workspaceId)).toEqual(["w3", "w1", "w2"]));
    });

    it("isn't known while the Inbox isn't", async () => {
      act(() => useInbox.setState({ feed: null }));
      renderUi(<Shell />);
      act(openProjects);
      await waitFor(() => expect(tauri().callsOf("wall_read")).toHaveLength(3));
      expect(within(page()!).getAllByText("Not read yet")).toHaveLength(3);
      act(() => useInbox.setState({ error: "The Inbox couldn't be read." }));
      expect(within(page()!).getAllByText("Couldn’t be read")).toHaveLength(3);
    });

    it("is read rarely, not when the page opens again, and an open one never", async () => {
      vi.useFakeTimers();
      try {
        act(() => useKanban.setState({ byWorkspace: { w1: { cards: [], loaded: true } } as never }));
        renderUi(<Shell />);
        const reads = () => tauri().callsOf("wall_read").length;
        act(openProjects);
        await act(() => vi.advanceTimersByTimeAsync(2_000));
        expect(reads()).toBe(2);
        act(() => goToCenterMode("w1", "board"));
        act(openProjects);
        await act(() => vi.advanceTimersByTimeAsync(READ_AGAIN_MS - 10_000));
        expect(reads()).toBe(2);
        await act(() => vi.advanceTimersByTimeAsync(READ_AGAIN_MS + 20_000));
        expect(reads()).toBeGreaterThan(2);
        expect(reads()).toBeLessThanOrEqual(6);
        act(() => goToCenterMode("w1", "board"));
        const left = reads();
        await act(() => vi.advanceTimersByTimeAsync(3 * READ_AGAIN_MS));
        expect(reads()).toBe(left);
      } finally {
        vi.useRealTimers();
      }
    });

    it("is read again when the Inbox names a card it didn't have", async () => {
      vi.useFakeTimers();
      try {
        renderUi(<Shell />);
        act(openProjects);
        await act(() => vi.advanceTimersByTimeAsync(40_000));
        boards({ w2: [shut("new", "New one")] });
        act(() => useInbox.setState({ feed: FEED([row1("w2", "new")]) }));
        await act(() => vi.advanceTimersByTimeAsync(1_000));
        expect(tauri().callsOf("wall_read")).toHaveLength(4);
        expect(words("project w2")).toContain("New one: ");
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("keeps the keys of what is behind it from acting", () => {
    const tile = useTiles.getState().addShellTile("w1", "/tmp/w1").id;
    act(() => useTiles.getState().setExpanded("w1", tile));
    expect([terminalsInFront("w1"), closeTabNow("w1")]).toEqual([true, "collapseTile"]);
    act(openProjects);
    expect([terminalsInFront("w1"), closeTabNow("w1")]).toEqual([false, "nothing"]); // The app itself: appKeysProjects.test.tsx
  });

  it("is what the person looks at: no chat behind it counts as seen", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    expect(onScreenNow()?.mode).toBe("terminals");
    act(openProjects);
    expect(onScreenNow()).toBeNull();
    vi.restoreAllMocks();
  });

  it("leaves what happened while away unread behind it", () => {
    const away = { since: 1, rows: [{ id: "r", workspaceId: "w1", title: "Prices", words: "Checks failed", at: 2, target: { kind: "card", cardId: "k" } }], more: false };
    act(() => {
      useUi.setState({ centerMode: { w1: "inbox" } });
      openProjects();
    });
    renderUi(<Shell />);
    seen.mockClear();
    act(() => useWhileAway.setState({ away: away as never }));
    expect(seen).not.toHaveBeenCalled();
    act(() => goToCenterMode("w1", "inbox"));
    expect(seen).toHaveBeenCalled();
    act(() => useWhileAway.setState({ away: null }));
  });

  it("is where the Quick tour goes back to", () => {
    tauri().fixture("settings_set", ({ settings }: Record<string, unknown>) => settings);
    renderUi(<Shell />);
    expect(tutorialSnapshotNow().mode).toBe("terminals");
    act(openProjects);
    expect(tutorialSnapshotNow().mode, "nothing behind it is where the tour is").toBeNull();
    act(() => startQuickTour());
    for (let i = 0; i < 12 && projectsShown(); i += 1) act(() => nextQuickMark());
    expect([projectsShown(), !!useQuickTour.getState().quick]).toEqual([false, true]);
    act(() => endQuickTour());
    expect(projectsShown()).toBe(true);
  });

  it("keeps Esc from the card behind it", async () => {
    const card = { id: "k", workspaceId: "w1", title: "Prices", columnId: "todo", createdAt: 1, updatedAt: 1, labels: [], description: "" };
    act(() => {
      useKanban.setState({ byWorkspace: { w1: { cards: [card], loaded: true } } } as never);
      useUi.setState({ centerMode: { w1: "board" }, selectedCardId: { w1: "k" } });
    });
    renderUi(<Shell />);
    await waitFor(() => expect(document.querySelector("[data-ply-card-id='k']")).toBeTruthy());
    const open = () => useUi.getState().selectedCardId.w1;
    act(openProjects);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(open()).toBe("k");
    act(() => useProjectsPage.setState({ open: false }));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(open() ?? null).toBeNull();
  });

  it("is left by any place, the one behind it included, and by another project", () => {
    renderUi(<Shell />);
    const leaves: (() => void)[] = [
      () => goToCenterMode("w1", "terminals"),
      () => goToCenterMode("w1", "board"),
      () => useUi.getState().setAllSkillsOpen(true),
      () => void useWorkspaces.getState().setActive("w2"),
      // The one already open, chosen again: ⌘1, ⌘K, `atelier <folder>`; the switcher.
      () => void useWorkspaces.getState().setActive("w2"),
      () => switchToWorkspace("w2"),
    ];
    for (const leave of leaves) {
      act(openProjects);
      expect(projectsShown()).toBe(true);
      act(leave);
      expect(projectsShown(), String(leave)).toBe(false);
    }
  });

  it("is in the palette", async () => {
    act(() => useUi.getState().openPalette("commands"));
    const { user } = renderUi(<CommandPalette activeWorkspaceId="w1" claudeAvailable onOpenInstalledSelfCheck={() => {}} />);
    await user.click(await screen.findByText("Go to Projects"));
    expect(projectsShown()).toBe(true);
  });
});

describe("at launch", () => {
  const launch = (workspaces: Workspace[], wall = true) => {
    act(() => {
      useUi.setState({ centerMode: {} });
      useWorkspaces.setState({ workspaces: [], activeId: null, loaded: false });
      useSettings.setState({ loaded: false });
    });
    const stop = startOnProjects();
    act(() => useWorkspaces.setState({ workspaces, activeId: "w1", loaded: true }));
    expect(projectsShown(), "not before the settings are read").toBe(false);
    setWall(wall);
    return stop;
  };

  it("opens on Projects, once", () => {
    const stop = launch(THREE);
    expect(projectsShown()).toBe(true);
    act(() => goToCenterMode("w1", "board"));
    setWall(true);
    expect(projectsShown()).toBe(false);
    stop();
  });

  it("opens the Wall of the only project", () => {
    launch(THREE.slice(0, 1))();
    expect(projectsShown()).toBe(false);
    expect(useUi.getState().centerMode.w1).toBe("wall");
  });

  it("changes nothing with the Wall off", () => {
    launch(THREE, false)();
    expect(projectsShown()).toBe(false);
    expect(useUi.getState().centerMode).toEqual({});
  });
});
