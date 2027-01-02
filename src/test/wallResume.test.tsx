// Card 2.5: after a restart the chats that were open are paused on the Wall,
// with Resume on each and one Resume all, one at a time and only on a press.
import { beforeEach, describe, expect, it } from "vitest";
import { ReopenAllOffer } from "../components/ReopenAllOffer";
import { useWallLink } from "../store/wallLink";
import { CONNECT_WAS_ON } from "../components/wallPage/WallBarActions";
import { WallPage } from "../components/wallPage/WallPage";
import { ACCOUNT_REMOVED } from "../lib/claudeAccountNames";
import { FILE_GONE, OPEN_ELSEWHERE, RESUME_IN_PROJECT, ROW_FOLDER_GONE } from "../lib/terminalConversations";
import { useDoctor } from "../store/doctorStore";
import { useCopies } from "../store/copiesStore";
import { useKanban } from "../store/kanbanStore";
import { readPaused, resetPausedForTests, usePaused, type PausedSession } from "../store/pausedStore";
import { resetReopenAllForTests, rowsInLine, takeTurn, useReopenAll } from "../store/reopenAll";
import { dismissReopen, resetReopenForTests, useReopen } from "../store/reopenStore";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { ProjectsPage } from "../components/projectsPage/ProjectsPage";
import { PICKED_COPY_GONE, resetWallResumeForTests, useNotResumed } from "../store/wallResume";
import { useWallMap } from "../store/wallMap";
import { setWallOpen, wallOpenOf } from "../store/wallOpen";
import { loadWallPlaces, placeWallTile, resetWallPlacesForTest } from "../store/wallPlaces";
import { useWorkspaces } from "../store/workspaceStore";
import { boardWorkspace } from "./boardFixtures";
import { act, fireEvent, renderUi, screen, tauri, waitFor, within } from "./render";

const env = { path: "/usr/bin", shell: "/bin/zsh", claudePath: "/c/claude", codexPath: "/c/codex", codexHealthy: true };
const row = (id: string, title: string, over: Partial<PausedSession> = {}): PausedSession =>
  ({ id, kind: "claude", cwd: "/x", cliSessionId: `c-${id}`, startedAt: Number(id) || 1, endedAt: 9, title, titleSource: "cli", openAtQuit: 9, live: false, ...over }) as PausedSession;
const names = () => (useTiles.getState().byWorkspace.a?.tiles ?? []).map((t) => t.label);
const up = (label: string) =>
  act(() => useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, a: { ...s.byWorkspace.a!, tiles: s.byWorkspace.a!.tiles.map((t) => (t.label === label ? { ...t, ptyId: `p-${label}`, promptBoxIdle: true } : t)) } } }) as never));
const tile = (name: string) => within(screen.getByRole("article", { name }));
const over = () => waitFor(() => expect(useReopenAll.getState().run).toBeNull());

let saved: PausedSession[] = [];
type Check = { kind: string; ptyId?: string };
async function show(rows: PausedSession[], check: (id: string) => Check | Promise<Check> = () => ({ kind: "ready" }), connect: object | null = null) {
  saved = rows;
  const r = renderUi(<WallPage workspaceId="a" />, {
    fixtures: {
      terminal_paused: (() => ({ a: saved })) as never,
      terminal_paused_close: null,
      terminal_reopen_dismiss: null,
      terminal_resume_check: (({ cliSessionId }: { cliSessionId: string }) => check(cliSessionId)) as never,
      connect_control: connect as never,
    },
  });
  r.tauri.allowUnhandled();
  if (rows.length) await screen.findByRole("article", { name: rows[0].title! });
  return r;
}

beforeEach(async () => {
  resetWallPlacesForTest();
  resetReopenForTests();
  resetReopenAllForTests();
  resetPausedForTests();
  resetWallResumeForTests();
  act(() => {
    useTiles.setState({ byWorkspace: {} });
    useCopies.setState({ byWorkspace: {} });
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
    setWallOpen("a", null);
    useDoctor.setState({ env } as never);
    useWorkspaces.setState({ workspaces: [{ ...boardWorkspace, id: "a", name: "Project a", cwd: "/x" }], activeId: "a" });
    useKanban.setState({ byWorkspace: { a: { cards: [], loaded: true } } } as never);
    useUi.setState({ centerMode: { a: "wall" }, selectedCardId: {} });
  });
  tauri().allowUnhandled();
  await loadWallPlaces();
});

