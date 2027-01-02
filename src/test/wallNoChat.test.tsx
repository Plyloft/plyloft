// What waits, or is worth knowing, and is no chat and no card (cards 2.11 and
// 2.12): the project's ⋯, For you, the release, the notice, the ideas. Every
// press goes where it is answered today.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InboxPanel } from "../components/InboxPanel";
import { ProjectsBoard, ProjectsPage } from "../components/projectsPage/ProjectsPage";
import { HOLD_MS, WallBoard } from "../components/wallPage/WallBoard";
import { WallPage } from "../components/wallPage/WallPage";
import { WorkspaceSidebar } from "../components/WorkspaceSidebar";
import { resetReleaseTileForTests } from "../hooks/useReleaseTile";
import { adoptionBanner } from "../lib/adoption";
import type { WallItem } from "../lib/wallItems";
import { teamAllowed, useAccount } from "../store/accountStore";
import { SHARE_AGAIN } from "../lib/sharedSetup";
import { useErrorBlocks } from "../store/errorBlockStore";
import { openFolderChanges, useProjectFolder } from "../store/projectFolderStore";
import { useInbox } from "../store/inboxStore";
import { useKanban } from "../store/kanbanStore";
import { useLibrary } from "../store/libraryStore";
import { useProjectsPage } from "../store/projectsPage";
import { useReleaseScopes } from "../store/releaseScopeStore";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { noteLine, resetCardRunForTests } from "../store/cardRunStore";
import { useConnectAttention } from "../store/connectAttention";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { useWallCopies } from "../store/wallCopies";
import { setWallOpen } from "../store/wallOpen";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { boardCard } from "./boardFixtures";
import { renderUi } from "./render";
import { tauri } from "./tauri";

const ws = (id: string, name: string, over: object = {}): Workspace => ({ id, name, cwd: `/${id}`, createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null, ...over });
const row = (kind: string, title: string, over: object = {}) => ({ id: `r:${title}`, kind, group: "needs_you", workspaceId: "a", workspaceName: "Notes", cardId: null, runId: null, title, detail: null, url: null, at: 1, seenAt: null, seenEligible: true, ...over });
const SCRIPT = row("skill_needs_ok", "Checklist needs your OK");
const REFUSED = row("team_plugin_refused", "Codex doesn't get the team's tools skills");
const IDEAS = row("next_improvement_ideas", "Next improvement: 3 ideas", { id: "ni:a:default:r1", group: "news" });
const feed = (...events: object[]) => act(() => useInbox.setState({ feed: { generatedAt: 1, windowDays: 28, events, costRollup: [], cardSeen: {} } as never }));
const scope = (over: object = {}) => ({ workspaceId: "a", area: null, name: null, targetBranch: "main", sinceTag: "v1.4.0", sinceAt: null, cardsTotal: 4, otherTotal: 0, readyCardIds: [], refusal: null, countProblem: null, inFlight: null, ...over });
const board = (...cards: object[]) => useKanban.setState({ byWorkspace: { a: { cards, loaded: true } } as never });
const projects = (...its: Workspace[]) => act(() => useWorkspaces.setState({ workspaces: its, activeId: "a", loaded: true, cwdMissing: {} }));
const open = vi.fn();

beforeEach(() => {
  resetReleaseTileForTests();
  open.mockReset();
  tauri().allowUnhandled();
  tauri().fixture("drain_status", { draining: false, startedAt: null });
  tauri().fixture("ship_pending_count", 0);
  tauri().fixture("ship_pending_cards", null);
  tauri().fixture("ship_unverified_count", 0);
  tauri().fixture("wall_read", () => ({ cards: [], copies: [] }));
  tauri().fixture("wall_order_load", () => ({}));
  tauri().fixture("terminal_paused", () => ({}));
  tauri().fixture("release_scopes", () => [scope()]);
  act(() => {
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
    useProjectsPage.setState({ open: false });
    useReleaseScopes.setState({ byWorkspace: {} });
    useUi.setState({ centerMode: { a: "wall" }, releaseSheet: null, settingsOverlayOpen: false, settingsSection: null, allSkillsOpen: false });
    useTiles.setState({ byWorkspace: {} });
    useErrorBlocks.setState({ byWorkspace: {} });
    useProjectFolder.setState({ sheetFor: null, answered: {} });
    useInbox.setState({ feed: null, open } as never);
    setWallOpen("a", null);
    board();
  });
  projects(ws("a", "Notes"), ws("b", "Shop"));
});

