// 1.186.0: "Next one waiting for you" goes to the longest wait, in any
// project, and says when there is none.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InboxEvent, InboxFeed } from "../ipc";
import { goToNextWaiting, resetNextWaitingForTests } from "../store/nextWaiting";
import { useInbox } from "../store/inboxStore";
import { useTiles } from "../store/tileStore";
import { useToasts } from "../store/toastStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces } from "../store/workspaceStore";
import { boardWorkspace } from "./boardFixtures";
import { act, tauri } from "./render";

const NOW = Date.now();
const event = (id: string, workspaceId: string, at: number, over: Partial<InboxEvent> = {}): InboxEvent =>
  ({ id, kind: "review_needed", group: "needs_you", workspaceId, workspaceName: workspaceId, cardId: `card-${id}`, runId: null, title: id, detail: null, url: null, at, seenAt: null, seenEligible: true, ...over }) as InboxEvent;
const feed = (events: InboxEvent[]) => ({ generatedAt: NOW, windowDays: 28, events, costRollup: [], eligibilityProof: {} }) as unknown as InboxFeed;

function askingTile(workspaceId: string, since: number): string {
  const tile = useTiles.getState().addClaudeTile(workspaceId, "/x", { args: [] });
  useTiles.setState((s) => ({
    byWorkspace: {
      ...s.byWorkspace,
      [workspaceId]: {
        ...s.byWorkspace[workspaceId],
        tiles: s.byWorkspace[workspaceId].tiles.map((t) => (t.id === tile.id ? { ...t, question: "decision" as const, lastOutputAt: since } : t)),
      },
    },
  }));
  return tile.id;
}
const at = () => {
  const ws = useWorkspaces.getState().activeId!;
  return { ws, mode: useUi.getState().centerMode[ws], card: useUi.getState().selectedCardId[ws] ?? null, tile: useTiles.getState().byWorkspace[ws]?.expandedTileId ?? null };
};
const lastToast = () => useToasts.getState().toasts.slice(-1)[0];
const go = (now = NOW) => act(() => goToNextWaiting(now));

beforeEach(() => {
  resetNextWaitingForTests();
  tauri().allowUnhandled();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  act(() => {
    useWorkspaces.setState({ workspaces: ["a", "b", "c"].map((id) => ({ ...boardWorkspace, id, name: id })), activeId: "a" });
    useToasts.setState({ toasts: [] } as never);
  });
});

describe("Next one waiting for you", () => {
  it("goes to the longest wait in any project, then on, then round again", () => {
    act(() => useInbox.setState({ feed: feed([event("old", "b", NOW - 9 * 60_000), event("new", "a", NOW - 60_000)]) }));
    const tile = askingTile("c", NOW - 5 * 60_000);
    go();
    expect(at()).toMatchObject({ ws: "b", mode: "board", card: "card-old" });
    go(NOW + 1000);
    expect(at()).toMatchObject({ ws: "c", mode: "terminals", tile });
    go(NOW + 2000);
    expect(at()).toMatchObject({ ws: "a", card: "card-new" });
    go(NOW + 3000);
    expect(at()).toMatchObject({ ws: "b", card: "card-old" });
  });

  it("starts from the longest wait again after a pause", () => {
    act(() => useInbox.setState({ feed: feed([event("old", "b", NOW - 9 * 60_000), event("new", "a", NOW - 60_000)]) }));
    go();
    act(() => void useWorkspaces.setState({ activeId: "c" }));
    go(NOW + 6 * 60_000);
    expect(at()).toMatchObject({ ws: "b", card: "card-old" });
  });

  it("says when nothing waits, and names what else the Inbox has", () => {
    go();
    expect(lastToast()?.title).toBe("No session or card is waiting for you");
    act(() => useInbox.setState({ feed: feed([event("pr", "a", NOW, { kind: "pr_review", cardId: null })]) }));
    go();
    expect(lastToast()?.body).toBe("The Inbox has one other thing to answer.");
    expect(at().ws).toBe("a");
  });

  it("says when the only one is already open", () => {
    act(() => useInbox.setState({ feed: feed([event("one", "a", NOW)]) }));
    go();
    expect(at().card).toBe("card-one");
    go(NOW + 1000);
    expect(lastToast()?.title).toBe("Nothing else is waiting for you");
  });
});