const copy = { id: "cp", name: "Try blue", path: "/x/cp", branch: "b", state: "active", createdAt: 1, target: "main", present: true, changed: { count: 0 }, saved: 0 };

describe("Resume", () => {
  it("opens nothing by itself; one press opens that chat, looked at again first, and goes to it", async () => {
    const r = await show([row("1", "Prices"), row("2", "Menu")]);
    expect(r.tauri.callsOf("terminal_resume_check")).toHaveLength(0);
    const read = r.tauri.callsOf("terminal_paused").length;
    await r.user.click(tile("Prices").getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(names()).toEqual(["Prices"]));
    expect(r.tauri.callsOf("terminal_paused").length).toBe(read + 1);
    expect([useUi.getState().centerMode.a, wallOpenOf("a")]).toEqual(["wall", [useTiles.getState().byWorkspace.a!.tiles[0].id]]);
    up("Prices");
    await over();
    expect(screen.queryByRole("article", { name: "Menu" })).not.toBeNull();
    expect(r.tauri.callsOf("pty_kill")).toHaveLength(0);
  });

  it("the chat that goes on stays in its place, with the mouse there or not", async () => {
    const r = await show([row("1", "Prices"), row("2", "Menu"), row("3", "Site")]);
    const order = () => screen.getAllByRole("article").map((el) => el.getAttribute("aria-label") ?? el.textContent);
    const before = order();
    await r.user.click(tile("Menu").getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(names()).toEqual(["Menu"]));
    act(() => useTiles.getState().setPtyId(useTiles.getState().byWorkspace.a!.tiles[0].id, "p-menu"));
    act(() => setWallOpen("a", null));
    await waitFor(() => expect(order()).toHaveLength(3));
    const words = (all: readonly (string | null)[]) => all.map((x) => /Prices|Menu|Site/.exec(x ?? "")?.[0]);
    expect(words(order())).toEqual(words(before));
    // And when the Wall is drawn anew, with nothing held under the mouse.
    expect(useTiles.getState().byWorkspace.a!.tiles[0].beganAt).toBe(2);
  });

  it("a press on the tile does the same, and a double click opens one", async () => {
    const r = await show([row("1", "Prices"), row("2", "Menu")]);
    await r.user.dblClick(screen.getByRole("button", { name: "Prices" }));
    await waitFor(() => expect(names()).toEqual(["Prices"]));
    up("Prices");
    await over();
    act(() => useUi.setState({ centerMode: { a: "wall" } }));
    await r.user.dblClick(tile("Menu").getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(names()).toEqual(["Prices", "Menu"]));
    up("Menu");
    await over();
    expect(names()).toEqual(["Prices", "Menu"]);
    expect(r.tauri.callsOf("terminal_resume_check")).toHaveLength(2);
  });

  it("the account it goes on with is the one of the last look, not of the list", async () => {
    const r = await show([row("1", "Prices", { notChecked: true })]);
    saved = [row("1", "Prices", { resumeAccount: "work" } as never)];
    await r.user.click(tile("Prices").getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(names()).toEqual(["Prices"]));
    expect(r.tauri.callsOf("terminal_resume_check")[0].args).toMatchObject({ account: "work" });
  });

  it.each([
    ["its account was removed", "accountRemoved", ACCOUNT_REMOVED, null],
    ["its folder is gone", "folderGone", ROW_FOLDER_GONE, null],
    ["its conversation is gone", "conversationGone", FILE_GONE, null],
    ["it is open somewhere else", "elsewhere", OPEN_ELSEWHERE, "Open it anyway"],
  ])("says on the tile that %s", async (_, kind, words, button) => {
    const r = await show([row("1", "Prices")], () => ({ kind }));
    await r.user.click(tile("Prices").getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(screen.getByRole("article", { name: "Prices" }).textContent).toContain(words));
    expect(names()).toEqual([]);
    expect(useUi.getState().centerMode.a).toBe("wall");
    expect(tile("Prices").queryByRole("button", { name: "Resume" })).toBeNull();
    expect(!!tile("Prices").queryByRole("button", { name: "Open it anyway" })).toBe(button !== null);
    // One that can't come back has Close in Resume's place.
    expect(!!tile("Prices").queryByRole("button", { name: "Close" })).toBe(button === null);
  });

  it("a chat no longer listed is never opened blindly", async () => {
    const r = await show([row("1", "Prices")]);
    saved = [];
    await r.user.click(tile("Prices").getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(screen.getByRole("article", { name: "Prices" }).textContent).toContain("couldn't check this conversation"));
    expect(names()).toEqual([]);
  });

  it("a Codex chat with no known conversation is picked from a list opened on the Wall", async () => {
    const r = await show([row("1", "Prices", { kind: "codex", cliSessionId: undefined })]);
    expect(screen.queryByRole("button", { name: "Resume all" })).toBeNull();
    await r.user.click(tile("Prices").getByRole("button", { name: "Resume…" }));
    expect(await screen.findByText("Choose a Codex conversation")).toBeTruthy();
    expect(names()).toEqual([]);
  });

  it.each([
    ["the button", false],
    ["a press on the tile", true],
  ])("the one picked after %s goes on in the line, and one already open clears the tile", async (_, press) => {
    const talk = (id: string, title: string) => ({ kind: "codex", cliSessionId: id, cwd: "/x", title, titleSource: "cli", startedAt: 1, updatedAt: 2, live: false });
    const r = await show([row("1", "Prices", { kind: "codex", cliSessionId: undefined }), row("2", "Menu")]);
    r.tauri.fixture("terminal_conversations", [talk("t-1", "The prices")]);
    await r.user.click(tile("Menu").getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(names()).toEqual(["Menu"]));
    act(() => setWallOpen("a", null));
    await r.user.click(press ? screen.getByRole("button", { name: "Prices" }) : tile("Prices").getByRole("button", { name: "Resume…" }));
    await r.user.dblClick(await screen.findByRole("option", { name: /The prices/ }));
    // Another is still starting: it waits.
    await waitFor(() => expect(tile("Prices").getByRole("button", { name: "In line" })).toBeTruthy());
    expect(names()).toEqual(["Menu"]);
    act(() => void useTiles.setState((s) => ({ byWorkspace: { a: { ...s.byWorkspace.a!, tiles: [...s.byWorkspace.a!.tiles, { ...s.byWorkspace.a!.tiles[0], id: "t9", kind: "codex", label: "The prices", ptyId: "p9", cliSessionId: "t-1", promptBoxIdle: true }] } } }) as never));
    r.tauri.fixture("terminal_resume_check", { kind: "inTile", ptyId: "p9" });
    up("Menu");
    await over();
    expect(names()).toEqual(["Menu", "The prices"]);
    await waitFor(() => expect(screen.queryByRole("article", { name: "Prices" })).toBeNull());
  });

  it("a picked one whose copy is gone goes on in the project folder, by the person's press", async () => {
    const r = await show([row("1", "Prices", { kind: "codex", cliSessionId: undefined })], () => ({ kind: "folderGone" }));
    r.tauri.fixture("terminal_conversations", [{ kind: "codex", cliSessionId: "t-1", cwd: "/x/copy", title: "The prices", titleSource: "cli", startedAt: 1, updatedAt: 2, live: false }]);
    await r.user.click(tile("Prices").getByRole("button", { name: "Resume…" }));
    await r.user.dblClick(await screen.findByRole("option", { name: /The prices/ }));
    await waitFor(() => expect(screen.getByRole("article", { name: "Prices" }).textContent).toContain(PICKED_COPY_GONE));
    expect(names()).toEqual([]);
    r.tauri.fixture("terminal_resume_check", { kind: "ready" });
    await r.user.click(tile("Prices").getByRole("button", { name: RESUME_IN_PROJECT }));
    await waitFor(() => expect(names()).toEqual(["The prices"]));
    expect(useTiles.getState().byWorkspace.a!.tiles[0]).toMatchObject({ cwd: useWorkspaces.getState().workspaces[0].cwd, cliSessionId: "t-1" });
    expect(r.tauri.callsOf("terminal_resume_check").map((c) => c.args.cwd)).toEqual(["/x/copy", useWorkspaces.getState().workspaces[0].cwd]);
  });

  it("a folder that is found again gives its Resume back", async () => {
    const r = await show([row("1", "Prices")], () => ({ kind: "folderGone" }));
    await r.user.click(tile("Prices").getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(tile("Prices").queryByRole("button", { name: "Close" })).toBeTruthy());
    saved = [row("1", "Prices", { notChecked: true })];
    await act(() => readPaused(["a"]));
    expect(tile("Prices").queryByRole("button", { name: "Resume" })).toBeNull();
    saved = [row("1", "Prices")];
    await act(() => readPaused(["a"]));
    expect(tile("Prices").getByRole("button", { name: "Resume" }).title).toBe("Opens this chat again where you left it. Nothing is sent.");
    expect(screen.getByRole("article", { name: "Prices" }).textContent).not.toContain(ROW_FOLDER_GONE);
  });

  it("Close takes it off, opens and stops nothing", async () => {
    const r = await show([row("1", "Prices")]);
    await r.user.click(tile("Prices").getByRole("button", { name: "More for Prices" }));
    await r.user.click(await screen.findByRole("menuitem", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("article", { name: "Prices" })).toBeNull());
    expect(r.tauri.callsOf("terminal_paused_close").map((c) => c.args)).toEqual([{ workspaceId: "a", rows: ["1"] }]);
    expect([names(), r.tauri.callsOf("pty_kill").length]).toEqual([[], 0]);
  });
});

