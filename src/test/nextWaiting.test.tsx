// 1.186.0: "Next one waiting for you" goes to the session that waits
// now, then to the cards, in any project, and says when there is none.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InboxEvent, InboxFeed } from "../ipc";
import { goToNextWaiting, resetNextWaitingForTests } from "../store/nextWaiting";
import { useInbox } from "../store/inboxStore";
import { useTiles } from "../store/tileStore";
import { useToasts } from "../store/toastStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces } from "../store/workspaceStore";
import { setLeaveGuard } from "../lib/leaveGuard";
import { registerConfirmHost, useConfirmSheet } from "../store/confirmStore";
import { useKanban } from "../store/kanbanStore";
import { useUnsent } from "../store/unsentStore";
import { boardCard, boardWorkspace } from "./boardFixtures";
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
  it("goes to the session that waits now, then the cards, oldest first, in any project, then round again", () => {
    act(() => useInbox.setState({ feed: feed([event("old", "b", NOW - 9 * 60_000), event("new", "a", NOW - 60_000)]) }));
    const tile = askingTile("c", NOW - 5 * 60_000);
    go();
    expect(at()).toMatchObject({ ws: "c", mode: "terminals", tile });
    go(NOW + 1000);
    expect(at()).toMatchObject({ ws: "b", mode: "board", card: "card-old" });
    go(NOW + 2000);
    expect(at()).toMatchObject({ ws: "a", card: "card-new" });
    go(NOW + 3000);
    expect(at()).toMatchObject({ ws: "c", mode: "terminals", tile });
  });

  it("starts from the first again after a pause", () => {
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

  it("a card already on screen isn't opened again, and staying on a page skips nothing", () => {
    act(() => useInbox.setState({ feed: feed([event("old", "b", NOW - 9 * 60_000), event("new", "c", NOW - 60_000)]) }));
    let leave = () => {};
    setLeaveGuard((proceed) => ((leave = proceed), false));
    go();
    expect(at().ws).toBe("a");
    setLeaveGuard(null);
    go(NOW + 1000);
    expect(at()).toMatchObject({ ws: "b", card: "card-old" });
    void leave;
  });

  it("a card on screen whose Builder waits isn't gone to again", () => {
    act(() => {
      useUnsent.setState({ list: [{ id: "m", workspaceId: "a", sessionKey: "k", ptyId: "p", text: "t", origin: "fix", at: NOW - 5 }] as never });
      useKanban.setState({ byWorkspace: { a: { cards: [boardCard("k", { workspaceId: "a", builder: { vendor: "claude" } as never })], loaded: true } } } as never);
      useUi.getState().selectCard("a", "k", true);
    });
    go();
    expect(lastToast()?.title).toBe("Nothing else is waiting for you");
    act(() => useUnsent.setState({ list: [] }));
  });

  it("a message whose card is gone is read, not opened as a card", () => {
    const gone = registerConfirmHost();
    act(() => {
      useUnsent.setState({ list: [{ id: "m", workspaceId: "a", sessionKey: "gone", ptyId: "p", text: "the words", origin: "fix", at: NOW - 5 }] as never });
      useKanban.setState({ byWorkspace: { a: { cards: [], loaded: true } } } as never);
    });
    go();
    expect(at().card).not.toBe("gone");
    expect(useConfirmSheet.getState().queue[0]?.text).toBe("the words");
    gone();
    act(() => useUnsent.setState({ list: [] }));
  });

  it("says when the only one is already open", () => {
    act(() => useInbox.setState({ feed: feed([event("one", "a", NOW)]) }));
    go();
    expect(at().card).toBe("card-one");
    go(NOW + 1000);
    expect(lastToast()?.title).toBe("Nothing else is waiting for you");
  });
});
