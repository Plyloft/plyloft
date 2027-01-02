// Card 2.2: a chat opens large on the Wall. The terminals are TileGrid's own,
// placed with CSS: none is unmounted, moved in the page or told a size it
// doesn't need. What the CSS does is played here by `box`: real sizes and
// a real program are the app walk's.
import { openChatBeside } from "../store/wallBeside";
import { tileOf } from "../lib/tileHeader";
import { barOf, choose, moreOf, offersOf } from "./chatBar";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "../components/CommandPalette";
import { NewWorkspaceShell } from "../components/NewWorkspaceShell";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useConnectAttention } from "../store/connectAttention";
import { useConnectView } from "../store/connectView";
import { useCopies } from "../store/copiesStore";
import { useKanban } from "../store/kanbanStore";
import { onScreenNow } from "../store/onScreen";
import { focusActivePane, focusAdjacentTile, backToWall, openNewTile, requestCloseCurrentTile, requestCloseTile, showTile, toggleExpandTile } from "../store/tileActions";
import { useTiles } from "../store/tileStore";
import { useToasts } from "../store/toastStore";
import { goToNextWaiting } from "../store/nextWaiting";
import { FOUR, NO_ROOM, TWO } from "../store/wallBeside";
import { goToCenterMode, useUi } from "../store/uiStore";
import { openProjects, openProjectWall, projectsShown, useProjectsPage } from "../store/projectsPage";
import { chatsInFront, closeTabNow } from "../store/shellKeys";
import { openWaitingSession } from "../store/openWaitingSession";
import { noteWallRoom, useWallOpen, wallChatOf, wallOpenOf } from "../store/wallOpen";
import { loadWallPlaces, resetWallPlacesForTest } from "../store/wallPlaces";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { act, fireEvent, renderUi, screen, tauri, waitFor, within } from "./render";

const { page, webgl } = vi.hoisted(() => ({ page: { w: 1440, h: 900, measured: false, dpr: 2 }, webgl: { now: 0, most: 0 } }));

/** What App.css makes of the page: the size an element has now. */
function box(el: Element): { width: number; height: number } {
  const none = { width: 0, height: 0 };
  if (el.matches(".wall-page")) return { width: page.w - 240, height: page.h - 56 };
  const host = el.closest(".center-mode-host");
  const tile = el.closest<HTMLElement>("[data-tile-id]");
  if (!host || host.classList.contains("hidden") || !tile || tile.style.display === "none") return none;
  const body = el.closest<HTMLElement>(".tile-body");
  if (body?.style.width) return { width: parseFloat(body.style.width), height: parseFloat(body.style.height) };
  const inFront = tile.matches(".tile--front") ? tile.parentElement!.querySelectorAll(":scope > .tile--front").length : 1;
  const place = { width: page.w - 240 - (host.classList.contains("terminals-on-wall") ? { whole: 288, narrow: 240, none: 0 }[document.querySelector<HTMLElement>(".wall-page")?.dataset.side ?? "whole"]! : 0), height: page.h - 56 };
  if (inFront > 1) {
    const tall = inFront === 2 || (inFront === 3 && tile.style.order === "0");
    return { width: (place.width - 1) / 2, height: (tall ? place.height : (place.height - 1) / 2) - 40 };
  }
  const inGrid = !tile.matches(".tile--front, .tile--parked");
  const of = (style: string) => (inGrid ? Number(/repeat\((\d+)/.exec(style)?.[1] ?? 1) : 1);
  const grid = tile.parentElement!.style;
  return { width: place.width / of(grid.gridTemplateColumns), height: place.height / of(grid.gridTemplateRows) - 40 };
}

vi.mock("@xterm/xterm", () => {
  const noop = () => ({ dispose() {} });
  class FakeTerm {
    cols = 80;
    rows = 24;
    el: HTMLElement | null = null;
    textarea: HTMLTextAreaElement | null = null;
    typed: ((data: string) => void) | null = null;
    options: Record<string, unknown> = {};
    /** xterm's own measure: of the text size this terminal was last given. */
    get _core() {
      const px = Number(this.options.fontSize ?? 12);
      return page.measured ? { _charSizeService: { width: px * 0.6, height: px * 1.2 }, _coreBrowserService: { dpr: page.dpr } } : undefined;
    }
    modes = { bracketedPasteMode: false };
    parser = { registerOscHandler: noop };
    buffer = { active: { type: "normal", length: 0, baseY: 0, viewportY: 0, getLine: () => undefined } };
    constructor() {
      return new Proxy(this, { get: (t, prop, r) => (prop in t ? Reflect.get(t, prop, r) : noop) });
    }
    loadAddon(addon: { activate?: (term: unknown) => void }) { addon.activate?.(this); }
    onData(cb: (data: string) => void) { this.typed = cb; return { dispose() {} }; }
    resize(cols: number, rows: number) { Object.assign(this, { cols, rows }); }
    open(el: HTMLElement) {
      this.el = el;
      this.textarea = document.createElement("textarea");
      this.textarea.className = "xterm-helper-textarea";
      this.textarea.addEventListener("keydown", (e) => { if (e.key === "Escape") this.typed?.("\x1b"); });
      const term = document.createElement("div");
      term.className = "xterm";
      term.append(this.textarea);
      el.append(term);
    }
  }
  return { Terminal: FakeTerm };
});
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    term: { el: HTMLElement | null; resize(c: number, r: number): void } | null = null;
    activate(term: never) { this.term = term; }
    dispose() {}
    proposeDimensions() {
      const { width, height } = this.term?.el ? box(this.term.el) : { width: 0, height: 0 };
      return width && height ? { cols: Math.floor(width / 8), rows: Math.floor(height / 16) } : undefined;
    }
  },
}));
vi.mock("@xterm/addon-search", () => ({ SearchAddon: class { dispose() {} } }));
vi.mock("@xterm/addon-image", () => ({ ImageAddon: class { dispose() {} } }));
vi.mock("@xterm/addon-webgl", () => ({
  WebglAddon: class {
    constructor() { webgl.now += 1; webgl.most = Math.max(webgl.most, webgl.now); }
    onContextLoss() {}
    dispose() { webgl.now -= 1; }
  },
}));
vi.mock("../components/KanbanBoard", () => ({ KanbanBoard: () => <h1>the board</h1> }));
vi.mock("../components/CardDetailPanel", () => ({
  CardDetailPanel: ({ workspaceId }: { workspaceId: string }) => <button type="button" onClick={() => useUi.getState().selectCard(workspaceId, null, false)}>close the card</button>,
}));

// ── The page's sizes, told as a browser tells them ──────────────────────
const watched = new Map<Element, { cb: () => void; size: string }[]>();
const sizeOf = (el: Element) => { const { width, height } = box(el); return `${width}x${height}`; };
class Watch {
  constructor(private cb: () => void) {}
  observe(el: Element) { watched.set(el, [...(watched.get(el) ?? []), { cb: this.cb, size: "" }]); }
  disconnect() { for (const [el, all] of watched) watched.set(el, all.filter((w) => w.cb !== this.cb)); }
  unobserve() {}
}
/** One layout: whoever has another size than before hears it. */
async function laidOut() {
  await act(async () => {
    for (const [el, all] of [...watched]) {
      if (!el.isConnected) continue;
      for (const w of all) {
        const size = sizeOf(el);
        if (w.size !== size) { w.size = size; w.cb(); }
      }
    }
  });
}

