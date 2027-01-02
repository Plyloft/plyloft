// Card 6.1: under the Wall's tiles, the last chats that were closed and how
// many cards wait on the Board. Nothing starts by itself.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { WallPage } from "../components/wallPage/WallPage";
import { resetWallRestForTest } from "../hooks/useWallRest";
import { useAreas } from "../store/areaStore";
import { useBoard } from "../store/boardStore";
import { useClaudeAccounts } from "../store/claudeAccountsStore";
import { useDoctor } from "../store/doctorStore";
import { useKanban } from "../store/kanbanStore";
import { useProjectsPage } from "../store/projectsPage";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { setWallOpen, wallOpenOf } from "../store/wallOpen";
import { resetReplayForTest, startReplay } from "../store/wallReplay";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { boardCard } from "./boardFixtures";
import { renderUi } from "./render";
import { tauri } from "./tauri";

const HOUR = 3_600_000;
/** The page's clock counts whole minutes. */
const ago = (hours: number) => Date.now() - hours * HOUR - 120_000;
const WS: Workspace = { id: "a", name: "Notes", cwd: "/a", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null };
const card = (id: string, title: string, over: object = {}) => boardCard(id, { title, workspaceId: "a", ...over } as never);
const shipped = (id: string, title: string, hours: number) => card(id, title, { columnId: "complete", shipStatus: "shipped", updatedAt: ago(hours) });
const board = (...cards: object[]) => act(() => useKanban.setState({ byWorkspace: { a: { cards, loaded: true } } as never }));
const past = (id: string, title: string, hours: number, over: object = {}) => ({ id: `r-${id}`, workspaceId: "a", kind: "claude", cwd: "/a", cliSessionId: id, startedAt: 1, endedAt: ago(hours), title, live: false, resumable: true, ...over });
const chats = (...sessions: object[]) => tauri().fixture("terminal_sessions_history_all", () => ({ sessions, unreadable: [] }));

const show = async () => {
  const r = renderUi(<WallPage workspaceId="a" />);
  await screen.findByRole("textbox");
  return r;
};
const CHATS = "Closed chats";
const CARDS = "Cards on the Board";
/** The row after the last chat. */
const ALL = "All chatsOpen History";
const list = (name: string) => screen.queryByRole("list", { name });
const rows = (name: string) => within(list(name)!).getAllByRole("listitem").map((r) => r.textContent);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const tiles = () => useTiles.getState().byWorkspace.a?.tiles ?? [];
const checked = () => tauri().calls.filter((c) => c.cmd === "terminal_resume_check").length;

beforeEach(() => {
  resetWallRestForTest();
  tauri().allowUnhandled();
  tauri().fixture("wall_order_load", () => ({}));
  tauri().fixture("terminal_paused", () => ({}));
  tauri().fixture("terminal_resume_check", () => ({ kind: "ok" }));
  chats();
  act(() => {
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
    useDoctor.setState({ env: { path: "/usr/bin", shell: "/bin/zsh", claudePath: "/c", codexPath: null } } as never);
    useProjectsPage.setState({ open: false });
    useClaudeAccounts.setState({ rows: [] });
    useBoard.setState({ pendingRemoval: {} });
    useAreas.setState({ views: {}, chosen: {} });
    useUi.setState({ centerMode: { a: "wall" }, selectedCardId: {}, settingsOverlayOpen: false, historyView: { tab: "runs", workspaceId: null, text: "" } });
    useTiles.setState({ byWorkspace: {} });
    useWorkspaces.setState({ workspaces: [WS], activeId: "a", loaded: true, cwdMissing: {} });
    setWallOpen("a", null);
  });
  board();
});

