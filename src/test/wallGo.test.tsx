// Card 4.4: when nothing waits for the person in any project, the Wall's bar
// says so, in one quiet sentence, and only while it is surely true.
import { beforeEach, expect, it } from "vitest";
import { WallBarActions } from "../components/wallPage/WallBarActions";
import { WallPage } from "../components/wallPage/WallPage";
import type { InboxFeed } from "../ipc";
import { useCopies } from "../store/copiesStore";
import { useDoctor } from "../store/doctorStore";
import { useInbox } from "../store/inboxStore";
import { useKanban } from "../store/kanbanStore";
import { resetReopenAllForTests, useReopenAll } from "../store/reopenAll";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useTiles, type Tile } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { setWallOpen } from "../store/wallOpen";
import { loadWallPlaces } from "../store/wallPlaces";
import { useWorkspaces } from "../store/workspaceStore";
import { boardWorkspace } from "./boardFixtures";
import { act, renderUi, screen, tauri } from "./render";

const feed = { generatedAt: 0, windowDays: 28, events: [], costRollup: [], eligibilityProof: {} } as unknown as InboxFeed;
const WORKS: Partial<Tile> = { readiness: { running: true } as never };
const ASKS: Partial<Tile> = { question: "decision" };
const LIMIT: Partial<Tile> = { question: "usageLimit" };
const UNREAD: Partial<Tile> = { lastOutputAt: Date.now() - 60_000 };
/** `a`'s and `b`'s chats, by what each is at. */
const chats = (of: Record<string, Partial<Tile>[]>) =>
  act(() => {
    useTiles.setState({ byWorkspace: {} });
    for (const [ws, all] of Object.entries(of)) {
      all.forEach((_, i) => useTiles.getState().addClaudeTile(ws, "/x", { label: `${ws}${i}` }));
      useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [ws]: { ...s.byWorkspace[ws]!, tiles: s.byWorkspace[ws]!.tiles.map((t, i) => ({ ...t, ptyId: `p-${ws}${i}`, status: "running" as const, lastOutputAt: Date.now(), ...all[i] })) } } }));
    }
  });
const said = () => document.querySelector(".wall-page-bar")!.textContent!.match(/Nothing needs you.*\./)?.[0] ?? null;

beforeEach(async () => {
  resetReopenAllForTests();
  act(() => {
    useInbox.setState({ feed });
    useTiles.setState({ byWorkspace: {} });
    useCopies.setState({ byWorkspace: {} });
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
    setWallOpen("a", null);
    useDoctor.setState({ env: { path: "/usr/bin", shell: "/bin/zsh", claudePath: "/c", codexPath: null } } as never);
    useWorkspaces.setState({ workspaces: ["a", "b"].map((id) => ({ ...boardWorkspace, id, name: `Project ${id}`, cwd: `/${id}` })), activeId: "a" });
    useKanban.setState({ byWorkspace: { a: { cards: [], loaded: true } } } as never);
    useUi.setState({ centerMode: { a: "wall" }, selectedCardId: {} });
  });
  tauri().allowUnhandled();
  await loadWallPlaces();
});

it("counts the chats at work in every project, and says when they are in more than one", () => {
  renderUi(<WallPage workspaceId="a" />);
  expect(said()).toBeNull();
  chats({ a: [WORKS, WORKS] });
  expect(said()).toBe("Nothing needs you. 2 chats are working.");
  chats({ a: [WORKS], b: [WORKS, WORKS] });
  expect(said()).toBe("Nothing needs you. 3 chats are working in 2 projects.");
  // One line, whole in its tooltip, and not read out each time it changes.
  const line = screen.getByText(/^Nothing needs you/);
  expect([line.title, line.getAttribute("role")]).toEqual([line.textContent, null]);
});

it("says nothing while somebody waits, here or in another project, or before the Inbox is read", () => {
  renderUi(<WallPage workspaceId="a" />);
  chats({ a: [WORKS, ASKS] });
  expect(said()).toBeNull();
  chats({ a: [WORKS], b: [ASKS] });
  expect(said()).toBeNull();
  // A limit isn't counted, and still nobody can say nothing waits.
  chats({ a: [WORKS], b: [LIMIT] });
  expect(said()).toBeNull();
  // Its state can't be read: it may be asking.
  chats({ a: [WORKS], b: [UNREAD] });
  expect(said()).toBeNull();
  chats({ a: [WORKS] });
  expect(said()).not.toBeNull();
  // One of *For you*, read: the Inbox counts it no more, and it still waits.
  act(() => useInbox.setState({ feed: { ...feed, events: [{ id: "s", kind: "skill_needs_ok", group: "needs_you", workspaceId: "b", workspaceName: "b", cardId: null, runId: null, title: "Release checklist needs your OK", detail: null, url: null, at: 1, seenAt: 5, seenEligible: true }] } as never }));
  expect(said()).toBeNull();
  act(() => useInbox.setState({ feed }));
  expect(said()).not.toBeNull();
  act(() => useInbox.setState({ feed: null }));
  expect(said()).toBeNull();
});

it("is alone in the bar: not beside an open chat, nor while Resume all runs", () => {
  renderUi(<WallPage workspaceId="a" />);
  chats({ a: [WORKS] });
  expect(said()).not.toBeNull();
  act(() => setWallOpen("a", useTiles.getState().byWorkspace.a!.tiles[0].id));
  expect(said()).toBeNull();
  act(() => setWallOpen("a", null));
  expect(said()).not.toBeNull();
  act(() => useReopenAll.setState({ run: { queue: ["a"], asked: [], now: null, done: 0, total: 2, stopping: false } as never }));
  expect(said()).toBeNull();
});

it("never beside an orange tile, also of what the Inbox doesn't list", () => {
  const bar = (waits: boolean) => <div className="wall-page-bar"><WallBarActions workspaceId="a" items={[]} out={new Set()} waits={waits} now={Date.now()} /></div>;
  chats({ a: [WORKS] });
  const { rerender } = renderUi(bar(false));
  expect(said()).not.toBeNull();
  rerender(bar(true));
  expect(said()).toBeNull();
});