const project = (id: string): Workspace => ({ id, name: `project ${id}`, cwd: `/tmp/${id}`, createdAt: 0, lastOpenedAt: 0, openFiles: [], activeFile: null });
const PROJECTS = [project("w1"), project("w2")];
const setWall = (wall: boolean) =>
  act(() => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall } }, loaded: true }));
const board = (ws: string, cards: object[]) =>
  useKanban.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [ws]: { ...s.byWorkspace[ws], cards, loaded: true } as never } }));
const card = (id: string) => ({ id, workspaceId: "w1", title: `Card ${id}`, columnId: "in_progress", createdAt: 1, updatedAt: 1, worktreePath: `/tmp/copies/${id}`, builder: { vendor: "claude", startedAt: 5, sessionLost: false, snapshots: [] } });

const chats = (ws = "w1") => useTiles.getState().byWorkspace[ws]?.tiles ?? [];
const tileEl = (id: string) => document.querySelector<HTMLElement>(`[data-tile-id="${id}"]`)!;
const inputOf = (id: string) => tileEl(id).querySelector<HTMLElement>(".xterm-helper-textarea")!;
const wall = () => document.querySelector<HTMLElement>(".center-mode-wall")!;
const terminals = () => document.querySelector(".tile-grid-stack")!.parentElement!;
const front = () => [...document.querySelectorAll<HTMLElement>(".terminals-on-wall:not(.terminals-on-wall--parked) .tile-grid-host:not(.hidden) .tile--front")].map((t) => t.dataset.tileId);
const mode = (ws = "w1") => useUi.getState().centerMode[ws];
const go = (to: Parameters<typeof goToCenterMode>[1], ws = "w1") => act(() => goToCenterMode(ws, to));
const press = (name: string) => within(wall().querySelector<HTMLElement>(".wall-board")!).getByRole("button", { name, hidden: true });
/** Every size told, by terminal. */
const told = () => tauri().callsOf("pty_resize").map((c) => ({ id: c.args.id, size: `${c.args.cols}x${c.args.rows}` }));
const frames = async (n = 8) => { for (let i = 0; i < n; i += 1) await act(() => new Promise<void>((r) => requestAnimationFrame(() => r()))); };
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

beforeEach(async () => {
  Object.assign(page, { w: 1440, h: 900, measured: false, dpr: 2 });
  Object.assign(webgl, { now: 0, most: 0 });
  watched.clear();
  noteWallRoom({ cell: { width: 7.5, height: 16 } });
  vi.stubGlobal("ResizeObserver", Watch);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const { width, height } = box(this);
    return { width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0, toJSON() {} } as DOMRect;
  });
  tauri().allowUnhandled();
  resetWallPlacesForTest();
  await loadWallPlaces();
  for (const [cmd, answer] of Object.entries({ drain_status: { draining: false, startedAt: null }, ship_pending_count: 0, ship_pending_cards: null, ship_unverified_count: 0 })) tauri().fixture(cmd, answer);
  tauri().fixture("pty_spawn", (a: Record<string, unknown>) => a.id);
  tauri().fixture("terminal_paused", () => ({}));
  act(() => {
    useProjectsPage.setState({ open: false });
    useWorkspaces.setState({ workspaces: PROJECTS, activeId: "w1" });
    useUi.setState({ centerMode: { w1: "terminals", w2: "terminals" }, selectedCardId: {}, allSkillsOpen: false });
    useTiles.setState({ byWorkspace: {} });
    useCopies.setState({ byWorkspace: {} });
    useConnectView.setState({ byWorkspace: {}, goneAt: {} });
    useConnectAttention.setState({ byWorkspace: {}, target: null });
    board("w1", []);
    board("w2", []);
  });
  setWall(true);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const shell = (activeId = "w1", warmed = ["w1"]) => <NewWorkspaceShell env={null} warmed={new Set(warmed)} workspaces={PROJECTS} activeId={activeId} />;
/** `n` terminals named "chat 1"…, started in Terminals. */
async function start(n: number, warmed = ["w1"]) {
  act(() => {
    for (const ws of warmed) for (let i = 1; i <= n; i += 1) {
      const { id } = useTiles.getState().addShellTile(ws, `/tmp/${ws}`);
      useTiles.getState().renameTile(ws, id, `chat ${i}`);
    }
  });
  const view = renderUi(shell("w1", warmed));
  await waitFor(() => expect(warmed.every((ws) => chats(ws).length === n && chats(ws).every((t) => t.ptyId))).toBe(true));
  await laidOut();
  return view;
}

