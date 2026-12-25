/**
 * 1.186.0: "Next one waiting for you" (⌘⇧D, ⌘K, the Inbox): opens the
 * session that has waited longest, then the cards, in whatever project. It
 * only goes there; what is asked is answered there, by the person. What
 * waits is what the Inbox counts (`needsYouNow`), the rule for the order is
 * `lib/nextWaiting.ts`.
 */
import { attentionCounts } from "../lib/needsYou";
import { leavePage } from "../lib/leaveGuard";
import { pickNext, ROUND_MS, waitingPlaces, type WaitingPlace } from "../lib/nextWaiting";
import { branchCleanupCounts, useBranchCleanup } from "./branchCleanupStore";
import { useInbox } from "./inboxStore";
import { needsYouNow } from "./needsYouNow";
import { onScreenNow } from "./onScreen";
import { openWaitingSession } from "./openWaitingSession";
import { pushToast } from "./toastStore";
import { openCenterMode, useUi } from "./uiStore";
import { useWorkspaces } from "./workspaceStore";

export const NEXT_WAITING = "Next one waiting for you";

let visited = new Set<string>();
let last: { id: string; at: number } | null = null;

function onScreen(p: WaitingPlace): boolean {
  const here = onScreenNow();
  if (!here) return false;
  if (p.kind === "card") return here.workspaceId === p.event.workspaceId && here.cardId === p.event.cardId;
  const { workspaceId, target, connect } = p.session;
  if (here.workspaceId !== workspaceId || connect) return false;
  if (target.kind === "tile") return here.mode === "terminals" && here.expandedTileId === target.tileId;
  return here.cardId === target.cardId;
}

export function goToNextWaiting(now = Date.now()): void {
  const { rows, feed, waiting } = needsYouNow(now);
  const places = waitingPlaces(rows, feed?.events ?? [], waiting);
  if (!last || now - last.at > ROUND_MS) visited = new Set();
  const next = pickNext(places, visited, onScreen);
  if (!next) return sayNone(places.length > 0, attentionCounts(feed, rows, branchCleanupCounts(useBranchCleanup.getState().pending)).total);
  leavePage(() => {
    // Only once it goes there: a page the person stays on skips nothing.
    // Every one was visited: a new round.
    if (visited.has(next.id)) visited = new Set();
    visited.add(next.id);
    last = { id: next.id, at: now };
    if (useUi.getState().settingsOverlayOpen) useUi.getState().setSettingsOverlayOpen(false);
    if (next.kind === "session") openWaitingSession(next.session);
    else useInbox.getState().open(next.event);
  });
}

function sayNone(here: boolean, others: number): void {
  if (here) {
    pushToast({ kind: "info", title: "Nothing else is waiting for you", body: "What you have open is the only one." });
    return;
  }
  const activeId = useWorkspaces.getState().activeId;
  pushToast({
    kind: "info",
    title: "No session or card is waiting for you",
    ...(others > 0 && activeId
      ? {
          body: others === 1 ? "The Inbox has one other thing to answer." : `The Inbox has ${others} other things to answer.`,
          action: { label: "Open the Inbox", onClick: () => openCenterMode(activeId, "inbox") },
        }
      : {}),
  });
}

export function resetNextWaitingForTests(): void {
  visited = new Set();
  last = null;
}
