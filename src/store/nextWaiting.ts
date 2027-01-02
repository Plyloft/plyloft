/**
 * 1.186.0: "Next one waiting for you" (⌘⇧D, ⌘K, the Inbox): opens the
 * session that has waited longest, then the cards, in whatever project. It
 * only goes there; what is asked is answered there, by the person: on the
 * Wall, on its tile when the tile can take the answer. What
 * waits is what the Inbox counts (`needsYouNow`), the rule for the order is
 * `lib/nextWaiting.ts`.
 */
import { laneKey } from "../lib/buildBoth";
import { builderWaitingKey } from "../lib/builderWaiting";
import { leavePage } from "../lib/leaveGuard";
import { pickNext, ROUND_MS, waitingPlaces, wallPlaces, type WaitingPlace } from "../lib/nextWaiting";
import { answeredOnTile } from "../lib/wallQuestion";
import { useInboxQuestions } from "./askedInInbox";
import { useBuilderWaiting } from "./builderWaitingStore";
import { askedOf } from "./inboxQuestions";
import { showWallQuestion } from "./tileActions";
import { useInbox } from "./inboxStore";
import { needsYouNow } from "./needsYouNow";
import { onScreenNow } from "./onScreen";
import { openWaitingSession } from "./openWaitingSession";
import { openWallItemIn } from "./openWallItem";
import { howManyWait } from "./outsideCount";
import { pushToast } from "./toastStore";
import { openCenterMode, useUi } from "./uiStore";
import { besideOff } from "./wallBeside";
import { addWallOpen, useWallOpen, wallChatOf } from "./wallOpen";
import { useWallWaits } from "./wallWaits";
import { useWorkspaces } from "./workspaceStore";

export const NEXT_WAITING = "Next one waiting for you";

let visited = new Set<string>();
let last: { id: string; at: number } | null = null;

function onScreen(p: WaitingPlace): boolean {
  const here = onScreenNow();
  if (!here) return false;
  if (p.kind === "card") return here.workspaceId === p.event.workspaceId && here.cardId === p.event.cardId;
  if (p.kind === "wall") return here.workspaceId === p.said.workspaceId && ((here.cardId != null && p.said.cards.includes(here.cardId)) || (here.mode === "terminals" && p.said.tiles.includes(((here.tileIds?.length ?? 0) > 1 ? wallChatOf(here.workspaceId) : here.tileIds?.[0]) ?? "")));
  const { workspaceId, target, connect } = p.session;
  if (here.workspaceId !== workspaceId || connect) return false;
  if (target.kind === "tile") {
    // Of several side by side on the Wall, only the current one: the key goes
    // to another that asks there.
    const at = (here.tileIds?.length ?? 0) > 1 ? wallChatOf(workspaceId) : here.tileIds?.[0];
    return here.mode === "terminals" && at === target.tileId;
  }
  return here.cardId === target.cardId;
}

/** Claude's question that its tile on the Wall can take the answer to: the
 *  person goes to the tile, for opening the chat would give it back there. */
function onItsTile(p: Exclude<WaitingPlace, { kind: "wall" }>): boolean {
  const { waiting, drafts } = useInboxQuestions.getState();
  const [ws, session] = p.kind === "session" ? [p.session.workspaceId, p.session.id] : [p.event.workspaceId, builderOf(p.event.workspaceId, p.event.cardId!)];
  const asked = askedOf(session, waiting);
  const tile = p.kind === "session" && p.session.target.kind === "tile" ? p.session.target.tileId : null;
  const s = useWallOpen.getState();
  // One open already is only brought to the front. Beside others side by side
  // it takes its place, with room for it: its tile is behind them, and going
  // there would close them all.
  const open = s.open[ws] ?? [];
  if (tile && (open.includes(tile) || (open.length > 1 && !besideOff(s, ws)))) {
    addWallOpen(ws, tile);
    return false;
  }
  return !!asked && answeredOnTile(asked, drafts[asked.id]?.answers[0]?.other) && showWallQuestion(ws, asked.id);
}
function builderOf(ws: string, cardId: string): string {
  const lane = useBuilderWaiting.getState().byCard[builderWaitingKey(ws, cardId)]?.lane;
  return `builder:${lane ? laneKey(cardId, lane) : cardId}`;
}

export function goToNextWaiting(now = Date.now()): void {
  const { rows, feed, waiting } = needsYouNow(now);
  const { all } = useWallWaits.getState();
  const every = waitingPlaces(rows, feed?.events ?? [], waiting);
  const places = all ? wallPlaces(every, all) : every;
  if (!last || now - last.at > ROUND_MS) visited = new Set();
  const next = pickNext(places, visited, onScreen);
  if (!next) return sayNone(places.length > 0, howManyWait(feed, rows));
  leavePage(() => {
    // Only once it goes there: a page the person stays on skips nothing.
    // Every one was visited: a new round.
    if (visited.has(next.id)) visited = new Set();
    visited.add(next.id);
    last = { id: next.id, at: now };
    if (useUi.getState().settingsOverlayOpen) useUi.getState().setSettingsOverlayOpen(false);
    if (next.kind === "wall") return openWallItemIn(next.said.item);
    if (onItsTile(next)) return;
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
