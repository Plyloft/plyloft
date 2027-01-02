import { useState, type ReactNode } from "react";
import { boardChecksLabel } from "../../lib/boardList";
import type { ConnectState, Item } from "../../lib/connectIpc";
import { linkPaused } from "../../lib/connectIpc";
import { afterOf, wokenOnly } from "../../lib/connectRunView";
import { afterWords } from "../../lib/teamRunWords";
import { between } from "../../lib/connectTeam";
import { placeOfCwd } from "../../lib/compareView";
import { pushErrorToast } from "../../lib/errorToast";
import { RUN_CHECKS_LABEL, withLiveChecks } from "../../lib/liveChecks";
import { isWindows } from "../../lib/platform";
import type { KanbanCard } from "../../ipc";
import { useKanban } from "../../store/kanbanStore";
import { openCardStep } from "../../store/uiStore";
import { useLiveChecks, useVerify } from "../../store/verifyStore";
import { CBtn } from "../ux";

/** The form of a review request, filled in. Nothing goes before it is sent. */
export type ReviewStart = { from: string; to: string[]; ask: true; text: string; revision: string };

export function reviewOf(state: ConnectState, item: Item): ReviewStart | null {
  const from = item.to[0];
  if (!state.nodes.some((p) => p.id === from)) return null;
  const links = state.edges.filter((e) => e.both && (e.from === from || e.to === from) && !linkPaused(state, e) && !e.requirements?.length);
  if (!links.length) return null;
  // One that didn't give the task, when there is exactly one: a second look.
  const others = links.filter((e) => !between(e, from, item.from)).map((e) => (e.from === from ? e.to : e.from));
  const to = others.length === 1 ? others : links.length === 1 ? [item.from] : [];
  return { from, to, ask: true, text: `Review the result of this task:\n${item.text}`.slice(0, 4000), revision: item.facts?.uncommitted === 0 ? item.facts.commit ?? "" : "" };
}

/** Why no commit is filled in. */
const noCommit = (n: number | null | undefined) =>
  (n ? `${n} ${n === 1 ? "file isn’t" : "files aren’t"} committed` : "Plyloft can’t tell whether everything is committed") +
  ", so no commit is filled in. Ask the chat to commit its work first.";

/** The card whose own copy this chat works in. */
const cardOf = (cards: readonly KanbanCard[], cwd: string | undefined) => {
  const places = cards.filter((c) => c.worktreePath && !c.archived)
    .map((c) => ({ id: c.id, name: c.title, path: c.worktreePath!, createdAt: 0 }));
  const at = placeOfCwd(cwd, places, isWindows());
  return cards.find((c) => c.id === at);
};

function CardChecks({ card }: { card: KanbanCard }) {
  const [asking, setAsking] = useState(false);
  const live = useLiveChecks(card);
  const shown = withLiveChecks(card, live);
  const running = live != null || shown.verifyStatus === "queued" || shown.verifyStatus === "running";
  const can = !running && shown.verifyStatus !== "legacy" && card.shipStatus !== "shipped";
  return (
    <>
      <span className="ux-connect-panel-hint">Checks of its card “{card.title}” · {boardChecksLabel(shown)}</span>
      <CBtn size="sm" disabled={!can || asking} onClick={async () => {
        setAsking(true);
        try {
          await useVerify.getState().start({ workspaceId: card.workspaceId, cardId: card.id });
        } catch (e) {
          pushErrorToast("The checks didn't start", e);
        } finally {
          setAsking(false);
        }
      }}>{RUN_CHECKS_LABEL}</CBtn>
      <CBtn size="sm" tone="quiet" onClick={() => openCardStep(card.workspaceId, card.id, "outcome")}>Open card</CBtn>
    </>
  );
}

/** Under a task reported completed: the project's checks and a review, each
 *  the way it already works elsewhere. */
export function NextStep({ ws, state, item, review }: {
  ws?: string; state: ConnectState; item: Item; review: (start: ReviewStart, close: () => void) => ReactNode;
}) {
  const [start, setStart] = useState<ReviewStart | null>(null);
  const cards = useKanban((s) => (ws ? s.byWorkspace[ws]?.cards : undefined));
  const worker = state.nodes.find((p) => p.id === item.to[0]);
  const after = afterOf(state.run, item.id);
  if (state.run && after) {
    const words = afterWords(after, state.run, wokenOnly(state.items, item.id, after));
    return words ? <p className="ux-connect-panel-hint">Plyloft, for your team · {words}</p> : null;
  }
  if (!worker) return null;
  const card = cardOf(cards ?? [], worker.cwd);
  const ready = reviewOf(state, item);
  return (
    <div className="ux-connect-next" role="group" aria-label="Next step">
      <div className="ux-connect-waking">
        <CBtn size="sm" disabled={!ready} aria-expanded={!!start} onClick={() => setStart(start ? null : ready)}>Ask for a review</CBtn>
        {card && <CardChecks card={card} />}
      </div>
      {!ready && <p className="ux-connect-panel-hint">{state.edges.some((e) => e.requirements?.length && (e.from === worker.id || e.to === worker.id))
        ? "Its link needs GitHub checks first. The chat has to ask for the review itself, with its full commit." : "A review needs a two-way link that isn’t paused."}</p>}
      {start && !start.revision && <p className="ux-connect-panel-hint">{noCommit(item.facts?.uncommitted)}</p>}
      {!card && <p className="ux-connect-panel-hint">Plyloft runs checks only for a card or a team you started. This chat isn’t in a card’s copy, so ask it to run them.</p>}
      {start && review(start, () => setStart(null))}
    </div>
  );
}