describe("a chat opened on the Wall", () => {
  it("its header says what its row says, and the path at the top has no sign with nothing after it", async () => {
    await start(1);
    act(() => {
      const { id } = useTiles.getState().addClaudeTile("w1", "/tmp/w1");
      useTiles.getState().renameTile("w1", id, "claude 1");
    });
    await waitFor(() => expect(chats()[1].ptyId).toBeTruthy());
    act(() => useTiles.getState().markQuestion(chats()[1].ptyId!, "decision"));
    go("wall");
    await laidOut();
    const row = (id: string) => [...wall().querySelectorAll<HTMLElement>(".wall-side .wall-row")].find((r) => r.textContent!.includes(chats().find((t) => t.id === id)!.label))!;
    for (const { id } of chats()) {
      act(() => showTile("w1", id));
      await laidOut();
      const said = barOf(id).querySelector<HTMLElement>('[role="status"]')!;
      const plain = (words: string) => words.replace(" · ", " ");
      await waitFor(() => expect(plain(row(id).textContent!)).toContain(said.textContent!.replace(/^(Claude|Shell) · /, "")));
      expect(said.textContent).not.toBe("");
      // In a narrow header only the shape is seen: the words are its tooltip.
      expect(said.title).toBe(said.textContent);
      expect(said.querySelector(".wall-mark")!.getAttribute("class")).toBe(row(id).querySelector(".wall-mark")!.getAttribute("class"));
    }
    const path = wall().querySelector<HTMLElement>(".ux-crumbs")!;
    expect(path.textContent).toBe("project w1Wall");
    expect(path.querySelectorAll("svg")).toHaveLength(1);
    // The chat's name ends it, in the same row.
    const bar = barOf(chats()[1].id);
    expect(bar.closest(".wall-page-bar")).toBe(path.closest(".wall-page-bar"));
    expect([bar.querySelector('[aria-current="page"]')!.textContent, bar.querySelectorAll(".wall-chat-bar-name svg").length]).toEqual([chats()[1].label, 1]);
    expect(within(path).getByRole("button", { name: "Wall" })).toBeTruthy();
  });

  it("fills the front, the others stay parked, and closing it gives the Wall back", async () => {
    const { user } = await start(3);
    go("wall");
    expect(terminals().classList.contains("terminals-on-wall--parked")).toBe(true);
    await user.click(press("chat 2"));
    const [, second] = chats();
    expect(mode()).toBe("wall");
    expect(front()).toEqual([second.id]);
    expect(document.querySelectorAll(".tile--parked")).toHaveLength(2);
    // Terminals keeps its own enlarged tile: none.
    expect(useTiles.getState().byWorkspace.w1!.expandedTileId).toBeNull();
    // The others are beside it, and this one is marked.
    const side = within(wall().querySelector<HTMLElement>(".wall-side")!);
    expect(side.getAllByRole("listitem")).toHaveLength(3);
    expect(side.getByRole("button", { current: true }).textContent).toContain("chat 2");
    // None of Terminals' own rows over it.
    expect(terminals().querySelector(".shell-stage-header")).toBeNull();
    await user.click(within(wall().querySelector<HTMLElement>(".ux-crumbs")!).getByRole("button", { name: "Wall" }));
    expect([front(), mode()]).toEqual([[], "wall"]);
    go("terminals");
    expect(document.querySelectorAll(".tile--front, .tile--parked")).toHaveLength(0);
  });

  it("12 terminals, 60 passes: the same programs in the same elements, none stopped", async () => {
    await start(12);
    const ids = chats().map((t) => t.id);
    const ptys = chats().map((t) => t.ptyId);
    const els = ids.map(tileEl);
    const inputs = ids.map(inputOf);
    const passes: (() => void)[] = [
      () => goToCenterMode("w1", "wall"),
      ...ids.slice(0, 4).map((id) => () => showTile("w1", id)),
      () => toggleExpandTile("w1", ids[3]),
      () => goToCenterMode("w1", "board"),
      () => goToCenterMode("w1", "wall"),
      () => showTile("w1", ids[7]),
      () => goToCenterMode("w1", "terminals"),
    ];
    for (let i = 0; i < 60; i += 1) {
      act(passes[i % passes.length]);
      await laidOut();
      expect(ids.map(tileEl)).toEqual(els);
    }
    expect(chats().map((t) => t.ptyId)).toEqual(ptys);
    expect(ids.map(inputOf)).toEqual(inputs);
    expect([tauri().callsOf("pty_spawn").length, tauri().callsOf("pty_kill").length]).toEqual([12, 0]);
  });

  it("tells its size once, and the closed ones nothing", async () => {
    await start(12);
    go("wall");
    await laidOut();
    expect(told()).toEqual([]);
    const [a, b] = chats();
    act(() => showTile("w1", a.id));
    await laidOut();
    expect(told()).toEqual([{ id: a.ptyId, size: "114x50" }]);
    act(() => showTile("w1", b.id));
    await laidOut();
    expect(told()).toHaveLength(2);
    // Back to one that was in front: it has that size already.
    act(() => showTile("w1", a.id));
    await laidOut();
    act(() => toggleExpandTile("w1", a.id));
    await laidOut();
    go("board");
    await laidOut();
    go("wall");
    await laidOut();
    expect(told()).toHaveLength(2);
  });

  it("alone follows the window, once it rests", async () => {
    await start(12);
    go("wall");
    const [a] = chats();
    // WebGL loads 60 to 300 ms after a chat comes to the front, by chance, and
    // looks at the size again: at 60 here, not while the window moves.
    vi.spyOn(Math, "random").mockReturnValue(0);
    act(() => showTile("w1", a.id));
    await laidOut();
    await wait(200);
    const before = told().length;
    // The rest is 150 ms (WALL_RESIZE_MS): a slow machine must not reach it here.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      for (const w of [1400, 1360, 1300]) { page.w = w; await laidOut(); }
      expect(told()).toHaveLength(before);
      await act(async () => { vi.advanceTimersByTime(200); });
    } finally {
      vi.useRealTimers();
    }
    expect(told().slice(before)).toEqual([{ id: a.ptyId, size: "96x50" }]);
    // The next one learns it as it opens.
    act(() => showTile("w1", chats()[1].id));
    await laidOut();
    expect(told().slice(before + 1)).toEqual([{ id: chats()[1].ptyId, size: "96x50" }]);
  });

  it("born on the Wall, starts at the size it is shown at", async () => {
    await start(2);
    go("wall");
    await laidOut();
    act(() => void openNewTile("w1", "/tmp/w1", "shell", null));
    await waitFor(() => expect(chats()[2]?.ptyId).toBeTruthy());
    await laidOut();
    const spawned = tauri().callsOf("pty_spawn")[2].args;
    expect([spawned.cols, spawned.rows]).toEqual([114, 50]);
    expect([mode(), front()]).toEqual(["wall", [chats()[2].id]]);
    // And one nobody opened (a team's).
    act(() => void useTiles.getState().addShellTile("w1", "/tmp/w1"));
    await waitFor(() => expect(chats()[3]?.ptyId).toBeTruthy());
    await laidOut();
    const quiet = tauri().callsOf("pty_spawn")[3].args;
    expect([quiet.cols, quiet.rows]).toEqual([114, 50]);
    expect([front(), told()]).toEqual([[chats()[2].id], []]);
    page.w = 1300;
    await laidOut();
    await wait(200);
    expect(told().map((t) => t.id)).toEqual([chats()[2].ptyId]);
  });

  it("stays the same while it joins a copy or a team", async () => {
    const { user } = await start(2);
    go("wall");
    const [a] = chats();
    act(() => showTile("w1", a.id));
    const [el, input] = [tileEl(a.id), inputOf(a.id)];
    const same = () => {
      expect([tileEl(a.id), inputOf(a.id)]).toEqual([el, input]);
      expect(front()).toEqual([a.id]);
      expect(tauri().callsOf("pty_kill")).toHaveLength(0);
    };
    act(() => useCopies.setState({ byWorkspace: { w1: [{ id: "c", workspaceId: "w1", name: "Try blue", path: "/tmp/w1", state: "active", createdAt: 1, present: true, changed: { count: 1 }, saved: 0 }] as never } }));
    same();
    const slot = (t: { ptyId: string | null }, part: string) => ({ slot: part, provider: "Claude", part, role: null, byLead: false, copyId: null, place: "project", state: "on", why: null, pty: t.ptyId, chat: "c" });
    act(() => useConnectView.getState().publish("w1", { paused: false, run: { id: "r", state: "on", goal: "Faster checkout", startedAt: 1, after: [], look: [], ready: false, slots: [slot(chats()[0], "lead"), slot(chats()[1], "worker")] } as never }));
    same();
    // The team's other chats are one press away.
    await choose(user, a.id, /^Chats of the team/);
    const mates = within(screen.getByRole("group", { name: "Faster checkout" })).getAllByRole("menuitemradio");
    expect(mates.map((t) => [t.textContent, t.getAttribute("aria-checked")])).toEqual([["Planner", "true"], ["Worker", "false"]]);
    await user.click(mates[1]);
    expect(front()).toEqual([chats()[1].id]);
  });

  it("from no terminal to one and back", async () => {
    renderUi(shell());
    go("wall");
    act(() => void openNewTile("w1", "/tmp/w1", "shell", null));
    await waitFor(() => expect(chats()[0]?.ptyId).toBeTruthy());
    const [only] = chats();
    expect(front()).toEqual([only.id]);
    act(() => useTiles.getState().removeTile(only.id));
    expect([front(), mode()]).toEqual([[], "wall"]);
    act(() => void openNewTile("w1", "/tmp/w1", "shell", null));
    await waitFor(() => expect(chats()[0]?.ptyId).toBeTruthy());
    expect(front()).toEqual([chats()[0].id]);
  });

  it("asks before it is closed for good, in front of the Wall", async () => {
    tauri().fixture("pty_shell_alone", false);
    await start(2);
    go("wall");
    act(() => showTile("w1", chats()[0].id));
    act(() => void requestCloseCurrentTile("w1"));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.closest(".tile--parked, .terminals-on-wall--parked, .hidden")).toBeNull();
    expect(tauri().callsOf("pty_kill")).toHaveLength(0);
  });

  it("a chat put aside comes to the front before it is asked about", async () => {
    tauri().fixture("pty_shell_alone", false);
    await start(2);
    const [one, two] = chats().map((t) => t.id);
    go("wall");
    for (const from of [two, null]) {
      act(() => (from ? showTile("w1", from) : goToCenterMode("w1", "wall")));
      await frames();
      act(() => requestCloseTile(one));
      const dialog = await screen.findByRole("dialog");
      expect(front()).toEqual([one]);
      expect(dialog.closest(".tile--parked, .terminals-on-wall--parked, .hidden")).toBeNull();
      // The question keeps the keyboard.
      await frames();
      expect(dialog.contains(document.activeElement) || document.activeElement!.outerHTML.slice(0, 200)).toBe(true);
      fireEvent.click(within(dialog).getByRole("button", { name: /cancel|keep/i }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    // One that asks nothing goes without coming forward.
    tauri().fixture("pty_shell_alone", true);
    act(() => showTile("w1", two));
    act(() => requestCloseTile(one));
    await waitFor(() => expect(tauri().callsOf("pty_kill")).toHaveLength(1));
    expect([front(), screen.queryByRole("dialog")]).toEqual([[two], null]);
  });

  it("has one row: none in its tile, and everything else in its ⋯, Close chat the last", async () => {
    const { user } = await start(2);
    go("wall");
    const { id } = chats()[1];
    act(() => showTile("w1", id));
    await laidOut();
    expect([tileEl(id).querySelector(".tile-header, .wall-chat-bar"), barOf(id).querySelectorAll("button").length]).toEqual([null, 1]);
    expect(await offersOf(user, id)).toEqual(["Open beside", "Rename", "Close terminal"]);
    expect(document.activeElement).toBe(moreOf(id));
    // Another one beside it: each has a row of its own, and a way back alone.
    await choose(user, id, /^Open beside/, chats()[0].label);
    await frames();
    expect(front().sort()).toEqual(chats().map((t) => t.id).sort());
    for (const t of chats()) expect(barOf(t.id).parentElement).toBe(tileEl(t.id));
    expect(await offersOf(user, id)).toEqual(["Back to the Wall", "Rename", "Close terminal"]);
  });

  it("asked for the Wall from the sidebar with a chat open: the Wall", async () => {
    const { user } = await start(2);
    go("wall");
    act(() => showTile("w1", chats()[1].id));
    await user.click(within(screen.getByRole("navigation", { name: "Navigation" })).getByRole("button", { name: "Wall" }));
    expect([mode(), front()]).toEqual(["wall", []]);
    // Asked for from elsewhere, the chat left open is still there.
    act(() => showTile("w1", chats()[1].id));
    go("code");
    go("wall");
    expect(front()).toEqual([chats()[1].id]);
  });

  it("⌘K on the Wall: only the way back, while a chat is open", async () => {
    await start(2);
    const palette = renderUi(<CommandPalette activeWorkspaceId="w1" claudeAvailable onOpenInstalledSelfCheck={() => {}} />);
    const has = () => {
      act(() => useUi.getState().openPalette("commands"));
      const said = ["Expand last tile", "Restore tile (collapse expanded)", "Back to the Wall"].filter((l) => within(screen.getByRole("dialog", { name: "Search" })).queryByText(l));
      return said;
    };
    expect(has()).toEqual(["Expand last tile"]);
    act(() => useUi.getState().closePalette());
    // From here its chat would open on the Wall: the words say another thing.
    go("board");
    expect(has()).toEqual([]);
    act(() => useUi.getState().closePalette());
    go("wall");
    expect(has()).toEqual([]);
    act(() => useUi.getState().closePalette());
    act(() => showTile("w1", chats()[1].id));
    expect(has()).toEqual(["Back to the Wall"]);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Search" })).getByText("Back to the Wall"));
    await waitFor(() => expect([mode(), front()]).toEqual(["wall", []]));
    palette.unmount();
  });

  it("a file left open beside a chat, over it in a small window, doesn't cover the next one", async () => {
    page.w = 1000;
    await start(2);
    const [one, two] = chats().map((t) => t.id);
    go("wall");
    act(() => showTile("w1", one));
    await laidOut();
    act(() => useUi.getState().openReadingPanel("w1", "/tmp/w1/a.md"));
    expect(document.querySelector<HTMLElement>(".ux-reading-split")!.dataset.reading).toBe("whole");
    const file = () => useUi.getState().readingPanel.w1 ?? null;
    // Somebody goes to its own chat: it is shown.
    go("wall");
    act(() => showTile("w1", one));
    expect(file()).toBeNull();
    act(() => useUi.getState().openReadingPanel("w1", "/tmp/w1/a.md"));
    act(() => showTile("w1", two));
    expect(file()).toBeNull();
  });

  it("the early version turned off with one open: the grid as it was", async () => {
    await start(3);
    const grid = () => chats().map((t) => sizeOf(tileEl(t.id).querySelector(".tile-body")!));
    const before = grid();
    go("wall");
    act(() => showTile("w1", chats()[1].id));
    await laidOut();
    setWall(false);
    await laidOut();
    expect(mode()).toBe("terminals");
    expect(terminals().className).toBe("center-mode-host");
    expect(grid()).toEqual(before);
    expect(document.querySelectorAll(".tile--front, .tile--parked")).toHaveLength(0);
    expect([tauri().callsOf("pty_spawn").length, tauri().callsOf("pty_kill").length]).toEqual([3, 0]);
    // And on again: nothing was left open.
    setWall(true);
    go("wall");
    expect(front()).toEqual([]);
  });

  it("alone has the GPU", async () => {
    await start(6);
    go("wall");
    act(() => showTile("w1", chats()[0].id));
    await wait(400);
    expect(webgl.now).toBe(1);
    webgl.most = 0;
    act(() => showTile("w1", chats()[1].id));
    await wait(400);
    expect([webgl.now, webgl.most]).toEqual([1, 1]);
  });

  it("another project's terminals hear nothing of it", async () => {
    const { rerender } = await start(4, ["w1", "w2"]);
    const to = async (ws: string) => {
      act(() => useWorkspaces.setState({ activeId: ws }));
      rerender(shell(ws, ["w1", "w2"]));
      await laidOut();
    };
    go("wall");
    act(() => showTile("w1", chats()[0].id));
    await laidOut();
    expect(told()).toHaveLength(1);
    for (const ws of ["w2", "w1", "w2", "w1"]) await to(ws);
    expect(told()).toHaveLength(1);
    expect(front()).toEqual([chats()[0].id]);
  });
});

describe("the keyboard", () => {
  it("goes into the chat, then back to its tile, and never nowhere", async () => {
    const { user } = await start(3);
    go("wall");
    await user.click(press("chat 2"));
    await frames();
    const second = chats()[1];
    expect(document.activeElement).toBe(inputOf(second.id));
    // Esc is the program's there.
    await user.keyboard("{Escape}");
    expect(front()).toEqual([second.id]);
    expect(tauri().callsOf("pty_write").map((c) => String(c.args.data))).toContain("27");
    // Out of it, Esc gives the Wall back.
    act(() => moreOf(second.id).focus());
    await user.keyboard("{Escape}");
    expect(front()).toEqual([]);
    await frames();
    expect(document.activeElement).toBe(press("chat 2"));
    // Its tile gone too: the first one.
    act(() => showTile("w1", second.id));
    act(() => useTiles.getState().removeTile(second.id));
    await frames();
    expect(document.activeElement).toBe(press("chat 1"));
    // And one that goes away under the keyboard.
    act(() => useTiles.getState().removeTile(chats()[0].id));
    await frames();
    expect(document.activeElement).toBe(press("chat 3"));
  });

  it("Esc closes the chat, and only the next one goes up to Projects, where no key reaches a chat", async () => {
    await start(2);
    go("wall");
    const [first] = chats();
    act(() => showTile("w1", first.id));
    expect([chatsInFront("w1"), closeTabNow("w1")]).toEqual([true, "backToWall"]);
    act(openProjects);
    expect([chatsInFront("w1"), closeTabNow("w1")]).toEqual([false, "nothing"]);
    expect([onScreenNow(), chats().every((t) => t.ptyId)]).toEqual([null, true]);
    act(() => openProjectWall("w1"));
    act(() => showTile("w1", first.id));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect([front(), projectsShown()]).toEqual([[], false]);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(projectsShown()).toBe(true);
  });

  it("⌘⇧] and ⌘⇧[ go through the chats as the Wall has them", async () => {
    await start(3);
    go("wall");
    const [a, b, c] = chats().map((t) => t.id);
    act(() => showTile("w1", a));
    for (const [dir, next] of [[1, b], [1, c], [1, a], [-1, c]] as const) {
      act(() => void focusAdjacentTile("w1", dir));
      expect(front()).toEqual([next]);
    }
    await frames();
    expect(document.activeElement).toBe(inputOf(c));
  });

  it("with a tile moved, the list beside a chat and ⌘⇧] have it where it was put", async () => {
    const { user } = await start(3);
    go("wall");
    await waitFor(() => press("chat 3"));
    act(() => press("chat 3").focus());
    await user.keyboard("{Alt>}{Home}{/Alt}");
    const [a, , c] = chats().map((t) => t.id);
    act(() => showTile("w1", c));
    const list = within(wall().querySelector<HTMLElement>(".wall-side")!);
    expect(list.getAllByRole("listitem").map((x) => /chat \d/.exec(x.textContent!)?.[0])).toEqual(["chat 3", "chat 1", "chat 2"]);
    act(() => void focusAdjacentTile("w1", 1));
    expect(front()).toEqual([a]);
  });

  it("⌘⇧] into a team goes to the one that waits, not to its lead", async () => {
    await start(3);
    const [a, lead, worker] = chats().map((t) => t.id);
    const slot = (i: number, part: string, state = "on") => ({ slot: `s${i}`, provider: "Claude", part, role: null, byLead: false, copyId: null, place: "project", state, why: state === "held" ? "noAnswer" : null, pty: chats()[i].ptyId, chat: `c${i}` });
    act(() => useConnectView.getState().publish("w1", { paused: false, run: { id: "r", state: "on", goal: "Faster checkout", startedAt: 1, after: [], look: [], ready: false, slots: [slot(1, "lead"), slot(2, "worker", "held")] } as never }));
    go("wall");
    act(() => showTile("w1", a));
    act(() => void focusAdjacentTile("w1", 1));
    expect([front(), lead === worker]).toEqual([[worker], false]);
  });

  it("the arrows, Home and End go from tile to tile", async () => {
    const { user } = await start(3);
    go("wall");
    act(() => press("chat 1").focus());
    for (const [key, name] of [["ArrowRight", "chat 2"], ["End", "chat 3"], ["ArrowRight", "chat 3"], ["ArrowLeft", "chat 2"], ["Home", "chat 1"]]) {
      await user.keyboard(`{${key}}`);
      expect(document.activeElement).toBe(press(name));
    }
    await user.keyboard("{Enter}");
    expect(front()).toEqual([chats()[0].id]);
  });

  it("coming back to the project finds the chat, or the Wall", async () => {
    await start(2);
    go("wall");
    act(() => focusActivePane("w1"));
    await frames();
    expect(wall().contains(document.activeElement)).toBe(true);
    act(() => showTile("w1", chats()[1].id));
    act(() => (document.activeElement as HTMLElement).blur());
    act(() => focusActivePane("w1"));
    await frames();
    expect(document.activeElement).toBe(inputOf(chats()[1].id));
  });
});

describe("where a press goes", () => {
  it("a card opens its whole page, and closing it goes back where it was opened", async () => {
    act(() => board("w1", [card("a")]));
    const { user } = await start(1);
    go("wall");
    await user.click(press("Card a"));
    expect([mode(), useUi.getState().selectedCardId.w1]).toEqual(["board", "a"]);
    await user.click(await screen.findByRole("button", { name: "close the card" }));
    expect([mode(), useUi.getState().selectedCardId.w1]).toEqual(["wall", null]);
    await frames();
    expect(document.activeElement).toBe(press("Card a"));
    // From the Board, the Board.
    go("board");
    act(() => useUi.getState().selectCard("w1", "a"));
    act(() => useUi.getState().selectCard("w1", null, false));
    expect(mode()).toBe("board");
    // Asked for the Board from its page: the Board.
    go("wall");
    act(() => useUi.getState().selectCard("w1", "a"));
    go("board");
    expect([mode(), useUi.getState().selectedCardId.w1]).toEqual(["board", null]);
    // And with the early version off meanwhile.
    go("wall");
    act(() => useUi.getState().selectCard("w1", "a"));
    setWall(false);
    act(() => useUi.getState().selectCard("w1", null, false));
    expect(mode()).toBe("board");
  });

  it("from every other page a chat opens on the Wall, and in Terminals from Terminals", async () => {
    await start(2);
    for (const page of ["inbox", "board", "activity"] as const) {
      go(page);
      act(() => showTile("w1", chats()[1].id));
      expect([page, mode(), front()]).toEqual([page, "wall", [chats()[1].id]]);
    }
    go("terminals");
    act(() => showTile("w1", chats()[1].id));
    expect([mode(), useTiles.getState().byWorkspace.w1!.expandedTileId]).toEqual(["terminals", chats()[1].id]);
  });

  it("with the Wall off it opens in Terminals, as before", async () => {
    await start(2);
    act(() => useSettings.setState((s) => ({ settings: { ...s.settings, behavior: { ...s.settings.behavior, wall: false } } })));
    go("inbox");
    act(() => showTile("w1", chats()[1].id));
    expect([mode(), useTiles.getState().byWorkspace.w1!.expandedTileId]).toEqual(["terminals", chats()[1].id]);
    expect(front()).toEqual([]);
  });

  it("a team opens on the chat its tile speaks for", async () => {
    const { user } = await start(3);
    const slot = (i: number, part: string) => ({ slot: `s${i}`, provider: "Claude", part, role: null, byLead: false, copyId: null, place: "project", state: "on", why: null, pty: chats()[i].ptyId, chat: `c${i}` });
    act(() => useConnectView.getState().publish("w1", { paused: false, run: { id: "r", state: "on", goal: "Faster checkout", startedAt: 1, after: [], look: [], ready: false, slots: [slot(1, "worker"), slot(2, "lead")] } as never }));
    go("wall");
    await user.click(press("Faster checkout"));
    expect(front()).toEqual([chats()[1].id]);
  });

  it("a team's chats keep their order in the ⋯, and the one with no terminal leads to the team", async () => {
    const { user } = await start(3);
    const slot = (i: number, part: string, tile: number | null) => ({ slot: `s${i}`, provider: "Claude", part, role: null, byLead: false, copyId: null, place: "project", state: tile === null ? "gone" : "on", why: null, pty: tile === null ? null : chats()[tile].ptyId, chat: `c${i}` });
    act(() => useConnectView.getState().publish("w1", { paused: false, run: { id: "r", state: "on", goal: "Faster checkout", startedAt: 1, after: [], look: [], ready: false, slots: [slot(1, "lead", 0), slot(2, "worker", 1), slot(3, "reviewer", null)] } as never }));
    go("wall");
    const [first, second] = chats();
    act(() => showTile("w1", second.id));
    const mates = () => screen.getAllByRole("menuitemradio").map((t) => [t.textContent, t.getAttribute("aria-checked")]);
    await choose(user, second.id, /^Chats of the team/);
    // The keyboard is on the one that is open, and Back is one up.
    expect(mates()).toEqual([["Planner", "false"], ["Worker", "true"], ["Reviewer", "false"]]);
    expect(document.activeElement!.textContent).toBe("Worker");
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(document.activeElement!.textContent).toBe("Back");
    await user.keyboard("{ArrowDown}{Enter}");
    await frames();
    expect([front(), document.activeElement]).toEqual([[first.id], inputOf(first.id)]);
    await choose(user, first.id, /^Chats of the team/);
    expect(mates().map(([, on]) => on)).toEqual(["true", "false", "false"]);
    await user.keyboard("{Escape}");
    // Beside a chat of no team: only the one of the team has them.
    act(() => openChatBeside("w1", chats()[2].id));
    await frames();
    expect(front()).toHaveLength(2);
    const has = async (id: string) => (await offersOf(user, id)).some((o) => o.startsWith("Chats of the team"));
    expect([await has(first.id), await has(chats()[2].id)]).toEqual([true, false]);
  });

  it("a waiting chat of another project opens like any other: on the Wall, from the Wall", async () => {
    await start(2, ["w1", "w2"]);
    const other = chats("w2")[1].id;
    const waiting = { workspaceId: "w2", target: { kind: "tile" as const, tileId: other } } as never;
    for (const open of [() => showTile("w2", other), () => openWaitingSession(waiting)]) {
      for (const [mine, its, then] of [["wall", "terminals", "wall"], ["inbox", "wall", "wall"], ["inbox", "terminals", "wall"], ["terminals", "terminals", "terminals"]] as const) {
        act(() => { useWorkspaces.setState({ activeId: "w1" }); useUi.setState({ centerMode: { w1: mine, w2: its } }); useWallOpen.setState({ byWorkspace: {} }); });
        act(open);
        expect([mine, its, useWorkspaces.getState().activeId, mode("w2"), wallOpenOf("w2")]).toEqual([mine, its, "w2", then, then === "wall" ? [other] : []]);
      }
    }
  });

  it("the chat open on the Wall is the one being looked at", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    await start(2);
    go("wall");
    expect(onScreenNow()!.mode).toBe("wall");
    act(() => showTile("w1", chats()[1].id));
    expect(onScreenNow()).toMatchObject({ mode: "terminals", tileIds: [chats()[1].id] });
  });
});

