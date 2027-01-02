import { useMemo, useRef } from "react";
import { freshTipNow } from "../components/useReviewTip";
import type { WallTileProps } from "../components/wall";
import type { KanbanCard } from "../ipc";
import type { CardLive, CardPresentation } from "../lib/cardPresentation";
import { cardSaid } from "../lib/cardSaid";
import type { ReviewTrustSaid } from "../lib/claudeReviewTrust";
import { EMPTY_ARRAY } from "../lib/empties";
import { cardKey, keepSame, ON_THE_WALL, wallItems, type CardSaid, type WallItem } from "../lib/wallItems";
import { cardPageSays } from "../lib/wallSentence";
import { useNotSent } from "../store/notSent";
import { usePaused } from "../store/pausedStore";
import { sessionStatesNow } from "../store/sessionStates";
import { useSettings } from "../store/settingsStore";
import { wallOn } from "../lib/settingsShape";
import { useTiles } from "../store/tileStore";
import { useWorkspaces } from "../store/workspaceStore";
import { useNow } from "./useNeedsYou";
import { builderPtys } from "./builderPtys";
import { useWallTiles } from "./useWallTiles";

/** The simple page (card 3.7): with the Wall on, every card's, from wherever
 *  it was opened. Only this decides it. */
export const useSimpleCard = (): boolean => useSettings((s) => wallOn(s.settings));

/** What the open card says of itself now, by its branch as git has it. */
export const saidNow = (card: KanbanCard, live: CardLive, shown: CardPresentation, trust: ReviewTrustSaid): CardSaid =>
  cardSaid(card, live, shown, freshTipNow(`${card.workspaceId}::${card.id}`), trust);

/** What the card's page says: its tile's own words, also for a card that has
 *  no tile now (not started, shipped, archived). `null` with no `said`. */
export function useCardTile(said: CardSaid | null, card: KanbanCard, shown: CardPresentation): WallTileProps | null {
  const now = useNow();
  const cwd = useWorkspaces((s) => s.workspaces.find((w) => w.id === card.workspaceId)?.cwd ?? "");
  const tiles = useTiles((s) => s.byWorkspace[card.workspaceId]);
  const saved = usePaused((s) => s.byWorkspace[card.workspaceId]);
  const notSent = useNotSent((s) => s.byTile);
  const last = useRef<readonly WallItem[]>(EMPTY_ARRAY);
  const ws = card.workspaceId;
  const key = cardKey(ws, card.id);
  const saidNow = JSON.stringify(said);
  const items = useMemo(() => {
    if (!saidNow || saidNow === "null") return EMPTY_ARRAY as readonly WallItem[];
    const all = wallItems({
      projects: [{ id: ws, cwd }], tiles: { [ws]: tiles }, states: sessionStatesNow(now), notSent, statePty: builderPtys(), saved: { [ws]: saved },
      cards: { [ws]: [{ ...card, archived: false }] }, copies: {}, teams: {}, said: { [key]: JSON.parse(saidNow) }, show: key,
    });
    last.current = keepSame(last.current, all.filter((i) => i.kind === "card"));
    return last.current;
  }, [saidNow, card, ws, key, cwd, tiles, saved, now, notSent]);
  const [tile] = useWallTiles(items, now);
  if (!tile || !said) return null;
  // A card with no tile: the Board's words for it, in the Wall's four states.
  return !card.archived && ON_THE_WALL.card(card) ? tile.tile : { name: tile.tile.name, ai: tile.tile.ai, account: tile.tile.account, ...cardPageSays(shown) };
}