const tile = (name: string) => screen.queryByRole("article", { name });
const names = () => screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
const mode = () => useUi.getState().centerMode.a;

describe("For you", () => {
  it("stands on Projects, first, and opens the one thing where it is answered today", async () => {
    feed(SCRIPT);
    const { user } = renderUi(<ProjectsPage />);
    expect(names()).toEqual(["For you", "Notes", "Shop"]);
    expect(tile("For you")!.textContent).toContain("Checklist needs your OK");
    await user.click(screen.getByRole("button", { name: "For you" }));
    expect(open).toHaveBeenCalledExactlyOnceWith(SCRIPT);
    expect(tauri().callsOf("skill_scripts_ok")).toHaveLength(0);
  });

  it("stays after it was read, until it is decided; the Inbox's own number goes", () => {
    feed({ ...SCRIPT, seenAt: 5 }, REFUSED);
    renderUi(<><ProjectsPage /><WorkspaceSidebar env={null} /></>);
    expect(tile("For you")!.textContent).toContain("2 need you");
    // Read, the refused plugin goes: the member can change nothing there.
    feed({ ...SCRIPT, seenAt: 5 }, { ...REFUSED, seenAt: 5 });
    screen.getByRole("button", { name: "Inbox" });
    expect(tile("For you")!.textContent).toContain("1 needs you");
    expect(tile("For you")!.textContent).toContain(SCRIPT.title);
  });

  it("with more than one, opens the Inbox, which lists them", async () => {
    feed(SCRIPT, REFUSED);
    const { user } = renderUi(<ProjectsPage />);
    await user.click(screen.getByRole("button", { name: "For you" }));
    expect(open).not.toHaveBeenCalled();
    expect(mode()).toBe("inbox");
  });

  it("isn't there with nothing to say, nor for a card, which its project's tile says", () => {
    feed(row("verify_failed", "Checkout", { cardId: "c" }), IDEAS);
    renderUi(<ProjectsPage />);
    expect(tile("For you")).toBeNull();
  });

  it("neither comes nor goes under the mouse", () => {
    vi.useFakeTimers();
    feed();
    renderUi(<ProjectsPage />);
    fireEvent.mouseMove(screen.getByRole("group", { name: "Projects" }));
    feed(SCRIPT);
    expect(tile("For you")).toBeNull();
    act(() => void vi.advanceTimersByTime(HOLD_MS + 1));
    expect(names()[0]).toBe("For you");
    vi.useRealTimers();
  });

  it("with one project is on its Wall; with several, on Projects only", () => {
    feed(SCRIPT);
    const { unmount } = renderUi(<WallPage workspaceId="a" />);
    expect(tile("For you")).toBeNull();
    unmount();
    projects(ws("a", "Notes"));
    renderUi(<WallPage workspaceId="a" />);
    expect(tile("For you")).not.toBeNull();
  });

  it("takes no place from the tiles, which move as if it weren't there", async () => {
    const item = (name: string) => ({ id: `card:w:${name}`, viewKey: `card:w:${name}`, workspaceId: "w", kind: "card", name, startedAt: name.charCodeAt(0), state: { kind: "idle", since: null, by: null }, members: [], cards: [] }) as unknown as WallItem;
    tauri().fixture("wall_order_change", () => null);
    renderUi(<WallBoard label="Chats" tiles={["A", "B"].map((n) => ({ item: item(n), spoken: item(n), tile: { name: n, state: "quiet", stateWords: "Done" } }))} onOpen={open} first={<div data-wall-aside=""><h3>For you</h3></div>} />);
    await waitFor(() => expect(names()).toEqual(["For you", "A", "B"]));
    const a = screen.getByRole("button", { name: "A" });
    act(() => a.focus());
    fireEvent.keyDown(a, { key: "ArrowRight", altKey: true });
    expect(names()).toEqual(["For you", "B", "A"]);
  });
});

