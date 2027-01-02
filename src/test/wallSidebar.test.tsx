// The sidebar with the Wall on: what a first-time user reads, and that
// nothing today's sidebar leads to is lost. With it off, today's sidebar.
import { beforeEach, describe, expect, it } from "vitest";
import { OPEN_PALETTE_EVENT, WorkspaceSidebar } from "../components/WorkspaceSidebar";
import type { MachineLoad } from "../lib/machineLoad";
import { shortcutKeys } from "../lib/shortcuts";
import { NAV_DESTINATIONS } from "../lib/sidebarNav";
import { useAddProject } from "../store/addProjectStore";
import { useKanban } from "../store/kanbanStore";
import { openProjects, useProjectsPage } from "../store/projectsPage";
import { useMachineLoad } from "../store/machineLoadStore";
import { useQuickTour } from "../store/quickTourStore";
import { useSettings } from "../store/settingsStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { boardCard } from "./boardFixtures";
import { CommandPalette } from "../components/CommandPalette";
import { ModeHeader } from "../components/ModeHeader";
import { ProjectsBoard } from "../components/projectsPage/ProjectsPage";
import { ShortcutsSheet } from "../components/ShortcutsSheet";
import { useAllSkills } from "../store/allSkillsStore";
import { useInbox } from "../store/inboxStore";
import { act, nextFrame, renderUi, screen, tauri, within } from "./render";

const ws = (id: string, name: string): Workspace => ({ id, name, cwd: `/code/${name}`, createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null });
const LOAD: MachineLoad = { cores: 10, busyCores: 3, endedCores: 0, busy: false, says: null, heaviest: null, saidCores: null, memory: "good", memoryTotal: 16 * 1024 ** 3, live: true, trend: null, reading: false, sessions: [], plyloft: null, unplaced: null, beside: [] };
const wall = (on: boolean) => useSettings.setState((s) => ({ settings: { ...s.settings, behavior: { ...s.settings.behavior, wall: on } } }));

async function show({ on = true, projects = [ws("a", "Notes"), ws("b", "Shop")], active = "a" as string | null } = {}) {
  tauri().allowUnhandled();
  tauri().fixture("drain_status", { draining: false, startedAt: null });
  tauri().fixture("ship_pending_count", 0);
  tauri().fixture("ship_pending_cards", null);
  tauri().fixture("ship_unverified_count", 0);
  act(() => {
    useWorkspaces.setState({ workspaces: projects, activeId: active, loaded: true });
    wall(on);
    if (active) useUi.setState({ centerMode: { [active]: "wall" } });
    useTiles.getState().addShellTile("a", "/code/Notes");
  });
  const view = renderUi(<WorkspaceSidebar env={null} />);
  await nextFrame();
  return view;
}
const bar = () => screen.getByRole("complementary", { name: "Sidebar" });
const row = (name: string | RegExp) => within(bar()).getByRole("button", { name });
const missing = (name: string | RegExp) => expect(within(bar()).queryByRole("button", { name })).toBeNull();
const mode = () => useUi.getState().centerMode.a;

beforeEach(() => {
  useMachineLoad.setState({ load: null });
  useProjectsPage.setState({ open: false });
  useQuickTour.setState({ quick: null, tip: null });
  useUi.setState({ allSkillsOpen: false, settingsOverlayOpen: false, renameWorkspaceRequest: null });
  useTiles.setState({ byWorkspace: {} });
  useKanban.setState({ byWorkspace: {} });
  useAllSkills.setState({ attention: 0 });
  useInbox.setState({ feed: null });
});

