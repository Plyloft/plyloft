import { readLostMessage } from "./heldMessages";
import { CARDS, useConnectAttention } from "./connectAttention";
import { useCardRun } from "./cardRunStore";
import { wallOn } from "../lib/settingsShape";
import { useSettings } from "./settingsStore";
import type { WaitingSession } from "../lib/needsYou";
import { usePlanExchange } from "./planExchangeStore";
import { useTileSeen } from "./tileSeenStore";
import { useWorkspaces } from "./workspaceStore";
import { openCenterMode, useUi } from "./uiStore";
import { openProjectWall } from "./projectsPage";
import { setWallOpen } from "./wallOpen";
import { showTile } from "./tileActions";
import { closeWallCopies, openTeamMap } from "./wallCopies";
import { showWallMap, useWallMap } from "./wallMap";
import { useBuildBoth } from "./buildBothStore";

/** The Inbox's press on a card's waiting Builder, and the update's line. */
export const OPEN_THE_BUILDER = "Open the Builder";
/** The Inbox's press on a waiting tile, and the update's line. */
export const OPEN_SESSION = "Open session";

/** What opening a waiting session needs to know. */
export type WaitingSessionPlace = Pick<WaitingSession, "workspaceId" | "target" | "question" | "intake" | "episode" | "connect" | "lost" | "notSent">;

/** Only a live request can move the user from the Inbox or sidebar. */
export function openConnectRequest(ws: string, request: string): void {
  const workspaces = useWorkspaces.getState();
  if (!workspaces.workspaces.some((w) => w.id === ws)) return;
  const now = Date.now();
  const live = useConnectAttention.getState().byWorkspace[ws]?.some(
    (row) => row.connect.request === request && row.since <= now && now < row.connect.deadline,
  );
  if (!live) return;
  if (workspaces.activeId !== ws) void workspaces.setActive(ws);
  // Over its tiles, with the same choices.
  if (request === CARDS && wallOn(useSettings.getState().settings)) {
    openProjectWall(ws);
    setWallOpen(ws, null);
    closeWallCopies();
    showWallMap(ws, false);
    return useCardRun.setState({ asked: ws });
  }
  // Its team is on the Wall: there, on its Map. Connect has the rest.
  if (useWallMap.getState().team[ws] != null) {
    openCenterMode(ws, "wall");
    openTeamMap(ws);
  } else openCenterMode(ws, "terminals");
  useConnectAttention.setState({ target: { ws, request } });
}

/**
 * Open a waiting session: its tile (`showTile` says where), or its card.
 * The Inbox's row press (moved here from `InboxPanel.tsx` in 1.176.4, so the
 * update's "Waiting: …" line opens a session the same way).
 */
export function openWaitingSession(s: WaitingSessionPlace): void {
  if (s.connect) return openConnectRequest(s.workspaceId, s.connect.request);
  // Its text is in "New chat", on the project's Wall.
  if (s.notSent?.inBox) {
    openProjectWall(s.workspaceId);
    return setWallOpen(s.workspaceId, null);
  }
  if (s.lost) return void readLostMessage(s.lost);
  if (s.target.kind === "card") {
    const workspaces = useWorkspaces.getState();
    if (workspaces.activeId !== s.workspaceId) void workspaces.setActive(s.workspaceId);
    useUi.getState().selectCard(s.workspaceId, s.target.cardId, true);
    // N14 walk F14: a stopped intake opens its card, where Now offers Plan
    // again and Cancel intake.
    if (s.question === "intake-stopped") return;
    // Plan with two AIs: the card's Plan view, with its decision bar.
    if (s.question === "plan") {
      usePlanExchange.getState().requestForm(s.workspaceId, s.target.cardId);
      return;
    }
    // C6 (UX-6.3): the card's Builder is behind "Open the Builder"; this is it.
    // N14 walk F15: an intake that asks shows its conversation, not the
    // Builder's empty session.
    // C3 follow-up: the Builder's session keeps an open Review beside it.
    if (s.intake) useUi.getState().setCardStep(s.target.cardId, "intake");
    else useUi.getState().openCardSession(s.target.cardId);
    // 1.186.0: a page left scrolled away; one just opened starts at its top.
    if (s.question === "unsent") {
      const page = `[data-ply-card-host][data-ply-card-id="${CSS.escape(s.target.cardId)}"]`;
      requestAnimationFrame(() => document.querySelector(`${page} [data-ply-card-unsent]`)?.scrollIntoView?.({ block: "nearest" }));
    }
    // Round 3: a card built by both shows the build the row is about.
    if (s.target.lane) useBuildBoth.getState().showLane(s.workspaceId, s.target.cardId, s.target.lane);
  } else {
    // QoL 1.168 (D7): opening the tile is seeing its turn.
    if (s.episode != null) useTileSeen.getState().markSeen([{ tileId: s.target.tileId, episode: s.episode }]);
    // QoL 1.168 (A1): on Terminals, with the keyboard in it.
    showTile(s.workspaceId, s.target.tileId);
  }
}