describe("the release", () => {
  const done = { id: "c", title: "Checkout", columnId: "complete" };

  it("has a tile once cards are shipped and in no version, and opens the Release sheet", async () => {
    board(done);
    const { user } = renderUi(<WallPage workspaceId="a" />);
    await user.click(await screen.findByRole("button", { name: "Release" }));
    expect(useUi.getState().releaseSheet).toEqual({ workspaceId: "a", areaId: null });
    expect(tile("Release")!.querySelector(".wall-mark--needs-you, [data-state='needs-you']")).toBeNull();
  });

  it("is said once: not in the sidebar too while its tile is there, nor twice in the ⋯", async () => {
    const ready = { ...done, verifyStatus: "passed", shipStatus: "unshipped", workspaceId: "a" };
    board(boardCard("r1", ready as never), boardCard("r2", ready as never));
    const { user } = renderUi(<WorkspaceSidebar env={null} />);
    await screen.findByRole("button", { name: "Release 2 cards…" });
    await user.click(screen.getByRole("button", { name: "More for Notes" }));
    expect(screen.queryByRole("menuitem", { name: /^Release/ })).toBeNull();
    await user.keyboard("{Escape}");
    act(() => useReleaseScopes.setState({ byWorkspace: { a: { scopes: [scope()] as never, failed: false } } }));
    expect(screen.queryByRole("button", { name: "Release 2 cards…" })).toBeNull();
    act(() => useUi.setState({ centerMode: { a: "code" } }));
    screen.getByRole("button", { name: "Release 2 cards…" });
  });

  it("asks GitHub nothing for a project with no card done, nor at every visit", async () => {
    const first = renderUi(<WallPage workspaceId="a" />);
    expect(tauri().callsOf("release_scopes")).toHaveLength(0);
    act(() => board(done));
    await waitFor(() => expect(tauri().callsOf("release_scopes")).toHaveLength(1));
    first.unmount();
    renderUi(<WallPage workspaceId="a" />);
    expect(tauri().callsOf("release_scopes")).toHaveLength(1);
  });

  it("isn't offered on a board this plan only reads", async () => {
    projects(ws("a", "Notes", { kanbanSyncMode: "githubIssues" }));
    act(() => useReleaseScopes.setState({ byWorkspace: { a: { scopes: [scope()] as never, failed: false } } }));
    renderUi(<WallPage workspaceId="a" />);
    expect(tile("Release")).toBeNull();
  });
});

