// The first time with the Wall on (card 6.3): a folder opens and the person
// writes; each thing Setup asked is asked where it is needed, once.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KeepVersionsFirst } from "../components/KeepVersionsFirst";
import { WorkspaceSidebar } from "../components/WorkspaceSidebar";
import { TrustOpens, WallNotifyLine, WallTrustLine } from "../components/wallPage/WallAsks";
import { WallFirst } from "../components/wallPage/WallFirst";
import { KeepVersionsHost, NO_VERSIONS, WallVersionsLine } from "../components/wallPage/WallVersions";
import { autoSetUpForStart } from "../lib/autoSetUp";
import { startBuildWithClaim } from "../lib/cardClaim";
import { setupOpensByItself } from "../lib/setupSteps";
import { isNotNow, NotNow } from "../lib/notNow";
import type { DoctorReport } from "../ipc";
import { useAddProject } from "../store/addProjectStore";
import { useDoctor } from "../store/doctorStore";
import { useGithubStatus } from "../store/githubStatusStore";
import { keepVersions, useKeepVersions, wouldAskVersions } from "../store/keepVersions";
import { setNotificationAccessCache } from "../store/notificationAccessCache";
import { leaveNotifications, noteNotificationDue, useNotifyAsk } from "../store/notifyAsk";
import { useProjectListTrouble } from "../store/projectListTrouble";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { setupAlone, useSetup } from "../store/setupStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { resetWallBoxForTest, useWallBox } from "../store/wallBox";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { act, renderUi, screen, tauri, waitFor } from "./render";

const picked = vi.hoisted(() => ({ path: null as string | null }));
vi.mock("../lib/nativeDialog", async (real) => ({ ...(await real<object>()), openDialog: async () => picked.path }));

const ws = (over: Partial<Workspace> = {}): Workspace => ({ id: "a", name: "Notes", cwd: "/code/notes", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null, ...over });
const report = ({ git = true, named = true } = {}) => ({
  gitWorks: git, gitIdentity: { name: named ? "Ada" : null, email: named ? "a@b.c" : null }, aiReady: true, allRequiredOk: git,
  tools: [{ id: "git", name: "Git", found: git, versionOk: true }, { id: "claude", name: "Claude Code", found: true, versionOk: true }],
}) as unknown as DoctorReport;
const look = { path: "/code/notes", name: "notes", outcome: "not-a-repo", branches: [], largeFiles: [], secrets: [], ignoreLines: [], unnameable: [], toSave: { files: 3, bytes: 900, complete: true, huge: false, topLevel: [] } };
const wall = (on: boolean) => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: on } }, loaded: true } as never);
const projects = (all: Workspace[]) => useWorkspaces.setState({ workspaces: all, activeId: all[0]?.id ?? null, loaded: true } as never);
const calls = (cmd: string) => tauri().callsOf(cmd).map((c) => c.args);
let doctor: DoctorReport;

beforeEach(() => {
  picked.path = null;
  localStorage.clear();
  resetWallBoxForTest();
  doctor = report();
  act(() => {
    wall(true);
    projects([]);
    useProjectListTrouble.setState({ trouble: false } as never);
    useUi.setState({ centerMode: {}, allSkillsOpen: false });
    useTiles.setState({ byWorkspace: {} });
    useSetup.setState({ open: false, alone: false });
    useKeepVersions.setState({ asked: null, busy: {}, byWorkspace: {} });
    useNotifyAsk.setState({ due: false, asking: false });
    useAddProject.setState({ open: false, way: null });
    useDoctor.setState({ report: doctor });
  });
  const t = tauri();
  t.allowUnhandled();
  t.fixture("dependency_doctor", () => doctor);
  t.fixture("workspace_list", () => ({ workspaces: [ws({ id: "new" }), ws({ id: "shop", name: "shop" })], activeId: "new" }));
  t.fixture("workspace_create", ({ cwd, name }: Record<string, unknown>) => ws({ id: "new", cwd: cwd as string, name: name as string }));
  t.fixture("project_config_list", []);
  t.fixture("drain_status", { draining: false, startedAt: null });
  t.fixture("folder_versions", "none");
  t.fixture("folder_versions_look", look);
  t.fixture("project_ignore_plan", ["node_modules/"]);
  t.fixture("folder_versions_start", {});
});

