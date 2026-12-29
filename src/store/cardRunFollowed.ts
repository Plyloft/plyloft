/** 1.191.0: the cards a *Create and start* line is following now, and their
 *  sessions as they are whether or not a terminal shows them. Nobody opens
 *  the card of a line, and a Builder's own runtime stands still then. */
import type { KanbanCard } from "../ipc";
import { settledTail, turnInterruptedMatcherFor } from "../lib/attention";
import type { FixRoundSession } from "../lib/fixRoundCheck";
import { builderScreenOf, isBuilderObserved, useBuilder } from "./builderStore";
import { seenBuildersNow } from "./sessionStates";

let followed: ReadonlySet<string> = new Set();
export const isFollowed = (cardId: string) => followed.has(cardId);
export function setFollowed(ids: ReadonlySet<string>): void {
  followed = ids;
}

export type SeenSession = Pick<FixRoundSession, "attached" | "turnIdle" | "turnIdleAt" | "asking" | "interrupted">;

/** A session nothing can be read of now is at work, never at its prompt. */
export function seenSession(card: Pick<KanbanCard, "id" | "builder">): SeenSession {
  const pty = card.builder?.ptyId;
  const rt = seenBuildersNow()[card.id];
  if (!pty || !rt || rt.ptyId !== pty) return { attached: Boolean(pty), turnIdle: false, turnIdleAt: null, asking: false, interrupted: false };
  const rows = isBuilderObserved(card.id) ? null : builderScreenOf(card.id)?.rows;
  return {
    attached: true,
    turnIdle: rt.turnIdle === true,
    turnIdleAt: rt.turnIdleAt ?? null,
    asking: rt.questionInView === true || useBuilder.getState().sessionBlocks[card.id] != null,
    interrupted: rows ? turnInterruptedMatcherFor(rt.vendor)(settledTail(rows, 20).join("\n")) : rt.turnCutOff === true,
  };
}
