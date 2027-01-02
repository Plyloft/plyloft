// Card 3.6: files beside a chat of the Wall, in Code's own editor. The shell,
// the tree and CodeMirror are the app's; the terminals are played, and count
// how often each was mounted. Sizes are the app walk's.
import { barOf, choose, moreOf, offersOf } from "./chatBar";
import { EditorView } from "@codemirror/view";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installTerminalLinks } from "../components/terminalLinkProvider";
import { NewWorkspaceShell } from "../components/NewWorkspaceShell";
import { openNamedFile } from "../store/chatFiles";
import { saveAllInWorkspace } from "../lib/editorSave";
import { goToNextWaiting, resetNextWaitingForTests } from "../store/nextWaiting";
import { useChatChanges } from "../store/chatChanges";
import { useEditor } from "../store/editorStore";
import { useKanban } from "../store/kanbanStore";
import { useProjectsPage } from "../store/projectsPage";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { chatTakesKey, closeTabNow } from "../store/shellKeys";
import { openWallChat } from "../store/openWallItem";
import { openWaitingSession } from "../store/openWaitingSession";
import { focusActivePane, showTile } from "../store/tileActions";
import { useTiles } from "../store/tileStore";
import { goToCenterMode, useUi } from "../store/uiStore";
import { addWallOpen, noteWallChat, noteWallRoom, setWallOpen, wallChatOf } from "../store/wallOpen";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { act, fireEvent, renderUi, screen, tauri, waitFor, within } from "./render";

const { life } = vi.hoisted(() => ({ life: { mounted: 0, gone: 0 } }));
vi.mock("../components/Terminal", () => ({
  Terminal: () => {
    useEffect(() => {
      life.mounted += 1;
      return () => void (life.gone += 1);
    }, []);
    return <textarea aria-label="the terminal" className="xterm" />;
  },
}));

const P = "/w/notes";
const COPY = `${P}/.plyloft-worktrees/copy-a`;
let disk: Record<string, string>;
let project: Workspace;
const dir = (path: string, isDir = false) => ({ path, name: path.slice(path.lastIndexOf("/") + 1), isDir });

beforeEach(() => {
  Object.assign(life, { mounted: 0, gone: 0 });
  disk = { [`${P}/notes.md`]: "of the project\n", [`${P}/list.ts`]: "one\ntwo\nthree\n", [`${COPY}/notes.md`]: "of the copy\n" };
  project = { id: "w", name: "Notes", cwd: P, createdAt: 0, lastOpenedAt: 0, openFiles: [], activeFile: null };
  const t = tauri();
  t.allowUnhandled();
  t.fixture("fs_list_dir", (a: Record<string, unknown>) => Object.keys(disk).filter((p) => p.slice(0, p.lastIndexOf("/")) === a.path).map((p) => dir(p)));
  t.fixture("fs_read_text_file", (a: Record<string, unknown>) => {
    const text = disk[a.path as string];
    if (text === undefined) return Promise.reject("No such file or directory (os error 2)");
    return text === "\0" ? Promise.reject("binary file") : text;
  });
  t.fixture("fs_write_text_file", (a: Record<string, unknown>) => { disk[a.path as string] = a.content as string; return null; });
  t.fixture("fs_create_file", (a: Record<string, unknown>) => { const at = `${a.dir}/${a.name}`; disk[at] = ""; return at; });
  t.fixture("files_order_get", []);
  t.fixture("terminal_paused", {});
  for (const [cmd, answer] of Object.entries({ drain_status: { draining: false, startedAt: null }, ship_pending_count: 0, ship_pending_cards: null, ship_unverified_count: 0 })) t.fixture(cmd, answer);
  t.fixture("pty_spawn", (a: Record<string, unknown>) => a.id);
  act(() => {
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
    useWorkspaces.setState({ workspaces: [project], activeId: "w" });
    useKanban.setState({ byWorkspace: { w: { cards: [], loaded: true } as never } });
    useUi.setState({ centerMode: { w: "wall" }, selectedCardId: {}, readingPanel: {}, allSkillsOpen: false });
    useTiles.setState({ byWorkspace: {} });
    useEditor.setState({ byWorkspace: {} });
    noteWallRoom({ page: { width: 1400, height: 900 }, cell: { width: 7.5, height: 16 } });
  });
});
afterEach(() => vi.restoreAllMocks());

