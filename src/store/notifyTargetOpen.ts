import { getCurrentWindow } from "@tauri-apps/api/window";
import { onNotificationSent } from "../ipc";
import { armTarget, dropTarget, dropTargetIf, personAway, takeOnFocus, tileNotifyIdentity, type NotifyTarget } from "../lib/notifyTarget";
import { nativeDialogOpen } from "../lib/nativeDialog";
import { showBackendText } from "../lib/backendMarks";
import { machineWords } from "../lib/platform";
import { visibleModalOpen } from "../lib/visibleModal";
import { useWorkspaces } from "./workspaceStore";
import { openCenterMode, useUi } from "./uiStore";
import { showTile } from "./tileActions";
import { useBuildBoth } from "./buildBothStore";
import { pushToast, useToasts } from "./toastStore";
import { useTiles } from "./tileStore";
import { notificationsAllowed, refreshNotificationAccess } from "./notificationAccessCache";

type TileTarget = Extract<NotifyTarget, { kind: "tile" }>;

function currentTile(t: TileTarget) {
  if (!useWorkspaces.getState().workspaces.some((w) => w.id === t.workspaceId)) return;
  const tile = useTiles.getState().byWorkspace[t.workspaceId]?.tiles.find((tile) => tile.id === t.tileId);
  if (tile && !tile.pendingClose && t.identity === tileNotifyIdentity(tile)) return tile;
}

function targetCurrent(t: NotifyTarget): boolean {
  return t.kind !== "tile" || !!currentTile(t);
}

function tileOfferTitle(label: string) {
  return `From the notification: ${label}`;
}

/** Offers may be waiting in the toast queue. Track only those made here,
 * without keeping references to messages the member already dismissed. */
const tileOffers = new WeakMap<() => void, TileTarget>();

function retireStaleTileTargets(): void {
  dropTargetIf((t) => !targetCurrent(t));
  const { queue, toasts, dismiss } = useToasts.getState();
  for (const toast of [...queue, ...toasts]) {
    const open = toast.action?.onClick;
    const t = open && tileOffers.get(open);
    if (!open || !t) continue;
    const tile = currentTile(t);
    if (!tile) {
      tileOffers.delete(open);
      dismiss(toast.id);
      continue;
    }
    // Match the display transformations applied by toastStore.push.
    const title = machineWords(showBackendText(tileOfferTitle(tile.label)));
    if (toast.title === title) continue;
    // Keep the offer in place, including its action, timer and queue order.
    // Recent messages records what was shown when the notification arrived.
    useToasts.setState((state) => {
      const update = (entry: typeof toast) => entry.id === toast.id ? { ...entry, title } : entry;
      return { toasts: state.toasts.map(update), queue: state.queue.map(update) };
    });
  }
}

/** QoL 1.168 (F5): open what a notification was about — as the Inbox row
 *  for it does (`InboxPanel`'s `openSession`, `inboxStore.open`). */
export function openNotifyTarget(t: NotifyTarget): void {
  if (!targetCurrent(t)) return;
  const workspaces = useWorkspaces.getState();
  if (workspaces.activeId !== t.workspaceId) void workspaces.setActive(t.workspaceId);
  const ui = useUi.getState();
  if (t.kind === "inbox") {
    openCenterMode(t.workspaceId, "inbox");
    return;
  }
  if (t.kind === "tile") {
    // QoL 1.168 (A1, L1): the member clicked the notification — the tile,
    // with the keyboard in it.
    showTile(t.workspaceId, t.tileId);
    return;
  }
  ui.selectCard(t.workspaceId, t.cardId, true);
  if (t.kind === "session") {
    // C3 follow-up: an open Review stays beside the session.
    ui.openCardSession(t.cardId);
    if (t.lane) useBuildBoth.getState().showLane(t.workspaceId, t.cardId, t.lane);
  }
}

/** Something the person has open covers the window: Settings, or a sheet. */
function somethingOpenOnTop(): boolean {
  if (useUi.getState().settingsOverlayOpen) return true;
  return typeof document !== "undefined" && visibleModalOpen(document);
}

/** Plyloft came to the front: the click opens its target; a later return
 *  is offered it in a toast (`lib/notifyTarget.ts::decideOnFocus`).
 *  1.181.0 (Windows walk): while Settings or a sheet is open, the click is
 *  offered in the same toast too — the target never opens (a tile never
 *  takes the whole grid) behind what the person is in. */
export function onWindowFront(now: number): void {
  const decision = takeOnFocus(now);
  if (!decision || !targetCurrent(decision.target)) return;
  if (decision.kind === "open" && !somethingOpenOnTop()) {
    openNotifyTarget(decision.target);
    return;
  }
  const t = decision.target;
  const open = () => {
    if (t.kind === "tile" && !tileOffers.has(open)) return;
    openNotifyTarget(t);
  };
  let title = t.kind === "inbox" ? "From the notification: the Inbox" : `From the notification: ${t.name ?? "a card"}`;
  if (t.kind === "tile") {
    const tile = currentTile(t);
    if (!tile) return;
    tileOffers.set(open, t);
    title = tileOfferTitle(tile.label);
  }
  pushToast({
    kind: "info",
    title,
    action: { label: "Open", onClick: open },
  });
}

let started = false;

/**
 * Once, from App: the window coming to the front decides the newest
 * notification's target; Rust's notifications (a pull request on GitHub)
 * leave theirs; the person moving to another workspace or mode drops it.
 * Returns the cleanup.
 */
export function startNotifyTargets(): () => void {
  if (started) return () => {};
  started = true;
  void refreshNotificationAccess();
  const unlisten: (() => void)[] = [];
  let gone = false;
  const keep = (p: Promise<() => void>) =>
    void p
      .then((u) => {
        if (gone) u();
        else unlisten.push(u);
      })
      .catch(() => {});
  keep(
    getCurrentWindow().onFocusChanged(({ payload: focused }) => {
      if (!focused) return;
      onWindowFront(Date.now());
      void refreshNotificationAccess();
    }),
  );
  keep(
    onNotificationSent((e) => {
      if (!notificationsAllowed()) return;
      if (!personAway(typeof document === "undefined" ? null : document, nativeDialogOpen())) return;
      armTarget({ kind: "card", workspaceId: e.workspaceId, cardId: e.cardId }, Date.now());
    }),
  );
  unlisten.push(
    useWorkspaces.subscribe((s, prev) => {
      if (s.activeId !== prev.activeId) dropTarget();
      if (s.workspaces !== prev.workspaces) retireStaleTileTargets();
    }),
    useTiles.subscribe((s, prev) => {
      if (s.byWorkspace !== prev.byWorkspace) retireStaleTileTargets();
    }),
    useUi.subscribe((s, prev) => {
      if (s.centerMode !== prev.centerMode) dropTarget();
    }),
  );
  return () => {
    gone = true;
    started = false;
    for (const u of unlisten) u();
  };
}
