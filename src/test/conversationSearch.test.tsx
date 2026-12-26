// 1.188.0: ⌘⇧H also finds past Claude and Codex chats by what was said in
// them — streamed, masked, dropped when the search closes — and opens one as
// History does (its tile, or Resume with the same checks).
import { describe, expect, it } from "vitest";
import { CommandPalette } from "../components/CommandPalette";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { useKanban } from "../store/kanbanStore";
import { useTiles } from "../store/tileStore";
import { useToasts } from "../store/toastStore";
import { useUi } from "../store/uiStore";
import type { ConversationHit, ConversationSearchDone } from "../lib/conversationSearch";
import { foundChat } from "../lib/foundChat";
import { chatToOpen } from "../store/openConversationHit";
import type { ShellEnvInfo } from "../ipc";
import { act, nextFrame, renderUi, screen, tauri, waitFor, within } from "./render";

const ws = (id: string, name: string): Workspace => ({
  id,
  name,
  cwd: `/code/${id}`,
  createdAt: 1,
  lastOpenedAt: 1,
  openFiles: [],
  activeFile: null,
});
const env = { claudePath: "/bin/claude", codexPath: "/bin/codex", codexHealthy: true } as ShellEnvInfo;

async function open(fixtures: Record<string, unknown> = {}) {
  tauri().allowUnhandled();
  for (const [name, answer] of Object.entries({
    history_search_start: null,
    history_search_cancel: null,
    conversation_search_start: null,
    conversation_search_cancel: null,
    terminal_sessions_history_all: { sessions: [], unreadable: [] },
    terminal_resume_check: { kind: "ready" },
    ai_accounts_list: [],
    ...fixtures,
  })) {
    tauri().fixture(name, answer as never);
  }
  act(() => {
    useWorkspaces.setState({ workspaces: [ws("l", "Lark"), ws("v", "Vega")], activeId: "l" });
    useKanban.setState({ byWorkspace: {} } as never);
  });
  const r = renderUi(<CommandPalette activeWorkspaceId="l" claudeAvailable env={env} onOpenInstalledSelfCheck={() => {}} />);
  act(() => useUi.getState().openPalette("history"));
  await nextFrame();
  return r;
}

const last = <T,>(all: readonly T[]): T => all[all.length - 1];
const dialog = () => screen.getByRole("dialog", { name: "Search" });
const field = () => within(dialog()).getByRole("textbox", { name: "Search" });
const started = () => tauri().callsOf("conversation_search_start");
const lastId = () => (last(started()).args as { searchId: number }).searchId;

async function type(r: Awaited<ReturnType<typeof open>>, words: string) {
  const before = started().length;
  await r.user.type(field(), words);
  await waitFor(() => expect(started().length).toBeGreaterThan(before));
}

const hit = (over: Partial<ConversationHit> = {}): ConversationHit => ({
  searchId: lastId(),
  kind: "claude",
  cliSessionId: "c-1",
  workspaceId: "l",
  cwd: "/code/l",
  inCopy: false,
  title: "Dark mode",
  titleSource: "cli",
  who: "you",
  excerpt: "Please move the toggle to the header",
  moreBefore: false,
  moreAfter: false,
  saidAt: Date.now() - 3 * 86_400_000,
  updatedAt: Date.now(),
  account: null,
  livePtyId: null,
  ...over,
});
const emitHit = (over: Partial<ConversationHit> = {}) => act(() => tauri().emit("conversation-search://hit", hit(over)));
const emitDone = (over: Partial<ConversationSearchDone> = {}) =>
  act(() =>
    tauri().emit("conversation-search://done", {
      searchId: lastId(), status: "completed", total: 1, unread: 0, folderUnread: false, ...over,
    }),
  );
const historyDone = (status = "completed") => act(() => tauri().emit("history://done", { status, message: null, total: 0 }));
const line = () => within(dialog()).getByRole("status").textContent;