describe("the first screen", () => {
  it("is in Setup's place only with the Wall on: off, Setup opens by itself as before", () => {
    const at = (on: boolean) => setupOpensByItself({ ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: on } });
    expect([at(false), at(true)]).toEqual([true, false]);
  });

  it("one press and a folder is a project, its Wall open, with nothing asked", async () => {
    picked.path = "/code/notes";
    tauri().fixture("folder_open_look", { kind: "open", path: "/code/notes", name: "notes", git: false });
    const { user } = renderUi(<WallFirst />);
    expect(screen.getByRole("heading").textContent).toBe("Open a folder and write");
    await user.click(screen.getByRole("button", { name: "Open a folder…" }));
    await waitFor(() => expect(calls("workspace_create")).toEqual([{ cwd: "/code/notes", name: "notes" }]));
    await waitFor(() => expect(useUi.getState().centerMode.new).toBe("wall"));
    expect(useSetup.getState().open).toBe(false);
    for (const cmd of ["project_inspect", "project_init", "folder_versions_start"]) expect(calls(cmd)).toEqual([]);
  });

  it("closing the panel changes nothing; a folder that can't be opened says why", async () => {
    const { user } = renderUi(<WallFirst />);
    const open = screen.getByRole("button", { name: "Open a folder…" });
    await user.click(open);
    expect(screen.getByRole("alert").textContent).toBe("");
    picked.path = "/Users/me";
    tauri().fixture("folder_open_look", { kind: "refused", words: "That's your whole home folder." });
    await user.click(open);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("That's your whole home folder."));
    expect(calls("workspace_create")).toEqual([]);
  });

  it("a folder inside another Git project offers that one", async () => {
    picked.path = "/code/shop/web";
    tauri().fixture("folder_open_look", ({ path }: Record<string, unknown>) => path === "/code/shop"
      ? { kind: "already-open", workspace: { id: "shop", name: "shop", cwd: "/code/shop" } }
      : { kind: "inside", path, name: "web", top: "/code/shop", topName: "shop" });
    const { user } = renderUi(<WallFirst />);
    await user.click(screen.getByRole("button", { name: "Open a folder…" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("This folder is inside another Git project, “shop”."));
    await user.click(screen.getByRole("button", { name: "Open “shop” instead" }));
    await waitFor(() => expect(useUi.getState().centerMode.shop).toBe("wall"));
  });

  it("an empty one: its name, where it goes, and it opens", async () => {
    tauri().fixture("folder_open_new_look", "~/Projects/my-shop");
    tauri().fixture("folder_open_new", { kind: "open", path: "/p/my-shop", name: "My shop", git: false });
    const { user } = renderUi(<WallFirst />);
    await user.click(screen.getByRole("button", { name: "Start an empty one" }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Start" }).disabled).toBe(true);
    await user.type(screen.getByRole("textbox", { name: "Name" }), "My shop");
    await screen.findByText("It goes in ~/Projects/my-shop");
    await user.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(calls("workspace_create")).toEqual([{ cwd: "/p/my-shop", name: "My shop" }]));
  });

  it("from GitHub: only what is missing is asked, and closing it ends there", async () => {
    useGithubStatus.setState({ refresh: async () => {}, status: null } as never);
    const { user } = renderUi(<WallFirst />);
    await user.click(screen.getByRole("button", { name: "Get one from GitHub" }));
    // Git works: GitHub is the first one asked, alone.
    await waitFor(() => expect(useSetup.getState()).toMatchObject({ open: true, alone: true, step: "github" }));
    act(() => useSetup.getState().closeSetup());
    await waitFor(() => expect(screen.getByRole("button", { name: "Get one from GitHub" })).toBeTruthy());
    expect(useAddProject.getState().open).toBe(false);
  });

  it("the sidebar has only Settings and Help, and nothing says Setup is unfinished", async () => {
    doctor = report({ git: false, named: false });
    act(() => useDoctor.setState({ report: doctor }));
    renderUi(<WorkspaceSidebar env={null} />);
    await act(async () => {});
    const bar = screen.getByRole("complementary", { name: "Sidebar" });
    expect([...bar.querySelectorAll(".wall-place")].map((el) => el.textContent)).toEqual(["Settings", "Help"]);
    expect(bar.querySelector(".shell-status")).toBeNull();
  });
});

describe("Setup isn't finished, with the Wall", () => {
  const foot = async (configured: string[]) => {
    tauri().fixture("project_config_list", configured.map((id) => [id, {}]));
    act(() => {
      projects([ws()]);
      useDoctor.setState({ report: doctor });
    });
    renderUi(<WorkspaceSidebar env={null} />);
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    return [...document.querySelectorAll(".shell-status")].map((r) => r.textContent);
  };
  it("isn't said of a folder opened without Git, even where Git isn't installed", async () => {
    doctor = report({ git: false, named: false });
    expect(await foot([])).toEqual([]);
  });
  it("says what is missing where a project has versions, and opens that step alone", async () => {
    doctor = report({ named: false });
    const rows = await foot(["a"]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("Setup isn't finished: give Git your name and email");
    act(() => screen.getByRole("button", { name: /Finish/ }).click());
    expect(useSetup.getState()).toMatchObject({ open: true, alone: true, step: "git" });
  });
});

describe("keeping versions", () => {
  beforeEach(() => act(() => projects([ws()])));

  it("the line says it, Keep versions… asks in Setup's own sheet, and the line goes", async () => {
    const { user } = renderUi(<><WallVersionsLine workspaceId="a" /><KeepVersionsHost /></>);
    await screen.findByText(NO_VERSIONS);
    await user.click(screen.getByRole("button", { name: "Keep versions…" }));
    await screen.findByRole("dialog", { name: "Keep versions of “notes”?" });
    expect(screen.getByRole("dialog").textContent).toContain("Plyloft keeps versions of this folder with Git. Nothing is uploaded.");
    expect(screen.getByRole("dialog").textContent).toContain("git init -b main");
    tauri().fixture("folder_versions", "kept");
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Keep versions" }).disabled).toBe(false));
    await user.click(screen.getByRole("button", { name: "Keep versions" }));
    await waitFor(() => expect(screen.queryByText(NO_VERSIONS)).toBeNull());
    expect(calls("folder_versions_start")).toEqual([{ workspaceId: "a", choices: { leaveOut: [], acceptIncomplete: false } }]);
  });

  it("Git or its name missing: that step first, alone; closed without it, nothing is touched", async () => {
    doctor = report({ named: false });
    const its = keepVersions("a", "copy");
    await waitFor(() => expect(useSetup.getState()).toMatchObject({ open: true, alone: true, step: "git" }));
    act(() => useSetup.getState().closeSetup());
    expect(await its).toBe("left");
    expect([calls("folder_versions_look"), calls("folder_versions_start")]).toEqual([[], []]);
  });

  it("two projects at once: one after the other, and both are answered", async () => {
    act(() => projects([ws(), ws({ id: "b", name: "Shop" })]));
    const { user } = renderUi(<KeepVersionsHost />);
    const [one, two] = [keepVersions("a", "copy"), keepVersions("b", "copy")];
    await user.click(await screen.findByRole("button", { name: "Not now" }));
    expect(await one).toBe("left");
    await waitFor(() => expect(useKeepVersions.getState().asked?.workspaceId).toBe("b"));
    await user.click(screen.getByRole("button", { name: "Not now" }));
    expect(await two).toBe("left");
  });

  it("a start nobody pressed is told it would ask, and nothing opens", async () => {
    expect(await wouldAskVersions("a")).toBe(true);
    expect([useSetup.getState().open, useKeepVersions.getState().asked]).toEqual([false, null]);
    act(() => wall(false));
    expect(await wouldAskVersions("a")).toBe(false);
  });

  it("a folder with versions, or the Wall off, is asked nothing", async () => {
    tauri().fixture("folder_versions", "kept");
    expect(await keepVersions("a", "copy")).toBe("kept");
    act(() => wall(false));
    tauri().fixture("folder_versions", "none");
    expect(await keepVersions("a", "copy")).toBe("kept");
    expect(calls("folder_versions")).toHaveLength(1);
  });

  it("a card: Not now leaves it where it was, with no error", async () => {
    const { user } = renderUi(<KeepVersionsHost />);
    const its = autoSetUpForStart("a").then(() => "started", (e) => isNotNow(e));
    await screen.findByText(/^To give it its own copy, Plyloft keeps versions/);
    await user.click(screen.getByRole("button", { name: "Not now" }));
    expect(await its).toBe(true);
    const notify = vi.fn();
    const refused = { missing: 'This workspace isn\'t set up. Open Settings › Cards › Building and checking and press Re-detect' };
    const started = await startBuildWithClaim({
      claimStep: async () => true, start: async () => Promise.reject(refused.missing), autoSetUp: async () => Promise.reject(new NotNow()),
      notify, onPlanRefusal: () => false, issueNumber: null, title: "x", press: "Start build", notStarted: "no",
    } as never);
    expect([started, notify.mock.calls.length]).toEqual([false, 0]);
  });

  it("a copy: its sheet comes after, and not when it is left", async () => {
    const left = vi.fn();
    const { user } = renderUi(<><KeepVersionsFirst workspaceId="a" onLeft={left}><p>The copy’s sheet</p></KeepVersionsFirst><KeepVersionsHost /></>);
    await user.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => expect(left).toHaveBeenCalledOnce());
    expect(screen.queryByText("The copy’s sheet")).toBeNull();
  });
});

it("one step alone writes nothing of a Setup left half way", async () => {
  const before = JSON.stringify(useSettings.getState().settings.onboarding);
  const closed = setupAlone("github");
  act(() => useSetup.getState().closeSetup());
  await closed;
  expect(useSetup.getState().alone).toBe(false);
  expect(JSON.stringify(useSettings.getState().settings.onboarding)).toBe(before);
});

describe("the question of trust", () => {
  const waits = (tileId: string, why: "trust" | null = "trust", text = "") =>
    act(() => useWallBox.setState({ byWorkspace: { a: { loaded: true, text, files: [], pick: null, said: null, gone: [], notKept: false, unsent: [{ id: `u-${tileId}`, tileId, who: "Claude", text: "hi", files: [], why, back: false }] } } }));
  const chat = () => {
    let id = "";
    act(() => {
      projects([ws()]);
      useUi.setState({ centerMode: { a: "wall" } });
      id = useTiles.getState().addClaudeTile("a", "/code/notes")!.id;
    });
    return id;
  };
  const open = async () => (await import("../store/wallOpen")).wallChatOf("a");

  it("the first chat opens by itself on it; Plyloft types nothing", async () => {
    const id = chat();
    const view = renderUi(<TrustOpens workspaceId="a" free />);
    expect(await open()).toBeNull();
    waits(id);
    expect(await open()).toBe(id);
    // Left unanswered, and the page comes back: once is enough.
    const { backToWall } = await import("../store/tileActions");
    act(() => backToWall("a"));
    view.unmount();
    renderUi(<TrustOpens workspaceId="a" free />);
    expect(await open()).toBeNull();
    expect(calls("pty_write")).toEqual([]);
  });
  it("not over what the person is writing, nor a second chat's", async () => {
    const { backToWall } = await import("../store/tileActions");
    act(() => backToWall("a"));
    const id = chat();
    renderUi(<TrustOpens workspaceId="a" free />);
    waits(id, "trust", "another thing");
    expect(await open()).toBeNull();
  });
  it("the line over the terminal says who asks, and then that the message goes in", () => {
    waits("t");
    const { container } = renderUi(<WallTrustLine workspaceId="a" tileId="t" who="Codex" />);
    expect(container.textContent).toBe("Codex asks if you trust this folder.Answer below, and your message goes in.");
    waits("t", null);
    expect(container.textContent).toBe("Codex is starting.Your message goes in by itself.");
    act(() => useWallBox.setState({ byWorkspace: {} }));
    expect(container.textContent).toBe("");
  });
});

describe("notifications", () => {
  it("are offered the first time one was due and couldn't be said; macOS asks only on the press", async () => {
    setNotificationAccessCache("not-asked");
    tauri().fixture("notification_request_access", "allowed");
    const { user, container } = renderUi(<WallNotifyLine />);
    expect(container.textContent).toBe("");
    act(() => noteNotificationDue());
    expect(calls("notification_request_access")).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Allow notifications" }));
    await waitFor(() => expect(container.textContent).toBe(""));
    expect(calls("notification_request_access")).toHaveLength(1);
  });
  it("Not now is for good, and nothing is asked with the Wall off or access known", () => {
    setNotificationAccessCache("not-asked");
    act(() => leaveNotifications());
    act(() => noteNotificationDue());
    expect(useNotifyAsk.getState().due).toBe(false);
    localStorage.clear();
    setNotificationAccessCache("denied");
    act(() => noteNotificationDue());
    act(() => wall(false));
    setNotificationAccessCache("not-asked");
    act(() => noteNotificationDue());
    expect(useNotifyAsk.getState().due).toBe(false);
  });
});