it("a project with nothing is as it was: the box alone, and no names of empty lists", async () => {
  await show();
  expect([list(CARDS), list(CHATS), screen.queryByRole("heading", { level: 3 })]).toEqual([null, null, null]);
  expect(document.querySelector(".wall-foot--alone")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Resume a chat" })).toBeTruthy();
});

it("says how many cards nobody started, names none, and leads to the Board; nothing starts", async () => {
  board(card("c", "Dark mode"), card("b", "Export", { blockedBy: ["c"] }), card("x", "Put away", { archived: true }), card("y", "Undone"));
  await show();
  expect(rows(CARDS)).toEqual(["3 cards not startedOpen Board"]);
  expect(screen.queryByText("Dark mode")).toBeNull();
  expect(screen.queryAllByRole("article")).toHaveLength(0);
  board(card("c", "Dark mode"));
  expect(rows(CARDS)).toEqual(["1 card not startedOpen Board"]);
  press("Open Board");
  expect(useUi.getState().centerMode.a).toBe("board");
  expect(useUi.getState().selectedCardId.a ?? null).toBeNull();
  expect(tiles()).toHaveLength(0);
});

it("a row that goes away under the keyboard hands it to the next one", async () => {
  chats(past("x", "One", 1), past("y", "Two", 2), past("z", "Three", 3));
  await show();
  (await screen.findByRole("button", { name: "Resume: Two" })).focus();
  chats(past("x", "One", 1), past("z", "Three", 3));
  act(() => void window.dispatchEvent(new Event("focus")));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Resume: Two" })).toBeNull());
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Resume: Three");
});

it("lists the chats that were closed, once each, no card, and one way leads to the rest", async () => {
  act(() => useDoctor.setState({ env: { claudePath: "/c", codexPath: "/x" } } as never));
  board(shipped("s", "Rewind", 1));
  chats(past("x", "Account words", 4), past("x", "Account words", 9, { id: "r-older" }), past("y", "Slow test", 30, { kind: "codex" }), { ...past("z", "Another project's", 1), workspaceId: "b" });
  await show();
  await waitFor(() => expect(list(CHATS)).toBeTruthy());
  expect(rows(CHATS)).toEqual(["Account wordsClaude · 4 h agoResume", "Slow testCodex · yesterdayResume", ALL]);
  expect(screen.queryByText("Rewind")).toBeNull();
  expect(screen.queryByRole("button", { name: "Resume a chat" })).toBeNull();
  expect(checked()).toBe(0);
  press("Open History");
  expect(useUi.getState().centerMode.a).toBe("activity");
  expect(useUi.getState().historyView).toMatchObject({ tab: "sessions", workspaceId: "a", text: "" });
});

it("Resume opens that chat alone, on its account, and its row goes", async () => {
  chats(past("x", "Account words", 4, { account: "old", resumeAccount: "work" }), past("y", "Slow test", 5));
  await show();
  await screen.findByRole("button", { name: "Resume: Account words" });
  press("Resume: Account words");
  press("Resume: Account words");
  await waitFor(() => expect(tiles()).toHaveLength(1));
  expect(tiles()[0]).toMatchObject({ kind: "claude", cliSessionId: "x", account: "work", args: ["--resume", "x"] });
  expect(checked()).toBe(1);
  expect(rows(CHATS)).toEqual(["Slow testClaude · 5 h agoResume", ALL]);
});

it("the chat Resume opened, once closed, gives the keyboard to the box where no tile is left, and is a row again", async () => {
  chats(past("x", "Account words", 4));
  renderUi(<div className="center-mode-wall"><WallPage workspaceId="a" /></div>);
  fireEvent.click(await screen.findByRole("button", { name: "Resume: Account words" }));
  await waitFor(() => expect(wallOpenOf("a")).toEqual([tiles()[0]?.id]));
  expect(list(CHATS)).toBeNull();
  act(() => useTiles.setState({ byWorkspace: { a: { ...useTiles.getState().byWorkspace.a, tiles: [] } } }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox")));
  expect(screen.getByRole("button", { name: "Resume: Account words" })).toBeTruthy();
});

it("one that can't be resumed stays and says why; one open elsewhere can be opened anyway", async () => {
  chats(past("x", "No folder", 1, { resumable: false, gone: "folder" }), past("y", "Gone since", 2), past("z", "Elsewhere", 3));
  await show();
  await waitFor(() => expect(list(CHATS)).toBeTruthy());
  expect(rows(CHATS)[0]).toBe("No folderThe folder it ran in is no longer there.Claude · 1 h ago");
  tauri().fixture("terminal_resume_check", () => ({ kind: "conversationGone" }));
  press("Resume: Gone since");
  await waitFor(() => expect(rows(CHATS)[1]).toBe("Gone sinceIts conversation is no longer on this computer.Claude · 2 h ago"));
  tauri().fixture("terminal_resume_check", () => ({ kind: "elsewhere" }));
  press("Resume: Elsewhere");
  await screen.findByRole("button", { name: "Open it anyway: Elsewhere" });
  expect(tiles()).toHaveLength(0);
  press("Open it anyway: Elsewhere");
  await waitFor(() => expect(tiles()).toHaveLength(1));
});

it("with no AI on this computer there is still a way to start", async () => {
  act(() => useDoctor.setState({ env: {} } as never));
  board(card("a", "One"));
  renderUi(<WallPage workspaceId="a" />);
  expect(await screen.findByText("No chats are open.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "New terminal" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Set up Claude" })).toBeTruthy();
  expect(rows(CARDS)).toEqual(["1 card not startedOpen Board"]);
});

it("a chat whose AI isn't on this computer has no Resume, and says why only where the box doesn't", async () => {
  chats(past("s1", "Account words", 4), past("s2", "Slow test", 5, { kind: "codex" }));
  await show();
  await screen.findByRole("button", { name: "Resume: Account words" });
  expect(screen.queryByRole("button", { name: "Resume: Slow test" })).toBeNull();
  expect(rows(CHATS)[1]).toBe("Slow testCodex isn’t on this Mac.Codex · 5 h ago");
  act(() => useDoctor.setState({ env: {} } as never));
  expect(screen.queryByRole("button", { name: /^Resume/ })).toBeNull();
  expect(rows(CHATS).slice(0, 2)).toEqual(["Account wordsClaude · 4 h ago", "Slow testCodex · 5 h ago"]);
  // Installed meanwhile: it can be pressed.
  act(() => useDoctor.setState({ env: { codexPath: "/x" } } as never));
  expect(screen.getByRole("button", { name: "Resume: Slow test" })).toBeTruthy();
});

it("behind an open chat both lists are hidden with the tiles, and with its chat open a card is no row", async () => {
  board(card("a", "One"));
  await show();
  expect(list(CARDS)!.closest(".wall-page-tiles")).toBeTruthy();
  board(card("a", "One", { intakeStatus: "active" }));
  expect(list(CARDS)).toBeNull();
  expect(within(await screen.findByRole("article")).getByText("One")).toBeTruthy();
});

it("the last row of all gives the keyboard to the box", async () => {
  act(() => void useTiles.getState().addClaudeTile("a", "/a", { label: "Search" }));
  board(card("a", "One"));
  await show();
  screen.getByRole("button", { name: "Open Board" }).focus();
  board();
  expect(document.activeElement).toBe(screen.getByRole("textbox"));
});

it("Resume brings nobody back to the Wall who went elsewhere meanwhile", async () => {
  chats(past("x", "Account words", 4));
  let answer = (_: object) => {};
  tauri().fixture("terminal_resume_check", () => new Promise((done) => (answer = done)));
  await show();
  fireEvent.click(await screen.findByRole("button", { name: "Resume: Account words" }));
  act(() => useUi.setState({ centerMode: { a: "code" } } as never));
  await act(async () => answer({ kind: "ok" }));
  await waitFor(() => expect(tiles()).toHaveLength(1));
  expect(useUi.getState().centerMode.a).toBe("code");
});

it("a later reading that fails keeps the chats there were, and says so", async () => {
  chats(past("x", "Account words", 4));
  await show();
  await waitFor(() => expect(list(CHATS)).toBeTruthy());
  tauri().fixture("terminal_sessions_history_all", () => { throw new Error("no"); });
  act(() => void window.dispatchEvent(new Event("focus")));
  await waitFor(() => expect(rows(CHATS)).toEqual(["Account wordsClaude · 4 h agoResume", "The closed chats couldn’t be read just now.", ALL]));
});

it("a card that ships leaves the Wall, and the keyboard goes to the tile beside it", async () => {
  const works = (id: string, title: string, over: object = {}) => card(id, title, { columnId: "in_progress", worktreePath: `/a/.plyloft-worktrees/${id}`, ...over });
  board(works("a", "One"), works("b", "Two"));
  await show();
  await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(2));
  const [first, second] = screen.getAllByRole("article");
  const [name, other] = [first, second].map((t) => within(t).getByRole("heading").textContent!);
  first.querySelector<HTMLElement>(".wall-tile-open")!.focus();
  board(...[works("a", "One"), works("b", "Two")].map((c) => (c.title === name ? { ...c, shipStatus: "shipped", updatedAt: ago(0) } : c)));
  await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(1));
  expect([list(CHATS), list(CARDS)]).toEqual([null, null]);
  expect(document.activeElement?.closest("article")?.textContent).toContain(other);
});

