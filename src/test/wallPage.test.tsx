// The Wall (`behavior.wall`, on for everyone from 1.193.0; off in these tests
// until turned on, `setup.ts`) and its empty page: off, nothing of it shows; on, a page of
// each project beside the terminals' grid, which stays mounted with its PTYs.
import { barOf, choose, matesOf, moreOf, offersOf } from "./chatBar";
import { openConnectRequest } from "../store/openWaitingSession";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "../components/CommandPalette";
import { NewWorkspaceShell } from "../components/NewWorkspaceShell";
import { HOLD_MS, WallBoard } from "../components/wallPage/WallBoard";
import type { WallItem } from "../lib/wallItems";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { askForView, onViewAsked, useCopies } from "../store/copiesStore";
import { useDoctor } from "../store/doctorStore";
import { useConnectAttention } from "../store/connectAttention";
import { useConnectView } from "../store/connectView";
import { useKanban } from "../store/kanbanStore";
import { registerQuestionReader } from "../store/questionReaders";
import { teamNameNow } from "../store/teamNames";
import { useTiles } from "../store/tileStore";
import { useToasts } from "../store/toastStore";
import { goToCenterMode, useUi } from "../store/uiStore";
import { focusActivePane } from "../store/tileActions";
import { openWallChat } from "../store/openWallItem";
import { openWallCopies, useWallCopies } from "../store/wallCopies";
import { addWallOpen, noteWallChat, setWallOpen, useWallOpen, wallChatsOf, wallOpenOf } from "../store/wallOpen";
import { holdWallTop, noteWallTeam, showMapMessages, showMapPage, showNewTeam, showWallMap, useWallMap } from "../store/wallMap";
import { loadWallPlaces } from "../store/wallPlaces";
import { openProjects } from "../store/projectsPage";
import { useNotResumed } from "../store/wallResume";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { act, fireEvent, renderUi, screen, tauri, waitFor, within } from "./render";

// xterm draws on a canvas jsdom does not have. The tile around it is the real
// one: it starts its PTY when it mounts and stops it when it unmounts.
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
      return new Proxy(this, {
        get: (target, prop, receiver) => (prop in target ? Reflect.get(target, prop, receiver) : noop),
      });
    }
  }
  return { Terminal: FakeTerm };
});
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} dispose() {} proposeDimensions() { return undefined; } } }));
vi.mock("@xterm/addon-search", () => ({ SearchAddon: class { dispose() {} } }));
vi.mock("@xterm/addon-image", () => ({ ImageAddon: class { dispose() {} } }));
vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: class { onContextLoss() {} dispose() {} } }));
// Every tile drawn, by its name.
const { drawn } = vi.hoisted(() => ({ drawn: [] as string[] }));
vi.mock("../components/wallPage/WallTileActions", () => ({ wallTileMenu: () => null, wallTileActions: (item: { name: string; state: { kind: string } }) => (drawn.push(`${item.name} ${item.state.kind}`), null) }));
vi.mock("../components/KanbanBoard", () => ({ KanbanBoard: () => <h1>the board</h1> }));

const project = (id: string): Workspace => ({
  id,
  name: `project ${id}`,
  cwd: `/tmp/${id}`,
  createdAt: 0,
  lastOpenedAt: 0,
  openFiles: [],
  activeFile: null,
});
const PROJECTS = [project("w1"), project("w2")];

const board = (ws: string, cards: object[]) =>
  useKanban.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [ws]: { ...s.byWorkspace[ws], cards, loaded: true } as never } }));
const setWall = (wall: boolean) =>
  act(() =>
    useSettings.setState({
      settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall } },
      loaded: true,
    }),
  );
const modes = () => useUi.getState().centerMode;
const nav = () => within(screen.getByRole("navigation", { name: "Navigation" }));
const wallRow = () => nav().queryByRole("button", { name: "Wall" });
const wallPage = () => document.querySelector(".center-mode-wall");

let started = 0;
beforeEach(() => {
  started = 0;
  tauri().allowUnhandled();
  tauri().fixture("drain_status", { draining: false, startedAt: null });
  tauri().fixture("ship_pending_count", 0);
  tauri().fixture("ship_pending_cards", null);
  tauri().fixture("ship_unverified_count", 0);
  tauri().fixture("terminal_sessions_history_all", { sessions: [], unreadable: [] });
  tauri().fixture("pty_spawn", () => `pty-${++started}`);
  // The Wall's Copies lists the cards' copies too.
  tauri().fixture("worktree_list", []);
  tauri().fixture("worktree_kept_list", []);
  act(() => {
    useWorkspaces.setState({ workspaces: PROJECTS, activeId: "w1" });
    useUi.setState({ centerMode: { w1: "terminals" }, selectedCardId: {}, allSkillsOpen: false });
  });
  setWall(false);
});

const renderShell = () =>
  renderUi(
    <NewWorkspaceShell env={null} warmed={new Set(["w1"])} workspaces={PROJECTS} activeId="w1" />,
  );