describe("Paused chats that share a copy", () => {
  const inCopy = (id: string, title: string) => row(id, title, { cwd: "/x/cp" });
  const text = (name: string) => screen.getByRole("article", { name }).textContent;
  const open = async (rows: PausedSession[], check?: (id: string) => Check) => {
    act(() => useCopies.setState({ byWorkspace: { a: [copy] } } as never));
    const r = await show([]);
    saved = rows;
    r.tauri.fixture("terminal_resume_check", (({ cliSessionId }: { cliSessionId: string }) => (check ?? (() => ({ kind: "ready" })))(cliSessionId)) as never);
    await act(() => readPaused(["a"]));
    await screen.findByRole("article", { name: "Try blue" });
    return r;
  };

  it("both open, one at a time; stopped after the first, the other keeps its Resume", async () => {
    const r = await open([inCopy("2", "Two"), inCopy("1", "One"), row("3", "Three")]);
    expect(tile("Try blue").getByRole("button", { name: "Resume 2 chats" })).toBeTruthy();
    // A press on the tile is the same.
    await r.user.click(screen.getByRole("button", { name: "Try blue" }));
    await waitFor(() => expect(names()).toEqual(["One"]));
    await r.user.click(screen.getByRole("button", { name: "Stop" }));
    up("One");
    await over();
    expect(names()).toEqual(["One"]);
    expect(text("Try blue")).toContain("1 paused chat");
    // It counts for Resume all, with the one beside.
    expect(screen.getByRole("button", { name: "Resume all" })).toBeTruthy();
    await r.user.click(tile("Try blue").getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(names()).toEqual(["One", "Two"]));
    up("Two");
    await over();
    expect(tile("Try blue").queryByRole("button", { name: "Resume" })).toBeNull();
  });

  it("one that can't open says which and why, beside the one that did", async () => {
    const r = await open([inCopy("1", "One"), inCopy("2", "Two")], (id) => ({ kind: id === "c-2" ? "conversationGone" : "ready" }));
    await r.user.click(tile("Try blue").getByRole("button", { name: "Resume 2 chats" }));
    await waitFor(() => expect(names()).toEqual(["One"]));
    up("One");
    await over();
    expect(text("Try blue")).toContain(`Two: ${FILE_GONE}`);
    await r.user.click(tile("Try blue").getByRole("button", { name: "Close the paused chat" }));
    expect(r.tauri.callsOf("terminal_paused_close").slice(-1)[0].args).toEqual({ workspaceId: "a", rows: ["2"] });
    await waitFor(() => expect(text("Try blue")).not.toContain("Two"));
    expect([names(), r.tauri.callsOf("pty_kill").length]).toEqual([["One"], 0]);
  });

  it("one that can't open and has no name is named by its AI, not only told of", async () => {
    const r = await open([inCopy("1", "One"), { ...inCopy("2", ""), title: undefined }]);
    act(() => useNotResumed.setState({ byRow: { "2": { words: ROW_FOLDER_GONE, can: "gone" } } }));
    expect(text("Try blue")).toContain(`Claude conversation: ${ROW_FOLDER_GONE}`);
    expect(tile("Try blue").getByRole("button", { name: "Resume" })).toBeTruthy();
    expect(r.tauri.callsOf("pty_spawn")).toHaveLength(0);
  });

  it("both can be closed", async () => {
    const r = await open([inCopy("1", "One"), inCopy("2", "Two")]);
    await r.user.click(tile("Try blue").getByRole("button", { name: "More for Try blue" }));
    await r.user.click(await screen.findByRole("menuitem", { name: "Close 2 paused chats" }));
    await waitFor(() => expect(screen.queryByRole("article", { name: "Try blue" })).toBeNull());
    expect(r.tauri.callsOf("terminal_paused_close").map((c) => c.args)).toEqual([{ workspaceId: "a", rows: ["1", "2"] }]);
  });

  it("in a card's copy the chat has its Resume, the Builder doesn't", async () => {
    act(() => useKanban.setState({ byWorkspace: { a: { loaded: true, cards: [{ id: "k", workspaceId: "a", title: "Card k", columnId: "in_progress", createdAt: 1, updatedAt: 1, worktreePath: "/x/k", builder: { vendor: "claude", startedAt: 5, sessionLost: true, lostOnRestart: true, snapshots: [], claudeSessionId: "c-9" } }] } } } as never));
    const r = await show([row("1", "One"), row("9", "Its builder", { cwd: "/x/k" }), row("2", "Aside", { cwd: "/x/k" })]);
    expect(text("Card k")).toContain("1 paused chat");
    await r.user.click(tile("Card k").getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(names()).toEqual(["Aside"]));
    up("Aside");
    await over();
    expect(names()).toEqual(["Aside"]);
    expect(text("Card k")).not.toContain("paused chat");
  });
});

