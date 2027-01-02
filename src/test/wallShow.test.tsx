// Card 2.13: whose cards the Wall shows, and which area's. The Board shows
// everyone's, as today, and Projects and the Inbox count everything.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { WallPage } from "../components/wallPage/WallPage";
import { WorkspaceSidebar } from "../components/WorkspaceSidebar";
import { resetReleaseTileForTests } from "../hooks/useReleaseTile";
import { useAreas } from "../store/areaStore";
import { useIdentity } from "../store/identityStore";
import { useInbox } from "../store/inboxStore";
import { useKanban } from "../store/kanbanStore";
import { useProjectsPage } from "../store/projectsPage";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { useWallOpen, setWallOpen } from "../store/wallOpen";
import { useWallPlaces } from "../store/wallPlaces";
import { useWallShow } from "../store/wallShow";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { boardCard } from "./boardFixtures";
import { renderUi } from "./render";
import { tauri } from "./tauri";

const WS: Workspace = { id: "a", name: "Notes", cwd: "/a", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null };
const area = (id: string, name: string, branch: string) => ({ id, name, path: id, root: false, branch, prefix: "", label: `area:${id}`, implicit: false });
const areas = (...its: object[]) => ({ shared: true, readOnly: false, defined: [], areas: its, workspaceBranch: "main", check: { errors: [], warnings: [] }, problem: null, held: false });
const TWO = areas(area("app", "App", "staging"), area("site", "Site", "main"));
const card = (id: string, title: string, over: object = {}) => boardCard(id, { title, workspaceId: "a", columnId: "in_progress", ...over } as never);
/** One a colleague holds; mine is one this computer has a copy of. */
const hers = (id: string, title: string, over: object = {}) => card(id, title, { ghIssueNumber: Number(id.slice(1)), ghAssignees: ["giulia-rossi"], ...over });
const mine = (id: string, title: string, over: object = {}) => card(id, title, { worktreePath: `/a/.plyloft-worktrees/${id}`, ...over });
const board = (...cards: object[]) => act(() => useKanban.setState({ byWorkspace: { a: { cards, loaded: true } } as never }));

beforeEach(() => {
  resetReleaseTileForTests();
  tauri().allowUnhandled();
  tauri().fixture("drain_status", { draining: false, startedAt: null });
  tauri().fixture("ship_pending_count", 0);
  tauri().fixture("ship_pending_cards", null);
  tauri().fixture("ship_unverified_count", 0);
  tauri().fixture("wall_read", () => ({ cards: [], copies: [] }));
  tauri().fixture("wall_order_load", () => ({}));
  tauri().fixture("terminal_paused", () => ({}));
  tauri().fixture("release_scopes", () => []);
  tauri().fixture("areas_get", areas());
  tauri().fixture("github_current_login", "matteo");
  localStorage.clear();
  act(() => {
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
    useProjectsPage.setState({ open: false });
    useUi.setState({ centerMode: { a: "wall" }, selectedCardId: {}, settingsOverlayOpen: false, allSkillsOpen: false });
    useTiles.setState({ byWorkspace: {} });
    useInbox.setState({ feed: null });
    useIdentity.setState({ githubLogin: "matteo", githubLoginAt: Date.now() });
    useAreas.setState({ views: {}, chosen: {} });
    useWallShow.setState({ everyone: {} });
    useWallPlaces.setState({ byWorkspace: {} });
    useWorkspaces.setState({ workspaces: [WS], activeId: "a", loaded: true, cwdMissing: {} });
    setWallOpen("a", null);
  });
});

const names = () => [...document.querySelectorAll(".wall-page-tiles article h3")].map((h) => h.textContent);
const show = () => renderUi(<><WorkspaceSidebar env={null} /><WallPage workspaceId="a" /></>);
const control = () => document.querySelector<HTMLElement>('[data-ply-tour="sidebar-area"]');
async function choose(name: string) {
  fireEvent.click(control()!);
  fireEvent.click(await screen.findByRole("menuitemradio", { name }));
}