const chats = () => useTiles.getState().byWorkspace.w!.tiles;
const tileEl = (i: number) => document.querySelector<HTMLElement>(`[data-tile-id="${chats()[i].id}"]`)!;
const code = () => document.querySelector<HTMLElement>("[data-code-beside]");
const cm = () => EditorView.findFromDOM(document.querySelector<HTMLElement>(".cm-editor")!)!;
const files = () => document.querySelector<HTMLElement>("[data-chat-files]")!;
/** Its files, from its ⋯. */
const openFiles = (user: Awaited<ReturnType<typeof start>>["user"], i = 0) => choose(user, chats()[i].id, /^Files/);
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 60)));

/** Claude chats, the first `front` open large. */
async function start(cwds: string[], front = 1) {
  act(() => cwds.forEach((cwd, i) => void useTiles.getState().addClaudeTile("w", cwd, { label: `chat ${i}` })));
  const view = renderUi(<NewWorkspaceShell env={null} warmed={new Set(["w"])} workspaces={[project]} activeId="w" />);
  await waitFor(() => expect(life.mounted).toBe(cwds.length));
  act(() => {
    setWallOpen("w", chats()[0].id);
    for (let i = 1; i < front; i += 1) addWallOpen("w", chats()[i].id);
    noteWallChat("w", chats()[0].id);
  });
  return view;
}
async function openFrom(user: Awaited<ReturnType<typeof start>>["user"], name: string, chat = 0) {
  if (!files()) await openFiles(user, chat);
  await user.click(await within(files()).findByRole("treeitem", { name: new RegExp(name) }));
  await waitFor(() => expect(code()).toBeTruthy());
  await settle();
}

/** A press there, by anyone who listens to the whole page. */
function press(on: Element) {
  const e = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 0, clientY: 0 });
  const up = new MouseEvent("pointerup", { bubbles: true, clientX: 0, clientY: 0 });
  for (const one of [e, up]) {
    Object.assign(one, { isPrimary: true });
    act(() => void on.dispatchEvent(one));
  }
  return e.defaultPrevented;
}

describe("Code's divider", () => {
  it("takes a press only while Code is the page: out of sight, a field under it gets the keyboard", async () => {
    await start([P]);
    const go = (mode: "code" | "wall") => act(() => useUi.setState({ centerMode: { w: mode } }));
    go("code");
    await waitFor(() => expect(document.querySelector(".resize-handle")).toBeTruthy());
    await settle();
    const divider = document.querySelector(".resize-handle")!;
    expect(press(divider)).toBe(true);
    go("wall");
    await settle();
    expect(press(tileEl(0))).toBe(false);
    go("code");
    act(() => useProjectsPage.setState({ open: true }));
    await settle();
    expect(press(document.body)).toBe(false);
    act(() => useProjectsPage.setState({ open: false }));
    await settle();
    expect(document.querySelector(".resize-handle")).toBe(divider);
    expect(press(divider)).toBe(true);
  });
});

