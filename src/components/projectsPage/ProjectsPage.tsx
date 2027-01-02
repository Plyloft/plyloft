import "../wallPage/wallPage.css";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useClosedCards } from "../../hooks/useClosedCards";
import { useNeedsYou } from "../../hooks/useNeedsYou";
import { useSharedFolders } from "../../hooks/useSharedFolders";
import { useWallClock } from "../../hooks/useWallClock";
import { useWallItems } from "../../hooks/useWallItems";
import { useWallTiles } from "../../hooks/useWallTiles";
import { forYouRows } from "../../lib/wallNoChat";
import { projectTiles, type ProjectTile } from "../../lib/wallProjects";
import { ADD_PROJECT_LABEL, useAddProject } from "../../store/addProjectStore";
import { askArchive, openArchived, useArchive } from "../../store/archiveStore";
import { useConnectAttention } from "../../store/connectAttention";
import { openProjectWall } from "../../store/projectsPage";
import { focusWallStart } from "../../store/tileActions";
import { placeProjects, putProjectBack } from "../../store/projectPlaces";
import { PUT_BACK } from "../../store/wallPlaces";
import { wallDrop, wallMoved } from "../../lib/wallSort";
import { useWorkspaces } from "../../store/workspaceStore";
import { ModeHeader } from "../ModeHeader";
import { Icon, MoreMenu } from "../ux";
import { WallButton, WallGrid, WallSurface, WallTile } from "../wall";
import { HOLD_MS, useStill } from "../wallPage/WallBoard";
import { forYou } from "../wallPage/WallNoChat";
import { moveHint, useWallMove } from "../wallPage/useWallMove";

/** Every project, a tile each (`behavior.wall`). It mounts no
 *  terminal and stops none, and opens no project before it is pressed: of one not opened
 *  yet it reads the cards and the copies, one project at a time. */
export function ProjectsPage() {
  const now = useWallClock();
  const workspaces = useWorkspaces((s) => s.workspaces);
  const { feed } = useNeedsYou(now);
  const { closed, said, behind, reading, retry } = useClosedCards(feed);
  const items = useWallItems(now, closed, undefined, said, true, behind);
  const chats = useWallTiles(items, now);
  const [held, hold, drag] = useHeld();
  const order = useRef<readonly string[] | null>(null);
  const folders = useSharedFolders();
  const connect = useConnectAttention((s) => s.byWorkspace);
  const lines = new Map(Object.values(connect).flat().flatMap((r) => (r.connect.cards ? [[r.workspaceId, { say: `${r.connect.label} · ${r.where}`, card: r.connect.cards.card }] as const] : [])));
  const tiles = projectTiles(workspaces, chats, held ? order.current : null, reading, lines).map((t) => ({ ...t, tile: { ...t.tile, detail: folders.get(t.id) } }));
  const archived = useArchive((s) => s.projects.length);
  const failed = workspaces.some((w) => reading(w.id) === "failed");
  order.current = tiles.map((t) => t.id);
  const first = useStill(forYou(forYouRows(feed), true), held);
  // Asked for: it goes at once, also under the mouse.
  const putBack = useCallback((id: string) => {
    order.current = null;
    putProjectBack(id);
  }, []);
  return (
    <WallSurface>
      <ModeHeader mode={null} label="Projects" unscoped actions={
        <>
          {failed && <WallButton onClick={retry}>Read again</WallButton>}
          <WallButton onClick={() => useAddProject.getState().openAddProject()}>{ADD_PROJECT_LABEL}</WallButton>
        </>
      } />
      <ProjectsBoard tiles={tiles} first={first} onOpen={open} onTouch={hold} onDrag={drag} onPutBack={putBack} archived={archived} />
    </WallSurface>
  );
}