describe("the Wall's switch", () => {
  it("off: no row, no command, and asking for the Wall lands on Terminals", async () => {
    renderShell();
    expect(wallRow()).toBeNull();
    act(() => goToCenterMode("w1", "wall"));
    expect(modes().w1).toBe("terminals");
    expect(wallPage()).toBeNull();
  });

  it("on, the row opens the page, which says it is empty only once the board is read", async () => {
    setWall(true);
    const { user } = renderShell();
    await user.click(wallRow()!);
    expect(wallRow()!.getAttribute("aria-current")).toBe("page");
    const page = within(wallPage() as HTMLElement);
    expect(page.getByText("project w1")).toBeTruthy();
    // Once to the eye, and a heading for who doesn't see the page.
    expect(page.getAllByText("Wall").filter((x) => !x.classList.contains("wall-unseen"))).toHaveLength(1);
    expect(page.getByRole("heading", { name: "Wall" })).toBeTruthy();
    expect(page.queryByRole("textbox")).toBeNull();
    act(() => board("w1", []));
    const asks = page.getByRole("textbox", { name: "What do you want to get done?" });
    expect(["autocorrect", "autocapitalize", "spellcheck"].map((name) => asks.getAttribute(name))).toEqual(["off", "off", null]);
    // Nothing made up: no tile, no row, no state.
    expect(wallPage()!.querySelector(".wall-tile, .wall-row, .wall-mark")).toBeNull();
    // Which AIs are here isn't known yet: nothing is said to be missing.
    expect(page.queryByRole("button", { name: /^(Set up|Starts with)/ })).toBeNull();
    expect(page.getByRole<HTMLButtonElement>("button", { name: "New chat" }).disabled).toBe(true);
  });

  it("an empty project shows the box alone, and its first chat leaves it at the foot, the keyboard still in it", async () => {
    setWall(true);
    act(() => { board("w1", []); useTiles.setState({ byWorkspace: {} }); useDoctor.setState({ env: { claudePath: "/c", codexPath: "/x" } } as never); });
    const { user } = renderShell();
    await user.click(wallRow()!);
    const page = within(wallPage() as HTMLElement);
    const field = await page.findByRole("textbox", { name: "What do you want to get done?" });
    expect(field.closest(".wall-foot--alone")).toBeTruthy();
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    await user.type(field, "Hello{Enter}");
    expect(useTiles.getState().byWorkspace.w1!.tiles.map((t) => t.kind)).toEqual(["claude"]);
    // Its tile is there at once, and nobody left the Wall.
    expect(page.getAllByRole("article")).toHaveLength(1);
    expect(modes().w1).toBe("wall");
    // In view, and marked for a moment.
    const its = page.getByRole("article");
    expect([scrolled.mock.contexts, its.dataset.new]).toEqual([[its], "true"]);
    await vi.waitFor(() => expect(its.dataset.new).toBeUndefined(), 3000);
    expect(document.activeElement).toBe(field);
    expect(field.closest(".wall-foot--alone")).toBeNull();
    act(() => useDoctor.setState({ env: null }));
  });

  it("with no AI here the empty page is the box, which says how to set one up", async () => {
    setWall(true);
    act(() => { board("w1", []); useTiles.setState({ byWorkspace: {} }); useDoctor.setState({ env: {} } as never); });
    const { user } = renderShell();
    await user.click(wallRow()!);
    const page = within(wallPage() as HTMLElement);
    await user.type(await page.findByRole("textbox"), "Hello");
    expect(page.getByRole("button", { name: "Set up Claude" })).toBeTruthy();
    expect(page.getByRole("button", { name: "Set up Codex" })).toBeTruthy();
    // A terminal needs no AI.
    await user.click(page.getByRole("button", { name: "New terminal" }));
    expect(useTiles.getState().byWorkspace.w1!.tiles.map((t) => t.kind)).toEqual(["shell"]);
    expect(page.getByRole<HTMLTextAreaElement>("textbox").value).toBe("Hello");
    act(() => useDoctor.setState({ env: null }));
  });

  it("a folder iCloud or OneDrive syncs says so until something has begun there", async () => {
    setWall(true);
    const its = useWorkspaces.getState().workspaces;
    const at = (cwd: string) => act(() => useWorkspaces.setState({ workspaces: its.map((w) => (w.id === "w1" ? { ...w, cwd } : w)) }));
    act(() => { board("w1", []); useTiles.setState({ byWorkspace: {} }); });
    at("/Users/me/Library/Mobile Documents/com~apple~CloudDocs/site");
    const { user } = renderShell();
    await user.click(wallRow()!);
    const page = within(wallPage() as HTMLElement);
    const line = await page.findByText("iCloud syncs this folder, which can damage Git's files. A folder outside iCloud is safer.");
    // Under the box, never over it.
    expect(page.getByRole("textbox").compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(line.closest(".wall-notice")).toBeNull();
    at("C:\\Users\\me\\OneDrive - Studio\\site");
    expect(page.getByText("OneDrive syncs this folder, which can damage Git's files. A folder outside OneDrive is safer.")).toBeTruthy();
    act(() => void useTiles.getState().addClaudeTile("w1", "/p"));
    expect(page.queryByText(/syncs this folder/)).toBeNull();
    act(() => { useTiles.setState({ byWorkspace: {} }); useWorkspaces.setState({ workspaces: its }); });
  });

  it("goes away under All skills, and starts afresh in another project", async () => {
    setWall(true);
    const { user, rerender } = renderShell();
    await user.click(wallRow()!);
    const first = wallPage()!.firstElementChild;
    act(() => useUi.setState((x) => ({ centerMode: { ...x.centerMode, w2: "wall" } })));
    rerender(<NewWorkspaceShell env={null} warmed={new Set(["w1", "w2"])} workspaces={PROJECTS} activeId="w2" />);
    expect(wallPage()!.firstElementChild).not.toBe(first);
    act(() => useUi.setState({ allSkillsOpen: true }));
    expect(wallPage()).toBeNull();
  });

  it("the command to go there is offered only while it is on", async () => {
    act(() => useUi.getState().openPalette("commands"));
    renderUi(<CommandPalette activeWorkspaceId="w1" claudeAvailable onOpenInstalledSelfCheck={() => {}} />);
    await screen.findByText("Go to Board");
    expect(screen.queryByText("Go to Wall")).toBeNull();
    setWall(true);
    await screen.findByText("Go to Wall");
  });
});

describe("turning it on or off with terminals open", () => {
  it("keeps the same PTYs and the same tiles through every page", async () => {
    act(() => {
      useTiles.getState().addShellTile("w1", "/tmp/w1");
      useTiles.getState().addShellTile("w1", "/tmp/w1");
    });
    const { user } = renderShell();
    const ptyIds = () => useTiles.getState().byWorkspace.w1!.tiles.map((t) => t.ptyId);
    await waitFor(() => expect(ptyIds().every(Boolean)).toBe(true));
    const before = ptyIds();
    expect(new Set(before).size).toBe(2);
    const headers = [...document.querySelectorAll(".tile")];
    expect(headers).toHaveLength(2);
    const grid = document.querySelector(".tile-grid-stack")!.parentElement!;
    const same = () => {
      expect(ptyIds()).toEqual(before);
      expect([...document.querySelectorAll(".tile")]).toEqual(headers);
      expect(headers.every((h) => h.isConnected)).toBe(true);
      expect(tauri().callsOf("pty_spawn")).toHaveLength(2);
      expect(tauri().callsOf("pty_kill")).toHaveLength(0);
    };

    setWall(true);
    same();
    expect(modes().w1).toBe("terminals");
    await user.click(wallRow()!);
    expect(wallPage()).not.toBeNull();
    expect(grid.classList.contains("terminals-on-wall--parked")).toBe(true);
    same();
    await user.click(nav().getByRole("button", { name: "Board" }));
    expect(wallPage()).toBeNull();
    same();
    await user.click(wallRow()!);
    same();

    // Off while on the Wall: back on Terminals, as they were.
    setWall(false);
    expect(wallRow()).toBeNull();
    expect(wallPage()).toBeNull();
    expect(grid.classList.contains("hidden")).toBe(false);
    same();
  });

  it("off, every project left on the Wall goes back to Terminals and the others stay", () => {
    setWall(true);
    act(() => useUi.setState({ centerMode: { w1: "wall", w2: "wall", w3: "code" } }));
    setWall(false);
    expect(modes()).toEqual({ w1: "terminals", w2: "terminals", w3: "code" });
  });
});

describe("a project's Wall", () => {
  const tiles = () => [...wallPage()!.querySelectorAll(".wall-tile")].map((t) => t.querySelector("h3")!.textContent);
  const chat = (ws: string, name: string, over: object = {}) => {
    const { id } = useTiles.getState().addShellTile(ws, `/tmp/${ws}`);
    const put = { kind: "claude", label: name, ptyId: `pty-${name}`, status: "running", ...over };
    useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [ws]: { ...s.byWorkspace[ws]!, tiles: s.byWorkspace[ws]!.tiles.map((t) => (t.id === id ? { ...t, ...put } : t)) } } }) as never);
    return id;
  };
  const card = (id: string, over: object = {}) =>
    ({ id, workspaceId: "w1", title: `Card ${id}`, columnId: "in_progress", createdAt: 1, updatedAt: 1, worktreePath: `/tmp/copies/${id}`, builder: { vendor: "claude", startedAt: 5, sessionLost: false, snapshots: [] }, ...over });
  const copy = { id: "copy-1", workspaceId: "w1", name: "Try blue", path: "/tmp/copies/blue", state: "active", createdAt: 2, present: true, changed: { count: 2, files: ["a.ts", "b.ts"], unreadable: false }, saved: 0 };
  const run = { id: "r", state: "on", goal: "Faster checkout", startedAt: 1, slots: [], after: [], look: [], ready: false };
  const asks = { question: "trust" as const };
  /** What the backend's Connect says of w1's team. */
  const holds = (its: object, state: object = {}) => {
    const team = { why: null, until: null, limits: { extra: 0, wakes: 20, hours: 4, rounds: 2 }, used: { extra: 0, wakes: 0, ms: 0 }, place: "project", checks: false, trials: {}, todo: [], finishing: [], spent: false, ...its };
    tauri().fixture("connect_control", ({ workspaceId }: Record<string, unknown>) => ({ enabled: true, paused: false, version: 3, nodes: [], edges: [], items: [], run: workspaceId === "w1" ? team : null, ...(workspaceId === "w1" ? state : {}) }));
  };
  const open = async () => {
    setWall(true);
    const { user } = renderShell();
    await user.click(wallRow()!);
    return user;
  };
  beforeEach(async () => {
    await loadWallPlaces();
    tauri().fixture("terminal_paused", () => ({}));
    tauri().fixture("copy_list", ({ workspaceId }: Record<string, unknown>) => (workspaceId === "w1" ? useCopies.getState().byWorkspace.w1 ?? [] : []));
    act(() => {
      useTiles.setState({ byWorkspace: {} });
      useCopies.setState({ byWorkspace: {} });
      useConnectView.setState({ byWorkspace: {}, goneAt: {} });
      useConnectAttention.setState({ byWorkspace: {}, target: null });
      useWallMap.setState({ on: {}, chats: {}, team: {}, place: {} });
      board("w1", []);
    });
  });

  it("has the chats, cards, team and copies of that project alone", async () => {
    act(() => {
      chat("w1", "Prices");
      chat("w2", "Elsewhere");
      board("w1", [card("a")]);
      useCopies.setState({ byWorkspace: { w1: [copy] as never } });
    });
    holds(run);
    await open();
    await waitFor(() => expect(tiles()).toHaveLength(4));
    expect(tiles().sort()).toEqual(["Card a", "Faster checkout", "Prices", "Try blue"]);
    // Its tooltip says when it isn't in the project's folder.
    const where = (name: string) => within(wallPage() as HTMLElement).getByRole("article", { name }).querySelector(".wall-tile-head")!.getAttribute("title");
    expect([where("Card a"), where("Prices")]).toEqual([expect.stringMatching(/ · in its own copy$/), expect.not.stringContaining("copy")]);
  });

  it("puts who waits for the person first, and moves nothing under the mouse or the keyboard", async () => {
    let late = "";
    act(() => {
      chat("w1", "First", { startedAt: 1 });
      late = chat("w1", "Second", { startedAt: 2 });
    });
    const waits = (yes: boolean) => act(() => useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, w1: { ...s.byWorkspace.w1!, tiles: s.byWorkspace.w1!.tiles.map((t) => (t.id === late ? { ...t, question: yes ? asks.question : null } : t)) } } }) as never));
    const user = await open();
    expect(tiles()).toEqual(["First", "Second"]);
    waits(true);
    expect(tiles()).toEqual(["Second", "First"]);
    await user.hover(wallPage()!.querySelector(".wall-tile")!);
    waits(false);
    expect(tiles()).toEqual(["Second", "First"]);
    act(() => { chat("w1", "Third", { startedAt: 0 }); });
    expect(tiles()).toEqual(["Second", "First", "Third"]);
    await user.unhover(wallPage()!.querySelector(".wall-tile")!);
    await user.hover(document.body);
    expect(tiles()).toEqual(["Third", "First", "Second"]);
    act(() => wallPage()!.querySelector<HTMLElement>(".wall-tile-open")!.focus());
    waits(true);
    expect(tiles()).toEqual(["Third", "First", "Second"]);
    act(() => (document.activeElement as HTMLElement).blur());
    expect(tiles()).toEqual(["Second", "Third", "First"]);
  });

  describe("how long the tiles hold still", () => {
    const one = (name: string, waits: boolean, startedAt: number) => {
      const item = { id: name, viewKey: name, kind: "chat", workspaceId: "w1", name, startedAt, members: [], cards: [], state: { kind: waits ? "asks" : "working", since: waits ? startedAt : null, by: null } } as unknown as WallItem;
      return { item, spoken: item, tile: { name, ai: "claude", state: waits ? "needs-you" : "working" } as never };
    };
    const order = () => [...document.querySelectorAll(".wall-tile h3")].map((h) => h.textContent);
    const view = (tiles: ReturnType<typeof one>[], reading = false) => <WallBoard label="Chats" tiles={tiles} onOpen={() => {}} reading={reading} />;

    it("a tile that goes with the keyboard in it holds nothing after", () => {
      const { rerender } = renderUi(view([one("a", false, 1), one("b", false, 2), one("c", false, 3)]));
      act(() => screen.getByRole("button", { name: "a" }).focus());
      rerender(view([one("a", false, 1), one("b", false, 2), one("c", true, 3)]));
      expect(order()).toEqual(["a", "b", "c"]);
      rerender(view([one("b", false, 2), one("c", true, 3)]));
      expect(order()).toEqual(["c", "b"]);
    });

    it("a mouse left there holds them a few seconds after its last movement", () => {
      vi.useFakeTimers();
      try {
        renderUi(<div />);
        const { rerender, container } = renderUi(view([one("a", false, 1), one("b", false, 2)]));
        const wall = container.querySelector(".wall-board")!;
        fireEvent.mouseMove(wall);
        act(() => vi.advanceTimersByTime(HOLD_MS - 1));
        fireEvent.mouseMove(wall);
        rerender(view([one("a", false, 1), one("b", true, 2)]));
        act(() => vi.advanceTimersByTime(HOLD_MS - 1));
        expect(order()).toEqual(["a", "b"]);
        act(() => vi.advanceTimersByTime(1));
        expect(order()).toEqual(["b", "a"]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("a keyboard left there holds them as long as a mouse, and stays on its tile", () => {
      vi.useFakeTimers();
      try {
        const { rerender } = renderUi(view([one("a", false, 1), one("b", false, 2)]));
        const at = () => document.activeElement?.closest(".wall-tile")?.querySelector("h3")?.textContent;
        act(() => screen.getByRole("button", { name: "a" }).focus());
        act(() => vi.advanceTimersByTime(HOLD_MS - 1));
        fireEvent.keyDown(document.activeElement!, { key: "Shift" });
        rerender(view([one("a", false, 1), one("b", true, 2)]));
        act(() => vi.advanceTimersByTime(HOLD_MS - 1));
        expect(order()).toEqual(["a", "b"]);
        act(() => vi.advanceTimersByTime(1));
        expect([order(), at()]).toEqual([["b", "a"], "a"]);
        // The next key holds them again, as they are now.
        fireEvent.keyDown(document.activeElement!, { key: "Shift" });
        rerender(view([one("a", true, 1), one("b", false, 2)]));
        expect(order()).toEqual(["b", "a"]);
        // Leaving lets go at once.
        act(() => (document.activeElement as HTMLElement).blur());
        expect(order()).toEqual(["a", "b"]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("holds nothing until the first answers are in, and does from then on", () => {
      const { rerender, container } = renderUi(view([one("a", false, 1), one("b", false, 2)], true));
      fireEvent.mouseMove(container.querySelector(".wall-board")!);
      rerender(view([one("a", false, 1), one("b", true, 2)]));
      expect(order()).toEqual(["b", "a"]);
      rerender(view([one("a", true, 1), one("b", false, 2)], true));
      expect(order()).toEqual(["b", "a"]);
    });
  });

  it("a press opens a chat here, a card on its page and an empty copy in Copies", async () => {
    let id = "";
    act(() => {
      id = chat("w1", "Prices");
      board("w1", [card("a")]);
      useCopies.setState({ byWorkspace: { w1: [copy] as never } });
    });
    const user = await open();
    const press = async (name: string) => {
      act(() => { goToCenterMode("w1", "wall"); setWallOpen("w1", null); });
      await user.click(within(wallPage() as HTMLElement).getByRole("button", { name }));
      return modes().w1;
    };
    expect(await press("Prices")).toBe("wall");
    expect(wallOpenOf("w1")).toEqual([id]);
    expect(await press("Card a")).toBe("board");
    expect(useUi.getState().selectedCardId.w1).toBe("a");
    expect(await press("Try blue")).toBe("wall");
    expect(within(wallPage() as HTMLElement).getByRole("region", { name: "Copies" }).textContent).toContain("Try blue");
  });

  it("a press opens the chat the tile speaks for", async () => {
    const onOpen = vi.fn();
    const item = { viewKey: "copy:w1:c", kind: "copy", name: "Try blue", place: "copy", startedAt: 1, state: { kind: "yourTurn", since: 2, by: "last" }, members: [], cards: [] } as unknown as WallItem;
    const spoken = { ...item, state: { ...item.state, by: "asks" } };
    const { user } = renderUi(<WallBoard label="Chats" tiles={[{ item, spoken, tile: { name: "Try blue", state: "needs-you" } as never }]} onOpen={onOpen} />);
    await user.click(screen.getByRole("button", { name: "Try blue" }));
    expect(onOpen).toHaveBeenCalledWith(spoken);
  });

  it("a team opens on its first chat, and on its Map when it waits for something", async () => {
    let lead = "";
    const slot = (tile: string) => ({ slot: "s", provider: "Claude", part: "lead", role: null, byLead: false, copyId: null, place: "project", state: "on", why: null, pty: tile, chat: "c" });
    act(() => {
      lead = chat("w1", "Lead");
    });
    const user = await open();
    // Terminals takes what is asked for and clears it.
    const asked: unknown[] = [];
    const stop = useConnectAttention.subscribe(({ target }) => void (target && asked.push(target)));
    // The grid started it.
    const pty = () => useTiles.getState().byWorkspace.w1!.tiles[0].ptyId!;
    await waitFor(() => expect(pty()).toMatch(/^pty-\d/));
    act(() => useConnectView.getState().publish("w1", { paused: false, run: { ...run, slots: [slot(pty())] } as never }));
    const press = async () => {
      act(() => { goToCenterMode("w1", "wall"); setWallOpen("w1", null); });
      await user.click(within(wallPage() as HTMLElement).getByRole("button", { name: "Faster checkout" }));
    };
    await press();
    expect([modes().w1, wallOpenOf("w1"), asked]).toEqual(["wall", [lead], []]);
    act(() => {
      useConnectView.getState().publish("w1", { paused: false, run: { ...run, look: [{ what: "findings", task: null, slot: null }], slots: [slot(pty())] } as never });
      useConnectAttention.setState({ byWorkspace: { w1: [{ since: 1, workspaceId: "w1", connect: { request: "run:team", label: "Team finished, with 1 thing to look at", deadline: Number.MAX_SAFE_INTEGER } }] as never } });
    });
    // Connect has it a moment later.
    act(() => noteWallTeam("w1", "Faster checkout"));
    await press();
    expect([modes().w1, wallOpenOf("w1"), useWallMap.getState().on.w1, asked]).toEqual(["wall", [], true, []]);
    stop();
  });

  it("a press never opens another chat than the one it says: no terminal, the grid with none in front", async () => {
    const paused = { id: "p", kind: "claude", cwd: "/tmp/w1", cliSessionId: "talk", startedAt: 1, endedAt: 2, live: false, title: "Old talk" };
    tauri().fixture("terminal_paused", () => ({ w1: [paused, { ...paused, id: "q", cliSessionId: "talk2", cwd: "/tmp/copies/blue", copyId: "copy-1", title: "Blue talk" }] }));
    let large = "";
    act(() => {
      large = chat("w1", "Prices");
      // A shell in the copy, beside its paused chat.
      chat("w1", "Shell", { kind: "shell", cwd: "/tmp/copies/blue", copyId: "copy-1" });
      useCopies.setState({ byWorkspace: { w1: [copy] as never } });
    });
    const user = await open();
    await waitFor(() => expect(tiles()).toEqual(expect.arrayContaining(["Old talk", "Try blue"])));
    // Neither can go on: one that can is resumed by the same press (wallResume.test.tsx).
    act(() => useNotResumed.setState({ byRow: { p: { words: "gone", can: "gone" }, q: { words: "gone", can: "gone" } } }));
    for (const name of ["Old talk", "Try blue"]) {
      act(() => { useTiles.getState().setExpanded("w1", large); goToCenterMode("w1", "terminals"); askForView("w1", "copies"); });
      act(() => goToCenterMode("w1", "wall"));
      const view = vi.fn();
      const stop = onViewAsked("w1", view);
      await user.click(within(wallPage() as HTMLElement).getByRole("button", { name }));
      expect([name, modes().w1, useTiles.getState().byWorkspace.w1!.expandedTileId, view.mock.calls]).toEqual([name, "terminals", null, [["tiles"]]]);
      stop();
    }
  });

  it("a team is there from what Connect holds, opens on its Map, and is gone with its terminals", async () => {
    const slot = { slot: "s", provider: "Claude", part: "lead", role: null, byLead: false, copyId: null, place: "project", state: "held", why: "noAnswer", pty: null, chat: null };
    holds({ ...run, slots: [slot] });
    setWall(true);
    const { user, unmount } = renderShell();
    await user.click(wallRow()!);
    await waitFor(() => expect(tiles()).toEqual(["Faster checkout"]));
    await user.click(within(wallPage() as HTMLElement).getByRole("button", { name: "Faster checkout" }));
    expect(await within(wallPage() as HTMLElement).findByRole("heading", { level: 2, name: "The planner didn’t answer." })).toBeTruthy();
    expect([modes().w1, useConnectAttention.getState().target]).toEqual(["wall", null]);
    unmount();
    expect(useConnectView.getState().byWorkspace.w1 ?? null).toBeNull();
  });

  const place = { slot: "s", provider: "Claude", part: "lead", role: null, byLead: false, copyId: null, place: "project", state: "on", why: null, pty: null, chat: null };
  it.each([
    ["just started", { slots: [{ ...place, state: "opening" }] }, "Opening the chats.", null],
    ["paused", { state: "paused", slots: [place] }, "This team is paused.", "Resume team"],
    ["stopped by Plyloft", { state: "paused", why: "quit", slots: [place] }, null, "Resume team"],
    ["finished", { ready: true, slots: [{ ...place, state: "gone", why: "closed", closed: true }] }, "The team has finished.", null],
  ])("a press on a team with no chat to show stays on the Wall: %s", async (_, its, head, main) => {
    holds({ ...run, ...its });
    const user = await open();
    const page = () => within(wallPage() as HTMLElement);
    await user.click(await page().findByRole("button", { name: "Faster checkout" }));
    const map = await page().findByRole("region", { name: "Map of the team" });
    if (head) expect(within(map).getByRole("heading", { level: 2 }).textContent).toBe(head);
    const filled = [...map.querySelectorAll(".wall-act--main")].map((b) => b.textContent);
    expect(filled).toEqual(main ? [main] : []);
    expect(modes().w1).toBe("wall");
    // The keyboard is on no button of the team's, and both ways lead back to the tile.
    await waitFor(() => expect(document.activeElement).toBe(page().getByRole("tab", { name: "Map" })));
    for (const back of [() => user.keyboard("{Escape}"), () => user.click(page().getByRole("button", { name: "Wall" }))]) {
      await back();
      await waitFor(() => expect(document.activeElement?.textContent).toBe("Faster checkout"));
      expect(page().queryByRole("region", { name: "Map of the team" })).toBeNull();
      await user.click(page().getByRole("button", { name: "Faster checkout" }));
      await page().findByRole("region", { name: "Map of the team" });
    }
  });

  it("from beside open chats, the team's row gives its Map, and every way back those chats as they were", async () => {
    let first = "", second = "";
    act(() => { first = chat("w1", "Prices"); second = chat("w1", "Photos"); });
    holds({ ...run, ready: true, slots: [{ ...place, state: "gone", why: "closed", closed: true }] });
    const user = await open();
    const page = () => within(wallPage() as HTMLElement);
    await user.click(await page().findByRole("button", { name: "Prices" }));
    act(() => { useWallOpen.setState({ fit: 2 }); addWallOpen("w1", second); noteWallChat("w1", first); });
    const were = wallChatsOf("w1");
    expect(were).toEqual({ open: [first, second], used: [second, first] });
    const toMap = async () => {
      await user.click(within(wallPage()!.querySelector<HTMLElement>(".wall-side")!).getByRole("button", { name: /Faster checkout/ }));
      await page().findByRole("region", { name: "Map of the team" });
      expect([modes().w1, wallOpenOf("w1")]).toEqual(["wall", []]);
      await waitFor(() => expect(document.activeElement?.textContent).toBe("Map"));
    };
    for (const back of [() => user.keyboard("{Escape}"), () => user.click(page().getByRole("button", { name: "Wall" })), () => user.click(page().getByRole("tab", { name: "Wall" })), async () => act(() => noteWallTeam("w1", null))]) {
      await toMap();
      await back();
      expect([wallChatsOf("w1"), wallOpenOf("w1")]).toEqual([were, [first, second]]);
      expect(useWallMap.getState().chats.w1).toBeNull();
    }
    // Left with Enter, a second one reaches no AI's terminal.
    act(() => noteWallTeam("w1", "Faster checkout"));
    const input = document.querySelector(`[data-tile-id="${first}"]`)!.appendChild(document.createElement("textarea"));
    input.className = "xterm-helper-textarea";
    for (const [key, at] of [["{Enter}", "wall wall-chat-bar"], ["{Escape}", "xterm-helper-textarea"]]) {
      await toMap();
      act(() => page().getByRole("tab", { name: key === "{Enter}" ? "Wall" : "Map" }).focus());
      await user.keyboard(key);
      await waitFor(() => expect(document.activeElement?.className).toBe(at), { timeout: 4000 });
    }
    input.remove();
    // One that closes meanwhile isn't there.
    await toMap();
    act(() => useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, w1: { ...s.byWorkspace.w1!, tiles: s.byWorkspace.w1!.tiles.map((t) => (t.id === first ? { ...t, pendingClose: true } : t)) } } })));
    await user.keyboard("{Escape}");
    expect(wallChatsOf("w1")).toEqual({ open: [second], used: [second] });
    // With the Wall off nothing of it stays.
    await toMap();
    setWall(false);
    await waitFor(() => expect(useWallMap.getState().on.w1).toBe(false));
    expect([wallChatsOf("w1"), useWallMap.getState().chats.w1]).toEqual([null, null]);
  });

  it("the keyboard is on the Map's tab after a chat opened from it", async () => {
    let id = "";
    act(() => { id = chat("w1", "Prices"); });
    holds({ ...run, ready: true, slots: [{ ...place, state: "gone", why: "closed", closed: true }] });
    const user = await open();
    const page = () => within(wallPage() as HTMLElement);
    await user.click(await page().findByRole("button", { name: "Faster checkout" }));
    await page().findByRole("region", { name: "Map of the team" });
    act(() => openWallChat("w1", id));
    await waitFor(() => expect(document.activeElement?.closest<HTMLElement>("[data-tile-id]")?.dataset.tileId).toBe(id));
    await user.click(page().getByRole("button", { name: "Wall" }));
    await page().findByRole("region", { name: "Map of the team" });
    await waitFor(() => expect(document.activeElement).toBe(page().getByRole("tab", { name: "Map" })));
  });

  it.each([["the first tile", false], ["the chat that was open", true]])("the keyboard is on %s once the team is over, and its Map with it", async (_, beside) => {
    let id = "";
    act(() => { id = chat("w1", "Prices"); });
    holds({ ...run, ready: true, slots: [{ ...place, state: "gone", why: "closed", closed: true }] });
    const user = await open();
    const page = () => within(wallPage() as HTMLElement);
    if (beside) {
      await user.click(await page().findByRole("button", { name: "Prices" }));
      await user.click(within(wallPage()!.querySelector<HTMLElement>(".wall-side")!).getByRole("button", { name: /Faster checkout/ }));
    } else await user.click(await page().findByRole("button", { name: "Faster checkout" }));
    await waitFor(() => expect(document.activeElement).toBe(page().getByRole("tab", { name: "Map" })));
    const more = await page().findByRole("button", { name: "More for this team" });
    // The tab's own request for the keyboard is over.
    await user.click(more);
    await user.keyboard("{Escape}");
    act(() => more.focus());
    holds({}, { run: null, version: 4 });
    await waitFor(() => expect(page().queryByRole("region", { name: "Map of the team" })).toBeNull(), { timeout: 5000 });
    await waitFor(() => beside
      ? expect(document.activeElement?.closest<HTMLElement>("[data-tile-id]")?.dataset.tileId).toBe(id)
      : expect(document.activeElement?.textContent).toBe("Prices"));
  });

  it("Copies stands in the place of the tiles, and Esc, Wall and the sidebar give them back; no terminal starts or stops", async () => {
    tauri().fixture("copy_list", () => [{ ...copy, baseBranch: "main", changed: { count: 0, files: [], unreadable: false }, terminals: 0, present: true, restorable: false, saved: 0 }]);
    act(() => { chat("w1", "Prices"); useCopies.setState({ byWorkspace: { w1: [copy] as never } }); });
    const user = await open();
    const page = () => within(wallPage() as HTMLElement);
    await waitFor(() => expect(tiles()).toContain("Prices"));
    const counted = () => ["pty_spawn", "pty_kill"].map((c) => tauri().callsOf(c).length);
    // Its terminal is mounted a few frames after the page.
    await waitFor(() => expect(counted()).toEqual([1, 0]));
    const before = counted();
    const copies = () => page().queryByRole("region", { name: "Copies" });
    const show = async () => {
      await user.click(screen.getByRole("button", { name: "More for project w1" }));
      await user.click(screen.getByRole("menuitem", { name: "Copies" }));
      expect([modes().w1, copies() !== null, page().queryByRole("button", { name: "Prices" })]).toEqual(["wall", true, null]);
    };
    const backs = [
      () => user.keyboard("{Escape}"),
      () => user.click(page().getByRole("button", { name: "Wall" })),
      () => user.click(wallRow()!),
    ];
    for (const back of backs) {
      await show();
      await back();
      expect([copies(), page().queryByRole("button", { name: "Prices" }) !== null, modes().w1]).toEqual([null, true, "wall"]);
    }
    // With a chat open in front: it goes back to the Wall first.
    act(() => setWallOpen("w1", useTiles.getState().byWorkspace.w1!.tiles[0].id));
    await show();
    expect(wallOpenOf("w1")).toEqual([]);
    // To another place and back: the tiles.
    act(() => goToCenterMode("w1", "board"));
    act(() => goToCenterMode("w1", "wall"));
    expect(copies()).toBeNull();
    expect(counted()).toEqual(before);
  });

  it("Copies on the Wall says where a copy comes from in plain words, and with none only that", async () => {
    let now: object[] = [{ ...copy, baseBranch: "main", createdAt: Date.now() - 3_600_000, changed: { count: 3, files: [], unreadable: false } }];
    tauri().fixture("copy_list", () => now);
    await open();
    act(() => openWallCopies("w1"));
    const copies = within(wallPage() as HTMLElement).getByRole("region", { name: "Copies" });
    await within(copies).findByText("From main · 1 h ago · 3 files changed");
    now = [];
    await act(() => useCopies.getState().refresh("w1"));
    await waitFor(() => expect(copies.textContent).toBe("No copies yet."));
  });

  it.each([["a card's copy", true], ["a folder a deleted card left", false]])("doesn't say there are no copies over %s", async (_, card) => {
    tauri().fixture("copy_list", () => []);
    let read = () => {};
    tauri().fixture("worktree_list", () => new Promise((done) => { read = () => done(card ? [{ dirName: "gone", worktreePath: "/w/gone", branchName: null }] : []); }));
    tauri().fixture("worktree_kept_list", () => (card ? [] : [{ dirName: "left", cardId: "left", path: "/w/left" }]));
    await open();
    act(() => openWallCopies("w1"));
    const copies = within(within(wallPage() as HTMLElement).getByRole("region", { name: "Copies" }));
    await act(async () => {});
    // Nor while that isn't known yet.
    expect(copies.queryByText("No copies yet.")).toBeNull();
    await act(async () => read());
    await copies.findByText(card ? "Cards’ copies" : "Kept from deleted cards");
    expect(copies.queryByText("No copies yet.")).toBeNull();
  });

  it("a copy thrown away is in the Trash alone, and brought back takes its Undo with it", async () => {
    const its = { ...copy, baseBranch: "main", changed: { count: 0, files: [], unreadable: false }, unsaved: 0, saved: 0, terminals: 0, present: true, restorable: true };
    let state = "active";
    tauri().fixture("copy_list", () => [{ ...its, state }]);
    tauri().fixture("copy_throw_away", () => { state = "trashed"; return { ...its, state }; });
    tauri().fixture("copy_restore", () => { state = "active"; return { ...its, state }; });
    tauri().fixture("worktree_list", () => [{ dirName: copy.id, worktreePath: copy.path, branchName: "plyloft/copy-try-blue" }, { dirName: "gone", worktreePath: "/w/gone", branchName: null }]);
    const user = await open();
    act(() => openWallCopies("w1"));
    const copies = within(within(wallPage() as HTMLElement).getByRole("region", { name: "Copies" }));
    // A folder that really is nobody's is still listed.
    await copies.findByText("A card copy no card owns");
    const undo = () => useToasts.getState().toasts.filter((t) => t.title === "Copy thrown away").length;
    for (const back of ["Bring it back", "Undo"]) {
      await user.click(copies.getByRole("button", { name: `More for ${copy.name}` }));
      await user.click(copies.getByRole("menuitem", { name: "Throw away" }));
      const again = await copies.findByRole("button", { name: "Bring it back" });
      expect(copies.getAllByText("A card copy no card owns")).toHaveLength(1);
      await waitFor(() => expect(undo()).toBe(1));
      if (back === "Undo") act(() => useToasts.getState().toasts.find((t) => t.title === "Copy thrown away")!.action!.onClick());
      else await user.click(again);
      await copies.findByRole("button", { name: `More for ${copy.name}` });
      if (back !== "Undo") await waitFor(() => expect(undo()).toBe(0));
      expect(copies.getAllByText("A card copy no card owns")).toHaveLength(1);
    }
  });

  it("Copies pressed on the Board, with a chat and the team's Map left on the Wall, opens Copies and goes back to the tiles", async () => {
    holds({ ...run, slots: [{ slot: "s", provider: "Claude", part: "lead", role: null, byLead: false, copyId: null, place: "project", state: "held", why: "noAnswer", pty: null, chat: null }] });
    let id = "";
    act(() => { id = chat("w1", "Prices"); });
    const user = await open();
    const page = () => within(wallPage() as HTMLElement);
    const copies = () => page().queryByRole("region", { name: "Copies" });
    await user.click(await page().findByRole("tab", { name: "Map" }));
    act(() => setWallOpen("w1", id));
    act(() => goToCenterMode("w1", "board"));
    await user.click(screen.getByRole("button", { name: "More for project w1" }));
    await user.click(screen.getByRole("menuitem", { name: "Copies" }));
    expect([modes().w1, copies() !== null, wallOpenOf("w1")]).toEqual(["wall", true, []]);
    // Under All skills the Wall isn't drawn: no Esc of its own there.
    act(() => useUi.setState({ allSkillsOpen: true }));
    expect(wallPage()).toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(useWallCopies.getState().of).toBe("w1");
    act(() => useUi.setState({ allSkillsOpen: false }));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect([copies(), page().queryByRole("region", { name: "Map of the team" })]).toEqual([null, null]);
    expect(page().getByRole("button", { name: "Prices" })).toBeTruthy();
  });

  it.each(["Esc", "Wall"])("%s gives the keyboard back to the copy's tile Copies was opened from", async (by) => {
    tauri().fixture("copy_list", () => [copy]);
    act(() => { chat("w1", "Prices"); useCopies.setState({ byWorkspace: { w1: [copy] as never } }); });
    const user = await open();
    const page = () => within(wallPage() as HTMLElement);
    await user.click(await page().findByRole("button", { name: "Try blue" }));
    await (by === "Esc" ? user.keyboard("{Escape}") : user.click(page().getByRole("button", { name: "Wall" })));
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Try blue"));
  });

  it("a copy nobody is in opens Copies on the Wall, and its terminal opens there", async () => {
    tauri().fixture("copy_list", () => [copy]);
    act(() => useCopies.setState({ byWorkspace: { w1: [copy] as never } }));
    const user = await open();
    const page = () => within(wallPage() as HTMLElement);
    await user.click(await page().findByRole("button", { name: "Try blue" }));
    expect([modes().w1, page().queryByRole("region", { name: "Copies" }) !== null]).toEqual(["wall", true]);
    await user.click(page().getByRole("button", { name: "More for Try blue" }));
    await user.click(page().getByRole("menuitem", { name: "Open a terminal" }));
    expect([modes().w1, wallOpenOf("w1").length, page().queryByRole("region", { name: "Copies" })]).toEqual(["wall", 1, null]);
  });

  it("from the Map with chats left open, Copies and then Esc give the tiles: not the Map, nor those chats", async () => {
    let first = "";
    act(() => { first = chat("w1", "Prices"); });
    holds({ ...run, state: "paused", slots: [place] });
    const user = await open();
    const page = () => within(wallPage() as HTMLElement);
    await user.click(await page().findByRole("button", { name: "Prices" }));
    await user.click(within(wallPage()!.querySelector<HTMLElement>(".wall-side")!).getByRole("button", { name: /Faster checkout/ }));
    await page().findByRole("region", { name: "Map of the team" });
    expect(useWallMap.getState().chats.w1?.open).toEqual([first]);
    await user.click(screen.getByRole("button", { name: "More for project w1" }));
    await user.click(screen.getByRole("menuitem", { name: "Copies" }));
    expect([page().queryByRole("region", { name: "Copies" }) !== null, page().queryByRole("region", { name: "Map of the team" }), page().queryByRole("tab", { name: "Map" })]).toEqual([true, null, null]);
    await user.keyboard("{Escape}");
    expect([page().queryByRole("region", { name: "Copies" }), page().queryByRole("region", { name: "Map of the team" }), wallOpenOf("w1")]).toEqual([null, null, []]);
    expect(page().getByRole("button", { name: "Prices" })).toBeTruthy();
  });

  it("a team's tile that asks for its Map gets it, also from Copies", async () => {
    holds({ ...run, state: "paused", slots: [place] });
    const user = await open();
    const page = () => within(wallPage() as HTMLElement);
    await page().findByRole("button", { name: "Faster checkout" });
    act(() => openWallCopies("w1"));
    expect(page().queryByRole("region", { name: "Copies" })).not.toBeNull();
    act(() => openWallChat("w1", null));
    await page().findByRole("region", { name: "Map of the team" });
    expect(page().queryByRole("region", { name: "Copies" })).toBeNull();
    await user.keyboard("{Escape}");
    expect(page().queryByRole("region", { name: "Map of the team" })).toBeNull();
  });

  it("has no Map without a team", async () => {
    act(() => { chat("w1", "Prices"); });
    await open();
    await waitFor(() => expect(tiles()).toEqual(["Prices"]));
    expect(within(wallPage() as HTMLElement).queryByRole("tab", { name: "Map" })).toBeNull();
  });

  it("a project opened from Projects on its Map has the keyboard on the Map's tab, not on a tile out of sight", async () => {
    holds({ ...run, slots: [{ slot: "s", provider: "Claude", part: "lead", role: null, byLead: false, copyId: null, place: "project", state: "held", why: "noAnswer", pty: null, chat: null }] });
    const user = await open();
    await user.click(await within(wallPage() as HTMLElement).findByRole("tab", { name: "Map" }));
    act(openProjects);
    await user.click(await within(screen.getByRole("group", { name: "Projects" })).findByRole("button", { name: "project w1" }));
    await waitFor(() => expect([document.activeElement?.getAttribute("role"), document.activeElement?.textContent]).toEqual(["tab", "Map"]));
  });

  it("switching to a project on its Map puts the keyboard on the Map's tab too", async () => {
    holds({ ...run, slots: [{ slot: "s", provider: "Claude", part: "lead", role: null, byLead: false, copyId: null, place: "project", state: "held", why: "noAnswer", pty: null, chat: null }] });
    const user = await open();
    await user.click(await within(wallPage() as HTMLElement).findByRole("tab", { name: "Map" }));
    act(() => { useWorkspaces.setState({ activeId: "w2" }); });
    act(() => { (document.activeElement as HTMLElement | null)?.blur(); useWorkspaces.setState({ activeId: "w1" }); focusActivePane("w1"); });
    await waitFor(() => expect([document.activeElement?.getAttribute("role"), document.activeElement?.textContent]).toEqual(["tab", "Map"]));
  });

  it("opens a team's Map in the place of the tiles, keeps its links and messages there, and goes back with Esc", async () => {
    holds({ ...run, slots: [{ slot: "s", provider: "Claude", part: "lead", role: null, byLead: false, copyId: null, place: "project", state: "held", why: "noAnswer", pty: null, chat: null }] });
    const user = await open();
    const page = () => within(wallPage() as HTMLElement);
    await user.click(await page().findByRole("tab", { name: "Map" }));
    const map = () => page().queryByRole("region", { name: "Map of the team" });
    await waitFor(() => expect(map()).toBeTruthy());
    expect(within(map()!).getByRole("heading", { level: 2 }).textContent).toBe("The planner didn’t answer.");
    expect(page().queryByRole("button", { name: "Faster checkout" })).toBeNull();
    const [spawned, killed] = ["pty_spawn", "pty_kill"].map((c) => tauri().callsOf(c).length);
    await user.keyboard("{Escape}");
    expect(map()).toBeNull();
    expect(modes().w1).toBe("wall");
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Faster checkout"));
    await user.click(page().getByRole("tab", { name: "Map" }));
    await user.click(await page().findByRole("button", { name: "More for this team" }));
    // Said on the spot, before anything is paused.
    await user.click(page().getByRole("menuitem", { name: "Pause all links…" }));
    const sheet = within(await screen.findByRole("dialog", { name: "Pause all links?" }));
    await user.click(sheet.getByRole("button", { name: "Keep working" }));
    await user.click(page().getByRole("button", { name: "More for this team" }));
    await user.click(page().getByRole("menuitem", { name: "All links and messages" }));
    expect(modes().w1).toBe("wall");
    const links = () => page().queryByRole("region", { name: "All links and messages" });
    expect(within(links()!).getByRole("button", { name: /^Links/ })).toBeTruthy();
    expect([map(), links()!.contains(document.activeElement), page().queryByRole("tab", { name: "Map" })]).toEqual([null, true, null]);
    // Esc, and "Wall" at the top, give back the Map.
    await user.keyboard("{Escape}");
    expect([links(), !!map()]).toEqual([null, true]);
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Map"));
    await user.click(page().getByRole("button", { name: "More for this team" }));
    await user.click(page().getByRole("menuitem", { name: "Time, turns and copies" }));
    expect(page().getByRole("region", { name: "Time, turns and copies" }).textContent).toContain("Where the work is");
    await user.click(page().getByRole("button", { name: "Wall" }));
    expect([!!map(), modes().w1]).toEqual([true, "wall"]);
    // "Wall" on the left is the Wall itself, from one of its pages and from the Map.
    for (const details of [true, false]) {
      if (details) {
        await user.click(page().getByRole("button", { name: "More for this team" }));
        await user.click(page().getByRole("menuitem", { name: "Time, turns and copies" }));
      } else await user.click(page().getByRole("tab", { name: "Map" }));
      await user.click(wallRow()!);
      expect([!!map(), page().queryByRole("region", { name: "Time, turns and copies" }), !!page().queryByRole("button", { name: "Faster checkout" })]).toEqual([false, null, true]);
    }
    expect(["pty_spawn", "pty_kill"].map((c) => tauri().callsOf(c).length)).toEqual([spawned, killed]);
  });

  const peer = (id: string) => ({ id, pty: `pty-${id}`, provider: "Claude", ready: true, capable: true, paused: false, orchestrator: id === "lead" });
  const withWorkers = () => {
    const ids: Record<string, string> = {};
    act(() => {
      for (const id of ["lead", "one", "two"]) ids[id] = chat("w1", id, { label: `claude ${id}`, ...(id === "two" && { question: "decision", sessionNumber: 3 }) });
    });
    const slot = (id: string) => ({ ...place, slot: `s-${id}`, part: id === "lead" ? "lead" : "worker", pty: `pty-${id}`, chat: id });
    holds({ ...run, slots: ["lead", "one", "two"].map(slot) }, { nodes: ["lead", "one", "two"].map(peer), edges: ["one", "two"].map((id) => ({ id, from: "lead", to: id, both: true, topic: "", paused: false, delegate: null, tasksTo: id })) });
    /** As its terminals have been for a while: each starts a PTY as it is drawn. */
    const running = async () => {
      await waitFor(() => expect(tauri().callsOf("pty_spawn").length).toBe(3), { timeout: 5_000 });
      act(() => useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, w1: { ...s.byWorkspace.w1!, tiles: s.byWorkspace.w1!.tiles.map((t) => {
        const id = Object.keys(ids).find((x) => ids[x] === t.id)!;
        return { ...t, ptyId: `pty-${id}`, label: `claude ${id}`, status: "running", ...(id === "two" && { question: "decision" }) };
      }) } } }) as never));
    };
    return { ids, running, two: () => useTiles.getState().byWorkspace.w1!.tiles.find((t) => t.id === ids.two)! };
  };

  it("says the question itself on the Map, and calls the chat there, in its tab and in its header the same", async () => {
    const { ids, running } = withWorkers();
    const user = await open();
    await running();
    const page = () => within(wallPage() as HTMLElement);
    const off = registerQuestionReader(`tile:${ids.two}`, () => "Which blue do you want?");
    await user.click(await page().findByRole("tab", { name: "Map" }));
    const tile = () => wallPage()!.querySelector<HTMLElement>('[data-map-tile="s-two"]')!;
    await waitFor(() => expect(tile().textContent).toContain("Which blue do you want?"), { timeout: 4_000 });
    expect(tile().textContent).not.toContain("Asks you something");
    expect(tile().querySelector("h3")!.textContent).toBe("Worker 2");
    await user.click(within(tile()).getByRole("button", { name: "Open the chat: Worker 2" }));
    await waitFor(() => expect(barOf(ids.two).querySelector(".wall-chat-name")!.textContent).toBe("Worker 2"));
    act(() => useWallOpen.setState({ side: "none" }));
    expect(await matesOf(user, ids.two)).toEqual(["Planner", "Worker 1", "Worker 2"]);
    act(() => useWallOpen.setState({ side: "whole" }));
    expect(screen.queryByText("claude two")).toBeNull();
    off();
  });

  it("keeps its team's Map beside a chat, goes from there to another one, and says under any chat how the team is", async () => {
    let other = "";
    const { ids, running } = withWorkers();
    const user = await open();
    await running();
    act(() => { other = chat("w1", "Prices"); });
    const page = () => within(wallPage() as HTMLElement);
    const small = () => page().queryByRole("region", { name: /^Map of the team: / });
    const foot = () => wallPage()!.querySelector("[data-ply-team-foot]");
    await page().findByRole("tab", { name: "Map" });
    expect([small(), foot()]).toEqual([null, null]);
    act(() => openWallChat("w1", ids.two));
    await waitFor(() => expect(small()).not.toBeNull());
    // The team is there once.
    expect(wallPage()!.querySelectorAll(".wall-side .wall-row").length).toBe(small()!.querySelectorAll(".wall-row").length + 1);
    expect([...small()!.querySelectorAll('[aria-current="true"] .wall-row-text > span:first-child')].map((e) => e.textContent)).toEqual(["Worker 2"]);
    await user.click(within(small()!).getByRole("button", { name: /^Worker 1/ }));
    expect(wallOpenOf("w1")).toContain(ids.one);
    act(() => { setWallOpen("w1", null); openWallChat("w1", other); });
    await waitFor(() => expect(small()).toBeNull());
    expect(foot()).not.toBeNull();
    await user.click(within(foot() as HTMLElement).getByRole("button", { name: "Open the Map" }));
    await page().findByRole("region", { name: "Map of the team" });
    expect(foot()).toBeNull();
  });

  it("has a team's chats in the small Map or in the ⋯, one of the two, and the keyboard goes with them", async () => {
    const { ids, running } = withWorkers();
    const user = await open();
    await running();
    const fits = (side: "whole" | "narrow" | "none") => act(() => useWallOpen.setState({ side }));
    const inMenu = async () => (await offersOf(user, ids.two)).some((o) => o.startsWith("Chats of the team"));
    // Its list is there, and not seen, where the page has no room for it.
    const map = () => (wallPage()!.querySelector<HTMLElement>(".wall-page")!.dataset.side === "none" ? null : wallPage()!.querySelector<HTMLElement>(".wall-team-aside"));
    act(() => openWallChat("w1", ids.two));
    await waitFor(() => expect(map()).not.toBeNull());
    expect(await inMenu()).toBe(false);
    const row = () => map()!.querySelector<HTMLElement>('button[aria-current="true"]')!;
    act(() => row().focus());
    fits("narrow");
    expect(document.activeElement).toBe(row());
    fits("none");
    expect([map(), document.activeElement]).toEqual([null, moreOf(ids.two)]);
    fits("whole");
    expect(document.activeElement).toBe(row());
    fits("none");
    expect(await inMenu()).toBe(true);
    // From anywhere else it isn't taken.
    const elsewhere = within(wallPage() as HTMLElement).getByRole("button", { name: "Open the Map" });
    fits("whole");
    act(() => elsewhere.focus());
    fits("none");
    expect([map(), document.activeElement === elsewhere]).toEqual([null, true]);
    fits("whole");
    expect(document.activeElement).toBe(elsewhere);
  });

  it("has them for a team linked by hand too, where its small Map has no room", async () => {
    const { ids, running } = withWorkers();
    const user = await open();
    await running();
    // Its run is over; the links the person made are still there.
    holds({}, { version: 4, run: null, nodes: ["lead", "one", "two"].map(peer), edges: ["one", "two"].map((id) => ({ id, from: "lead", to: id, both: true, topic: "", paused: false, delegate: null, tasksTo: id })) });
    act(() => openWallChat("w1", ids.one));
    await waitFor(() => expect(wallPage()!.querySelector(".wall-team-aside")?.textContent).toContain("Team of"), { timeout: 4_000 });
    expect((await offersOf(user, ids.one)).some((o) => o.startsWith("Chats of the team"))).toBe(false);
    act(() => useWallOpen.setState({ side: "none" }));
    expect((await matesOf(user, ids.one)).sort()).toEqual(["Planner · Faster checkout", "Worker 1 · Faster checkout", "Worker 2 · Faster checkout"]);
  });

  it("after a restart a copy a team left is called what its chat was, not by its own name", async () => {
    const left = (id: string, n: number) => ({ id, name: `Team eeb153 Claude ${n}`, branch: `plyloft/${id}`, path: `/repo/.copies/${id}`, baseBranch: "main", baseCommit: "x", createdAt: 1, state: "active", changed: { count: 1, files: ["ALPHA.md"] }, terminals: 0, present: true, restorable: false, saved: 0, unsaved: 1 });
    tauri().fixture("copy_list", () => [left("c2", 2)]);
    tauri().fixture("terminal_sessions_history_all", () => ({ sessions: [{ id: "s", workspaceId: "w1", kind: "claude", cwd: "/repo/.copies/c2", startedAt: 1, endedAt: 2, title: "You are a worker", titleSource: "first-message", teamName: "Worker 1 · ALPHA.md" }] }));
    await open();
    await waitFor(() => expect(wallPage()!.textContent).toContain("Worker 1 · ALPHA.md"), { timeout: 4_000 });
    expect(wallPage()!.textContent).not.toContain("eeb153");
  });

  it("a chat of a team takes the person's name, is called that everywhere, and can go back to its place's", async () => {
    const { ids, running, two } = withWorkers();
    const user = await open();
    await running();
    act(() => openWallChat("w1", ids.two));
    const header = () => within(barOf(ids.two));
    const rows = () => [...wallPage()!.querySelectorAll(".wall-team-aside .wall-row-text > span:first-child")].map((e) => e.textContent);
    await waitFor(() => expect(rows()).toContain("Worker 2"));
    const rename = async (to: string) => {
      await choose(user, ids.two, "Rename");
      const box = header().getByRole("textbox", { name: "Tile name" });
      expect((box as HTMLInputElement).value).toBe(teamNameNow(two()));
      await user.clear(box);
      await user.type(box, `${to}{Enter}`);
    };
    // Its own title, which "Worker 2" hides, is one the person can give it.
    await rename("claude two");
    await waitFor(() => expect(rows()).toContain("claude two"));
    expect(two().labelSource).toBe("user");
    await choose(user, ids.two, "Use the automatic name");
    await waitFor(() => expect(rows()).toContain("Worker 2"));
    // Left as it is, it is no name of the person's.
    await rename("Worker 2");
    expect([two().label === "Worker 2", two().labelSource]).toEqual([false, undefined]);
    // Nor is another chat's.
    await rename("Worker 1");
    expect(header().getByText("Name taken")).toBeTruthy();
    await user.keyboard("{Escape}");
    await rename("Prices");
    await waitFor(() => expect(rows()).toContain("Prices"));
    expect(rows()).not.toContain("Worker 2");
    expect([header().getByText("Prices").className, teamNameNow(two())]).toEqual(["wall-chat-name", "Prices"]);
    // The place it has in the team is the same one.
    expect(useConnectView.getState().byWorkspace.w1!.run!.slots.map((s) => [s.slot, s.chat, s.called])).toEqual([["s-lead", "lead", undefined], ["s-one", "one", undefined], ["s-two", "two", "Prices"]]);
    act(() => useWallOpen.setState({ side: "none" }));
    expect(await matesOf(user, ids.two)).toEqual(["Planner", "Worker 1", "Prices"]);
    act(() => useWallOpen.setState({ side: "whole" }));
    await choose(user, ids.two, "Use the automatic name");
    await waitFor(() => expect(rows()).toContain("Worker 2"));
  });

  it("opens what the Inbox asks about a team on its Map, and keeps what is written there behind a chat", async () => {
    const { running } = withWorkers();
    const now = Date.now();
    const ask = { id: "q", from: "one", to: ["two"], text: "Which day is first?", revision: "", kind: "ask", status: "waiting", reviews: [], received: [], created: now - 60_000, receivedAt: null, delegated: false };
    const slot = (id: string) => ({ ...place, slot: `s-${id}`, part: id === "lead" ? "lead" : "worker", pty: `pty-${id}`, chat: id });
    holds({ ...run, slots: ["lead", "one", "two"].map(slot) }, { nodes: ["lead", "one", "two"].map(peer), items: [ask], edges: ["one", "two"].map((id) => ({ id, from: "lead", to: id, both: true, topic: "", paused: false, delegate: null, tasksTo: id })) });
    const user = await open();
    await running();
    const page = () => within(wallPage() as HTMLElement);
    await page().findByRole("tab", { name: "Map" });
    act(() => {
      useConnectAttention.setState({ byWorkspace: { w1: [{ since: now - 1, connect: { request: "q", deadline: now + 60_000 } }] } as never });
      openConnectRequest("w1", "q");
    });
    const messages = () => wallPage()!.querySelector<HTMLElement>(".wall-map-messages");
    await waitFor(() => expect(messages()?.textContent).toContain("Which day is first?"));
    expect(modes().w1).toBe("wall");
    // The keyboard on what it was opened for, and it stays there.
    for (let i = 0; i < 6; i += 1) await act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    expect(document.activeElement).not.toBe(messages());
    expect(messages()!.contains(document.activeElement)).toBe(true);
    await user.click(within(messages()!).getByRole("button", { name: "New message" }));
    const box = within(messages()!).getAllByRole("textbox")[0] as HTMLTextAreaElement;
    await user.type(box, "Half a");
    // Back on the Map, and there again.
    await user.click(page().getByRole("button", { name: "Wall" }));
    expect(messages()!.hidden).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(page().getByRole("tab", { name: "Map" })));
    act(() => showMapMessages("w1"));
    await waitFor(() => expect(messages()!.hidden).toBe(false));
    expect(box.isConnected && box.value).toBe("Half a");
    await user.click(within(messages()!).getAllByRole("button", { name: /Focus sessions/ })[0]);
    await waitFor(() => expect(messages()!.closest<HTMLElement>(".wall-map-place")!.hidden).toBe(true));
    act(() => setWallOpen("w1", null));
    await waitFor(() => expect(messages()!.closest<HTMLElement>(".wall-map-place")!.hidden).toBe(false));
    expect(box.isConnected && box.value).toBe("Half a");
    // A chat opened from the Map itself, and the messages again after it.
    await user.click(page().getByRole("button", { name: "Wall" }));
    await user.click(page().getByRole("button", { name: "Open the chat: Worker 2" }));
    await waitFor(() => expect(wallOpenOf("w1")).toHaveLength(1));
    expect(box.isConnected).toBe(true);
    act(() => setWallOpen("w1", null));
    act(() => showMapMessages("w1"));
    await waitFor(() => expect(messages()!.hidden).toBe(false));
    expect(box.isConnected && box.value).toBe("Half a");
  });

  it("the same request asked for twice has the keyboard each time", async () => {
    const { running } = withWorkers();
    const ask = { id: "q", from: "one", to: ["two"], text: "Which day is first?", revision: "", kind: "ask", status: "waiting", reviews: [], received: [], created: Date.now() - 60_000, receivedAt: null, delegated: false };
    const slot = (id: string) => ({ ...place, slot: `s-${id}`, part: id === "lead" ? "lead" : "worker", pty: `pty-${id}`, chat: id });
    holds({ ...run, slots: ["lead", "one", "two"].map(slot) }, { nodes: ["lead", "one", "two"].map(peer), items: [ask], edges: ["one", "two"].map((id) => ({ id, from: "lead", to: id, both: true, topic: "", paused: false, delegate: null, tasksTo: id })) });
    const user = await open();
    await running();
    await user.click(await within(wallPage() as HTMLElement).findByRole("tab", { name: "Map" }));
    const card = () => [...wallPage()!.querySelectorAll<HTMLElement>(".wall-map-messages article")].find((e) => e.textContent!.includes("Which day is first?")) ?? null;
    for (let i = 0; i < 2; i += 1) {
      act(() => showMapMessages("w1", "q"));
      await waitFor(() => expect(card()).not.toBeNull());
      await waitFor(() => expect(card()!.contains(document.activeElement)).toBe(true));
      (document.activeElement as HTMLElement).blur();
    }
  });

  it("Esc from what changed in a copy that is gone goes to the copies it came from", async () => {
    const { running } = withWorkers();
    const slot = (id: string) => ({ ...place, slot: `s-${id}`, part: id === "lead" ? "lead" : "worker", pty: `pty-${id}`, chat: id });
    holds({ ...run, slots: ["lead", "one", "two"].map(slot) }, { nodes: ["lead", "one", "two"].map(peer) });
    const user = await open();
    await running();
    await user.click(await within(wallPage() as HTMLElement).findByRole("tab", { name: "Map" }));
    act(() => showMapPage("w1", { at: "changes", copy: "gone", from: "copies" }));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(useWallMap.getState().page.w1).toEqual({ at: "copies" }));
  });

  it("with the switch off every chat of a team keeps its own name", async () => {
    const { ids, running, two } = withWorkers();
    renderShell();
    await running();
    await waitFor(() => expect(useConnectView.getState().byWorkspace.w1?.run).toBeTruthy());
    expect(teamNameNow(two())).toBeNull();
    expect(document.querySelector(`[data-tile-id="${ids.two}"] .tile-label`)!.textContent).toBe("claude two");
    setWall(true);
    expect(teamNameNow(two())).toBe("Worker 2");
  });

  it("marks the Map's tab for the keyboard only for who got there with it", async () => {
    holds({ ...run, state: "paused", slots: [place] });
    const user = await open();
    const page = () => within(wallPage() as HTMLElement);
    const tab = () => page().getByRole("tab", { name: "Map" });
    await user.click(await page().findByRole("button", { name: "Faster checkout" }));
    await waitFor(() => expect(document.activeElement).toBe(tab()));
    expect(tab().hasAttribute("data-by-mouse")).toBe(true);
    await user.keyboard("{Shift}");
    expect(tab().hasAttribute("data-by-mouse")).toBe(false);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Faster checkout"));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(tab()));
    expect(tab().hasAttribute("data-by-mouse")).toBe(false);
  });

  // Terminals is out of sight then, and a sheet drawn there with it.
  it.each([
    ["End team…", {}, {}],
    ["the end of a team that used all it can have", { state: "paused", why: "used", spent: true, limits: { extra: 0, wakes: 40, hours: 4, rounds: 2 }, used: { extra: 0, wakes: 40, ms: 0 } }, {}],
    ["Review", {}, { proposals: [{ id: "p", from: "p", who: { name: "Lead", provider: "Claude" }, at: 5, stage: "open", cleaned: false, cards: [{ id: "c", title: "First", text: "Do it", area: null, created: false }] }] }],
  ])("opens on the Map what is pressed on it: %s", async (what, its, state) => {
    holds({ ...run, slots: [{ slot: "s", provider: "Claude", part: "lead", role: null, byLead: false, copyId: null, place: "project", state: "gone", why: null, pty: null, chat: null }], ...its }, state);
    const user = await open();
    const page = within(wallPage() as HTMLElement);
    await user.click(await page.findByRole("tab", { name: "Map" }));
    if (what === "End team…") {
      await user.click(await page.findByRole("button", { name: "More for this team" }));
      await user.click(page.getByRole("menuitem", { name: what }));
    } else {
      const press = () => wallPage()!.querySelector('.wall-map-top [data-run="end"], .wall-map .wall-act--main');
      await waitFor(() => expect(press()).toBeTruthy());
      await user.click(press()!);
    }
    const sheet = await screen.findByRole("dialog");
    expect(sheet.closest(".wall-map-place")).toBeTruthy();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("keeps an open sheet, and what was typed in it, when the team ends meanwhile", async () => {
    const proposals = [{ id: "p", from: "p", who: { name: "Lead", provider: "Claude" }, at: 5, stage: "open", cleaned: false, cards: [{ id: "c", title: "First", text: "Do it", area: null, created: false }] }];
    holds({ ...run, slots: [{ slot: "s", provider: "Claude", part: "lead", role: null, byLead: false, copyId: null, place: "project", state: "gone", why: null, pty: null, chat: null }] }, { proposals });
    const user = await open();
    await user.click(await within(wallPage() as HTMLElement).findByRole("tab", { name: "Map" }));
    await waitFor(() => expect(wallPage()!.querySelector(".wall-map .wall-act--main")).toBeTruthy());
    await user.click(wallPage()!.querySelector(".wall-map .wall-act--main")!);
    const words = await screen.findByRole("textbox", { name: "Text of card 1" });
    await user.type(words, " well");
    // Asked again at the next beat.
    holds({}, { proposals, run: null, version: 4 });
    await waitFor(() => expect(useConnectView.getState().byWorkspace.w1?.run ?? null).toBeNull(), { timeout: 5000 });
    expect(screen.getByRole("textbox", { name: "Text of card 1" })).toBe(words);
    expect([(words as HTMLTextAreaElement).value, words.closest(".wall-map-place") !== null]).toEqual(["Do it well", true]);
    expect(wallPage()!.querySelector(".wall-map")).toBeNull();
    // Closed, there is no Map to go back to.
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(wallPage()!.querySelector(".wall-map-place")).toBeNull());
    expect(within(wallPage() as HTMLElement).queryByRole("tab", { name: "Map" })).toBeNull();
  });

  it("makes a new team in the place of the tiles, keeps what was written on Esc, and its Map takes over there", async () => {
    let now: object | null = null;
    tauri().fixture("connect_control", ({ action }: Record<string, unknown>) => {
      if ((action as { op: string }).op === "startRun") now = { ...run, why: null, until: null, limits: { extra: 0, wakes: 40, hours: 4, rounds: 2 }, used: { extra: 0, wakes: 1, ms: 0 }, place: "project", checks: false, trials: {}, todo: [], finishing: [], spent: false, slots: [{ slot: "s", provider: "Claude", part: "lead", role: null, byLead: false, copyId: null, place: "project", state: "held", why: "noAnswer", pty: null, chat: null }] };
      return { enabled: !!now, paused: false, version: now ? 9 : 3, nodes: [], edges: [], items: [], run: now };
    });
    tauri().fixture("last_team_load", () => null);
    tauri().fixture("last_team_save", () => null);
    tauri().fixture("copy_start_point", () => ({ target: "main", fromGitHub: true }));
    tauri().fixture("connect_run_tools", () => ({ Claude: { version: "2.1.358", state: "ok" }, Codex: { version: "0.180.0", state: "ok" } }));
    const user = await open();
    const page = () => within(wallPage() as HTMLElement);
    const words = () => page().queryByRole<HTMLTextAreaElement>("textbox", { name: "What do you want done?" });
    await user.click(await page().findByRole("button", { name: "New team" }));
    await waitFor(() => expect(document.activeElement).toBe(words()));
    expect(words()!.closest(".wall-map-place")).toBeTruthy();
    await user.keyboard("Go{Escape}");
    expect([words(), modes().w1]).toEqual([null, "wall"]);
    expect(document.activeElement?.textContent).toBe("New team");
    // And nothing takes it away later.
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(document.activeElement?.textContent).toBe("New team");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(words()?.value).toBe("Go"));
    await waitFor(() => expect(page().getByRole<HTMLButtonElement>("button", { name: "Start team" }).disabled).toBe(false));
    await user.click(page().getByRole("button", { name: "Start team" }));
    await waitFor(() => expect(page().queryByRole("region", { name: "Map of the team" })).toBeTruthy());
    expect([words(), page().getByRole("tab", { name: "Map" }).getAttribute("aria-selected"), modes().w1]).toEqual([null, "true", "wall"]);
    // One team at a time, as in Connect.
    expect(page().queryByRole("button", { name: "New team" })).toBeNull();
    expect(tauri().callsOf("last_team_save")).toHaveLength(1);
    // When it is over the tiles come back, not an empty page for another.
    expect(useWallMap.getState().making.w1).toBe(false);
  });

  it("a new team being written stays when the one made by hand is over, and makes room for Copies", async () => {
    let first = "";
    act(() => { first = chat("w1", "Prices"); });
    tauri().fixture("connect_control", () => ({ enabled: false, paused: false, version: 3, nodes: [], edges: [], items: [], run: null }));
    tauri().fixture("last_team_load", () => null);
    tauri().fixture("copy_list", () => []);
    const user = await open();
    const page = () => within(wallPage() as HTMLElement);
    const words = () => page().queryByRole<HTMLTextAreaElement>("textbox", { name: "What do you want done?" });
    await page().findByRole("button", { name: "New team" });
    act(() => { noteWallTeam("w1", "By hand"); setWallOpen("w1", first); showWallMap("w1", true, true); setWallOpen("w1", null); showMapMessages("w1"); });
    // Nor beside a page opened from the Map; and that page isn't under the new team.
    expect(page().queryByRole("button", { name: "New team" })).toBeNull();
    act(() => showNewTeam("w1", true));
    expect([useWallMap.getState().page.w1, page().queryByText("All links and messages")]).toEqual([null, null]);
    await waitFor(() => expect(words()).not.toBeNull());
    // The Map it was opened over is behind it: no tabs, and Esc gives it back.
    expect(page().queryByRole("tab", { name: "Map" })).toBeNull();
    act(() => noteWallTeam("w1", null));
    expect([words() !== null, wallOpenOf("w1"), useWallMap.getState().on.w1]).toEqual([true, [], false]);
    act(() => openWallCopies("w1"));
    expect([words(), page().queryByRole("button", { name: "New team" }), page().queryByRole("region", { name: "Copies" }) !== null]).toEqual([null, null, true]);
    await user.keyboard("{Escape}");
    expect([words(), page().queryByRole("button", { name: "New team" }) !== null]).toEqual([null, true]);
  });

  it("lets go of the height of a new team's page when that team is over and one made by hand is left", async () => {
    const made = { why: null, until: null, limits: { extra: 0, wakes: 20, hours: 4, rounds: 2 }, used: { extra: 0, wakes: 0, ms: 0 }, place: "project", checks: false, trials: {}, todo: [], finishing: [], spent: false };
    let over = false;
    act(() => { chat("w1", "Lead"); chat("w1", "Takes"); });
    tauri().fixture("connect_control", () => ({
      enabled: true, paused: false, version: over ? 4 : 3, items: [], run: over ? null : { ...run, ...made },
      nodes: useTiles.getState().byWorkspace.w1!.tiles.map((t, i) => ({ id: `n${i}`, pty: t.ptyId, account: null, cwd: "/tmp/w1", provider: "Claude", ready: true, capable: true, paused: false, orchestrator: i === 0 })),
      edges: [{ id: "e", from: "n0", to: "n1", tasksTo: "n1", paused: false }],
    }));
    const user = await open();
    await user.click(await within(wallPage() as HTMLElement).findByRole("tab", { name: "Map" }));
    act(() => holdWallTop("w1", 168));
    over = true;
    await waitFor(() => expect(useWallMap.getState().team.w1).toBe("Your team"), { timeout: 5000 });
    expect([useWallMap.getState().on.w1, useWallMap.getState().held.w1]).toEqual([true, 0]);
  });

  it("starts the next team on the tiles, not on the Map of the one that is over", () => {
    noteWallTeam("w1", "Checkout");
    showWallMap("w1", true);
    noteWallTeam("w1", "Checkout, faster");
    expect(useWallMap.getState().on.w1).toBe(true);
    noteWallTeam("w1", null);
    expect(useWallMap.getState().on.w1).toBe(false);
  });

  it("draws no tile again in a second with nothing new, and starts or stops no terminal", async () => {
    drawn.length = 0;
    act(() => { chat("w1", "Prices"); board("w1", [card("a")]); });
    await open();
    // Its terminal starts a moment after the page is there, and only once.
    const startedAndStopped = () => ["pty_spawn", "pty_kill"].map((c) => tauri().callsOf(c).length);
    await waitFor(() => expect(startedAndStopped()).toEqual([1, 0]), { timeout: 5_000 });
    const seen = new MutationObserver(() => {});
    seen.observe(wallPage()!.querySelector(".wall-grid")!, { subtree: true, childList: true, characterData: true, attributes: true });
    // The chat's screen is read a moment after it opens.
    await waitFor(() => expect(drawn).toContain("Prices idle"), { timeout: 5_000 });
    seen.takeRecords();
    drawn.length = 0;
    await act(() => new Promise((r) => setTimeout(r, 2_200)));
    expect(drawn).toEqual([]);
    expect(seen.takeRecords()).toEqual([]);
    seen.disconnect();
    act(() => goToCenterMode("w1", "board"));
    act(() => goToCenterMode("w1", "wall"));
    expect(startedAndStopped()).toEqual([1, 0]);
  });
});