describe("a chat whose AI isn't on this computer", () => {
  const without = (over: object) => act(() => useDoctor.setState({ env: { ...env, ...over } } as never));

  it("says so in the place of its Resume, until its AI is here", async () => {
    without({ codexPath: null });
    const r = await show([row("1", "Prices", { kind: "codex" }), row("2", "Menu", { kind: "codex", cliSessionId: undefined })]);
    for (const name of ["Prices", "Menu"]) {
      expect(screen.getByRole("article", { name }).textContent).toContain("Codex isn’t on this Mac.");
      expect(tile(name).queryByRole("button", { name: /^Resume/ })).toBeNull();
      expect(tile(name).getByRole("button", { name: "Close" })).toBeTruthy();
    }
    expect(r.tauri.callsOf("terminal_resume_check")).toHaveLength(0);
    without({});
    expect(tile("Prices").getByRole("button", { name: "Resume" })).toBeTruthy();
    expect(screen.getByRole("article", { name: "Prices" }).textContent).not.toContain("on this Mac");
  });

  it("Resume all opens the others, and isn't there when none can", async () => {
    without({ codexPath: null });
    const r = await show([row("1", "One"), row("2", "Two", { kind: "codex" }), row("3", "Three")], () => new Promise(() => {}));
    await r.user.click(screen.getByRole("button", { name: "Resume all" }));
    expect([...rowsInLine(useReopenAll.getState().run)].sort()).toEqual(["1", "3"]);
    r.unmount();
    act(() => resetReopenAllForTests());
    without({ codexPath: null, claudePath: null });
    renderUi(<WallPage workspaceId="a" />);
    await screen.findByRole("article", { name: "One" });
    expect(screen.queryByRole("button", { name: "Resume all" })).toBeNull();
  });
});

