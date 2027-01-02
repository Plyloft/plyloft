import type { WallItem, WallMember } from "../lib/wallItems";
import { parseLaneKey } from "../lib/buildBoth";
import { RUN, useConnectAttention } from "./connectAttention";
import { askForView } from "./copiesStore";
import { openConnectRequest, openWaitingSession, type WaitingSessionPlace } from "./openWaitingSession";
import { showTile } from "./tileActions";
import { useTiles } from "./tileStore";
import { openCenterMode, useUi } from "./uiStore";
import { openTeamMap, openWallCopies } from "./wallCopies";
import { useWallMap } from "./wallMap";
import { resumeTile } from "./wallResume";
import { useWorkspaces } from "./workspaceStore";

const ROLE: Record<WallMember["role"], string> = {
  lead: "Lead", worker: "Worker", reviewer: "Reviewer", builder: "Builder", planner: "Planner", try: "Try it", run: "Run", chat: "Chat",
};

/** The chats of a tile, always in the same order: who leads it, then as they
 *  came. Without a terminal here only a team's count: Connect has them. */
export function chatsOf(item: WallItem): { id: string; label: string; tileId: string | null }[] {
  const order = item.members.filter((m) => m.tileId || item.kind === "team").sort((a, b) => Number(b.role === "lead") - Number(a.role === "lead"));
  return order.map((m) => ({ id: m.id, label: m.name || ROLE[m.role], tileId: m.tileId }));
}

/** One chat, or its team for one that has no terminal in the grid. */
export function openWallChat(workspaceId: string, tileId: string | null): void {
  if (tileId) return showTile(workspaceId, tileId);
  openTeam(workspaceId);
}

/** The terminal of a card's Builder, or the chat that plans it. */
function openCardChat(workspaceId: string, cardId: string, { id, role }: WallMember): void {
  const lane = parseLaneKey(id.replace(/^builder:/, ""))?.lane;
  openWaitingSession({ workspaceId, target: { kind: "card", cardId, ...(lane ? { lane } : {}) }, ...(role === "planner" ? { intake: true } : {}) } as WaitingSessionPlace);
}

/** The team's Map, here on the Wall: it says what the team waits for, and has
 *  the button for it. Until Connect has the team it has no Map. */
function openTeam(ws: string): void {
  if (useWallMap.getState().team[ws] == null) {
    openCenterMode(ws, "terminals");
    return useConnectAttention.setState({ target: { ws, request: `${RUN}team` } });
  }
  openTeamMap(ws);
}

/** The same chats for ⌘⇧], the one a press on the tile opens first. */
export function chatsFrom(item: WallItem): string[] {
  const order = chatsOf(item);
  const first = order.find((c) => c.id === item.state.by && c.tileId);
  return (first ? [first, ...order.filter((c) => c !== first)] : order).flatMap((c) => c.tileId ?? []);
}

/** A press on a tile of the Wall: a card on its page,
 *  a team with no chat to show on its Map, a chat large on the Wall, a copy nobody
 *  is in among the Copies. Never another chat than the one the tile speaks
 *  for. A paused one goes on, as with its Resume; one that can't, and any
 *  other with no terminal, is the grid with none in front. */
export function openWallItem(item: WallItem): void {
  const { workspaceId: ws, reason, state } = item;
  if (item.kind === "chat" && reason?.request) return openConnectRequest(ws, reason.request);
  const speaks = state.by === null ? undefined : item.members.find((m) => m.id === state.by);
  // A Builder that asks is answered in its terminal, not on the card's first page.
  if (speaks?.state.kind === "asks" && !speaks.tileId && speaks.cardId) return openCardChat(ws, speaks.cardId, speaks);
  if (item.kind === "card") return useUi.getState().selectCard(ws, item.cards[0].id, true);
  if (item.kind === "team" && reason?.why === "card" && reason.cardId) return useUi.getState().selectCard(ws, reason.cardId, true);
  if (item.kind === "team") {
    // Nobody speaks and it waits for nothing: who leads it.
    const tileId = speaks?.tileId ?? (reason || speaks ? null : chatsOf(item)[0]?.tileId);
    return tileId ? showTile(ws, tileId) : openTeam(ws);
  }
  // Nobody speaks for it: any chat of it is as good.
  const chat = speaks ?? item.members.find((m) => m.tileId);
  if (chat?.tileId) return showTile(ws, chat.tileId);
  if (resumeTile(item)) return;
  if (!chat && item.kind === "copy") return openWallCopies(ws, item.viewKey);
  openCenterMode(ws, "terminals");
  useTiles.getState().setExpanded(ws, null);
  askForView(ws, "tiles");
}

/** The same from outside its Wall: the Inbox, or the next one that waits. */
export function openWallItemIn(item: WallItem): void {
  const workspaces = useWorkspaces.getState();
  if (workspaces.activeId !== item.workspaceId) void workspaces.setActive(item.workspaceId);
  openCenterMode(item.workspaceId, "wall");
  openWallItem(item);
}
