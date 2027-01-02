/**
 * The one attention signal read outside React, as the Inbox draws it: the
 * app's tick (the badge, the notifications) and "Next one waiting for you".
 * `hooks/useNeedsYou.ts` is the same for a component.
 */
import type { InboxFeed } from "../ipc";
import { checksIn, cardLiveSourcesNow, liveInboxCards } from "../hooks/useCardLive";
import { waitingCardKeys } from "../hooks/useNeedsYou";
import { foldWaitingIntoCardRows, reconcileFeed } from "../lib/inboxReconcile";
import { waitingSessions, type WaitingSession } from "../lib/needsYou";
import { feedForMode } from "../lib/inboxView";
import { finishingNow, useBuilderWaiting } from "./builderWaitingStore";
import { useBuilder } from "./builderStore";
import { useWallWaits } from "./wallWaits";
import { currentConnectRows, withoutSaidLine, useConnectAttention } from "./connectAttention";
import { unsentRows, useUnsent } from "./heldMessages";
import { useInbox } from "./inboxStore";
import { stoppedIntakesNow } from "./intakeEnded";
import { useKanban } from "./kanbanStore";
import { usePlanExchange } from "./planExchangeStore";
import { useNotSent } from "./notSent";
import { seenBuildersNow } from "./sessionStates";
import { useTiles } from "./tileStore";
import { useTileSeen } from "./tileSeenStore";
import { useWorkMode } from "./workModeStore";

export type NeedsYouNow = {
  /** Every session that waits, before a card's row takes its Builder's. */
  waiting: WaitingSession[];
  /** The feed as the loaded cards say it. */
  feed: InboxFeed | null;
  /** The Inbox's session rows: `waiting` folded, Connect's, unsent ones. */
  rows: WaitingSession[];
};

export function needsYouNow(now: number): NeedsYouNow {
  const cardsByWs = useKanban.getState().byWorkspace;
  const builder = useBuilder.getState();
  const waiting = waitingSessions({
    tilesByWorkspace: useTiles.getState().byWorkspace,
    builders: seenBuildersNow(),
    cardTitle: (ws, id) => cardsByWs[ws]?.cards.find((c) => c.id === id)?.title ?? null,
    now,
    trustAsking: builder.trustAsking,
    sessionBlocks: builder.sessionBlocks,
    // Round 3 (M1): counted as the Inbox counts it.
    card: (ws, id) => cardsByWs[ws]?.cards.find((c) => c.id === id) ?? null,
    loaded: (ws) => cardsByWs[ws]?.loaded === true,
    sentAt: builder.sentAt,
    submittedAt: builder.submittedAt,
    doneAt: builder.doneAt,
    // (Challenger, P-B) a Builder at its prompt during its self-check or
    // Finish and check is not waiting for the person.
    finishing: finishingNow,
    // N14 walk F14: an intake that ended while its card still plans.
    intakesStopped: stoppedIntakesNow(),
    // Plan with two AIs: a plan that waits for the person, or is paused.
    plans: Object.values(usePlanExchange.getState().open),
    tileSeen: useTileSeen.getState().seen,
    notSent: useNotSent.getState().byTile,
  });
  // UX P1 point 4 (P-B): the Board, the card and the sidebar read the
  // same waiting Builders, held 3 s so a card does not hop columns.
  useBuilderWaiting.getState().update(waiting, now);
  // The feed as the sidebar reads it (`useShownFeed`): solo mode leaves
  // out the pull requests waiting for review there, and here too.
  // P-A (UX P1 point 2): reconciled with what the loaded cards say, as
  // the sidebar's count is (`lib/inboxReconcile.ts`).
  const sources = cardLiveSourcesNow();
  const loaded = liveInboxCards(sources, now);
  const feed = reconcileFeed({
    feed: feedForMode(useInbox.getState().feed, useWorkMode.getState().mode === "solo"),
    loaded,
    waitingCards: new Set(waitingCardKeys(waiting)),
    checks: (key) => checksIn(sources, key),
  });
  const asked = currentConnectRows(useConnectAttention.getState().byWorkspace, now);
  return {
    waiting,
    feed,
    // UX P-B Mac walk 1: one card, one row, as the Inbox draws it.
    rows: [
      ...foldWaitingIntoCardRows(waiting, feed, loaded),
      ...(useWallWaits.getState().all ? asked : withoutSaidLine(asked, waiting, feed)),
      ...unsentRows(useUnsent.getState().list, cardsByWs),
    ],
  };
}
