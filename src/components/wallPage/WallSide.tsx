import { useRef, useState } from "react";
import { isMac } from "../../lib/platform";
import { besideOf, besideOff, openWallBeside } from "../../store/wallBeside";
import { useWallOpen } from "../../store/wallOpen";
import { CIcon } from "../ui/primitives";
import type { WallItem } from "../../lib/wallItems";
import { useWallPlaces, wallOrder } from "../../store/wallPlaces";
import type { TeamBrief } from "../../lib/teamBrief";
import { addsBeside } from "./addsBeside";
import { TeamAside } from "./TeamBriefs";
import { WallRow, WallRows, wallSentence, wallStateLine, wallStateWords, type WallTileProps } from "../wall";

type Shown = { item: WallItem; spoken: WallItem; tile: WallTileProps };

/** Beside a chat open on the Wall: the project's others, in the Wall's order
 *  and with its sentences, but for the ones that are `out`. They keep their places under the mouse.
 *  A chat of a team has its Map over them, in the place of the team's tile. */
export function WallSide({ workspaceId, tiles, out, current, team, front, onOpen }: { team: TeamBrief | null; front: readonly string[]; workspaceId: string; tiles: readonly Shown[]; out: ReadonlySet<string>; current: readonly string[]; onOpen: (item: WallItem) => void }) {
  const [pointed, setPointed] = useState(false);
  const open = useWallOpen();
  const off = besideOff(open, workspaceId);
  const order = useRef<readonly string[] | null>(null);
  const places = useWallPlaces((s) => s.byWorkspace);
  const all = wallOrder(tiles, places, pointed ? order.current : null);
  // A chat of a team that ended has its row over them: once, and where its tile
  // knows that it waits or works, in that one's words.
  const chatsIn = (t: Shown) => t.item.members.flatMap((m) => m.tileId ?? []);
  const above = (t: Shown) => !t.item.cards.length && chatsIn(t).length > 0 && chatsIn(t).every((id) => team?.rows.some((r) => r.left && r.tile === id));
  const brief = team && { ...team, rows: team.rows.map((r) => {
    const its = r.left && r.mark !== "needs-you" && tiles.find((t) => above(t) && chatsIn(t).includes(r.tile!))?.tile;
    return its && its.state !== r.mark && (its.state === "needs-you" || its.state === "working") ? { ...r, mark: its.state, say: wallSentence(its) ?? wallStateLine(its) } : r;
  }) };
  const shown = all.filter((t) => !above(t) && !out.has(t.item.viewKey) && !(team && t.item.kind === "team" && t.item.members.some((m) => m.tileId && team.tiles.includes(m.tileId))));
  order.current = all.map((t) => t.item.viewKey);
  return (
    <aside className="wall-side" onMouseEnter={() => setPointed(true)} onMouseLeave={() => setPointed(false)}>
      {brief && <TeamAside ws={workspaceId} brief={brief} front={front} />}
      {shown.length > 0 && <div onClickCapture={addsBeside((el) => {
      const at = [...(el.closest("ul")?.children ?? [])].findIndex((li) => li.contains(el));
      return el.closest(".wall-row") !== null && at >= 0 && openWallBeside(shown[at].spoken);
    })}>
      <WallRows label="Chats and cards">
        {shown.map(({ item, spoken, tile }) => (
          <WallRow
            key={item.viewKey}
            label={tile.name}
            detail={wallSentence(tile) ?? wallStateLine(tile)}
            mark={{ state: tile.state, words: wallStateWords(tile) }}
            current={current.includes(item.viewKey)}
            onPress={() => onOpen(spoken)}
            action={
              besideOf(open, spoken) && (
                <CIcon
                  icon="beside"
                  aria-label={`Open ${tile.name} beside`}
                  title={off ?? `Open beside (${isMac() ? "⌘-click" : "Ctrl-click"})`}
                  aria-disabled={off ? true : undefined}
                  onClick={() => openWallBeside(spoken)}
                />
              )
            }
          />
        ))}
      </WallRows>
      </div>}
    </aside>
  );
}