describe("files beside a chat", () => {
  it("open, change and save one without leaving the chat; no terminal and no editor is mounted again", async () => {
    const { user } = await start([P, P]);
    await openFrom(user, "list.ts");
    expect(useUi.getState().centerMode.w).toBe("wall");
    expect(code()!.dataset.codeBeside).toBe("beside");
    expect(cm().state.doc.toString()).toBe("one\ntwo\nthree\n");
    expect(cm().hasFocus).toBe(true);
    const editor = cm();
    act(() => cm().dispatch({ changes: { from: 0, insert: "zero\n" } }));
    fireEvent.keyDown(document.querySelector(".cm-content")!, { key: "s", code: "KeyS", keyCode: 83, metaKey: true });
    await waitFor(() => expect(disk[`${P}/list.ts`]).toBe("zero\none\ntwo\nthree\n"));
    // The list, Code's own page, and back: the same editor all along.
    await user.click(within(files()).getByRole("button", { name: "All files" }));
    expect(code()).toBeNull();
    act(() => goToCenterMode("w", "code"));
    expect(document.querySelector(".cm-editor")!.closest(".center-mode-host")!.className).toBe("center-mode-host center-mode-sticky");
    act(() => goToCenterMode("w", "wall"));
    await user.click(await within(files()).findByRole("treeitem", { name: /list.ts/ }));
    await waitFor(() => expect(code()).toBeTruthy());
    expect(cm()).toBe(editor);
    expect(life).toEqual({ mounted: 2, gone: 0 });
  });

  it("a new file is made in the chat's folder, and opens", async () => {
    const { user } = await start([COPY]);
    await openFiles(user);
    expect(files().getAttribute("aria-label")).toBe("Files in this copy");
    await user.click(within(files()).getByRole("button", { name: "New file" }));
    // Code's own tree, mounted too, doesn't ask.
    expect(screen.getAllByRole("textbox", { name: "New file name", hidden: true })).toHaveLength(1);
    await user.type(screen.getByRole("textbox", { name: "New file name" }), "plan.md{Enter}");
    await waitFor(() => expect(code()).toBeTruthy());
    expect(tauri().callsOf("fs_create_file").map((c) => c.args)).toEqual([{ workspaceId: "w", dir: COPY, name: "plan.md" }]);
    expect(useEditor.getState().byWorkspace.w.activePath).toBe(`${COPY}/plan.md`);
  });

  it("only its folder's tabs show: a file of the same name elsewhere is another file", async () => {
    disk[`${P}/other.md`] = "x";
    project.openFiles = [`${P}/notes.md`, `${P}/other.md`];
    const { user } = await start([COPY, P]);
    await openFrom(user, "notes.md");
    await waitFor(() => expect(useEditor.getState().byWorkspace.w.openFiles).toHaveLength(3));
    expect(cm().state.doc.toString()).toBe("of the copy\n");
    const tabs = () => [...code()!.querySelectorAll(".editor-tab")].map((t) => t.getAttribute("title"));
    expect(tabs()).toEqual([`${COPY}/notes.md`]);
    // Its last tab closed: the list, not the project's file.
    await user.click(within(code()!).getByRole("button", { name: "Close notes.md" }));
    expect(code()).toBeNull();
    expect(files()).toBeTruthy();
    // Beside the project's chat: the project's files.
    act(() => setWallOpen("w", chats()[1].id));
    expect(files()).toBeNull();
    await openFrom(user, "notes.md", 1);
    expect(tabs()).toEqual([`${P}/notes.md`, `${P}/other.md`]);
  });

  it("text not saved is kept on leaving, said in the chat's header and first in the list", async () => {
    const { user } = await start([P]);
    await openFrom(user, "list.ts");
    act(() => cm().dispatch({ changes: { from: 0, insert: "mine " } }));
    await user.click(within(files()).getByRole("button", { name: "Close files" }));
    expect(files()).toBeNull();
    expect(moreOf(chats()[0].id).getAttribute("aria-label")).toBe("More for chat 0, something to look at");
    expect(await offersOf(user, chats()[0].id)).toContain("Files · 1 not saved");
    await openFiles(user);
    await user.click(within(files()).getByRole("button", { name: /^list.ts.*Not saved/ }));
    await waitFor(() => expect(code()).toBeTruthy());
    expect(cm().state.doc.toString()).toBe("mine one\ntwo\nthree\n");
    expect(disk[`${P}/list.ts`]).toBe("one\ntwo\nthree\n");
  });

  it("changed by the chat meanwhile: it follows when there is nothing of the person's, else it asks", async () => {
    const { user } = await start([P]);
    await openFrom(user, "list.ts");
    const change = async (text: string) => {
      disk[`${P}/list.ts`] = text;
      act(() => tauri().emit("fs://changed", { workspaceId: "w", path: `${P}/list.ts`, kind: "modified" }));
      await settle();
    };
    await change("by the chat\n");
    expect(cm().state.doc.toString()).toBe("by the chat\n");
    act(() => cm().dispatch({ changes: { from: 0, insert: "mine " } }));
    await change("again\n");
    expect(screen.getByRole("dialog", { name: "list.ts changed on disk" })).toBeTruthy();
    expect(cm().state.doc.toString()).toBe("mine by the chat\n");
    await user.click(screen.getByRole("button", { name: "Keep mine" }));
    expect(cm().state.doc.toString()).toBe("mine by the chat\n");
  });

  it("one that isn't text says so there, and the way back works", async () => {
    disk[`${P}/photo.bin`] = "\0";
    const { user } = await start([P]);
    await openFrom(user, "photo.bin");
    expect(within(code()!).getByText("Plyloft can't open this file here")).toBeTruthy();
    fireEvent.keyDown(code()!.querySelector(".editor-refused button")!, { key: "Escape" });
    expect(code()).toBeNull();
    // Esc went no further: the chat is still open.
    expect(tileEl(0).className).toContain("tile--front");
  });
});