describe("over and under the tiles", () => {
  const line = () => document.querySelector<HTMLElement>(".wall-notice");
  const sheet = () => screen.queryByRole("dialog");
  const press = (name: string) => within(sheet()!).getByRole("button", { name });
  const WRITES = ["workspace_definition_publish", "workspace_set_kanban_sync_mode", "kanban_github_push_local", "workspace_adoption_share", "workspace_adoption_decline", "workspace_adoption_board_choice", "workspace_conversion_notice_seen", "project_folder_bring_up_to_date"];
  const wrote = () => WRITES.filter((cmd) => tauri().callsOf(cmd).length > 0);
  const setup = (action: () => object, over: object = {}) => tauri().fixture("workspace_adoption_status", () => ({ action: action(), githubRepo: "me/notes", boardRepo: "me/notes", repoBoard: null, ...over }));
  /** The project folder left behind, on a Board that syncs. */
  const behind = () => act(() => {
    useWorkspaces.setState((s) => ({ workspaces: s.workspaces.map((w) => ({ ...w, kanbanSyncMode: "githubIssues" as const })) }));
    useErrorBlocks.setState({ byWorkspace: { a: { localState: { branch: "main", outcome: { kind: "dirty", behind: 4 }, folder: { branch: "main", newer: 4, changedCount: 2, changedPaths: ["a.ts", "b.ts"], headAt: null, head: "abc1234", path: "/a" } } } } as never });
  });

  it("says a folder that is gone, and shows what it means without leaving the Wall", async () => {
    act(() => useWorkspaces.setState({ cwdMissing: { a: true } }));
    const { user } = renderUi(<WallPage workspaceId="a" />);
    expect(document.querySelectorAll(".wall-notice")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Details" }));
    expect(sheet()!.textContent).toContain("none can start until the folder is back");
    expect(mode()).toBe("wall");
    await user.keyboard("{Escape}");
    expect(sheet()).toBeNull();
    // The keyboard goes back a frame after the sheet closes.
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Details"));
  });

  it("gives no room to a project where nothing runs, and all of it to one that waits or works", () => {
    const states = ["needs-you", "working", "ready", "quiet"] as const;
    renderUi(<ProjectsBoard tiles={states.map((state) => ({ id: state, tile: { name: state, state } as never }))} onOpen={() => {}} />);
    expect([...document.querySelectorAll("[data-project]")].map((el) => el.hasAttribute("data-quiet"))).toEqual([false, false, false, true]);
  });

  it("says the question about sharing, and is answered there with the Board's own words and presses", async () => {
    let action: object = { kind: "ask" };
    setup(() => action, { boardRepo: null });
    const shared = vi.fn(() => { action = { kind: "none" }; return { alreadyShared: false, board: "local", localCards: 0 }; });
    tauri().fixture("workspace_adoption_share", shared);
    const { user } = renderUi(<WallPage workspaceId="a" />);
    expect((await screen.findByText("Share this project's setup with everyone who opens the repository?")).closest(".wall-notice")!.querySelector(".wall-mark")).toBeNull();
    // A folder iCloud syncs is said too: neither hides the other.
    const its = useWorkspaces.getState().workspaces;
    act(() => useWorkspaces.setState({ workspaces: its.map((w) => ({ ...w, cwd: "/Users/me/Library/Mobile Documents/com~apple~CloudDocs/a" })) }));
    expect(await screen.findByText(/^iCloud syncs this folder/)).toBeTruthy();
    act(() => useWorkspaces.setState({ workspaces: its }));
    expect(within(line()!).getAllByRole("button")).toHaveLength(1);

    await user.click(within(line()!).getByRole("button", { name: "Choose…" }));
    // The consent, letter for letter: the file's name too.
    const words = adoptionBanner({ action: { kind: "ask" }, githubRepo: "me/notes" } as never, teamAllowed(useAccount.getState().gates))!.body;
    expect(words).toContain(".atelier/workspace.json");
    expect(sheet()!.textContent).toContain(words);
    expect(press("Not on this Mac")).toBeTruthy();
    expect(sheet()!.querySelector(".wall-act--main")).toBeNull();
    expect(wrote()).toEqual([]);
    await user.click(press("Share"));
    await waitFor(() => expect(sheet()).toBeNull());
    expect(shared).toHaveBeenCalledOnce();
    expect([line(), mode()]).toEqual([null, "wall"]);
  });

  it("asks again before sharing a removed setup, over the sheet, and comes back to it on no", async () => {
    setup(() => ({ kind: "setupRemoved", branch: "main", who: "Ann", at: null, pending: 0 }));
    const { user } = renderUi(<WallPage workspaceId="a" />);
    await user.click(await screen.findByRole("button", { name: "Choose…" }));
    await user.click(press(SHARE_AGAIN));
    await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(2));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(1));
    expect(press(SHARE_AGAIN)).toBeTruthy();
    expect(wrote()).toEqual([]);
  });

  it("keeps the keyboard in the sheet when sharing didn't go through", async () => {
    setup(() => ({ kind: "ask" }));
    let fail = () => {};
    tauri().fixture("workspace_adoption_share", () => new Promise((_, no) => { fail = () => no(new Error("offline")); }));
    const { user } = renderUi(<WallPage workspaceId="a" />);
    await user.click(await screen.findByRole("button", { name: "Choose…" }));
    const share = press("Share");
    await user.click(share);
    // The same button while it runs; a browser may take the keyboard off it.
    expect(press("Sharing…")).toBe(share);
    act(() => share.blur());
    await act(async () => fail());
    await waitFor(() => expect((press("Share") as HTMLButtonElement).disabled).toBe(false));
    expect(sheet()!.contains(document.activeElement)).toBe(true);
  });

  it("writes nothing when it is closed without an answer", async () => {
    setup(() => ({ kind: "ask" }));
    const { user } = renderUi(<WallPage workspaceId="a" />);
    await user.click(await screen.findByRole("button", { name: "Choose…" }));
    await user.click(press("Close"));
    expect(sheet()).toBeNull();
    expect(line()).toBeTruthy();
    expect(wrote()).toEqual([]);
  });

  it("with more than one, shows the first and a count, and the sheet has each with its answers", async () => {
    let action: object = { kind: "ask" };
    setup(() => action);
    tauri().fixture("workspace_adoption_decline", () => { action = { kind: "none" }; return null; });
    const { user } = renderUi(<WallPage workspaceId="a" />);
    await screen.findByRole("button", { name: "Choose…" });
    behind();
    expect(document.querySelectorAll(".wall-notice")).toHaveLength(1);
    expect(line()!.textContent).toBe("Your project folder is behind GitHub's main.1 moreChoose…");
    await user.click(screen.getByRole("button", { name: "Choose…" }));
    expect(within(sheet()!).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Your project folder is behind GitHub's main", "Share this project's setup with everyone who opens the repository?"]);
    await user.click(press("Not on this Mac"));
    // The other stays, alone, and the keyboard is still in the sheet.
    await waitFor(() => expect(within(sheet()!).queryByRole("button", { name: "Share" })).toBeNull());
    expect(press("Bring it up to date")).toBeTruthy();
    expect(sheet()!.contains(document.activeElement)).toBe(true);
    expect(line()!.textContent).not.toContain("more");
  });

  describe("the cards of a Create and start, with no team", () => {
    const line = (why: string | null, version: number) => ({ version, cardRun: { proposal: "p", cards: [{ id: "c1", step: why ? "waiting" : "working" }, { id: "c2", step: "waiting" }], atOnce: 2, afterMerge: false, hours: 4, ms: 0, until: null, why } }) as never;
    beforeEach(() => resetCardRunForTests());
    const sent = () => tauri().callsOf("connect_control").map((c) => (c.args as { action: { op: string } }).action.op);

    it("are stopped from the Wall, in one press, and resumed there", async () => {
      let v = 1;
      tauri().fixture("connect_control", (a: Record<string, unknown>) => line((a.action as { op: string }).op === "resumeCards" ? null : "person", ++v));
      act(() => noteLine("a", line(null, 1)));
      const { user } = renderUi(<WallPage workspaceId="a" />);
      expect(await screen.findByText("Cards: 1 working, 1 to start.")).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Stop" }));
      expect(sent()).toEqual(["pauseCards"]);
      expect(await screen.findByText(/Cards: 2 to start · Paused: you stopped it\./)).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Choose…" }));
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Resume" }));
      expect(sent()).toEqual(["pauseCards", "resumeCards"]);
      expect(await screen.findByText("Cards: 1 working, 1 to start.")).toBeTruthy();
    });

    const waits = (card?: string) => act(() => useConnectAttention.getState().publish("a", [{ id: "connect:cards", workspaceId: "a", agent: "Claude", where: "Paused: the time is over", since: 1, target: { kind: "tile", tileId: "" }, connect: { request: "cards", label: "Cards: 2 to start", deadline: Number.MAX_SAFE_INTEGER, decision: true, cards: card ? { card } : {} } } as never]));

    it("paused, wait for the person: in the Inbox with the Wall's words, and its press opens the same choices there", async () => {
      projects(ws("a", "Notes"), ws("b", "Shop"));
      act(() => noteLine("a", line("time", 1)));
      waits();
      const inbox = renderUi(<InboxPanel />);
      const needs = await screen.findByRole("group", { name: "Needs you" });
      expect(needs.textContent).toContain("Cards: 2 to start");
      expect(needs.textContent).toContain("Paused: the time is over");
      await inbox.user.click(within(needs).getByRole("button", { name: /Choose…/ }));
      expect(useUi.getState().centerMode.a).toBe("wall");
      inbox.unmount();
      renderUi(<WallPage workspaceId="a" />);
      expect(within(await screen.findByRole("dialog")).getByRole("button", { name: "Resume" })).toBeTruthy();
      expect(document.querySelector(".wall-notice .wall-mark--needs-you")).toBeTruthy();
      act(() => useConnectAttention.setState({ byWorkspace: {} }));
      // Stopped by the person: the line and its choices, with no mark.
      act(() => noteLine("a", line("person", 2)));
      expect(document.querySelector(".wall-notice")!.textContent).toContain("Paused: you stopped it.");
      expect(document.querySelector(".wall-notice .wall-mark--needs-you")).toBeNull();
    });

    it("paused, make their project orange on Projects, and never while they start", async () => {
      projects(ws("a", "Notes"), ws("b", "Shop"));
      renderUi(<ProjectsPage />);
      const tile = () => document.querySelector('[data-project="a"]')!;
      await waitFor(() => expect(tile()).toBeTruthy());
      expect(tile().textContent).not.toContain("needs you");
      waits();
      expect(tile().textContent).toContain("1 needs you");
      expect(tile().textContent).toContain("Cards: 2 to start · Paused: the time is over");
      act(() => useConnectAttention.getState().publish("a", []));
      expect(tile().textContent).not.toContain("needs you");
    });

    it("says why a Stop didn't go through, and nothing once they are all started", async () => {
      tauri().fixture("connect_control", () => { throw "Connect is busy."; });
      act(() => noteLine("a", line(null, 1)));
      const { user } = renderUi(<WallPage workspaceId="a" />, { withToasts: true });
      await user.click(await screen.findByRole("button", { name: "Stop" }));
      expect(await screen.findByText("Connect is busy.")).toBeTruthy();
      act(() => noteLine("a", { version: 9, cardRun: { ...(line(null, 9) as { cardRun: object }).cardRun, cards: [{ id: "c1", step: "ready" }] } } as never));
      expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    });
  });

  it("gives way to the folder's own sheet, and to Settings", async () => {
    behind();
    const { user } = renderUi(<WallPage workspaceId="a" />);
    for (const go of [() => openFolderChanges("a"), () => useUi.getState().openSettingsSection("worktrees", { workspaceId: "a" })]) {
      await user.click(screen.getByRole("button", { name: "Choose…" }));
      expect(sheet()).toBeTruthy();
      act(go);
      expect(sheet()).toBeNull();
      act(() => { useProjectFolder.getState().closeSheet(); useUi.setState({ settingsOverlayOpen: false }); });
    }
  });

  it("says nothing where there is nothing to decide", async () => {
    setup(() => ({ kind: "branchGone", branch: "main", renamedTo: null, readOnly: true, author: "Ann" }));
    behind();
    act(() => useErrorBlocks.setState({ byWorkspace: { a: { localState: { branch: "main", outcome: { kind: "checkedOutElsewhere", behind: 2, path: "/x" } } } } as never }));
    renderUi(<WallPage workspaceId="a" />);
    await waitFor(() => expect(tauri().callsOf("workspace_adoption_status").length).toBeGreaterThan(0));
    await act(async () => {});
    expect(line()).toBeNull();
  });

  it("moves the board on the person's press, once, and only then", async () => {
    let action: object = { kind: "offerBoard", localCards: 2, cardsOnly: false };
    setup(() => action);
    tauri().fixture("workspace_adoption_board_choice", () => { action = { kind: "switchBoard" }; return null; });
    tauri().fixture("workspace_list", () => ({ workspaces: useWorkspaces.getState().workspaces, activeId: "a" }));
    tauri().fixture("workspace_cwd_exists", () => true);
    let refused = true;
    tauri().fixture("workspace_set_kanban_sync_mode", () => {
      if (refused) { refused = false; throw new Error("GitHub didn't answer"); }
      action = { kind: "none" };
      return 0;
    });
    const switches = () => tauri().callsOf("workspace_set_kanban_sync_mode").length;
    const { user } = renderUi(<WallPage workspaceId="a" />);
    await user.click(await screen.findByRole("button", { name: "Choose…" }));
    expect(wrote()).toEqual([]);
    await user.click(press("Move to GitHub Issues"));
    // Refused, it says so there and is tried again on a press.
    await screen.findByText("Couldn't switch the board to GitHub Issues.");
    expect(switches()).toBe(1);
    await user.click(screen.getByRole("button", { name: "Details" }));
    await user.click(press("Retry"));
    await waitFor(() => expect([sheet(), line()]).toEqual([null, null]));
    expect(switches()).toBe(2);
    expect(tauri().callsOf("workspace_definition_publish")).toHaveLength(0);
  });

  it("takes none of the Board's automatic steps, and shows none of their news", async () => {
    for (const action of [{ kind: "convertLegacy" }, { kind: "switchBoard" }, { kind: "migrateCards", localCards: 2 }, { kind: "none" }]) {
      tauri().fixture("workspace_adoption_status", () => ({ action, githubRepo: "me/notes", boardRepo: "me/notes", repoBoard: "githubIssues" }));
      const { unmount } = renderUi(<WallPage workspaceId="a" />);
      await waitFor(() => expect(tauri().callsOf("workspace_adoption_status").length).toBeGreaterThan(0));
      await act(async () => {});
      expect(document.querySelector(".wall-notice"), action.kind).toBeNull();
      unmount();
    }
    for (const cmd of ["workspace_definition_publish", "workspace_set_kanban_sync_mode", "kanban_github_push_local", "workspace_adoption_share", "workspace_conversion_notice_seen"]) expect(tauri().callsOf(cmd), cmd).toHaveLength(0);
  });

  it("lists the project's ideas last, and opens them", async () => {
    feed(IDEAS);
    const { user } = renderUi(<WallPage workspaceId="a" />);
    const idea = screen.getByRole("button", { name: "Open: Next improvement: 3 ideas" });
    expect(screen.getByRole("heading", { name: "Ideas" })).toBeTruthy();
    expect(document.querySelector(".wall-board-scroll")!.lastElementChild!.contains(idea)).toBe(true);
    await user.click(idea);
    expect(open).toHaveBeenCalledExactlyOnceWith(IDEAS);
  });
});

