import { useMemo, type ReactNode } from "react";
import type { KanbanCard } from "../../ipc";
import type { WallItem } from "../../lib/wallItems";
import { cardsGoTo, pickerAreas } from "../../lib/areaPicker";
import { colleagueSays, elsewhereWords, EVERYONES, MINE, ofAnotherArea, SHOW, SHOW_ALL_AREAS, showLabel, waitWords, WHOSE } from "../../lib/wallShow";
import { useAreas, useAreasView, useCurrentArea } from "../../store/areaStore";
import { useKanban } from "../../store/kanbanStore";
import { useUi } from "../../store/uiStore";
import { showEveryone, useColleaguesCards, useEveryone } from "../../store/wallShow";
import { AreaPicker, ShowMenu, useAreaItems } from "../AreaPicker";
import { WallAside, WallButton, WallPart, WallRow, WallTile, type WallTileProps } from "../wall";

/** Under the project's name: whose cards, on the Wall where a colleague has
 *  some, and which area's. Elsewhere, and with no colleague, the area alone. */
export function WallShow({ workspaceId, onWall }: { workspaceId: string; onWall: boolean }) {
  const area = useAreaItems(workspaceId);
  const some = useColleaguesCards(workspaceId).cards.length > 0;
  const everyone = useEveryone(workspaceId);
  if (!onWall || !some) return <AreaPicker workspaceId={workspaceId} />;
  const says = showLabel(everyone, area?.current ?? null);
  return (
    <ShowMenu
      label={SHOW}
      items={[
        { heading: WHOSE },
        { label: MINE, checked: !everyone, onSelect: () => showEveryone(workspaceId, false) },
        { label: EVERYONES, checked: everyone, onSelect: () => showEveryone(workspaceId, true) },
        ...(area ? [{ heading: "Area" }, ...area.items] : []),
      ]}
      says={says}
      hint="choose what the Wall shows"
      title={area?.current ? `${says} — ${cardsGoTo(area.current)}` : says}
    />
  );
}

type Shown = { item: WallItem; tile: WallTileProps };

/** What of a project's Wall is out of sight, how much that is, and the
 *  colleagues' cards that are in it. */
export function useWallShown(workspaceId: string, tiles: readonly Shown[]) {
  const area = useCurrentArea(workspaceId);
  const view = useAreasView(workspaceId);
  const cards = useKanban((s) => s.byWorkspace[workspaceId]?.cards);
  const everyone = useEveryone(workspaceId);
  const { cards: theirs, login } = useColleaguesCards(workspaceId);
  const hidden = useMemo(() => {
    const areas = pickerAreas(view);
    return tiles.filter(({ item }) => ofAnotherArea(item.cards.map(({ id }) => cards?.find((c) => c.id === id)), area, areas));
  }, [tiles, area, view, cards]);
  // One with a chat open on it here is among the tiles already.
  const held = everyone ? theirs.filter((c) => !tiles.some((t) => t.item.cards.some((x) => x.id === c.id))) : [];
  const colleagues = held.filter((c) => !ofAnotherArea([c], area, pickerAreas(view)));
  return {
    out: useMemo(() => new Set(hidden.map((t) => t.item.viewKey)), [hidden]),
    colleagues,
    login,
    elsewhere: { count: hidden.length + held.length - colleagues.length, waiting: hidden.filter((t) => t.tile.state === "needs-you").length },
  };
}

export const colleagueKey = (cardId: string) => `colleague:${cardId}`;

/** After the person's own, and nobody moves them. Each opens its card. */
export function colleagueTiles(workspaceId: string, cards: readonly KanbanCard[], login: string | null): ReactNode {
  return cards.map((c) => {
    const { initials, who, words } = colleagueSays(c, login);
    return (
      <WallAside key={colleagueKey(c.id)}>
        <WallTile name={c.title} ai={who} initials={initials} state="quiet" stateWords={words} itemKey={colleagueKey(c.id)} onOpen={() => useUi.getState().selectCard(workspaceId, c.id, true)} />
      </WallAside>
    );
  });
}

/** What the area leaves out, and whether any of it waits for the person. */
export function WallElsewhere({ workspaceId, count, waiting }: { workspaceId: string; count: number; waiting: number }) {
  if (count === 0) return null;
  return (
    <WallPart name="Other areas">
      <WallRow
        label={elsewhereWords(count)}
        mark={waiting ? { state: "needs-you", words: waitWords(waiting) } : undefined}
        action={<WallButton onClick={() => useAreas.getState().choose(workspaceId, null)}>{SHOW_ALL_AREAS}</WallButton>}
      />
    </WallPart>
  );
}
