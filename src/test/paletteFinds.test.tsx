// 1.186.0: the palette finds open sessions by name and other projects' cards.
import { beforeEach, describe, expect, it } from "vitest";
import { CommandPalette } from "../components/CommandPalette";
import type { KanbanCard } from "../ipc";
import { useKanban } from "../store/kanbanStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces } from "../store/workspaceStore";
import { boardCard, boardWorkspace } from "./boardFixtures";
import { act, nextFrame, renderUi, screen, tauri, waitFor, within } from "./render";

const live = { vendor: "codex", bypass: false, ptyId: "p", sessionLost: false, startedAt: 1, snapshots: [] } as unknown as KanbanCard["builder"];
const cold: Record<string, KanbanCard[]> = {
  c: [
    boardCard("k1", { workspaceId: "c", title: "Invoice export", ghIssueNumber: 42 }),
    boardCard("k2", { workspaceId: "c", title: "Invoice archive", archived: true }),
  ],
};

async function palette(query: string) {
  const r = renderUi(<CommandPalette activeWorkspaceId="a" claudeAvailable onOpenInstalledSelfCheck={() => {}} />);
  act(() => useUi.getState().openPalette("commands"));
  await nextFrame();
  await r.user.type(screen.getByRole("textbox"), query);
  return r;
}
const options = () => within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent);

beforeEach(() => {
  tauri().allowUnhandled();
  tauri().fixture("fs_list_files_recursive", { paths: [], truncated: false });
  tauri().fixture("kanban_load", ({ workspaceId }: { workspaceId: string }) => cold[workspaceId] ?? []);
  act(() => {
    useWorkspaces.setState({ workspaces: ["a", "b", "c"].map((id) => ({ ...boardWorkspace, id, name: `Project ${id}` })), activeId: "a" });
    useKanban.setState({
      byWorkspace: {
        a: { cards: [], loaded: true },
        b: { cards: [boardCard("b1", { workspaceId: "b", title: "Rate limits", builder: live })], loaded: true },
      },
    } as never);
    const t = useTiles.getState().addClaudeTile("b", "/x", { args: [] });
    useTiles.setState((s) => ({
      byWorkspace: { ...s.byWorkspace, b: { ...s.byWorkspace.b, tiles: s.byWorkspace.b.tiles.map((x) => (x.id === t.id ? { ...x, label: "Walk rename" } : x)) } },
    }));
  });
});

describe("⌘K finds sessions and other projects' cards", () => {
  it("an open session by its name leads, and Enter opens it in its project", async () => {
    const r = await palette("walk ren");
    expect(options()[0]).toContain("Walk rename");
    expect(options()[0]).toContain("Claude · Project b");
    await r.user.keyboard("{Enter}");
    await waitFor(() => expect(useWorkspaces.getState().activeId).toBe("b"));
    expect(useUi.getState().centerMode.b).toBe("terminals");
  });

  it("a card's session and the card itself are both there", async () => {
    await palette("rate limits");
    const rows = options();
    expect(rows.some((x) => x?.includes("Codex, on its card · Project b"))).toBe(true);
    expect(within(screen.getByRole("listbox")).getByText("Cards in other projects")).toBeTruthy();
  });

  it("a card of a project not opened yet, by title or issue, never an archived one", async () => {
    const r = await palette("invoice");
    await waitFor(() => expect(options().some((x) => x?.includes("Invoice export"))).toBe(true));
    expect(options().some((x) => x?.includes("Invoice archive"))).toBe(false);
    // Reading it opens nothing: the project's board isn't loaded here.
    expect(useKanban.getState().byWorkspace.c).toBeUndefined();
    await r.user.clear(screen.getByRole("textbox"));
    await r.user.type(screen.getByRole("textbox"), "#42");
    await waitFor(() => expect(options()[0]).toContain("Project c · #42"));
    await r.user.keyboard("{Enter}");
    await waitFor(() => expect(useUi.getState().selectedCardId.c).toBe("k1"));
    expect(useWorkspaces.getState().activeId).toBe("c");
  });

  it("the open project's own card wins a tie, and what is read late never takes Enter from it", async () => {
    act(() => useKanban.setState((s) => ({ byWorkspace: { ...s.byWorkspace, a: { cards: [boardCard("mine", { workspaceId: "a", title: "Dark mode", ghIssueNumber: 42 })], loaded: true } } }) as never));
    let answer = () => {};
    tauri().fixture("kanban_load", (async ({ workspaceId }: { workspaceId: string }) => {
      await new Promise<void>((done) => (answer = done));
      return cold[workspaceId] ?? [];
    }) as never);
    const r = await palette("#42");
    const chosen = () => screen.getAllByRole("option", { selected: true })[0].textContent;
    expect(chosen()).toContain("Dark mode");
    act(() => answer());
    await waitFor(() => expect(options().some((x) => x?.includes("Project c · #42"))).toBe(true));
    expect(options()[0]).toContain("Dark mode");
    expect(chosen()).toContain("Dark mode");
    await r.user.keyboard("{Enter}");
    await waitFor(() => expect(useUi.getState().selectedCardId.a).toBe("mine"));
    expect(useWorkspaces.getState().activeId).toBe("a");
  });

  it.each([false, true])("a late card takes the choice from the way to search deeper only, and not once you moved (%s)", async (moved) => {
    let answer = () => {};
    tauri().fixture("kanban_load", (async ({ workspaceId }: { workspaceId: string }) => {
      await new Promise<void>((done) => (answer = done));
      return cold[workspaceId] ?? [];
    }) as never);
    const r = await palette("#42");
    const chosen = () => screen.getAllByRole("option", { selected: true })[0].textContent;
    expect(chosen()).toContain("in files");
    if (moved) await r.user.keyboard("{ArrowDown}");
    const before = chosen();
    act(() => answer());
    await waitFor(() => expect(options()[0]).toContain("Project c · #42"));
    if (moved) expect(chosen()).toBe(before);
    else await waitFor(() => expect(chosen()).toContain("Project c · #42"));
  });

  it("reads no board before something is typed", async () => {
    await palette(" ");
    expect(tauri().callsOf("kanban_load")).toHaveLength(0);
  });
});
