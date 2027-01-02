// Card 3.5: what changed since a chat began. Git's side is `chat_changes.rs`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatBar } from "../components/wallPage/ChatBar";
import { ChangedFiles } from "../components/chatChanges/ChangesView";
import { ReadingSplit } from "../components/ReadingPanel";
import { changedShort, changedWhere, changedWords, type ChatChanges as Changes } from "../lib/chatChanges";
import { resetFolderChangesForTests, useFolderChanges } from "../store/folderChanges";
import { useChatChanges } from "../store/chatChanges";
import { useTiles, type Tile } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { act, fireEvent, renderUi, screen, tauri, waitFor, within } from "./render";

const WS = { id: "w", name: "Notes", cwd: "/p/notes", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null } as Workspace;
const BASE = "a".repeat(40);
const said = (...files: Changes["files"]): Changes => ({ base: BASE, count: files.length, files, undated: [], before: [], since: 1, whole: true });
const LIST = { path: "src/list.ts", kind: "modified" } as const;
const KEYS = { path: ".env", kind: "added" } as const;
const GONE = { path: "old.ts", kind: "removed" } as const;
const LINES = { kind: "lines", file: { path: LIST.path, oldPath: null, kind: "modified", hunks: [{ header: "@@ -1 +1 @@", oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, body: "-by title\n+by title and text\n" }] } };

function chat(name: string, cwd = WS.cwd): Tile {
  const tile = useTiles.getState().addClaudeTile("w", cwd, { label: name });
  useTiles.getState().setPtyId(tile.id, `pty-${name}`);
  return useTiles.getState().byWorkspace.w!.tiles.find((t) => t.id === tile.id)!;
}
const Shown = ({ tile, front = tile.id }: { tile: Tile; front?: string }) => (
  <ReadingSplit workspaceId="w" cwd={WS.cwd} front={front}>
    <div data-tile-id={tile.id}>
      <ChatBar tile={tile} called={tile.label} renaming={null} who="Claude" line={{ text: "Idle", tone: "ready", live: false }} dictation={null} ended={null} accounts={null}
        folder={{ tile, session: null, warnings: [], sessions: [], hidden: false }} connect={{}} partOf={[]} onRename={null} onOwnName={null} onClose={() => {}} />
    </div>
  </ReadingSplit>
);
const more = () => document.querySelector<HTMLElement>("[data-chat-more]")!;
/** What the ⋯ says of it; null: nothing. */
function line(): string | null {
  fireEvent.click(more());
  const said = screen.queryByRole("menuitem", { name: /files? changed/ })?.textContent ?? null;
  fireEvent.click(more());
  return said;
}
/** Once it says so, a press on it. */
async function openList(words: RegExp | string = /files? changed/) {
  fireEvent.click(more());
  fireEvent.click(await screen.findByRole("menuitem", { name: words }));
}
const says = async (words: RegExp | string) => {
  fireEvent.click(more());
  expect(await screen.findByRole("menuitem", { name: words })).toBeTruthy();
  fireEvent.click(more());
};

beforeEach(() => {
  useWorkspaces.setState({ workspaces: [WS], activeId: "w" });
  tauri().fixture("session_skill_drift", () => []);
  tauri().fixture("chat_changes", said(LIST, KEYS, GONE));
  tauri().fixture("chat_change_file", (a: Record<string, unknown>) => (a.path === KEYS.path ? { kind: "secret" } : LINES));
});
afterEach(() => {
  useTiles.setState({ byWorkspace: {} });
  useUi.setState({ readingPanel: {} });
  useChatChanges.setState({ byTile: {} });
  resetFolderChangesForTests();
  vi.useRealTimers();
});