describe("the sidebar with the Wall on", () => {
  it("reads: Search with its key, Projects, Inbox, the project with its three places, More, Settings, Help", async () => {
    await show();
    expect([...bar().querySelectorAll(".wall-place")].map((el) => el.textContent)).toEqual([`Search${shortcutKeys("palette")}`, "Projects", "Inbox", "Wall", "Board", "Code", "More", "Settings", "Help"]);
    expect(bar().querySelector(".wall-side-head")?.textContent).toContain("Notes");
    expect(row("Wall").getAttribute("aria-current")).toBe("page");
  });

  it("Search is there wherever the person is, once", async () => {
    const view = await show();
    let searched = 0;
    const heard = () => searched++;
    window.addEventListener(OPEN_PALETTE_EVENT, heard);
    for (const to of ["board", "code", "library"] as const) {
      act(() => useUi.setState({ centerMode: { a: to } }));
      await view.user.click(row(/^Search/));
    }
    await view.user.click(row("More"));
    expect(within(bar()).getAllByRole("button", { name: /^Search/ })).toHaveLength(1);
    window.removeEventListener(OPEN_PALETTE_EVENT, heard);
    expect(searched).toBe(3);
  });

  it("doesn't repeat the chats, nor list the other projects", async () => {
    await show({ projects: [ws("a", "Notes"), ...Array.from({ length: 11 }, (_, i) => ws(`p${i}`, `Project ${i}`))] });
    expect(bar().querySelector("[data-ply-tour='terminals-card-sessions'], .shell-session, .shell-stack, .shell-switcher")).toBeNull();
    expect(bar().textContent).not.toMatch(/Project \d/);
    expect(bar().querySelectorAll(".wall-place")).toHaveLength(9);
  });

  it("says project, never workspace", async () => {
    const view = await show();
    await view.user.click(row("More"));
    await view.user.click(row("More for Notes"));
    const said = [bar().textContent, ...[...bar().querySelectorAll("*")].flatMap((el) => ["title", "aria-label", "placeholder"].map((a) => el.getAttribute(a)))].join(" ");
    expect(said).not.toMatch(/workspace/i);
  });

  it("every place of today's sidebar is a press away, each with its tour anchor", async () => {
    const view = await show();
    let searched = 0;
    window.addEventListener(OPEN_PALETTE_EVENT, () => searched++, { once: true });
    await view.user.click(row("More"));
    for (const d of NAV_DESTINATIONS) if (d.id !== "ship-batch") expect(document.querySelectorAll(`[data-ply-tour="${d.tour}"]`), d.id).toHaveLength(1);
    for (const [name, to] of [["Inbox", "inbox"], ["Board", "board"], ["Code", "code"], ["Terminals", "terminals"], ["Library", "library"], ["History", "activity"], ["Wall", "wall"]]) {
      await view.user.click(row(name));
      expect(mode(), name).toBe(to);
      expect(row(name).getAttribute("aria-current"), name).toBe("page");
    }
    await view.user.click(row("All skills"));
    expect(useUi.getState().allSkillsOpen).toBe(true);
    expect(row("Wall").getAttribute("aria-current")).toBeNull();
    await view.user.click(row(/^Search/));
    expect(searched).toBe(1);
    await view.user.click(row("Settings"));
    expect(useUi.getState().settingsOverlayOpen).toBe(true);
    await view.user.click(row("Projects"));
    expect(useProjectsPage.getState().open).toBe(true);
  });

  it("keeps the rarely used behind More, and always shows the place the person is on", async () => {
    const view = await show();
    for (const name of ["Terminals", "Library", "History", "All skills"]) missing(name);
    act(() => useUi.setState({ centerMode: { a: "terminals" } }));
    expect(row("Terminals").getAttribute("aria-current")).toBe("page");
    missing("Library");
    await view.user.click(row("More"));
    row("Library");
    expect(row("More").getAttribute("aria-expanded")).toBe("true");
    await view.user.click(row("More"));
    expect(row("More").getAttribute("aria-expanded")).toBe("false");
    missing("Library");
    row("Terminals");
  });

  it("This computer, in More, opens today's list at the foot, and gives the keyboard back", async () => {
    tauri().fixture("machine_load", () => LOAD);
    act(() => useMachineLoad.setState({ load: LOAD }));
    const view = await show();
    missing("What uses this computer");
    await view.user.click(row("More"));
    await view.user.click(row("This computer"));
    const list = screen.getByRole("menu", { name: "What uses this computer" });
    expect(list.closest(".wall-sidebar-foot")).not.toBeNull();
    expect(list.textContent).toContain("CPU and memory are fine");
    await view.user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    missing("What uses this computer");
    expect(document.activeElement).toBe(row("This computer"));
    // And again.
    await view.user.click(row("This computer"));
    expect(screen.getByRole("menu", { name: "What uses this computer" })).toBeTruthy();
    // With More closed meanwhile, on More.
    act(() => row("More").click());
    await view.user.keyboard("{Escape}");
    expect(document.activeElement).toBe(row("More"));
  });

  it("This computer isn't in More while its row says the computer is slow", async () => {
    const slow = { ...LOAD, busy: true, busyCores: 9.5 };
    tauri().fixture("machine_load", () => slow);
    act(() => useMachineLoad.setState({ load: slow }));
    const view = await show();
    await view.user.click(row("More"));
    row("What uses this computer");
    missing("This computer");
  });

  it("opens More when a tour starts, so what it points at is there", async () => {
    await show();
    missing("Library");
    act(() => useQuickTour.setState({ quick: { marks: [], index: 0, origin: {}, left: null, shown: 0 } as never }));
    row("Library");
    act(() => useQuickTour.setState({ quick: null }));
    missing("Library");
  });

  it("a tour leaves More open for who had opened it", async () => {
    const view = await show();
    await view.user.click(row("More"));
    act(() => useQuickTour.setState({ quick: { marks: [], index: 0, origin: {}, left: null, shown: 0 } as never }));
    act(() => useQuickTour.setState({ quick: null }));
    row("Library");
  });

  it("More says how many skills need a look while it is closed", async () => {
    const view = await show();
    act(() => useAllSkills.setState({ attention: 3 }));
    expect(row(/^More ?\d*$/).textContent).toBe("More3");
    await view.user.click(row(/^More ?\d*$/));
    expect(row(/^More ?\d*$/).textContent).toBe("More");
    expect(row(/^All skills/).textContent).toBe("All skills3");
  });

  it("two projects with one name are told apart by their folder", async () => {
    const twins = [{ ...ws("a", "Notes"), cwd: "/code/one" }, { ...ws("b", "Notes"), cwd: "/code/two" }];
    const view = await show({ projects: twins });
    await view.user.click(row("More for Notes"));
    expect(screen.getByRole("menu").querySelector(".ux-menu-heading")?.textContent).toBe("/code/one");
    expect(bar().querySelector(".wall-side-head > span")?.getAttribute("title")).toBe("Notes\n/code/one");
    view.unmount();
    renderUi(<ProjectsBoard tiles={[{ id: "a", tile: { name: "Notes", state: "quiet", stateWords: "Nothing running", detail: "/code/one" } }, { id: "c", tile: { name: "Shop", state: "quiet", stateWords: "Nothing running" } }]} onOpen={() => {}} />);
    screen.getByRole("button", { name: "Notes /code/one" });
    screen.getByRole("button", { name: "Shop" });
  });

  it("F2 on the project's ⋯ renames it, as the shortcuts sheet says", async () => {
    const view = await show();
    row("More for Notes").focus();
    await view.user.keyboard("{F2}");
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveProperty("value", "Notes");
  });

  it("with one project there is no Projects row", async () => {
    await show({ projects: [ws("a", "Notes")] });
    missing("Projects");
    row("Wall");
  });

  it("on Projects, that row is the one", async () => {
    await show();
    act(() => openProjects());
    expect(row("Projects").getAttribute("aria-current")).toBe("page");
    expect(bar().querySelectorAll("[aria-current]")).toHaveLength(1);
  });

  it("with no project it offers one, and nothing leads nowhere", async () => {
    const view = await show({ projects: [], active: null });
    missing("Wall");
    expect(row("Inbox")).toHaveProperty("disabled", true);
    await view.user.click(row("More"));
    missing("Terminals");
    missing("Library");
    expect(row("History")).toHaveProperty("disabled", true);
    await view.user.click(row("Add a project"));
    expect(useAddProject.getState().open).toBeTruthy();
  });

  it("the project's ⋯ renames and removes", async () => {
    const view = await show();
    tauri().fixture("workspace_rename", null);
    tauri().fixture("workspace_list", { workspaces: [ws("a", "Notes")], activeId: "a" });
    tauri().fixture("workspace_delete", null);
    await view.user.click(row("More for Notes"));
    await view.user.click(screen.getByRole("menuitem", { name: "Rename…" }));
    const field = screen.getByRole("textbox", { name: "Name" });
    expect(field).toHaveProperty("value", "Notes");
    await view.user.clear(field);
    await view.user.type(field, "Diary{Enter}");
    expect(tauri().callsOf("workspace_rename")).toHaveLength(1);
    act(() => useWorkspaces.setState({ workspaces: [ws("a", "Notes")], activeId: "a" }));
    await view.user.click(row(/^More for/));
    await view.user.click(screen.getByRole("menuitem", { name: "Remove…" }));
    const sheet = screen.getByRole("dialog");
    await nextFrame();
    expect(document.activeElement?.textContent).toBe("Cancel");
    expect(within(sheet).getByRole("button", { name: "Remove" }).className).toContain("cbtn--danger");
    tauri().fixture("workspace_delete", () => Promise.reject("disk full"));
    await view.user.click(within(sheet).getByRole("button", { name: "Remove" }));
    expect(screen.getByRole("alert").textContent).toContain("It wasn’t removed. Try again.");
    tauri().fixture("workspace_delete", null);
    await view.user.click(within(sheet).getByRole("button", { name: "Remove" }));
    expect(tauri().callsOf("workspace_delete")).toHaveLength(2);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("⌘K's Rename opens the same", async () => {
    await show();
    act(() => useUi.getState().requestWorkspaceRename("a"));
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveProperty("value", "Notes");
    expect(useUi.getState().renameWorkspaceRequest).toBeNull();
  });

  it("a release of several cards keeps its row", async () => {
    await show();
    const ready = { columnId: "complete", verifyStatus: "passed", shipStatus: "unshipped", workspaceId: "a" } as never;
    act(() => useKanban.setState({ byWorkspace: { a: { cards: [boardCard("r1", ready), boardCard("r2", ready)], loaded: true } } } as never));
    await screen.findByRole("button", { name: "Release 2 cards…" });
  });
});

const waits = (id: string) => ({ id, kind: "card_failed", group: "needs_you", workspaceId: "a", workspaceName: "", cardId: id, runId: null, title: id, detail: null, url: null, at: Date.now(), seenAt: null, seenEligible: true });
describe.each([true, false])("Wall on: %s", (on) => {
  it("Inbox says its number in words", async () => {
    await show({ on });
    row("Inbox");
    act(() => useInbox.setState({ feed: { generatedAt: 1, windowDays: 28, events: [waits("x"), waits("y")], costRollup: [], eligibilityProof: {} } as never }));
    row("Inbox, 2 need you");
    act(() => useInbox.setState({ feed: { generatedAt: 1, windowDays: 28, events: [waits("x")], costRollup: [], eligibilityProof: {} } as never }));
    row("Inbox, 1 needs you");
  });

  it("⌘K, the shortcuts sheet and the headers say the same word as the sidebar", async () => {
    const view = await show({ on });
    view.unmount();
    const { container } = renderUi(<><ModeHeader mode="inbox" /><ModeHeader mode="activity" /></>);
    expect(container.textContent).toContain(on ? "All projects" : "All workspaces");
    expect(/workspace/i.test(container.textContent!)).toBe(!on);
    const palette = renderUi(<CommandPalette activeWorkspaceId="a" claudeAvailable={false} onOpenInstalledSelfCheck={() => {}} />);
    act(() => useUi.getState().openPalette("commands"));
    await nextFrame();
    await palette.user.type(screen.getByRole("textbox", { name: "Search" }), "workspace");
    const found = screen.getAllByRole("option").map((el) => el.textContent).join("|");
    expect(found).toContain(on ? "Rename project…" : "Rename workspace…");
    expect(found).toContain(on ? "Switch to project: Shop" : "Switch to workspace: Shop");
    act(() => useUi.getState().closePalette());
    palette.unmount();
    act(() => useUi.getState().setShortcutsOpen(true));
    renderUi(<ShortcutsSheet />);
    screen.getByText(on ? "Rename the project (on the ⋯ beside its name)" : "Rename the workspace (in the switcher)");
    act(() => useUi.getState().setShortcutsOpen(false));
  });
});

describe("with the Wall off", () => {
  it("is today's sidebar", async () => {
    await show({ on: false });
    expect(bar().querySelector(".wall, .wall-place")).toBeNull();
    expect(bar().closest(".wall")).toBeNull();
    expect([...bar().querySelectorAll(".shell-nav-item .shell-nav-label")].map((el) => el.textContent)).toEqual(["Search", "Inbox", "History", "All skills", "Board", "Code", "Terminals", "Library", "Help", "Settings"]);
    expect(bar().querySelector(".shell-switcher")).not.toBeNull();
    expect(bar().querySelector("[data-ply-tour='terminals-card-sessions']")).not.toBeNull();
  });
});
