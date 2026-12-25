import { connectReminders, currentConnectRows, useConnectAttention } from "./connectAttention";
import { useWorkspaces } from "./workspaceStore";
import { useSettings } from "./settingsStore";
import { useTiles } from "./tileStore";
import { useBuilder } from "./builderStore";
import { useKanban } from "./kanbanStore";
import { buildersForNews, useHiddenBuilders } from "./sessionStates";
import {
  EMPTY_TRACKER,
  sessionsToNotify,
  turnsEnded,
  waitingNotification,
  type WaitingTracker,
} from "../lib/waitingNotify";
import { sessionTarget, tileNotifyIdentity } from "../lib/notifyTarget";
import { cardIdOfSessionKey } from "../lib/buildBoth";
import { gatedNotify } from "./notifyGate";

/** The workspace in front of the person: the active one while Ply is
 *  focused and visible, none while it is in the background or hidden. */
function workspaceOnScreen(activeId: string | null): string | null {
  if (typeof document === "undefined") return activeId;
  return document.hasFocus() && !document.hidden ? activeId : null;
}

/**
 * A system notification when a Claude or Codex session ends a turn and waits
 * for its person somewhere the person is not looking (`lib/waitingNotify.ts`
 * decides which). App calls the step from the dock badge's tick, which is
 * never paused while the window is hidden — exactly when a notification is
 * worth sending.
 */
export function createWaitingNotifier(): (now: number) => void {
  const reminders = connectReminders();
  let tracker: WaitingTracker = EMPTY_TRACKER;
  return (now) => {
    const kanban = useKanban.getState().byWorkspace;
    const tiles = useTiles.getState().byWorkspace;
    const ended = turnsEnded({
      tilesByWorkspace: tiles,
      builders: buildersForNews(now),
      cardTitle: (ws, id) => kanban[ws]?.cards.find((c) => c.id === id)?.title ?? null,
      now,
    });
    const { workspaces, activeId } = useWorkspaces.getState();
    const onScreen = workspaceOnScreen(activeId);
    const { notify, next } = sessionsToNotify(tracker, ended, onScreen, now);
    tracker = next;
    const overdue = reminders(currentConnectRows(useConnectAttention.getState().byWorkspace, now), now, onScreen);
    if (!notify.length && !overdue.size) return;
    const enabled = useSettings.getState().settings.behavior.notifyOnSessionWaiting;
    if (!enabled) return;
    for (const [workspaceId, count] of overdue) {
      if (!workspaces.some((w) => w.id === workspaceId)) continue;
      gatedNotify({
        cardKey: null,
        title: count === 1 ? "Connect · 1 exchange waiting" : "Connect · " + count + " exchanges waiting",
        body: "Waiting for at least 10 minutes. Open the Inbox to check.",
        target: { kind: "inbox", workspaceId },
      }, now);
    }
    const builders = useBuilder.getState();
    for (const s of notify) {
      const key = s.id.startsWith("builder:") ? s.id.slice("builder:".length) : null;
      // QoL 1.168 (Challenger 4): a Builder in its Finish and check (its
      // self-check, or the press itself) is not waiting for the person; the
      // card says so, and its result is the card notifier's.
      if (key && (builders.selfCheck[key] || builders.doneBusy[key])) continue;
      // 1.186.0: a session resumed out of sight ended no turn.
      if (key && useHiddenBuilders.getState().byKey[key]?.state.kind === "idle") continue;
      // Capture the conversation before the async native send. By the time
      // its banner is clicked, the same tile may have become another chat.
      const tile = s.id.startsWith("tile:")
        ? tiles[s.workspaceId]?.tiles.find((t) => t.id === s.id.slice("tile:".length))
        : null;
      if (s.id.startsWith("tile:") && (!tile || tile.pendingClose)) continue;
      const name = workspaces.find((w) => w.id === s.workspaceId)?.name ?? "Another workspace";
      gatedNotify({
        // One card, once a minute, whichever notifier tells it.
        cardKey: key ? `${s.workspaceId}::${cardIdOfSessionKey(key)}` : null,
        ...waitingNotification(s, name),
        target: sessionTarget(s.id, s.workspaceId, s.where, tile ? tileNotifyIdentity(tile) : undefined),
      });
    }
  };
}