describe("where it stands", () => {
  it("one chat: beside it while both have room, the list giving way, else over it", async () => {
    const { user } = await start([P]);
    await openFrom(user, "list.ts");
    const side = () => document.querySelector<HTMLElement>(".wall-page")!.dataset.side;
    const at = (width: number) => act(() => noteWallRoom({ page: { width, height: 900 } }));
    expect([side(), code()!.dataset.codeBeside]).toEqual(["whole", "beside"]);
    at(1000);
    expect([side(), code()!.dataset.codeBeside]).toEqual(["none", "beside"]);
    at(800);
    expect([side(), code()!.dataset.codeBeside]).toEqual(["whole", "whole"]);
    expect(document.querySelector(".ux-reading-split-main--under")).toBeTruthy();
    expect(life.gone).toBe(0);
  });

  it("two side by side: over the other one, and gone when the person goes to that", async () => {
    const { user } = await start([P, COPY], 2);
    await openFrom(user, "list.ts");
    expect(code()!.dataset.codeBeside).toBe("right");
    expect([0, 1].map((i) => tileEl(i).classList.contains("tile--under"))).toEqual([false, true]);
    act(() => noteWallChat("w", chats()[1].id));
    expect(files()).toBeNull();
    expect(tileEl(1).classList.contains("tile--under")).toBe(false);
    await openFrom(user, "notes.md", 1);
    expect(code()!.dataset.codeBeside).toBe("left");
    expect(cm().state.doc.toString()).toBe("of the copy\n");
    expect(life.gone).toBe(0);
  });
});

describe("the keys", () => {
  it("⌘W closes the file, then the files, never the chat; Esc in the text is the text's", async () => {
    const { user } = await start([P]);
    await openFrom(user, "list.ts");
    expect(closeTabNow("w")).toBe("closeFile");
    fireEvent.keyDown(document.querySelector(".cm-content")!, { key: "Escape" });
    expect(code()).toBeTruthy();
    fireEvent.keyDown(code()!.querySelector(".tab-close")!, { key: "Escape" });
    expect(code()).toBeNull();
    expect(files().contains(document.activeElement)).toBe(true);
    expect(closeTabNow("w")).toBe("closeFiles");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(files()).toBeNull();
    expect(tileEl(0).className).toContain("tile--front");
  });
});

describe("the chat's keys, with the keyboard in the file", () => {
  it("⌘⇧W and ⌘⇧Enter do nothing there; in the chat they are its", async () => {
    const { user } = await start([P]);
    await openFrom(user, "list.ts");
    expect(chatTakesKey("w")).toBe(false);
    act(() => within(files()).getByRole("button", { name: "All files" }).focus());
    expect(chatTakesKey("w")).toBe(false);
    act(() => useUi.getState().openChatChanges("w", chats()[0].id));
    act(() => screen.getByRole("textbox", { name: "the terminal" }).focus());
    expect(chatTakesKey("w")).toBe(true);
  });

  it("⌘⌥S saves this folder's files, not another copy's", async () => {
    const { user } = await start([P]);
    await openFrom(user, "list.ts");
    act(() => {
      useEditor.getState().open("w", `${COPY}/notes.md`, "of the copy\n");
      useEditor.getState().setContent("w", `${COPY}/notes.md`, "mine");
      useEditor.getState().setActive("w", `${P}/list.ts`);
      useEditor.getState().setContent("w", `${P}/list.ts`, "mine");
    });
    await act(() => saveAllInWorkspace("w", P));
    expect([disk[`${P}/list.ts`], disk[`${COPY}/notes.md`]]).toEqual(["mine", "of the copy\n"]);
  });
});

describe("Next one waiting for you", () => {
  it("a chat that asks, under a file in a narrow window: the file closes", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    resetNextWaitingForTests();
    const { user } = await start([P]);
    act(() => noteWallRoom({ page: { width: 800, height: 900 } }));
    await openFrom(user, "list.ts");
    act(() => useTiles.setState((s) => ({ byWorkspace: { w: { ...s.byWorkspace.w!, tiles: s.byWorkspace.w!.tiles.map((t) => ({ ...t, question: "decision" as const, lastOutputAt: Date.now() - 1000 })) } } })));
    act(() => goToNextWaiting());
    expect(files()).toBeNull();
    expect(tileEl(0).className).toContain("tile--front");
  });
});

