// QoL 1.168 (Challenger 3, 4): one gate for every notification the window
// sends, and what a click on one does — through the stores, as the app runs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWaitingNotifier } from "../store/waitingNotifier";
import { gatedNotify } from "../store/notifyGate";
import { onWindowFront, startNotifyTargets } from "../store/notifyTargetOpen";
import { setNotificationAccessCache } from "../store/notificationAccessCache";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { useSettings } from "../store/settingsStore";
import { useBuilder } from "../store/builderStore";
import { useUi } from "../store/uiStore";
import { useToasts } from "../store/toastStore";
import { useTiles, type Tile } from "../store/tileStore";
import { armTarget, tileNotifyIdentity } from "../lib/notifyTarget";
import { act } from "./render";
import { tauri } from "./tauri";

const sent: string[] = [];
class FakeNotification {
  static permission = "granted";
  constructor(title: string) {
    sent.push(title);
  }
}
const ws = (id: string, name: string): Workspace => ({ id, name, cwd: `/code/${name}`, createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null });

async function settle() {
  await act(async () => {
    await vi.dynamicImportSettled();
    await new Promise((r) => setTimeout(r, 0));
  });
}

const card = (cardId: string) => ({ kind: "card" as const, workspaceId: "b", cardId, name: `Card ${cardId}` });

function seedWaitingTile(kind: Tile["kind"] = "codex"): Tile {
  const t0 = Date.now() - 600_000;
  const tile: Tile = {
    id: "t1", workspaceId: "b", kind, ptyId: "p1", label: "Lark PPC", cwd: "/tmp",
    startedAt: t0, status: "running", pendingClose: false, expanded: false,
    cliSessionId: "conversation-1", codexTurnSeen: kind === "codex", account: kind === "claude" ? "secondary" : undefined,
    readiness: { lastOutputAt: t0 + 120_000, matcherIdle: true, leftReadyAt: t0 + 60_000 },
    submittedAt: t0 + 60_000,
  };
  useTiles.setState({ byWorkspace: { b: { tiles: [tile], expandedTileId: null, detailTileId: null } } });
  return tile;
}

const offer = () => useToasts.getState().toasts.find((t) => t.title === "From the notification: Lark PPC");

async function notifyWaitingTile(kind: Tile["kind"] = "codex") {
  vi.spyOn(document, "hasFocus").mockReturnValue(false);
  setNotificationAccessCache("allowed");
  const step = createWaitingNotifier();
  step(Date.now());
  const tile = seedWaitingTile(kind);
  step(Date.now());
  await settle();
  expect(sent).toHaveLength(1);
  return tile;
}

