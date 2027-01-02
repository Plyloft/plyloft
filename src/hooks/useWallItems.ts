import { useEffect, useMemo, useRef } from "react";
import { freshTipNow, useReviewTips, WALL_TIP_POLL_MS } from "../components/useReviewTip";
import { EMPTY_ARRAY } from "../lib/empties";
import { presentCard } from "../lib/cardPresentation";
import { approved, cardSaid } from "../lib/cardSaid";
import { cardKey, keepSame, ON_THE_WALL, wallItems, type CardSaid, type WallCard, type WallCopy, type WallItem, type WallTeam } from "../lib/wallItems";
import type { WallProjectRead } from "../lib/wallIpc";
import { useConnectView } from "../store/connectView";
import { useCopies } from "../store/copiesStore";
import { useNotSent } from "../store/notSent";
import { PAUSED_AGAIN_MS, readPaused, usePaused } from "../store/pausedStore";
import { sessionStatesNow } from "../store/sessionStates";
import { useTiles } from "../store/tileStore";
import { useWorkspaces } from "../store/workspaceStore";
import { builderPtys } from "./builderPtys";
import { useCardTrust } from "./useCardTrust";
import { cardLiveFrom, useCardLiveSources } from "./useCardLive";

/** A closed project is read every five minutes while somebody looks. */
const TIP_OLD_MS = 6 * 60_000;

/** The Wall's list from the live stores. `now` is the caller's clock
 *  (`useNow`), `closed` what `readClosedProjects` gave: an open project's own
 *  stores win over it. The list and each tile stay the same objects while
 *  nothing they say changed. `only`: the page of one project. It says what the
 *  whole list says of it, since every project still tells whose each chat is;
 *  the cards of the others are neither worked out nor asked of git.
 *  `closedSaid`: what is known of the cards in `closed` (`useClosedCards`).
 *  `behind`: the projects, one a line, where the Inbox knows more than what
 *  was read: its words are the card's there. Elsewhere they are its page's.
 *  `clocked`: `now` is `useWallClock`, which moves with the chats: what they
 *  print is no reason to work it all out again. */
export function useWallItems(now: number, closed: Readonly<Record<string, WallProjectRead>>, only?: string, closedSaid?: Readonly<Record<string, CardSaid>>, clocked = false, behind = ""): readonly WallItem[] {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const followed = useTiles((s) => (clocked ? null : s.byWorkspace));
  const notSent = useNotSent((s) => s.byTile);
  const saved = usePaused((s) => s.byWorkspace);
  const copiesOf = useCopies((s) => s.byWorkspace);
  const teamsOf = useConnectView((s) => s.byWorkspace);
  const goneAt = useConnectView((s) => s.goneAt);
  const sources = useCardLiveSources();
  // A commit made in another terminal changes nothing else of the card.
  const asked = useMemo(
    () => workspaces.flatMap(({ id }) => ((!only || id === only) && sources.kanban[id]?.loaded ? sources.kanban[id].cards.filter((c) => !c.archived && ON_THE_WALL.card(c) && approved(c)) : [])),
    [workspaces, sources.kanban, only],
  );
  const boards = useMemo(() => workspaces.flatMap(({ id }) => ((!only || id === only) && sources.kanban[id]?.loaded ? sources.kanban[id].cards : (closed[id]?.cards ?? []).flatMap((c) => c.whole ?? []))), [workspaces, sources.kanban, closed, only]);
  const trustOf = useCardTrust(boards);
  const tips = useReviewTips(asked, WALL_TIP_POLL_MS);
  const projects = only ?? workspaces.map((w) => w.id).join("\n");
  useEffect(() => {
    if (!projects) return;
    let timer: number | undefined;
    let gone = false;
    // Again until every disk has answered.
    const look = async () => {
      if (!(await readPaused(projects.split("\n"))) && !gone) timer = window.setTimeout(look, PAUSED_AGAIN_MS);
    };
    void look();
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [projects]);
  const last = useRef<readonly WallItem[]>(EMPTY_ARRAY);
  return useMemo(() => {
    const tiles = followed ?? useTiles.getState().byWorkspace;
    const cards: Record<string, readonly WallCard[] | null> = {};
    const copies: Record<string, readonly WallCopy[] | null> = {};
    const teams: Record<string, WallTeam | null> = {};
    const said: Record<string, CardSaid> = { ...closedSaid };
    const late = behind.split("\n");
    for (const { id } of workspaces) {
      const board = sources.kanban[id];
      cards[id] = board?.loaded ? board.cards : (closed[id]?.cards ?? null);
      copies[id] = copiesOf[id] ?? closed[id]?.copies ?? null;
      teams[id] = teamsOf[id] ?? (closed[id] && closed[id].at > (goneAt[id] ?? 0) ? closed[id].team : null);
      if (only && id !== only) continue;
      if (!board?.loaded) {
        const its = closed[id];
        if (!its || late.includes(id)) continue;
        for (const { whole, tip = null } of its.cards ?? []) {
          if (!whole || !ON_THE_WALL.card(whole)) continue;
          const key = cardKey(id, whole.id);
          const live = cardLiveFrom(sources, whole, tip, now);
          const page = cardSaid(whole, live, presentCard(whole, live), now - its.at < TIP_OLD_MS ? (tip?.branchTip ?? null) : null, trustOf(whole));
          // Since when it waits is known to the Inbox alone.
          said[key] = { ...page, ...(page.group === "needs_you" && said[key]?.since != null ? { since: said[key].since } : {}) };
        }
        continue;
      }
      for (const card of board.cards) {
        if (card.archived || !ON_THE_WALL.card(card)) continue;
        const tip = tips.get(`${id}::${card.id}`) ?? sources.reviewTips?.get(`${id}::${card.id}`) ?? null;
        const live = cardLiveFrom(sources, card, tip, now);
        const shown = presentCard(card, live);
        said[cardKey(id, card.id)] = cardSaid(card, live, shown, freshTipNow(`${id}::${card.id}`), trustOf(card));
      }
    }
    const all = wallItems({ projects: workspaces, tiles, states: sessionStatesNow(now), notSent, statePty: builderPtys(), saved, cards, copies, teams, said });
    last.current = keepSame(last.current, only ? all.filter((i) => i.workspaceId === only) : all);
    return last.current;
  }, [workspaces, followed, saved, copiesOf, teamsOf, goneAt, sources, tips, trustOf, closed, now, only, closedSaid, behind, notSent]);
}