describe("the ways to a chat under a file", () => {
  const over = async () => {
    const r = await start([P]);
    act(() => noteWallRoom({ page: { width: 800, height: 900 } }));
    await openFrom(r.user, "list.ts");
    act(() => cm().dispatch({ changes: { from: 0, insert: "mine " } }));
    return r;
  };
  it("the Inbox, the sidebar, ⌘K, a notice, its tile: the file closes, and its text stays", async () => {
    await over();
    for (const go of [() => showTile("w", chats()[0].id), () => openWaitingSession({ workspaceId: "w", target: { kind: "tile", tileId: chats()[0].id } } as never), () => openWallChat("w", chats()[0].id)]) {
      act(() => useUi.getState().openChatFiles("w", chats()[0].id, `${P}/list.ts`));
      expect(files()).toBeTruthy();
      act(go);
      expect(files()).toBeNull();
      expect(useEditor.getState().byWorkspace.w.openFiles[0].content).toContain("mine");
    }
    await waitFor(() => expect(tileEl(0).contains(document.activeElement)).toBe(true));
  });

  it("back on the Wall with a file over the chat, the keyboard isn't in the chat", async () => {
    await over();
    act(() => goToCenterMode("w", "code"));
    (document.activeElement as HTMLElement).blur();
    act(() => goToCenterMode("w", "wall"));
    act(() => focusActivePane("w"));
    await settle();
    expect(files().contains(document.activeElement)).toBe(true);
  });

  it("the panel takes no keyboard from a sheet or ⌘K", async () => {
    await start([P]);
    act(() => useUi.getState().openChatFiles("w", chats()[0].id));
    const palette = document.body.appendChild(document.createElement("div"));
    palette.className = "palette-backdrop";
    const field = palette.appendChild(document.createElement("input"));
    field.focus();
    act(() => noteWallRoom({ page: { width: 800, height: 900 } }));
    expect(document.activeElement).toBe(field);
    palette.remove();
  });

  it("opened by keyboard from the chat beside: that one becomes the current one", async () => {
    await start([P, COPY], 2);
    act(() => useChatChanges.setState({ byTile: { [chats()[1].id]: { base: "b", count: 1, files: [{ path: "notes.md", kind: "modified" }], undated: [], before: [], since: 1, whole: true } } } as never));
    for (const open of [useUi.getState().openChatFiles, useUi.getState().openChatChanges]) {
      act(() => noteWallChat("w", chats()[0].id));
      act(() => open("w", chats()[1].id));
      expect(wallChatOf("w")).toBe(chats()[1].id);
      expect([tileEl(0), tileEl(1)].map((t) => t.classList.contains("tile--under"))).toEqual([true, false]);
      act(() => useUi.getState().closeReadingPanel("w"));
    }
  });

  it("in its row a state is its shape, with its words for a screen reader", async () => {
    await start([P]);
    const status = within(barOf(chats()[0].id)).getByRole("status");
    expect(status.querySelector(".wall-mark")).toBeTruthy();
    expect(status.textContent).toBe(status.title);
  });
});