it("the replay plays on the tiles alone: the two lists stay as they are", async () => {
  board(card("a", "One"));
  act(() => void useTiles.getState().addClaudeTile("a", "/a", { label: "Search" }));
  chats(past("x", "Account words", 4));
  await show();
  await waitFor(() => expect(list(CHATS)).toBeTruthy());
  const before = [rows(CARDS), rows(CHATS)];
  const key = (await screen.findByRole("article")).closest<HTMLElement>("[data-wall-item]")?.dataset.wallItem ?? "";
  const step = { at: Date.now(), tiles: { [key]: { at: Date.now(), words: "Checks failed", mark: "needs-you" as const } }, changed: [key], elsewhere: null };
  act(() => startReplay("a", { since: 1, back: 2 }, [step]));
  expect([rows(CARDS), rows(CHATS)]).toEqual(before);
  act(() => resetReplayForTest());
});

it("cards that couldn't be read are said, never counted as none", async () => {
  act(() => useKanban.setState({ byWorkspace: { a: { cards: [], loaded: true, loadFailed: true, loadError: "x" } } as never }));
  await show();
  expect(rows(CARDS)).toEqual(["This project’s cards couldn’t be read.Open Board"]);
});

it("chats that couldn't be read are said too, and keep the way to all of them", async () => {
  tauri().fixture("terminal_sessions_history_all", () => { throw new Error("no"); });
  await show();
  await waitFor(() => expect(list(CHATS)).toBeTruthy());
  expect(rows(CHATS)).toEqual(["The closed chats couldn’t be read just now.", ALL]);
});