describe("whose cards the Wall shows", () => {
  it("mine at first; everyone's adds the colleagues' after mine, with who has them", async () => {
    board(hers("i7", "Invite by email"), mine("c1", "Sign-in page"), hers("i8", "Faster page", { columnId: "todo" }), hers("i9", "Old one", { columnId: "complete" }));
    show();
    await waitFor(() => expect(names()).toEqual(["Sign-in page"]));
    expect(control()!.textContent).toBe("Show: Mine");
    await choose("Everyone’s");
    expect(names()).toEqual(["Sign-in page", "Invite by email", "Faster page"]);
    expect(control()!.textContent).toBe("Show: Everyone’s");
    const her = screen.getByRole("article", { name: "Invite by email" });
    expect(her.textContent).toContain("GR");
    expect(her.textContent).toContain("giulia-rossi");
    expect(her.textContent).toContain("In progress · giulia-rossi");
    expect(screen.getByRole("article", { name: "Faster page" }).textContent).toContain("Claimed");
  });

  it("a colleague's tile opens its card, and offers nothing else", async () => {
    board(hers("i7", "Invite by email"));
    act(() => useWallShow.setState({ everyone: { a: true } }));
    show();
    const her = await screen.findByRole("article", { name: "Invite by email" });
    expect(within(her).getAllByRole("button")).toHaveLength(1);
    fireEvent.click(within(her).getByRole("button"));
    expect(useUi.getState().selectedCardId.a).toBe("i7");
  });

  it("one I hold too, or that runs here, is mine; one whose holder can't be told from me isn't shown as a colleague's", async () => {
    board(hers("i7", "Both of us", { ghAssignees: ["Matteo", "giulia-rossi"] }), hers("i8", "Runs here", { worktreePath: "/a/.plyloft-worktrees/i8" }));
    show();
    await waitFor(() => expect(names()).toEqual(["Runs here"]));
    expect(control()).toBeNull();
    board(hers("i7", "Invite by email"));
    act(() => useIdentity.setState({ githubLogin: null, githubLoginAt: Date.now() }));
    expect(control()).toBeNull();
  });

  it("is kept for the next time, and the Board's control says only the area", async () => {
    tauri().fixture("areas_get", TWO);
    board(hers("i7", "Invite by email", { area: "site" }));
    show();
    await waitFor(() => expect(control()?.textContent).toBe("Show: Mine"));
    await choose("Everyone’s");
    await choose("Site");
    expect(control()!.textContent).toBe("Show: Everyone’s · Site");
    expect(localStorage.getItem("plyloft.wallEveryone.a")).toBe("1");
    act(() => useUi.setState({ centerMode: { a: "board" } }));
    expect(control()!.textContent).toBe("Area: Site");
    fireEvent.click(control()!);
    expect(screen.queryByRole("menuitemradio", { name: "Mine" })).toBeNull();
  });
});