describe("tabs and slow reads", () => {
  it("a tab closed: the next one of this folder, not another's", async () => {
    const { user } = await start([P]);
    await openFrom(user, "notes.md");
    act(() => cm().contentDOM.blur());
    await user.click(within(files()).getByRole("button", { name: "All files" }));
    await openFrom(user, "list.ts");
    act(() => {
      useEditor.getState().open("w", `${COPY}/notes.md`, "of the copy\n");
      useEditor.getState().setActive("w", `${P}/list.ts`);
    });
    act(() => useEditor.getState().close("w", `${P}/list.ts`));
    expect(useEditor.getState().byWorkspace.w.activePath).toBe(`${P}/notes.md`);
    expect(code()).toBeTruthy();
  });

  it("the last file asked for wins, and one closed meanwhile stays closed", async () => {
    await start([P]);
    const slow: Record<string, () => void> = {};
    tauri().fixture("fs_read_text_file", (a: Record<string, unknown>) => new Promise((r) => (slow[a.path as string] = () => r(disk[a.path as string]))));
    const [first, then] = [`${P}/list.ts`, `${P}/notes.md`];
    const ask = (path: string) => act(async () => void openNamedFile("w", chats()[0].id, path));
    const come = (path: string) => act(async () => { slow[path](); await new Promise((r) => setTimeout(r, 20)); });
    await ask(first);
    await ask(then);
    await come(then);
    await come(first);
    expect(useUi.getState().readingPanel.w?.path).toBe(then);
    expect(useEditor.getState().byWorkspace.w.activePath).toBe(then);
    disk[`${P}/late.md`] = "late";
    await ask(`${P}/late.md`);
    act(() => useUi.getState().closeReadingPanel("w"));
    await come(`${P}/late.md`);
    expect(useUi.getState().readingPanel.w).toBeUndefined();
  });

  it("the files open at the last launch come back behind the one asked for", async () => {
    disk[`${P}/other.md`] = "x";
    project.openFiles = [`${P}/notes.md`, `${P}/other.md`];
    project.activeFile = `${P}/other.md`;
    await start([P]);
    act(() => void openNamedFile("w", chats()[0].id, `${P}/list.ts`));
    await waitFor(() => expect(useEditor.getState().byWorkspace.w.openFiles).toHaveLength(3));
    await settle();
    expect(useEditor.getState().byWorkspace.w.activePath).toBe(`${P}/list.ts`);
  });
});

describe("a file named in the chat", () => {
  const link = (i: number, path: string) => openNamedFile("w", chats()[i].id, path, 2);
  it("over the chat it takes the keyboard, and never the text; Esc closes it, then the chat's own", async () => {
    await start([P]);
    act(() => noteWallRoom({ page: { width: 800, height: 900 } }));
    const terminal = screen.getByRole("textbox", { name: "the terminal" });
    terminal.focus();
    act(() => void link(0, `${P}/list.ts`));
    await waitFor(() => expect(code()?.dataset.codeBeside).toBe("whole"));
    await settle();
    expect(document.activeElement).toBe(files());
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(files()).toBeNull();
    expect(tileEl(0).className).toContain("tile--front");
    await waitFor(() => expect(document.activeElement).toBe(terminal));
  });

  it("one that only opens to read, over the chat, takes the keyboard too", async () => {
    await start([P]);
    act(() => noteWallRoom({ page: { width: 800, height: 900 } }));
    screen.getByRole("textbox", { name: "the terminal" }).focus();
    act(() => useUi.getState().openReadingPanel("w", "/elsewhere/a.md"));
    expect(document.activeElement).toBe(document.querySelector("[data-reading-panel]"));
  });

  it("opens beside it at its line, and the keyboard stays in the chat", async () => {
    await start([P]);
    const terminal = screen.getByRole("textbox", { name: "the terminal" });
    terminal.focus();
    act(() => expect(link(0, `${P}/list.ts`)).toBe(true));
    await waitFor(() => expect(code()).toBeTruthy());
    await waitFor(() => expect(cm().state.selection.main.head).toBe(4));
    expect(document.activeElement).toBe(terminal);
  });

  it("not another folder's, nor in Terminals: those open to read, as before", async () => {
    await start([P, COPY]);
    expect(link(0, `${COPY}/notes.md`)).toBe(false);
    expect(link(1, `${P}/notes.md`)).toBe(false);
    expect(openNamedFile("w", undefined, `${P}/notes.md`)).toBe(false);
    act(() => goToCenterMode("w", "terminals"));
    expect(link(0, `${P}/notes.md`)).toBe(false);
  });

  it("a terminal's link goes there", async () => {
    await start([P]);
    tauri().fixture("terminal_link_target", `${P}/list.ts`);
    const term = { options: {} as { linkHandler?: { activate(e: MouseEvent, url: string): void } }, element: null, registerLinkProvider: () => ({ dispose() {} }) };
    installTerminalLinks(term as never, () => ({ workspaceId: "w", cwd: P, tileId: chats()[0].id }));
    act(() => term.options.linkHandler!.activate(new MouseEvent("click", { button: 0 }), `file://${P}/list.ts`));
    await waitFor(() => expect(useUi.getState().readingPanel.w).toMatchObject({ filesOf: chats()[0].id, path: `${P}/list.ts` }));
  });
});