describe("the project's ⋯", () => {
  const menu = async (user: { click: (el: Element) => Promise<void> }) => {
    await user.click(screen.getByRole("button", { name: "More for Notes" }));
    return within(screen.getByRole("menu")).getAllByRole("menuitem");
  };
  const words = (items: HTMLElement[]) => items.map((i) => i.querySelector(".ux-menu-label")?.textContent ?? i.textContent);
  const pick = async (user: { click: (el: Element) => Promise<void> }, name: string) => {
    await menu(user);
    await user.click(screen.getByRole("menuitem", { name }));
  };

  it("has what is nowhere else at one press, and adds a project only where Projects can't", async () => {
    act(() => useReleaseScopes.setState({ byWorkspace: { a: { scopes: [scope()] as never, failed: false } } }));
    const { user } = renderUi(<WorkspaceSidebar env={null} />);
    expect(words(await menu(user))).toEqual(["Copies", "Instructions", "Project settings", "Release…", "Rename…", "Archive", "Remove…"]);
    await user.keyboard("{Escape}");
    projects(ws("a", "Notes"));
    expect(words(await menu(user))).toEqual(["Copies", "Instructions", "Project settings", "Release…", "Add a project…", "Rename…", "Archive", "Remove…"]);
  });

  it("opens today's pages", async () => {
    act(() => useReleaseScopes.setState({ byWorkspace: { a: { scopes: [scope()] as never, failed: false } } }));
    const { user } = renderUi(<WorkspaceSidebar env={null} />);
    act(() => useUi.setState({ centerMode: { a: "board" } }));
    await pick(user, "Copies");
    expect([mode(), useWallCopies.getState().of]).toEqual(["wall", "a"]);
    await pick(user, "Instructions");
    expect([mode(), useLibrary.getState().byWorkspace.a?.page]).toEqual(["library", "instructions"]);
    await pick(user, "Project settings");
    expect([useUi.getState().settingsOverlayOpen, useUi.getState().settingsSection]).toEqual([true, "general"]);
    act(() => useUi.setState({ settingsOverlayOpen: false }));
    await pick(user, "Release…");
    expect(useUi.getState().releaseSheet).toEqual({ workspaceId: "a", areaId: null });
  });

  it("says why there is nothing to release, as the Board does", async () => {
    tauri().fixture("release_scopes", () => [scope({ cardsTotal: 0 })]);
    const { user } = renderUi(<WorkspaceSidebar env={null} />);
    await menu(user);
    await screen.findByText("Nothing new on main since v1.4.0.");
    expect(screen.getByRole("menuitem", { name: /^Release/ })).toHaveProperty("disabled", true);
  });
});
