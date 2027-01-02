import type { KanbanCard } from "../ipc.ts";
import { unshippedBlockers } from "./cardDependencies.ts";
import { cardLanded } from "./cardLifecycle.ts";
import type { CardPresentation } from "./cardPresentation.ts";
import { lineOn } from "./cardRun.ts";
import type { CardRun, ConnectState, TeamRun } from "./connectIpc.ts";
import { afterWords } from "./wallRest.ts";
import { cardPageSays } from "./wallSentence.ts";
import type { WallState } from "../components/wall/wallState.ts";

/** A card on the Map of the team that proposed it. */
export interface MapCard { id: string; title: string; say: string; mark: WallState; /** The card it starts after, when that is here too. */ after: string | null; over: boolean }

/** The cards made from what the chat that plans proposed, in its order, with
 *  what each starts after: the cards it is blocked by, as on the Board, or the
 *  one before it where the person merges them one at a time. */
export function mapCards({ state, run, lead, board, says, now }: {
  state: Pick<ConnectState, "proposals" | "cardRun">;
  /** The team Plyloft follows, where it is that one's: it knows its proposals
   *  also while the chat that plans isn't here. */
  run?: Pick<TeamRun, "proposals"> | null;
  lead: string | null | undefined;
  board: readonly KanbanCard[];
  /** What its page says of it (`presentCard`). */
  says: (card: KanbanCard) => Pick<CardPresentation, "headline" | "column" | "inbox">;
  now: number;
}): MapCard[] {
  const ids = (state.proposals ?? []).filter((p) => p.from === lead || run?.proposals?.includes(p.id)).flatMap((p) => p.cards.filter((c) => c.created).map((c) => c.id));
  const line = state.cardRun && state.cardRun.cards.some((c) => ids.includes(c.id)) ? state.cardRun : null;
  const mine = ids.flatMap((id) => board.find((c) => c.id === id && !c.archived) ?? []);
  const out: MapCard[] = [];
  for (const card of mine) {
    const said = says(card);
    const base = { id: card.id, title: card.title, after: null, over: false };
    if (cardLanded(card)) { out.push({ ...base, say: said.headline, mark: "ready", over: true }); continue; }
    const started = card.columnId !== "todo" || said.column === "working";
    const held = started ? [] : [...unshippedBlockers(card, board), ...before(line, card.id, board)].filter((c, i, all) => all.findIndex((x) => x.id === c.id) === i);
    if (held.length) out.push({ ...base, say: `Starts ${afterWords(held)!.replace("After", "after")}`, mark: "quiet", after: held.find((h) => mine.includes(h))?.id ?? null });
    else if (said.column === "not-started") out.push({ ...base, say: line && lineOn(line, now) && line.cards.some((c) => c.id === card.id && c.step === "waiting") ? "Up next" : "Not started", mark: "quiet" });
    else {
      const it = cardPageSays(said);
      out.push({ ...base, say: said.headline, mark: it.state });
    }
  }
  // Two that wait for each other have no place under one another.
  for (const card of out) {
    const seen = new Set([card.id]);
    for (let at = card.after; at; at = out.find((c) => c.id === at)?.after ?? null) {
      if (seen.has(at)) { card.after = null; break; }
      seen.add(at);
    }
  }
  return out;
}

/** Started one at a time: the one before it, until it is merged. */
function before(line: CardRun | null, id: string, board: readonly KanbanCard[]): KanbanCard[] {
  const at = line?.afterMerge ? line.cards.findIndex((c) => c.id === id) : -1;
  if (at < 1 || line!.cards[at].step !== "waiting" || line!.cards[at - 1].step === "merged") return [];
  const card = board.find((c) => c.id === line!.cards[at - 1].id);
  return card && !card.archived && !cardLanded(card) ? [card] : [];
}