export function ProjectsBoard({ tiles, first, onOpen, onTouch, onDrag, onPutBack, archived = 0 }: { tiles: readonly ProjectTile[]; first?: ReactNode; onOpen: (id: string) => void; onTouch?: () => void; onDrag?: (on: boolean) => void; onPutBack?: (id: string) => void; archived?: number }) {
  const root = useRef<HTMLDivElement | null>(null);
  // Back from a project's Wall, or at launch: on the project that is open.
  useEffect(() => {
    const id = useWorkspaces.getState().activeId;
    const its = [...(root.current?.querySelectorAll<HTMLElement>("[data-project]") ?? [])];
    (its.find((el) => el.dataset.project === id) ?? its[0])?.querySelector<HTMLElement>(".wall-tile-open")?.focus();
  }, []);
  // By the Wall's own rule and hands (`WallBoard`).
  const [said, setSaid] = useState("");
  const places = useWorkspaces((s) => s.workspaces);
  const placeOf = (t: ProjectTile) => places.find((w) => w.id === t.id)?.projectsPlace ?? null;
  const keys = tiles.map((t) => t.id);
  const { moving, onPointerDown, onKeyDown } = useWallMove(keys, (id, to) => {
    const from = keys.indexOf(id);
    if (from < 0) return;
    placeProjects(wallDrop(tiles, from, to, placeOf).map(({ x, place }) => ({ id: x.id, place })));
    setSaid(`${tiles[from].tile.name} moved to ${to + 1} of ${tiles.length}`);
  });
  const dragged = moving !== null;
  useLayoutEffect(() => onDrag?.(dragged), [dragged, onDrag]);
  const from = moving ? keys.indexOf(moving.key) : -1;
  const shown = moving && moving.place !== null && from >= 0 ? wallMoved(tiles, from, moving.place) : tiles;
  return (
    <div className="wall-projects">
      <div
        ref={root}
        className="wall-board"
        data-moving={dragged || undefined}
        onMouseMove={onTouch}
        onPointerDown={onPointerDown}
        onKeyDown={(e) => {
          onTouch?.();
          onKeyDown(e);
        }}
      >
        <WallGrid label="Projects" hint={moveHint()}>
          {first}
          {shown.map((t) => (
            <One key={t.id} {...t} onOpen={onOpen} onPutBack={placeOf(t) ? onPutBack : undefined} />
          ))}
        </WallGrid>
        <p className="wall-unseen" role="status">{said}</p>
      </div>
      {archived > 0 && (
        <p className="wall-projects-foot">
          <WallButton look="quiet" onClick={openArchived}>{`Archived projects (${archived})`}</WallButton>
        </p>
      )}
    </div>
  );
}

const One = memo(
  function One({ id, tile, onOpen, onPutBack }: ProjectTile & { onOpen: (id: string) => void; onPutBack?: (id: string) => void }) {
    return (
      <div className="wall-project" data-project={id} data-quiet={tile.state === "quiet" || undefined}>
        <WallTile {...tile} onOpen={() => onOpen(id)} menu={<More id={id} name={tile.name} onPutBack={onPutBack} />} />
      </div>
    );
  },
  (a, b) => a.id === b.id && a.onOpen === b.onOpen && a.onPutBack === b.onPutBack && JSON.stringify(a.tile) === JSON.stringify(b.tile),
);

function More({ id, name, onPutBack }: { id: string; name: string; onPutBack?: (id: string) => void }) {
  return (
    <MoreMenu
      items={[...(onPutBack ? [{ label: PUT_BACK, onSelect: () => onPutBack(id) }] : []), { label: "Archive", onSelect: () => void askArchive({ id, name }) }]}
      trigger={({ ref, props, icon }) => (
        <WallButton look="quiet" ref={ref} aria-label={`More for ${name}`} {...props}>
          <Icon name={icon} />
        </WallButton>
      )}
    />
  );
}

/** The project's Wall, with the keyboard on its first tile. */
function open(id: string): void {
  openProjectWall(id);
  focusWallStart(id);
}

/** Nothing moves under a mouse or a key that has just been used, nor while a
 *  tile is dragged. */
function useHeld(): [boolean, () => void, (on: boolean) => void] {
  const [held, setHeld] = useState(false);
  const [dragged, setDragged] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const hold = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setHeld(false), HOLD_MS);
    setHeld(true);
  };
  return [held || dragged, hold, setDragged];
}
