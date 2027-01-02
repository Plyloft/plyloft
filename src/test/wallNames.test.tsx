// Card 3.6: the files a Claude chat of the Wall names in its conversation can
// be pressed. The disk, the screen and what is in view are given here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Tile } from "../components/Tile";
import type { ShellEnvInfo } from "../ipc";
import { registerTileScreen, type TileScreenNow } from "../lib/tileScreen";
import type { WallChatItem } from "../lib/wallChat";
import { useEditor } from "../store/editorStore";
import { useTiles } from "../store/tileStore";
import { useToasts } from "../store/toastStore";
import { useUi } from "../store/uiStore";
import { resetBackForTests, useWallChatView } from "../store/wallChatView";
import { useWorkspaces } from "../store/workspaceStore";
import { act, fireEvent, renderUi, screen, waitFor } from "./render";

vi.mock("../components/Terminal", () => ({ Terminal: () => <textarea className="xterm-helper-textarea" aria-label="terminal" /> }));

const P = "/w/notes";
const COPY = `${P}/.plyloft-worktrees/copy-a`;
const SCREEN: TileScreenNow = {
  tail: "", blockTail: "", promptIdle: true, draft: false, working: false, decision: false, overlay: false, readyBox: true, boxDrawn: true,
  lastOutputAt: 0, lastInputAt: 0, holds: () => null,
};
const said = (id: string, text: string): WallChatItem => ({ kind: "assistant", id, text, done: true, isError: false });

/** What is in view: nothing until a test says so. */
let watched: Map<Element, (yes: boolean) => void>;
class View {
  constructor(private told: (e: unknown[]) => void) {}
  observe(el: Element) { watched.set(el, (yes) => this.told([{ target: el, isIntersecting: yes }])); }
  unobserve(el: Element) { watched.delete(el); }
  disconnect() { watched.clear(); }
}
const see = (el: Element, yes = true) => act(() => watched.get(el)?.(yes));
/** The message, then what is in it. */
async function look(at: Element, yes = true) {
  see(at, yes);
  for (const el of [...at.querySelectorAll("*")]) see(el, yes);
  await act(() => new Promise<void>((r) => setTimeout(r, 160)));
}

/** What the backend says each path is; the rest are no file. */
let disk: Record<string, string>;
let items: WallChatItem[];
let screenNow: TileScreenNow;
let went: unknown[];
const line = (e: Event) => { e.preventDefault(); went.push((e as CustomEvent).detail); };

beforeEach(() => {
  watched = new Map();
  vi.stubGlobal("IntersectionObserver", View);
  disk = { "src/App.tsx": `${P}/src/App.tsx`, "notes.md": `${P}/notes.md` };
  screenNow = SCREEN;
  went = [];
  window.addEventListener("atelier:goto-line", line);
  resetBackForTests();
  act(() => {
    useWallChatView.setState({ byTile: {} });
    useTiles.setState({ byWorkspace: {} });
    useEditor.setState({ byWorkspace: {} });
    useToasts.setState({ toasts: [] });
    useWorkspaces.setState({ workspaces: [{ id: "w", name: "Notes", cwd: P, createdAt: 0, lastOpenedAt: 0, openFiles: [], activeFile: null }], activeId: "w" });
    useUi.setState({ centerMode: { w: "wall" }, readingPanel: {} });
  });
});
afterEach(() => {
  window.removeEventListener("atelier:goto-line", line);
  vi.unstubAllGlobals();
});

async function open(talk: WallChatItem[], cwd = P) {
  items = talk;
  const { id } = useTiles.getState().addClaudeTile("w", cwd);
  act(() => {
    useTiles.getState().setPtyId(id, "pty-1");
    useTiles.setState((s) => ({ byWorkspace: { w: { ...s.byWorkspace.w, tiles: s.byWorkspace.w.tiles.map((t) => ({ ...t, status: "running" as const })) } } as never }));
  });
  registerTileScreen(id, () => screenNow);
  const tile = useTiles.getState().byWorkspace.w!.tiles[0];
  const view = renderUi(<Tile tile={tile} env={{ claudePath: "/c" } as unknown as ShellEnvInfo} workspaceCwd={P} hidden={false} place="front" />, {
    fixtures: {
      wall_chat_read: () => ({ conversation: "c1", whole: true, items, earlier: 0 }),
      terminal_link_target: ({ path }: { path: string }) => disk[path] ?? null,
      fs_read_text_file: () => "one\ntwo\n",
    },
  });
  view.tauri.allowUnhandled();
  await waitFor(() => expect(document.querySelectorAll("[data-ply-markdown]").length).toBe(talk.filter((t) => t.kind === "assistant").length));
  const asked = () => view.tauri.callsOf("terminal_link_target").map((c) => (c.args as { path: string }).path);
  return { ...view, id, asked };
}
const words = () => [...document.querySelectorAll<HTMLElement>(".wall-chat-file")].map((e) => e.textContent);
const message = (i = 0) => document.querySelectorAll<HTMLElement>("[data-ply-markdown]")[i];
const file = (name: string) => screen.getByRole("button", { name });