it("a card put away or deleted is counted no more at once, and is again with Undo", async () => {
  board(card("a", "One"), card("b", "Two"));
  await show();
  act(() => useBoard.setState({ pendingRemoval: { a: "archive" } }));
  expect(rows(CARDS)).toEqual(["1 card not startedOpen Board"]);
  act(() => useBoard.setState({ pendingRemoval: {} }));
  expect(rows(CARDS)).toEqual(["2 cards not startedOpen Board"]);
});

it("the area chosen counts here too, and what it leaves out is said", async () => {
  const area = (id: string) => ({ id, name: id, path: id, root: false, branch: "main", prefix: "", label: `area:${id}`, implicit: false });
  tauri().fixture("areas_get", { shared: true, readOnly: false, defined: [], areas: [area("app"), area("site")], workspaceBranch: "main", check: { errors: [], warnings: [] }, problem: null, held: false });
  board(card("a", "One", { area: "app" }), card("b", "Two", { area: "site" }), card("c", "Three"));
  await act(async () => void (await useAreas.getState().load("a")));
  act(() => useAreas.getState().choose("a", "site"));
  await show();
  expect(rows(CARDS)).toEqual(["2 cards not startedOpen Board"]);
  expect(rows("Other areas")).toEqual(["1 more in another areaShow all areas"]);
  press("Show all areas");
  expect(rows(CARDS)).toEqual(["3 cards not startedOpen Board"]);
});