describe("⌘⇧H in past chats", () => {
  it("shows a chat as it is found: who said it, the words, which AI and when", async () => {
    const r = await open();
    await type(r, "toggle");
    expect(last(started()).args).toMatchObject({ query: "toggle", scope: { kind: "workspace", workspaceId: "l" } });
    historyDone();
    expect(line()).toBe("Searching your chats…");
    emitHit();
    const row = within(dialog()).getByRole("button", { name: /Dark mode/ });
    expect(row.textContent).toContain("You: “Please move the toggle to the header”");
    expect(row.textContent).toContain("Claude · 3d ago");
    expect(row.textContent).not.toContain("Lark");
    emitDone();
    expect(line()).toBe("1 result");
  });

  it("names the project over all of them, and the account when there is more than one", async () => {
    const r = await open({
      ai_accounts_list: [
        { id: null, name: "Main", isCurrent: true, signedIn: "yes" },
        { id: "a1", name: "Work", isCurrent: false, signedIn: "yes" },
      ],
    });
    await r.user.click(within(dialog()).getByRole("button", { name: "All workspaces" }));
    await type(r, "toggle");
    emitHit({ workspaceId: "v", account: "a1", who: "ai" });
    const row = await within(dialog()).findByRole("button", { name: /Dark mode/ });
    await waitFor(() => expect(row.textContent).toContain("Claude · Work · Vega · 3d ago"));
    expect(row.textContent).toContain("Claude: “");
  });

  it("never shows what looks like a secret", async () => {
    const r = await open();
    await type(r, "deploy");
    emitHit({ excerpt: "deploy with API_TOKEN=hunter2hunter2 now", title: "password=hunter2hunter2" });
    const row = within(dialog()).getByRole("button", { name: /deploy with/ });
    expect(row.outerHTML).not.toContain("hunter2");
    expect(row.textContent).toContain("•••");
  });

  it("keeps the words of the search that found a chat while others are typed", async () => {
    const r = await open();
    await type(r, "toggle");
    emitHit({ excerpt: `toggle first ${"word ".repeat(200)} navigation last` });
    const said = () => within(dialog()).getByRole("button", { name: /Dark mode/ }).textContent;
    const before = said();
    expect(before).toContain("toggle first");
    const searches = started().length;
    await r.user.type(field(), " navigation");
    expect(started().length).toBe(searches);
    expect(said()).toBe(before);
  });

  it("numbers its searches upwards, also after the window is loaded again, and stops only its own", async () => {
    const r = await open();
    await type(r, "toggle");
    const id = lastId();
    expect(id).toBeGreaterThan(1_600_000_000_000);
    await type(r, "s");
    expect(lastId()).toBeGreaterThan(id);
    act(() => useUi.getState().closePalette());
    expect(last(tauri().callsOf("conversation_search_cancel")).args).toEqual({ searchId: lastId() });
  });

  it("opens a chat without holding on to what was said in it", async () => {
    await type(await open(), "words");
    const found = foundChat(hit({ excerpt: "the words" }), "words");
    expect(found.said).toBe("the words");
    expect(found).not.toHaveProperty("excerpt");
    expect(JSON.stringify(chatToOpen(found))).not.toContain("the words");
  });

  it("drops what an older search still sends, and everything when it closes", async () => {
    const r = await open();
    await type(r, "tog");
    const old = lastId();
    emitHit();
    await type(r, "gle");
    expect(within(dialog()).queryByRole("button", { name: /Dark mode/ })).toBeNull();
    emitHit({ searchId: old });
    expect(within(dialog()).queryByRole("button", { name: /Dark mode/ })).toBeNull();
    emitHit();
    const last = lastId();
    const cancels = tauri().callsOf("conversation_search_cancel").length;
    act(() => useUi.getState().closePalette());
    expect(tauri().callsOf("conversation_search_cancel").length).toBe(cancels + 1);
    act(() => useUi.getState().openPalette("history"));
    await nextFrame();
    act(() => tauri().emit("conversation-search://hit", hit({ searchId: last })));
    expect(within(dialog()).queryByRole("button", { name: /Dark mode/ })).toBeNull();
  });

  it("stops when the words are taken away", async () => {
    const r = await open();
    await type(r, "toggle");
    emitHit();
    const cancels = tauri().callsOf("conversation_search_cancel").length;
    await r.user.clear(field());
    await waitFor(() => expect(tauri().callsOf("conversation_search_cancel").length).toBeGreaterThan(cancels));
    expect(within(dialog()).queryByRole("button", { name: /Dark mode/ })).toBeNull();
  });

  it("works without ripgrep, and says what couldn't be read", async () => {
    const r = await open();
    await type(r, "toggle");
    historyDone("noRipgrep");
    emitHit();
    emitDone({ unread: 2, folderUnread: true });
    expect(line()).toMatch(/^1 chat matches\. .*Cards and runs weren't searched: they need ripgrep \(.*install.*ripgrep.*\)\.$/);
    expect(useToasts.getState().toasts).toHaveLength(0);
    expect(line()).toContain("Plyloft couldn't read all of 2 chats, so some may be missing here.");
    expect(line()).toContain("Plyloft couldn't open a folder of chats, so those weren't searched.");
  });

  it("says in one quiet line that ripgrep is missing, with no notice, while it searches and when nothing matches", async () => {
    const r = await open();
    await type(r, "toggle");
    historyDone("noRipgrep");
    expect(line()).toMatch(/^Searching your chats… Cards and runs weren't searched: they need ripgrep/);
    emitDone({ total: 0 });
    expect(line()).toMatch(/^No chat matches\. Cards and runs weren't searched: they need ripgrep/);
    expect(useToasts.getState().toasts).toHaveLength(0);
  });

  it("says no matches only once the chats were searched too", async () => {
    const r = await open();
    await type(r, "toggle");
    historyDone();
    expect(within(dialog()).queryByText("No matches.")).toBeNull();
    emitDone({ total: 0 });
    expect(within(dialog()).getByText("No matches.")).toBeTruthy();
  });

  it("resumes a chat where it ran, on its account, after the same check", async () => {
    const r = await open();
    await type(r, "toggle");
    emitHit({ workspaceId: "v", cwd: "/code/v", account: "a1" });
    await r.user.click(within(dialog()).getByRole("button", { name: /Dark mode/ }));
    await waitFor(() => expect(useTiles.getState().byWorkspace.v?.tiles).toHaveLength(1));
    expect(last(tauri().callsOf("terminal_resume_check")).args).toMatchObject({
      kind: "claude", cliSessionId: "c-1", cwd: "/code/v", account: "a1",
    });
    expect(useTiles.getState().byWorkspace.v!.tiles[0]).toMatchObject({ kind: "claude", args: ["--resume", "c-1"], account: "a1" });
    expect(useUi.getState().palette.open).toBe(false);
  });

  it("says why a chat can't be opened, and offers the way on there is", async () => {
    const r = await open({ terminal_resume_check: { kind: "folderGone" } });
    await type(r, "toggle");
    emitHit({ kind: "codex", inCopy: true, cwd: "/code/l/.plyloft-worktrees/copy-1" });
    await r.user.click(within(dialog()).getByRole("button", { name: /Dark mode/ }));
    await waitFor(() => expect(useToasts.getState().toasts).toHaveLength(1));
    const toast = useToasts.getState().toasts[0];
    expect(toast.title).toBe("This chat wasn't opened");
    expect(toast.action?.label).toBe("Resume in the project folder");
    tauri().fixture("terminal_resume_check", { kind: "ready" });
    act(() => toast.action!.onClick());
    await waitFor(() => expect(useTiles.getState().byWorkspace.l?.tiles).toHaveLength(1));
    expect(last(tauri().callsOf("terminal_resume_check")).args).toMatchObject({ cwd: "/code/l" });
    // Said to Codex, which else asks with the folder that is gone chosen.
    expect(useTiles.getState().byWorkspace.l!.tiles[0].args).toEqual(["resume", "c-1", "-C", "/code/l"]);
  });
});