describe("notifications from the window", () => {
  beforeEach(() => {
    sent.length = 0;
    vi.stubGlobal("Notification", FakeNotification);
    tauri().fixture("notification_send", ({ title }: Record<string, unknown>) => { sent.push(String(title)); });
    const s = useSettings.getState().settings;
    useSettings.setState({ settings: { ...s, behavior: { ...s.behavior, notifyOnSessionWaiting: true, notifyOnAgentDone: true } } });
    act(() => useWorkspaces.setState({ workspaces: [ws("a", "alpha"), ws("b", "beta")], activeId: "a" }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("a click within 20 s opens the card; later, a toast offers it", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    tauri().allowUnhandled();
    setNotificationAccessCache("allowed");
    const t0 = Date.now();
    gatedNotify({ cardKey: "b::c1", title: "Ready to ship", body: "beta · Card c1", target: card("c1") }, t0);
    await settle();
    expect(sent).toEqual(["Ready to ship"]);
    act(() => onWindowFront(Date.now() + 5_000));
    expect(useWorkspaces.getState().activeId).toBe("b");
    expect(useUi.getState().selectedCardId.b).toBe("c1");

    gatedNotify({ cardKey: "b::c2", title: "Changes requested", body: "beta · Card c2", target: card("c2") });
    await settle();
    act(() => onWindowFront(Date.now() + 60_000));
    expect(useUi.getState().selectedCardId.b).toBe("c1");
    expect(useToasts.getState().toasts[0]?.title).toBe("From the notification: Card c2");
  });

  it("1.181.0: with Settings or a sheet open, a click within 20 s is offered in the toast and no tile opens behind it", () => {
    // Only the last step, with nothing on top, moves to the tile's workspace
    // (`workspace_set_active`); the steps behind Settings and a sheet don't.
    tauri().allowUnhandled();
    const tile = { kind: "tile" as const, workspaceId: "b", tileId: "t1", name: "Lark PPC", identity: tileNotifyIdentity(seedWaitingTile()) };
    const expanded = () => useTiles.getState().byWorkspace.b?.expandedTileId ?? null;
    const offered = () => useToasts.getState().toasts.some((t) => t.title === "From the notification: Lark PPC");
    act(() => {
      useToasts.setState({ toasts: [] });
      useUi.getState().setSettingsOverlayOpen(true);
    });
    const t0 = Date.now();
    armTarget(tile, t0);
    act(() => onWindowFront(t0 + 5_000));
    expect(expanded()).toBeNull();
    expect(useWorkspaces.getState().activeId).toBe("a");
    expect(useUi.getState().settingsOverlayOpen).toBe(true);
    expect(offered()).toBe(true);

    // A sheet the person can see: the same.
    act(() => {
      useUi.getState().setSettingsOverlayOpen(false);
      useToasts.setState({ toasts: [] });
    });
    const sheet = document.createElement("div");
    sheet.className = "ux-sheet-backdrop";
    vi.spyOn(sheet, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    document.body.appendChild(sheet);
    armTarget(tile, t0);
    act(() => onWindowFront(t0 + 5_000));
    expect(expanded()).toBeNull();
    expect(useWorkspaces.getState().activeId).toBe("a");
    expect(offered()).toBe(true);
    sheet.remove();

    // Nothing on top: the click opens the tile, as before.
    act(() => useToasts.setState({ toasts: [] }));
    armTarget(tile, t0);
    act(() => onWindowFront(t0 + 5_000));
    expect(expanded()).toBe("t1");
    expect(offered()).toBe(false);
    act(() => useTiles.setState({ byWorkspace: {} }));
  });

  it("arms nothing when the system doesn't let notifications through, or the person is in Plyloft", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    setNotificationAccessCache("unknown");
    gatedNotify({ cardKey: "b::c1", title: "Ready to ship", body: "x", target: card("c1") });
    await settle();
    act(() => onWindowFront(Date.now() + 1_000));
    expect(useUi.getState().selectedCardId.b).toBeUndefined();

    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    setNotificationAccessCache("allowed");
    gatedNotify({ cardKey: "b::c3", title: "Ready to ship", body: "x", target: card("c3") });
    await settle();
    act(() => onWindowFront(Date.now() + 1_000));
    expect(useUi.getState().selectedCardId.b).toBeUndefined();
  });

  it("one card is told once whichever notifier tells it; a finishing Builder isn't", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const step = createWaitingNotifier();
    step(Date.now());
    gatedNotify({ cardKey: "b::k1", title: "Ready to ship", body: "beta · Login", target: card("k1") });
    act(() => useBuilder.setState({ byCard: { k1: { workspaceId: "b", vendor: "claude", startedAt: 1, turnIdle: true, pending: [] } as never } }));
    step(Date.now());
    await settle();
    expect(sent).toEqual(["Ready to ship"]);

    sent.length = 0;
    const again = createWaitingNotifier();
    again(Date.now());
    act(() =>
      useBuilder.setState({
        byCard: { k2: { workspaceId: "b", vendor: "claude", startedAt: 1, turnIdle: true, pending: [] } as never },
        selfCheck: { k2: {} as never },
      }),
    );
    again(Date.now());
    await settle();
    expect(sent).toEqual([]);
  });

  it("a real waiting tile notification opens the same conversation after a rename", async () => {
    tauri().allowUnhandled();
    const tile = await notifyWaitingTile();
    useTiles.getState().setTitleLabel(tile.id, "New label", "user");
    act(() => onWindowFront(Date.now() + 5_000));
    expect(useWorkspaces.getState().activeId).toBe("b");
    expect(useTiles.getState().byWorkspace.b.expandedTileId).toBe(tile.id);
  });

  it.each(["new", "resume", "restart", "remove", "workspace removal", "Claude account change", "CLI session change"])(
    "an old notification cannot auto-open a tile after %s", async (change) => {
      tauri().allowUnhandled();
      const tile = await notifyWaitingTile(change === "Claude account change" ? "claude" : "codex");
      const tiles = useTiles.getState();
      if (change === "new") tiles.markCodexScreen(tile.ptyId!, false, true);
      if (change === "resume") tiles.markSubmitted(tile.ptyId!, true);
      if (change === "restart") {
        tiles.markExited(tile.id, 0);
        expect(tiles.restartTile(tile.id, "fresh")).toBeTruthy();
      }
      if (change === "remove") useTiles.setState({ byWorkspace: {} });
      if (change === "workspace removal") useWorkspaces.setState({ workspaces: [ws("a", "alpha")] });
      if (change === "Claude account change") tiles.setTileAccount(tile.id, "main");
      if (change === "CLI session change") tiles.setCliSession(tile.id, "different");
      act(() => onWindowFront(Date.now() + 5_000));
      expect(useWorkspaces.getState().activeId).toBe("a");
      expect(useTiles.getState().byWorkspace.b?.expandedTileId ?? null).toBeNull();
      expect(offer()).toBeUndefined();
    },
  );

  it("opens a still-current delayed offer when Open is pressed", async () => {
    tauri().allowUnhandled();
    const tile = await notifyWaitingTile();
    act(() => onWindowFront(Date.now() + 60_000));
    expect(offer()?.action?.label).toBe("Open");
    act(() => offer()!.action!.onClick());
    expect(useWorkspaces.getState().activeId).toBe("b");
    expect(useTiles.getState().byWorkspace.b.expandedTileId).toBe(tile.id);
  });

  it("keeps the original conversation bound while native notification delivery is pending", async () => {
    tauri().allowUnhandled();
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    setNotificationAccessCache("allowed");
    let complete!: () => void;
    const delivered = new Promise<void>((resolve) => { complete = resolve; });
    tauri().fixture("notification_send", () => delivered);
    const step = createWaitingNotifier();
    step(Date.now());
    const tile = seedWaitingTile();
    step(Date.now());
    await settle();
    expect(tauri().callsOf("notification_send")).toHaveLength(1);
    useTiles.getState().markCodexScreen(tile.ptyId!, false, true);
    complete();
    await settle();
    act(() => onWindowFront(Date.now() + 5_000));
    expect(useWorkspaces.getState().activeId).toBe("a");
    expect(useTiles.getState().byWorkspace.b.expandedTileId).toBeNull();
    expect(offer()).toBeUndefined();
  });

  it("checks a delayed offer again when Open is pressed", async () => {
    tauri().allowUnhandled();
    const tile = await notifyWaitingTile();
    act(() => onWindowFront(Date.now() + 60_000));
    const action = offer()?.action;
    expect(action?.label).toBe("Open");
    useTiles.getState().markSubmitted(tile.ptyId!, true);
    act(() => action!.onClick());
    expect(useWorkspaces.getState().activeId).toBe("a");
    expect(useTiles.getState().byWorkspace.b.expandedTileId).toBeNull();
  });

  it.each([false, true])("tracks Claude renames before focus and while offered (queued: %s)", async (queued) => {
    tauri().allowUnhandled();
    tauri().fixture("notification_access", () => "allowed");
    const stop = startNotifyTargets();
    try {
      const tile = await notifyWaitingTile("claude");
      const tiles = useTiles.getState();
      tiles.setTitleLabel(tile.id, "Reviewer", "user");
      if (queued) useToasts.getState().push({ kind: "warn", title: "Keep me" });
      act(() => onWindowFront(Date.now() + 60_000));
      const current = () => useToasts.getState()[queued ? "queue" : "toasts"][0];
      const first = current();
      expect(first.title).toBe("From the notification: Reviewer");
      const history = useToasts.getState().recent;
      tiles.setTitleLabel(tile.id, "Release reviewer", "user");
      expect(current().title).toBe("From the notification: Release reviewer");
      expect(current().id).toBe(first.id);
      expect(current().action).toBe(first.action);
      expect(useToasts.getState().recent).toBe(history);
      if (queued) expect(useToasts.getState().toasts[0].title).toBe("Keep me");
      act(() => current().action!.onClick());
      expect(useTiles.getState().byWorkspace.b.expandedTileId).toBe(tile.id);
    } finally {
      stop();
    }
  });

  it.each([false, true])("retires an old offer when Codex goes to /new (queued: %s)", async (queued) => {
    tauri().allowUnhandled();
    tauri().fixture("notification_access", () => "allowed");
    const stop = startNotifyTargets();
    try {
      const tile = await notifyWaitingTile();
      if (queued) useToasts.getState().push({ kind: "warn", title: "A different message" });
      act(() => onWindowFront(Date.now() + 60_000));
      const offers = () => [...useToasts.getState().toasts, ...useToasts.getState().queue].filter((t) => t.title === "From the notification: Lark PPC");
      expect(offers()).toHaveLength(1);
      const action = offers()[0].action!;
      useTiles.getState().markCodexScreen(tile.ptyId!, false, true);
      expect(offers()).toHaveLength(0);
      act(() => action.onClick());
      expect(useWorkspaces.getState().activeId).toBe("a");
      expect(useTiles.getState().byWorkspace.b.expandedTileId).toBeNull();
    } finally {
      stop();
    }
  });

  it("a burst is three banners, then one that counts the rest", async () => {
    const t0 = Date.now();
    for (let i = 0; i < 5; i++) gatedNotify({ cardKey: `b::c${i}`, title: `Card ${i}`, body: "x", target: null }, t0 + i);
    await settle();
    expect(sent).toEqual(["Card 0", "Card 1", "Card 2"]);
    const { flushNotifyGate } = await import("../store/notifyGate");
    flushNotifyGate(t0 + 31_000, "a");
    await settle();
    expect(sent[sent.length - 1]).toBe("2 more updates");
  });
});