describe("the files a chat names", () => {
  it("can be pressed when they are there, and open beside the chat at their line", async () => {
    const { user, id } = await open([said("a", "I changed `src/App.tsx:2` and notes.md, not gone.ts.")]);
    await look(message());
    expect(words()).toEqual(["src/App.tsx:2", "notes.md"]);
    expect(message().textContent).toContain("I changed src/App.tsx:2 and notes.md, not gone.ts.");
    await user.click(file("Open App.tsx, line 2"));
    await waitFor(() => expect(useUi.getState().readingPanel.w).toMatchObject({ filesOf: id, path: `${P}/src/App.tsx`, named: true }));
    await waitFor(() => expect(went).toEqual([{ workspaceId: "w", path: `${P}/src/App.tsx`, line: 2, col: undefined, focus: false }]));
  });

  it("open from the keyboard too, once for a key held down", async () => {
    const { tauri } = await open([said("a", "See notes.md")]);
    await look(message());
    const el = file("Open notes.md");
    el.focus();
    fireEvent.keyDown(el, { key: "Enter" });
    fireEvent.keyDown(el, { key: "Enter", repeat: true });
    await waitFor(() => expect(useUi.getState().readingPanel.w).toMatchObject({ path: `${P}/notes.md` }));
    expect(tauri.callsOf("fs_read_text_file")).toHaveLength(1);
    // Space doesn't move the conversation.
    expect(fireEvent.keyDown(el, { key: " " })).toBe(false);
  });

  it("aren't looked up until they are in view, each once, and only those in view are stops of the keyboard", async () => {
    const { asked } = await open([said("a", "notes.md and notes.md"), said("b", "src/App.tsx")]);
    await look(message(0));
    expect(asked()).toEqual(["notes.md"]);
    await look(message(1));
    expect(asked()).toEqual(["notes.md", "src/App.tsx"]);
    await look(message(0), false);
    expect([...document.querySelectorAll<HTMLElement>(".wall-chat-file")].map((e) => e.tabIndex)).toEqual([-1, -1, 0]);
  });

  it("passed by while scrolling aren't looked up", async () => {
    const { asked } = await open([said("a", "notes.md")]);
    const p = message().querySelector("p")!;
    see(message());
    see(p);
    see(p, false);
    await act(() => new Promise<void>((r) => setTimeout(r, 160)));
    expect(asked()).toEqual([]);
  });

  it("are at most six questions to the disk at once", async () => {
    const { asked, tauri } = await open([said("a", Array.from({ length: 10 }, (_, i) => `f${i}.ts`).join(" "))]);
    const go: (() => void)[] = [];
    tauri.fixture("terminal_link_target", () => new Promise((r) => go.push(() => r(null))));
    await look(message());
    expect(asked()).toHaveLength(6);
    await act(async () => go.splice(0).forEach((f) => f()));
    await waitFor(() => expect(asked()).toHaveLength(10));
  });

  it("elsewhere stay words: the project's file from a copy, a network path, a way up", async () => {
    disk = { "notes.md": `${COPY}/notes.md`, "linked.md": `${P}/notes.md`, "../up.md": `${P}/up.md`, "//host/a.ts": `${P}/a.ts` };
    const { asked } = await open([said("a", "notes.md linked.md ../up.md `//host/a.ts` `../up.md`")], COPY);
    await look(message());
    expect(words()).toEqual(["notes.md"]);
    expect(asked()).toEqual(["notes.md", "linked.md"]);
  });

  it("what the chat writes is text: no HTML, no link of its own, nothing in shown code", async () => {
    disk["evil.ts"] = `${P}/evil.ts`;
    const { asked } = await open([said("a", 'Read [notes.md](evil.ts) and [the site](https://x.test/notes.md)\n\n<span class="wall-chat-file" role="button" aria-label="Open x" tabindex="0">x</span> <em class="cbtn" role="button" aria-label="Open App.tsx" tabindex="0">y</em>\n\n```\nnotes.md\n```')]);
    expect(message().querySelector('a:not([href^="https"])')).toBeNull();
    await look(message());
    expect(asked()).toEqual(["notes.md"]);
    // Nor the name it drew itself.
    expect(words()).toEqual(["notes.md"]);
    expect(message().textContent).toContain("x y");
    expect(message().querySelector("em")!.attributes).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /Open (x|App)/ })).toBeNull();
  });

  it("shown code in a list, and a web link named like a file, stay as they are", async () => {
    const { asked } = await open([said("a", "- so:\n\n  ```\n  notes.md\n  ```\n- [src/App.tsx](https://x.test/a)")]);
    await look(message());
    expect(message().querySelector("li pre")!.textContent).toBe("notes.md\n");
    expect(asked()).toEqual([]);
    expect(words()).toEqual([]);
  });

  it("gone since, it is said and the name is text again", async () => {
    const { user } = await open([said("a", "notes.md")]);
    await look(message());
    disk = {};
    await user.click(file("Open notes.md"));
    await waitFor(() => expect(words()).toEqual([]));
    expect(message().textContent?.trim()).toBe("notes.md");
    expect(useToasts.getState().toasts.map((t) => t.title)).toEqual(["That file isn’t there any more"]);
    expect(useUi.getState().readingPanel.w).toBeUndefined();
  });

  it("made after it was named, it can be pressed once Claude is done", async () => {
    screenNow = { ...SCREEN, working: true, promptIdle: false };
    disk = {};
    await open([said("a", "I’ll write plan.md")]);
    await look(message());
    expect(words()).toEqual([]);
    disk = { "plan.md": `${P}/plan.md` };
    screenNow = SCREEN;
    await waitFor(() => expect(words()).toEqual(["plan.md"]));
  });

  it("a press that ends a selection opens nothing", async () => {
    await open([said("a", "notes.md is here")]);
    await look(message());
    getSelection()!.selectAllChildren(message());
    fireEvent.click(file("Open notes.md"));
    await act(async () => {});
    expect(useUi.getState().readingPanel.w).toBeUndefined();
    getSelection()!.removeAllRanges();
  });

  it("a tool's file elsewhere never opens another of the same name here", async () => {
    disk = { "docs/notes.md": `${P}/docs/notes.md` };
    const { asked } = await open([{ kind: "tool", id: "t", name: "Read", detail: "/other/My docs/notes.md", outcome: "done" }]);
    await screen.findByText("Read notes.md");
    await look(document.querySelector("[data-whole]")!);
    expect(asked()).toEqual(["/other/My docs/notes.md"]);
    expect(words()).toEqual([]);
  });

  it("part of a name in bold isn't the file of that part, but a line's end is an end", async () => {
    disk["App.tsx"] = `${P}/App.tsx`;
    await open([said("a", "src/**App.tsx** and\nnotes.md  \nnext")]);
    await look(message());
    expect(words()).toEqual(["notes.md"]);
  });

  it("of a list inside a list, the keyboard stops only at the items in view", async () => {
    await open([said("a", "- notes.md\n  - src/App.tsx")]);
    await look(message());
    const [outer, inner] = message().querySelectorAll("li");
    see(inner, false);
    see(outer, false);
    see(outer);
    expect([...document.querySelectorAll<HTMLElement>(".wall-chat-file")].map((e) => e.tabIndex)).toEqual([0, -1]);
  });

  it("what the person is selecting is left alone until it is in view again", async () => {
    await open([said("a", "notes.md is here")]);
    getSelection()!.selectAllChildren(message().querySelector("p")!);
    await look(message());
    expect(words()).toEqual([]);
    getSelection()!.removeAllRanges();
    await look(message());
    expect(words()).toEqual(["notes.md"]);
  });

  it("the file a tool read can be pressed in the opened line, spaces and all", async () => {
    disk = { [`${P}/My notes.md`]: `${P}/My notes.md` };
    const { user } = await open([{ kind: "tool", id: "t", name: "Read", detail: `${P}/My notes.md`, outcome: "failed" }]);
    await user.click(await screen.findByText("Read My notes.md · 1 failed"));
    const el = document.querySelector("[data-whole]")!;
    expect(el.closest("li")!.textContent).toBe(`Read: ${P}/My notes.md (failed)`);
    await look(el);
    expect(words()).toEqual([`${P}/My notes.md`]);
  });

  it("the end of a path too long to keep names no file, nor does a kept copy's name", async () => {
    // A file of the folder has the same end as the one Claude read elsewhere.
    disk["…/src/App.tsx"] = disk["/src/App.tsx"] = `${P}/src/App.tsx`;
    disk["note.md"] = `${P}/note.md`;
    const did = (id: string, name: string, detail: string): WallChatItem => ({ kind: "tool", id, name, detail, outcome: "done" });
    await open([did("t1", "Read", "…/src/App.tsx"), did("t2", "Grep", "…/src/App.tsx"), did("t3", "Read", "/c/dropped/b54b78ce-75c4-4a5b-9b99-bc2b82693569-note.md"), did("t4", "Read", "src/App.tsx")]);
    fireEvent.click(document.querySelector(".wall-chat-line summary")!);
    const rows = [...document.querySelectorAll<HTMLElement>(".wall-chat-line details li")];
    for (const el of rows) await look(el);
    expect(rows.map((el) => [el.textContent, el.querySelectorAll("[role=button]").length])).toEqual([
      ["Read: …/src/App.tsx", 0], ["Grep: …/src/App.tsx", 0], ["Read: note.md", 0], ["Read: src/App.tsx", 1],
    ]);
  });
});