describe("Resume all", () => {
  it("gone while a team's Map is shown, it leaves the keyboard on what is shown", async () => {
    const r = await show([row("1", "One"), row("2", "Two")], () => ({ kind: "folderGone" }));
    act(() => useWallMap.setState({ team: { a: "Faster checkout" }, on: { a: true } }));
    act(() => screen.getByRole("button", { name: "Resume all" }).focus());
    await r.user.keyboard("{Enter}");
    await over();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Resume all" })).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Map" }));
    act(() => useWallMap.setState({ team: {}, on: {} }));
  });

  it("one at a time, goes on past one that can't open, and stays on the Wall", async () => {
    const r = await show([row("1", "One"), row("2", "Two"), row("3", "Three"), row("4", "Four")], (id) => ({ kind: id === "c-2" || id === "c-4" ? "folderGone" : "ready" }));
    await r.user.click(screen.getByRole("button", { name: "Resume all" }));
    await waitFor(() => expect(names()).toEqual(["One"]));
    expect(document.querySelector(".wall-bar-note")!.textContent).toBe("Resuming 1 of 4: One");
    expect(tile("Three").getByRole("button", { name: "In line" }).getAttribute("aria-disabled")).toBe("true");
    await new Promise((done) => setTimeout(done, 30));
    expect(names()).toEqual(["One"]);
    expect(takeTurn()).toBeNull();
    up("One");
    await waitFor(() => expect(names()).toEqual(["One", "Three"]));
    expect(screen.getByRole("article", { name: "Two" }).textContent).toContain(ROW_FOLDER_GONE);
    up("Three");
    await over();
    // Two are left, and neither can come back: nothing for it to do.
    expect(screen.queryByRole("button", { name: "Resume all" })).toBeNull();
    expect(useUi.getState().centerMode.a).toBe("wall");
    expect(r.tauri.callsOf("pty_kill")).toHaveLength(0);
  });

  it("Stop lets the one starting finish; the others stay paused and can be resumed", async () => {
    const r = await show([row("1", "One"), row("2", "Two"), row("3", "Three")]);
    // The second click of a double one doesn't stop what the first began.
    await r.user.dblClick(screen.getByRole("button", { name: "Resume all" }));
    await waitFor(() => expect(names()).toEqual(["One"]));
    expect(useReopenAll.getState().run!.stopping).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(screen.getByRole("button", { name: "Stopping…" })).toBeTruthy();
    up("One");
    await over();
    expect(names()).toEqual(["One"]);
    expect(r.tauri.callsOf("pty_kill")).toHaveLength(0);
    expect(tile("Two").getByRole("button", { name: "Resume" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resume all" })).toBeTruthy();
  });

  it("Enter held down doesn't press Stop, and once it is over the keyboard is on a tile", async () => {
    const r = await show([row("1", "One"), row("2", "Two")]);
    act(() => screen.getByRole("button", { name: "Resume all" }).focus());
    await r.user.keyboard("{Enter>4/}");
    await waitFor(() => expect(names()).toEqual(["One"]));
    expect(useReopenAll.getState().run!.stopping).toBe(false);
    up("One");
    await waitFor(() => expect(names()).toEqual(["One", "Two"]));
    up("Two");
    await over();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "One" })));
  });

  it("goes in the Inbox's own line: never two chats starting together, and one asked twice opens once", async () => {
    const r = await show([row("1", "One"), row("2", "Two")]);
    act(() => useReopen.setState({ byWorkspace: { a: [row("1", "One")] }, since: Date.now() - 5 }));
    renderUi(<ReopenAllOffer />);
    await r.user.click(screen.getByRole("button", { name: /^Reopen it: Project a/ }));
    await waitFor(() => expect(names()).toEqual(["One"]));
    await r.user.click(tile("Two").getByRole("button", { name: "Resume" }));
    await new Promise((done) => setTimeout(done, 30));
    expect(names()).toEqual(["One"]);
    up("One");
    await waitFor(() => expect(names()).toEqual(["One", "Two"]));
    // It waited behind another: the person isn't taken there.
    expect(useUi.getState().centerMode.a).toBe("wall");
    up("Two");
    await over();
  });

  it("leaves cards and teams alone", async () => {
    act(() => useKanban.setState({ byWorkspace: { a: { loaded: true, cards: [{ id: "k", workspaceId: "a", title: "Card k", columnId: "in_progress", createdAt: 1, updatedAt: 1, worktreePath: "/x/k", builder: { vendor: "claude", startedAt: 5, sessionLost: true, lostOnRestart: true, snapshots: [], claudeSessionId: "c-9" } }] } } } as never));
    await show([row("1", "One"), row("2", "Two"), row("9", "Its builder", { cwd: "/x/k" })]);
    expect(within(await screen.findByRole("article", { name: "Card k" })).queryByRole("button", { name: /Resume|Close|More/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Resume all" }));
    await waitFor(() => expect(useReopenAll.getState().run!.total).toBe(2));
    await waitFor(() => expect(names()).toEqual(["One"]));
    up("One");
    await waitFor(() => expect(names()).toEqual(["One", "Two"]));
    up("Two");
    await over();
    expect(names()).toEqual(["One", "Two"]);
  });

  it("says that Connect linked them, in full", async () => {
    await show([row("1", "One")], undefined, { enabled: false, paused: false, version: 1, nodes: [], edges: [], items: [], team: { chats: [] } });
    expect(await screen.findByText(CONNECT_WAS_ON)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Turn on Connect" }));
    expect(useWallLink.getState().on.a).toBe(1);
  });

  it("Not now in Terminals takes nothing off the Wall, nor does another restart", async () => {
    const r = await show([row("1", "One"), row("2", "Two")]);
    act(() => useReopen.setState({ byWorkspace: { a: [row("1", "One")] }, since: 1 }));
    act(() => dismissReopen("a"));
    expect(screen.getAllByRole("article")).toHaveLength(2);
    r.unmount();
    resetPausedForTests();
    expect(usePaused.getState().byWorkspace).toEqual({});
    await show(saved);
    expect(screen.getAllByRole("article")).toHaveLength(2);
  });

  it("the keyboard stays on a chat whose tile is drawn again as a running one", async () => {
    await show([row("1", "One"), row("2", "Two")]);
    const button = tile("One").getByRole("button", { name: "Resume" });
    act(() => button.focus());
    fireEvent.click(screen.getByRole("button", { name: "Resume all" }));
    await waitFor(() => expect(names()).toEqual(["One"]));
    up("One");
    await waitFor(() => expect(names()).toEqual(["One", "Two"]));
    expect(screen.getByRole("article", { name: "One" }).contains(document.activeElement)).toBe(true);
    up("Two");
    await over();
  });
});

it("a tile moved by hand has Put back in order in its ⋯, and one never moved has no ⋯", async () => {
  act(() => void useTiles.getState().addShellTile("a", "/x"));
  act(() => useTiles.setState((s) => ({ byWorkspace: { a: { ...s.byWorkspace.a!, tiles: s.byWorkspace.a!.tiles.map((t) => ({ ...t, label: "Terminal", ptyId: "p" })) } } }) as never));
  const r = await show([]);
  await screen.findByRole("article", { name: "Terminal" });
  expect(tile("Terminal").queryByRole("button", { name: /More/ })).toBeNull();
  const { id } = useTiles.getState().byWorkspace.a!.tiles[0];
  act(() => placeWallTile({ id: `tile:a:${id}`, viewKey: `tile:a:${id}`, workspaceId: "a" }, 0));
  await r.user.click(tile("Terminal").getByRole("button", { name: "More for Terminal" }));
  await r.user.click(await screen.findByRole("menuitem", { name: "Put back in order" }));
  expect(tile("Terminal").queryByRole("button", { name: /More/ })).toBeNull();
});

it("the box's New chat is the page's one filled button", async () => {
  await show([row("1", "Prices"), row("2", "Menu")]);
  await screen.findByRole("button", { name: "Resume all" });
  expect([...document.querySelectorAll(".wall-act--main")].map((b) => b.textContent)).toEqual(["New chat"]);
});

it("Projects and Resume all count the same chats", async () => {
  act(() => {
    useCopies.setState({ byWorkspace: { a: [copy] } } as never);
    useKanban.setState({ byWorkspace: { a: { loaded: true, cards: [{ id: "k", workspaceId: "a", title: "Card k", columnId: "in_progress", createdAt: 1, updatedAt: 1, worktreePath: "/x/k", builder: { vendor: "claude", startedAt: 5, sessionLost: true, lostOnRestart: true, snapshots: [], claudeSessionId: "c-9" } }] } } } as never);
    useTiles.getState().addShellTile("a", "/x/cp");
  });
  const r = await show([row("1", "Prices"), row("2", "One", { cwd: "/x/cp" }), row("3", "Two", { cwd: "/x/cp" }), row("4", "Beside", { cwd: "/x/k" }), row("9", "Builder", { cwd: "/x/k" })], () => new Promise(() => {}));
  await r.user.click(await screen.findByRole("button", { name: "Resume all" }));
  expect([...rowsInLine(useReopenAll.getState().run)].sort()).toEqual(["1", "2", "3", "4"]);
  renderUi(<ProjectsPage />);
  // Words are the project's quiet ones: nobody at work there.
  await waitFor(() => expect(document.querySelector("[data-project='a']")?.textContent).toContain("4 paused"));
});