describe("what changed since a chat began", () => {
  it("says where, never whose: also in a copy, where others may have been", () => {
    const at = (cwd: string) => changedWhere(cwd, "/p/notes");
    expect([at("/p/notes"), at("/p/notes/src"), at("/p/notes/.plyloft-worktrees/copy-1"), at("/p/notes/.plyloft-worktrees/card-1/src")]).toEqual(["project", "project", "copy", "card"]);
    expect([changedWords(1, "copy"), changedWords(5, "card"), changedShort(5)]).toEqual(["1 file changed in this copy", "5 files changed in this card", "5 files changed"]);
  });

  it("one line in the header; nothing without changes or without Git", async () => {
    const ui = renderUi(<Shown tile={chat("Search")} />);
    await says("3 files changed in this project");
    ui.unmount();
    for (const none of [null, said()]) {
      tauri().fixture("chat_changes", none);
      const asked = tauri().callsOf("chat_changes").length;
      const next = renderUi(<Shown tile={chat("Other")} />);
      await waitFor(() => expect(tauri().callsOf("chat_changes").length).toBeGreaterThan(asked));
      expect(line()).toBeNull();
      next.unmount();
    }
  });

  it("the list, then one file, and back to its row; Esc goes the same way", async () => {
    renderUi(<Shown tile={chat("Search")} />);
    await openList();
    const panel = screen.getByRole("complementary");
    expect(within(panel).getByText("Changed since this chat started")).toBeTruthy();
    expect(within(panel).getByText("In this project’s folder")).toBeTruthy();
    const rows = within(within(panel).getByRole("list")).getAllByRole("button");
    expect(rows.map((r) => r.textContent)).toEqual(["list.tssrc", ".envNew", "old.tsDeleted"]);
    fireEvent.click(rows[0]);
    expect(await within(panel).findByText(/by title and text/)).toBeTruthy();
    expect(tauri().callsOf("chat_change_file")[0].args).toEqual({ cwd: WS.cwd, base: BASE, path: LIST.path });
    expect(within(panel).getByRole("button", { name: "Edit" })).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(document.activeElement?.textContent).toBe("list.tssrc");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("complementary")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(more()));
  });

  it("a file that may hold keys is named, not shown; a deleted one has nothing to open", async () => {
    renderUi(<Shown tile={chat("Search")} />);
    await openList();
    fireEvent.click(screen.getByRole("button", { name: /\.env/ }));
    expect(await screen.findByText("It may hold passwords or keys, so what changed in it isn’t shown.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All files" }));
    fireEvent.click(screen.getByRole("button", { name: /old\.ts/ }));
    expect(await screen.findByText(/by title and text/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("goes with its chat: another one in front never has it beside", async () => {
    const [a, b] = [chat("Search"), chat("Prices")];
    const ui = renderUi(<Shown tile={a} />);
    await openList();
    expect(screen.getByRole("complementary")).toBeTruthy();
    ui.rerender(<Shown tile={b} />);
    expect(screen.queryByRole("complementary")).toBeNull();
    await openList();
    act(() => useTiles.setState({ byWorkspace: { w: { ...useTiles.getState().byWorkspace.w!, tiles: [a] } } }));
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("reads again when a file of its folder changes, not when a copy's does", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderUi(<Shown tile={chat("Search")} />);
    await waitFor(() => expect(line()).toBeTruthy());
    const reads = () => tauri().callsOf("chat_changes").length;
    const before = reads();
    tauri().fixture("chat_changes", said(LIST));
    const change = (path: string) => act(() => useFolderChanges.getState().record("w", path, Date.now() + 1));
    change("/p/notes/.plyloft-worktrees/copy-1/a.ts");
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(reads()).toBe(before);
    for (const name of ["a", "b", "c"]) change(`/p/notes/${name}.ts`);
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(reads()).toBe(before + 1);
    expect(line()).toBe("1 file changed in this project");
  });

  it("a deletion nobody can date is apart and not counted, unless Plyloft saw it", async () => {
    tauri().fixture("chat_changes", { ...said(LIST), undated: ["old.ts", "seen.ts"] });
    const tile = chat("Search");
    act(() => useFolderChanges.getState().record("w", "/p/notes/seen.ts", tile.startedAt + 1));
    act(() => useFolderChanges.getState().record("w", "/p/notes/old.ts", tile.startedAt - 1));
    renderUi(<Shown tile={tile} />);
    await openList("2 files changed in this project");
    const names = (label: string) => within(screen.getByRole("list", { name: label })).getAllByRole("button").map((r) => r.textContent);
    expect(names("Changed since this chat started")).toEqual(["seen.tsDeleted", "list.tssrc"]);
    expect(names("Deleted, not known when")).toEqual(["old.ts"]);
  });

  it("only such deletions: the header says nothing", async () => {
    tauri().fixture("chat_changes", { ...said(), undated: ["old.ts"] });
    renderUi(<Shown tile={chat("Search")} />);
    await waitFor(() => expect(useChatChanges.getState().byTile[useTiles.getState().byWorkspace.w!.tiles[0].id]).toBeTruthy());
    expect(line()).toBeNull();
  });

  it("a reading that fails leaves the last list, and says so", async () => {
    renderUi(<Shown tile={chat("Search")} />);
    await openList();
    tauri().fixture("chat_changes", null);
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(await screen.findByText("Plyloft couldn’t read them again just now")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^list\.ts/ })).toBeTruthy();
    tauri().fixture("chat_changes", said(KEYS));
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(screen.queryByText("Plyloft couldn’t read them again just now")).toBeNull());
    expect(screen.queryByRole("button", { name: /^list\.ts/ })).toBeNull();
  });

  it("one file says what is known of the edits from before the chat", async () => {
    const NEW = { path: "seen.ts", kind: "added" } as const;
    const note = async (name: RegExp) => {
      fireEvent.click(await screen.findByRole("button", { name }));
      await screen.findByText(/by title and text/);
      const text = screen.queryByText(/edits from before this chat/)?.textContent ?? null;
      fireEvent.click(screen.getByRole("button", { name: "All files" }));
      return text;
    };
    // Already changed since at the first reading: from when, nobody saw.
    const LATE = { path: "late.ts", kind: "modified" } as const;
    tauri().fixture("chat_changes", { ...said(LATE), before: [LIST.path] });
    renderUi(<Shown tile={chat("Search")} />);
    await says(/1 file changed/);
    tauri().fixture("chat_changes", said(LATE, GONE, NEW, LIST));
    act(() => void window.dispatchEvent(new Event("focus")));
    await openList(/4 files changed/);
    expect(await note(/^list\.ts/)).toBe("Includes edits from before this chat");
    expect(await note(/^late\.ts/)).toBe("May include edits from before this chat");
    expect(await note(/^seen\.ts/)).toBeNull();
    expect(await note(/^old\.ts/)).toBeNull();

    // Another conversation in the same terminal: what was known isn't of it.
    tauri().fixture("chat_changes", { ...said(LIST, NEW), since: 2 });
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^late\.ts/ })).toBeNull());
    expect(await note(/^seen\.ts/)).toBe("May include edits from before this chat");
  });

  it("with files left out of the first reading, one not in it may include earlier edits", async () => {
    tauri().fixture("chat_changes", { ...said(GONE), whole: false });
    renderUi(<Shown tile={chat("Search")} />);
    await says(/1 file changed/);
    tauri().fixture("chat_changes", said(GONE, LIST));
    act(() => void window.dispatchEvent(new Event("focus")));
    await openList(/2 files changed/);
    fireEvent.click(screen.getByRole("button", { name: /^list\.ts/ }));
    expect(await screen.findByText("May include edits from before this chat")).toBeTruthy();
  });

  it("nothing left with the list open: it says so, and the way back stays", async () => {
    renderUi(<Shown tile={chat("Search")} />);
    await openList();
    tauri().fixture("chat_changes", said());
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(await screen.findByText("No files changed")).toBeTruthy();
    await openList("Close what changed");
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("a short list first, and all of it on a press", () => {
    const pressed = vi.fn();
    renderUi(<ChangedFiles label="Files" files={[LIST, KEYS, GONE]} limit={2} onPress={pressed} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Show all 3" }));
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /old\.ts/ }));
    expect(pressed).toHaveBeenCalledWith(GONE.path);
  });
});