describe("chats side by side", () => {
  const side = () => within(wall().querySelector<HTMLElement>(".wall-side")!);
  const row = (name: string) => side().getAllByRole("button").find((b) => b.matches(".wall-row") && b.textContent!.includes(name))!;
  const beside = (name: string) => side().getByRole("button", { name: `Open ${name} beside` });
  const now = () => [...front()].sort((a, b) => Number(tileEl(a!).style.order) - Number(tileEl(b!).style.order));
  const ids = (...n: number[]) => n.map((i) => chats()[i - 1].id);
  const at = () => tileOf(document.activeElement)?.dataset.tileId;
  /** The Wall with chat 1 open. */
  async function one(n = 6) {
    const view = await start(n);
    go("wall");
    await laidOut();
    act(() => showTile("w1", chats()[0].id));
    await laidOut();
    await wait(200);
    return view;
  }
  async function pass(run: () => unknown) {
    const before = told().length;
    await act(async () => { await run(); });
    await laidOut();
    await wait(200);
    const heard = told().slice(before);
    expect(new Set(heard.map((t) => t.id)).size, "one size each at most").toBe(heard.length);
    return heard;
  }

  it("one, two, four and one again: the same programs, one size each at most, each on the GPU", async () => {
    const { user } = await one(12);
    const [ptys, els] = [chats().map((t) => t.ptyId), chats().map((t) => tileEl(t.id))];
    expect((await pass(() => fireEvent.click(beside("chat 2")))).map((t) => t.size)).toEqual(["59x50", "59x50"]);
    expect(now()).toEqual(ids(1, 2));
    // The third shares the second's half: the first hears nothing.
    expect((await pass(() => fireEvent.click(beside("chat 3")))).map((t) => t.id).sort()).toEqual([chats()[1].ptyId, chats()[2].ptyId].sort());
    await pass(() => fireEvent.click(beside("chat 4")));
    expect(now()).toEqual(ids(1, 2, 3, 4));
    await waitFor(() => expect(webgl.now).toBe(4));
    expect(side().getAllByRole("button", { current: true })).toHaveLength(4);
    // Each gives itself back; the others stay.
    for (const n of [2, 4, 3]) await pass(() => choose(user, ids(n)[0], "Back to the Wall"));
    expect(now()).toEqual(ids(1));
    expect([chats().map((t) => t.ptyId), chats().map((t) => tileEl(t.id))]).toEqual([ptys, els]);
    expect([tauri().callsOf("pty_kill").length, tauri().callsOf("pty_spawn").length]).toEqual([0, 12]);
  });

  it("⌘-click adds one, a plain press takes the place of the one with the keyboard", async () => {
    await one();
    fireEvent.click(row("chat 2"), { metaKey: true });
    await frames();
    expect([now(), at()]).toEqual([ids(1, 2), ids(2)[0]]);
    act(() => inputOf(ids(1)[0]).focus());
    fireEvent.click(row("chat 5"));
    await frames();
    expect([now(), at()]).toEqual([ids(5, 2), ids(5)[0]]);
    // One already in front only gets the keyboard, however it is pressed.
    fireEvent.click(row("chat 2"), { metaKey: true });
    await frames();
    expect([now(), at()]).toEqual([ids(5, 2), ids(2)[0]]);
  });

  it("a file opened from one lies over the other, whatever the room: neither gets narrower", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1400);
    tauri().fixture("fs_read_text_file", "text");
    await one();
    act(() => useUi.getState().openReadingPanel("w1", "/tmp/w1/a.md"));
    const split = () => document.querySelector<HTMLElement>(".terminals-on-wall .ux-reading-split")!.dataset.reading;
    expect(split()).toBe("beside");
    fireEvent.click(beside("chat 2"));
    await laidOut();
    // The first one's new size is told a moment after (`WALL_RESIZE_MS`).
    await wait(200);
    const before = told().length;
    // From the second, now the current one: over the first.
    act(() => useUi.getState().openReadingPanel("w1", "/tmp/w1/a.md"));
    await laidOut();
    expect([now(), split()]).toEqual([ids(1, 2), "half"]);
    expect(ids(1, 2).map((id) => tileEl(id).classList.contains("tile--under"))).toEqual([true, false]);
    await wait(200);
    expect(told()).toHaveLength(before);
  });

  it("a card has its page: never beside", async () => {
    act(() => board("w1", [card("a")]));
    await one(2);
    expect(side().queryByRole("button", { name: "Open Card a beside" })).toBeNull();
    fireEvent.click(row("Card a"), { metaKey: true });
    expect([mode(), useUi.getState().selectedCardId.w1]).toEqual(["board", "a"]);
  });

  it("four at most, and it says so", async () => {
    await one();
    for (const n of [2, 3, 4]) fireEvent.click(beside(`chat ${n}`));
    const off = beside("chat 5");
    expect([off.getAttribute("aria-disabled"), off.title]).toEqual(["true", FOUR]);
    fireEvent.click(off);
    fireEvent.click(row("chat 5"), { metaKey: true });
    expect(now()).toEqual(ids(1, 2, 3, 4));
    expect(useToasts.getState().toasts.map((t) => t.title)).toContain(FOUR);
  });

  it("the one that is pressed is the current one, wherever it is pressed", async () => {
    await one();
    fireEvent.click(beside("chat 2"));
    fireEvent.click(beside("chat 3"));
    await frames();
    const [first, second, third] = ids(1, 2, 3);
    const marked = () => [...document.querySelectorAll<HTMLElement>(".tile--front[aria-current]")].map((t) => t.dataset.tileId);
    expect([marked(), at()]).toEqual([[third], third]);
    // Its header takes no focus of its own: the keyboard goes in with the press.
    fireEvent.pointerDown(barOf(second).querySelector(".wall-chat-name")!);
    expect([marked(), wallChatOf("w1")]).toEqual([[second], second]);
    await frames();
    expect(at()).toBe(second);
    // A button there: current too, and it does its own thing with the keyboard.
    fireEvent.pointerDown(moreOf(first));
    await frames();
    expect([marked(), at()]).toEqual([[first], second]);
    act(() => void backToWall("w1", wallChatOf("w1")!));
    expect(now()).toEqual(ids(2, 3));
  });

  it("⌘-click on a team brings who waits, not its lead", async () => {
    await start(4);
    const slot = (i: number, part: string, state = "on") => ({ slot: `s${i}`, provider: "Claude", part, role: null, byLead: false, copyId: null, place: "project", state, why: state === "held" ? "noAnswer" : null, pty: chats()[i].ptyId, chat: `c${i}` });
    act(() => useConnectView.getState().publish("w1", { paused: false, run: { id: "r", state: "on", goal: "Faster checkout", startedAt: 1, after: [], look: [], ready: false, slots: [slot(1, "lead"), slot(2, "worker"), slot(3, "reviewer", "held")] } as never }));
    go("wall");
    await laidOut();
    act(() => showTile("w1", ids(1)[0]));
    fireEvent.click(row("Faster checkout"), { metaKey: true });
    expect(now()).toEqual(ids(1, 4));
  });

  it("⌘⇧D goes to one in front that asks; only the current one is already here", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    await one();
    fireEvent.click(beside("chat 2"));
    act(() => {
      useTiles.setState(({ byWorkspace: { w1 } }) => ({ byWorkspace: { w1: { ...w1!, tiles: w1!.tiles.map((t, i) => (i === 0 ? { ...t, kind: "claude", question: "decision", lastOutputAt: 1 } : t)) } } }) as never);
    });
    act(() => goToNextWaiting());
    await frames();
    expect([now(), wallChatOf("w1"), at()]).toEqual([ids(1, 2), ids(1)[0], ids(1)[0]]);
    act(() => goToNextWaiting());
    expect(useToasts.getState().toasts.map((t) => t.title)).toContain("Nothing else is waiting for you");
  });

  it("Esc gives back one, as ⌘W does; the breadcrumb's Wall all of them", async () => {
    const { user } = await one();
    fireEvent.click(beside("chat 2"));
    fireEvent.click(beside("chat 3"));
    await frames();
    act(() => row("chat 5").focus());
    await user.keyboard("{Escape}");
    expect(now()).toEqual(ids(1, 2));
  });

  it("⌘⇧] and ⌘⇧[ go round those in front, and change none", async () => {
    await one();
    for (const n of [4, 2]) fireEvent.click(beside(`chat ${n}`));
    for (const [dir, next] of [[1, 1], [1, 4], [1, 2], [-1, 4], [-1, 1], [-1, 2]] as const) {
      act(() => void focusAdjacentTile("w1", dir));
      expect([dir, now(), wallChatOf("w1")]).toEqual([dir, ids(1, 4, 2), ids(next)[0]]);
    }
  });

  it("in a low window two, not four: the last two used", async () => {
    await one();
    for (const n of [2, 3, 4]) fireEvent.click(beside(`chat ${n}`));
    act(() => inputOf(ids(1)[0]).focus());
    page.h = 600;
    await laidOut();
    await laidOut();
    expect(now()).toEqual(ids(1, 4));
    const off = beside("chat 5");
    expect([off.getAttribute("aria-disabled"), off.title]).toEqual(["true", TWO]);
    page.h = 900;
    await laidOut();
    await laidOut();
    expect(now()).toEqual(ids(1, 2, 3, 4));
  });

  it("larger text, or another screen: only those in front say how wide a character is", async () => {
    page.measured = true;
    await one();
    fireEvent.click(beside("chat 2"));
    await laidOut();
    expect(now()).toHaveLength(2);
    // The parked ones, chat 6 last, keep the size they had.
    act(() => useSettings.setState(({ settings }) => ({ settings: { ...settings, terminals: { ...settings.terminals, textSize: 18 } } }) as never));
    await laidOut();
    expect(now()).toEqual(ids(2));
  });

  it("on a screen of another density a character is measured again", async () => {
    const heard: (() => void)[] = [];
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: (_: string, run: () => void) => { if (query.includes("resolution")) heard.push(run); }, removeEventListener() {} }));
    page.measured = true;
    page.w = 1380;
    await one();
    expect(beside("chat 2").title).toBe(NO_ROOM);
    page.dpr = 1;
    act(() => heard.splice(0).forEach((run) => run()));
    fireEvent.click(beside("chat 2"));
    expect(now()).toEqual(ids(1, 2));
  });

  it("in a narrow window it is off, and none goes under 58 columns", async () => {
    await one();
    fireEvent.click(beside("chat 2"));
    await laidOut();
    await wait(200);
    const before = told().length;
    page.w = 1200;
    await laidOut();
    await laidOut();
    await wait(200);
    // The one with the keyboard stays, alone; the other waits for the room.
    expect(now()).toEqual(ids(2));
    for (const { size } of told().slice(before)) expect(parseInt(size)).toBeGreaterThanOrEqual(58);
    const off = beside("chat 3");
    expect([off.getAttribute("aria-disabled"), off.title]).toEqual(["true", NO_ROOM]);
    // Alone in a smaller one: the list gets narrower, then goes.
    for (const [w, side] of [[980, "narrow"], [900, "none"]] as const) {
      page.w = w;
      await laidOut();
      await laidOut();
      await wait(200);
      expect([w, wall().querySelector<HTMLElement>(".wall-page")!.dataset.side]).toEqual([w, side]);
      expect(parseInt(told().slice(-1)[0].size)).toBeGreaterThanOrEqual(58);
    }
    page.w = 1440;
    await laidOut();
    await laidOut();
    expect(now()).toEqual(ids(1, 2));
  });

  it("one closed for good leaves the keyboard where it was", async () => {
    // The shell takes the keyboard out of what isn't drawn (`settleFocus`).
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as never);
    await one();
    fireEvent.click(beside("chat 2"));
    fireEvent.click(beside("chat 3"));
    await frames();
    act(() => inputOf(ids(2)[0]).focus());
    const [, second, third] = ids(1, 2, 3);
    act(() => useTiles.getState().removeTile(third));
    await frames();
    expect([now(), at()]).toEqual([ids(1, 2), second]);
    // The one with the keyboard: it goes to the one used before.
    act(() => toggleExpandTile("w1", second));
    await frames();
    expect([now(), at()]).toEqual([ids(1), ids(1)[0]]);
  });

  const header = (n: number) => barOf(ids(n)[0]);
  const enters = () => tauri().callsOf("pty_write").filter((c) => String(c.args.data) === "13").length;

  it.each([["Close terminal", true], ["Back to the Wall", false]])("closed with Enter on %s, a second Enter sends nothing of the one that stays", async (name, gone) => {
    tauri().fixture("pty_shell_alone", () => true);
    tauri().fixture("pty_kill", () => null);
    const { user } = await one();
    fireEvent.click(beside("chat 2"));
    await frames();
    act(() => moreOf(ids(2)[0]).focus());
    await user.keyboard("{Enter}");
    act(() => screen.getByRole("menuitem", { name }).focus());
    const [first] = ids(1);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(now()).toEqual([first]));
    await frames();
    expect(chats().filter((t) => !t.pendingClose).length).toBe(gone ? 5 : 6);
    expect(document.activeElement).toBe(header(1));
    await user.keyboard("{Enter}");
    await frames();
    expect([now(), document.activeElement, enters()]).toEqual([[first], header(1), 0]);
    // A press on the header is asking for the keyboard, as ever.
    fireEvent.pointerDown(header(1)!, { button: 0 });
    await frames();
    expect(document.activeElement).toBe(inputOf(first));
  });

  it("a card's page closed with Enter over a chat: on its header; with the mouse, back in it", async () => {
    act(() => board("w1", [card("a")]));
    const { user } = await one(2);
    for (const byKey of [true, false]) {
      act(() => inputOf(ids(1)[0]).focus());
      act(() => useUi.getState().selectCard("w1", "a", true));
      const close = await screen.findByRole("button", { name: "close the card" });
      if (byKey) {
        act(() => close.focus());
        await user.keyboard("{Enter}");
      } else await user.click(close);
      await frames();
      expect(now()).toEqual(ids(1));
      expect(document.activeElement).toBe(byKey ? header(1) : inputOf(ids(1)[0]));
    }
  });

  it("a project archived with Enter: the next one's chat has the keyboard on its header", async () => {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as never);
    const { user, rerender } = await start(1, ["w1", "w2"]);
    const show = (activeId: string, left = PROJECTS) => {
      act(() => useWorkspaces.setState({ workspaces: left, activeId }));
      rerender(<NewWorkspaceShell env={null} warmed={new Set(["w1", "w2"])} workspaces={left} activeId={activeId} />);
    };
    const its = chats("w2")[0].id;
    act(() => useTiles.setState(({ byWorkspace: all }) => ({ byWorkspace: { ...all, w2: { ...all.w2!, tiles: all.w2!.tiles.map((t) => ({ ...t, kind: "claude" })) } } }) as never));
    show("w2");
    act(() => inputOf(its).focus());
    // Hidden as App.css hides it.
    const host = () => tileEl(its).closest<HTMLElement>(".tile-grid-host")!;
    host().style.visibility = "hidden";
    show("w1");
    expect(document.activeElement).not.toBe(inputOf(its));
    await user.keyboard("{Enter}");
    host().style.visibility = "";
    show("w2", [PROJECTS[1]]);
    expect(document.activeElement).toBe(barOf(its));
  });

  it("all of them are looked at, the others aren't", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    await one();
    fireEvent.click(beside("chat 2"));
    expect(onScreenNow()!.tileIds).toEqual(ids(1, 2));
  });

  it("the Wall and back to Terminals leave nothing behind", async () => {
    const { user } = await one();
    fireEvent.click(beside("chat 2"));
    await user.click(within(wall().querySelector<HTMLElement>(".shell-stage-header")!).getByRole("button", { name: "Wall" }));
    expect(front()).toEqual([]);
    go("terminals");
    await laidOut();
    expect(chats().every((t) => !tileEl(t.id).matches(".tile--front, .tile--parked"))).toBe(true);
  });
});