describe("the area on the Wall", () => {
  it("hides only what is another area's, says how many, and one press shows all", async () => {
    tauri().fixture("areas_get", TWO);
    board(mine("c1", "Site card", { area: "site" }), mine("c2", "App card", { area: "app" }), mine("c3", "No area"), mine("c4", "Gone area", { area: "old" }));
    act(() => void useTiles.getState().addClaudeTile("a", "/a", { label: "A chat" }));
    show();
    await waitFor(() => expect(control()?.textContent).toBe("Area: All areas"));
    expect(names()).toHaveLength(5);
    await choose("Site");
    expect([...names()].sort()).toEqual(["A chat", "Gone area", "No area", "Site card"]);
    screen.getByText("1 more in another area");
    fireEvent.click(screen.getByRole("button", { name: "Show all areas" }));
    expect(names()).toHaveLength(5);
    expect(screen.queryByText(/in another area/)).toBeNull();
    expect(control()!.textContent).toBe("Area: All areas");
  });

  it("the line says when one of them waits for the person, and the Inbox's number stays", async () => {
    tauri().fixture("areas_get", TWO);
    // Its checks failed: it waits.
    board(mine("c1", "Site card", { area: "site" }), mine("c2", "App card", { area: "app", builder: { vendor: "claude", startedAt: 1, sessionLost: false, snapshots: [], review: null, status: "ready" }, verifyStatus: "failed" }), mine("c3", "App two", { area: "app" }));
    show();
    await waitFor(() => expect(control()).not.toBeNull());
    const waits = () => within(screen.getByRole("navigation", { name: "Navigation" })).getByRole("button", { name: /^Inbox/ }).textContent;
    const before = waits();
    await choose("Site");
    const line = screen.getByText("2 more in other areas").closest("li")!;
    expect(within(line).getByRole("img", { name: "1 needs you" })).toBeTruthy();
    expect(waits()).toBe(before);
  });

  it("the places of the tiles out of sight are kept", async () => {
    tauri().fixture("areas_get", TWO);
    tauri().fixture("wall_order_change", () => null);
    board(mine("c1", "Site card", { area: "site" }), mine("c2", "App card", { area: "app" }));
    act(() => {
      // Known from the first draw: before that, everything is drawn.
      useAreas.setState({ views: { a: TWO as never }, chosen: { a: "site" } });
      useWallPlaces.setState({ loaded: true, byWorkspace: { a: { "card:a:c2": { place: 0, at: 1 } } } } as never);
    });
    show();
    await waitFor(() => expect(names()).toEqual(["Site card"]));
    const there = () => tauri().callsOf("wall_order_change").flatMap((c) => (c.args.change as { there?: string[] }).there ?? []);
    await waitFor(() => expect(there()).toContain("card:a:c2"));
  });

  it("a tile moved in one area has its place among all the tiles, and moves none of the others", async () => {
    tauri().fixture("areas_get", TWO);
    const kept: Record<string, { place: number }> = {};
    tauri().fixture("wall_order_change", (a: unknown) => void Object.assign(kept, (a as { change: { set?: object } }).change.set));
    // In all areas: App 1, Site 1, App 2, Site 2, Site 3.
    board(...[["c1", "App 1", "app"], ["c2", "Site 1", "site"], ["c3", "App 2", "app"], ["c4", "Site 2", "site"], ["c5", "Site 3", "site"]].map(([id, title, its], i) => mine(id, title, { area: its, createdAt: i + 1, builder: { vendor: "claude", startedAt: i + 1, sessionLost: false, snapshots: [], review: null, status: "building" } })));
    act(() => useWallPlaces.setState({ loaded: true, byWorkspace: {} } as never));
    show();
    await waitFor(() => expect(control()?.textContent).toBe("Area: All areas"));
    const whole = names();
    expect(whole).toHaveLength(5);
    await choose("Site");
    const [first, second, third] = names();
    fireEvent.keyDown(screen.getByRole("button", { name: third! }), { key: "ArrowLeft", altKey: true });
    expect(names()).toEqual([first, third, second]);
    await waitFor(() => expect(Object.values(kept).map((k) => k.place)).toEqual([whole.indexOf(second)]));
    fireEvent.click(screen.getByRole("button", { name: "Show all areas" }));
    expect(names().filter((n) => n!.startsWith("App"))).toEqual(whole.filter((n) => n!.startsWith("App")));
    expect(names().indexOf(third)).toBe(whole.indexOf(second));
  });

  it("a chat open large stays open and listed when its card is of another area", async () => {
    tauri().fixture("areas_get", TWO);
    board(mine("c1", "Site card", { area: "site" }), mine("c2", "App card", { area: "app" }));
    act(() => {
      const t = useTiles.getState().addClaudeTile("a", "/a/.plyloft-worktrees/c2", { label: "Its chat" });
      useTiles.getState().setPtyId(t.id, "p1");
      setWallOpen("a", t.id);
    });
    show();
    await waitFor(() => expect(control()).not.toBeNull());
    await choose("Site");
    expect(useWallOpen.getState().open.a ?? useWallOpen.getState().byWorkspace.a?.[0]).toBeTruthy();
    const side = document.querySelector<HTMLElement>(".wall-side")!;
    expect(side.textContent).toContain("App card");
  });

  it("with nothing of the area, the line is still there", async () => {
    tauri().fixture("areas_get", TWO);
    board(mine("c2", "App card", { area: "app" }));
    show();
    await waitFor(() => expect(control()).not.toBeNull());
    await choose("Site");
    expect(names()).toEqual([]);
    expect(screen.getByText("1 more in another area")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show all areas" })).toBeTruthy();
  });
});
