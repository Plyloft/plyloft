import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type ReactNode, type RefObject } from "react";
import type { WallItem } from "../../lib/wallItems";
import { wallDrop, wallMoved } from "../../lib/wallSort";
import { loadWallPlaces, noteWallPlaces, placeWallTile, useWallPlaces, wallOrder, wallPlaceOf } from "../../store/wallPlaces";
import { WallButton, WallGrid, WallTile, wallSentence, wallStateLine, type WallTileProps } from "../wall";
import { OPEN_TO_ANSWER, useTileAsks, WallQuestion } from "./WallQuestion";
import { useTileDrop } from "./useTileDrop";
import { moveHint, useWallMove } from "./useWallMove";
import { useWaitingSeen } from "./WallWaiting";
import { momentWords } from "../../lib/wallReplay";
import { replayedOf, stopReplay, type Replaying } from "../../store/wallReplay";
import { wallTileActions, wallTileMenu } from "./WallTileActions";

type Shown = { item: WallItem; spoken: WallItem; tile: WallTileProps };

/** What a tile puts on the screen: its time only as the words say it, so a
 *  second that changes no word draws nothing. */
const words = ({ spoken, tile }: Shown) => JSON.stringify([spoken.state.by, tile.name, tile.ai, tile.account, tile.state, wallStateLine(tile), wallSentence(tile), tile.more]);

const One = memo(
  function One({ item, spoken, tile, onOpen, lost, replay }: Shown & { replay?: WallTileProps["replay"]; onOpen: (item: WallItem) => void; lost: RefObject<string | null> }) {
    // A chat that is resumed is drawn anew: with the keyboard in it, it goes
    // back on it (`WallBoard`). Read while the old one is still there.
    useLayoutEffect(() => () => {
      if (document.activeElement?.closest("[data-wall-item]")?.getAttribute("data-wall-item") === item.viewKey) lost.current = item.id;
    }, [item.id, item.viewKey, lost]);
    const asks = useTileAsks(spoken);
    const drop = useTileDrop(item, !!replay);
    const open = () => onOpen(spoken);
    return (
      <WallTile
        {...tile}
        where={item.place === "copy" && item.kind !== "copy" ? "in its own copy" : undefined}
        onOpen={open}
        replay={replay}
        drop={drop}
        question={asks && asks !== "open" ? <WallQuestion asked={asks} spoken={spoken} /> : undefined}
        actions={asks === "open" ? <><WallButton onClick={open}>{OPEN_TO_ANSWER}</WallButton>{wallTileActions(item)}</> : wallTileActions(item)}
        menu={wallTileMenu(item)}
      />
    );
  },
  (a, b) => a.item === b.item && a.onOpen === b.onOpen && JSON.stringify(a.replay) === JSON.stringify(b.replay) && words(a) === words(b),
);

/** How long a mouse that has stopped, or a keyboard, still holds the tiles. */
export const HOLD_MS = 3_000;

/** A tile that stands before the others and would push them: while they are
 *  held it neither comes nor goes. */
export function useStill(tile: ReactNode, held: boolean): ReactNode {
  const was = useRef(tile);
  if (!held || (tile === null) === (was.current === null)) was.current = tile;
  return was.current;
}

/** Undefined: nothing happened to it, and it stays as it is. */
function saidThen(run: Replaying, key: string): WallTileProps["replay"] {
  const its = replayedOf(run, key);
  return its && { time: momentWords(its.at, its.at), words: its.words, mark: its.mark, just: its.just };
}

const NONE_OUT: ReadonlySet<string> = new Set();

/** One project's tiles, who waits for the person first. They keep their places
 *  while the mouse moves over them or the keyboard is in one: nobody presses
 *  the wrong chat because it has just moved. Neither, left there, holds them
 *  longer than `HOLD_MS`; the keyboard stays on its tile wherever that goes.
 *  The ones the person moved are where they were put, waiting or not.
 *  `reading`: the answers they are put in order by are
 *  still coming for the first time, and nothing is held until they are in.
 *  `first` and `last`: `WallAside`s, which nobody moves; `first` comes and goes
 *  only when nothing is held.
 *  `out`: the tiles, by `viewKey`, that aren't drawn. They keep their places
 *  among the others, and a place is always one among all.
 *  `replay`: while it plays, the tiles are the ones it began with, in their
 *  order and their size; the first press on them only stops it. */
export function WallBoard({ label, tiles, out = NONE_OUT, onOpen, reading = false, first = null, last, replay = null }: { replay?: Replaying | null; label: string; tiles: readonly Shown[]; out?: ReadonlySet<string>; onOpen: (item: WallItem) => void; reading?: boolean; first?: ReactNode; last?: ReactNode }) {
  const [pointed, setPointed] = useState(false);
  const [typed, setTyped] = useState(false);
  const [, drawAgain] = useState(0);
  const root = useRef<HTMLDivElement | null>(null);
  const rest = useRef<number | undefined>(undefined);
  const typedLast = useRef<number | undefined>(undefined);
  const { loaded, byWorkspace, putBack } = useWallPlaces();
  const [said, setSaid] = useState("");
  const order = useRef<{ keys: readonly string[]; putBack: number } | null>(null);
  const dragged = useRef(false);
  // The draw that brings them in still puts them in order.
  const read = useRef(false);
  const holds = read.current;
  if (!reading) read.current = true;
  // Asked of the page each time: a tile that goes with the keyboard in it
  // says nothing as it leaves.
  const inside = () => root.current?.contains(document.activeElement) === true;
  const focused = inside();
  const wasDragged = dragged.current;
  // What the mouse goes over is still while a tile is dragged, too.
  const held = holds && (pointed || (typed && focused) || wasDragged) && order.current?.putBack === putBack ? order.current.keys : null;
  const all = wallOrder(tiles, byWorkspace, held);
  const settled = all.filter((t) => !out.has(t.item.viewKey));
  const keys = settled.map((t) => t.item.viewKey);
  order.current = { keys: all.map((t) => t.item.viewKey), putBack };
  const front = useStill(first, held !== null || replay !== null);
  const end = useStill(last ?? null, replay !== null);

  const drop = (key: string, place: number) => {
    const from = keys.indexOf(key);
    if (from < 0) return;
    const [its, ...others] = wallDrop(all, all.indexOf(settled[from]), all.indexOf(settled[place]), ({ item }) => wallPlaceOf(byWorkspace[item.workspaceId], item));
    placeWallTile(its.x.item, its.place, Date.now(), others.map((o) => ({ item: o.x.item, place: o.place })));
    setSaid(`${its.x.tile.name} moved to ${place + 1} of ${settled.length}`);
  };
  const { moving, onPointerDown, onKeyDown } = useWallMove(keys, drop);
  dragged.current = moving !== null;
  // Dragged: as it will be when it is let go here.
  const from = moving ? keys.indexOf(moving.key) : -1;
  const there = moving && moving.place !== null && from >= 0 ? wallMoved(settled, from, moving.place) : settled;
  const began = useRef<readonly Shown[] | null>(null);
  began.current = replay ? began.current ?? there : null;
  const shown = began.current?.map((t) => tiles.find((now) => now.item.viewKey === t.item.viewKey) ?? t) ?? there;
  const playing = replay !== null;
  useLayoutEffect(() => {
    if (!playing) return;
    const all = [...(root.current?.querySelector(".wall-grid")?.children ?? [])] as HTMLElement[];
    const sizes = all.map((t) => t.getBoundingClientRect().height);
    all.forEach((t, i) => Object.assign(t.style, { boxSizing: "border-box", height: `${sizes[i]}px`, overflow: "hidden" }));
    return () => all.forEach((t) => Object.assign(t.style, { boxSizing: "", height: "", overflow: "" }));
  }, [playing]);
  const waiting = loaded ? shown.flatMap((t, i) => (t.tile.state === "needs-you" ? [i] : [])) : [];
  useWaitingSeen(root, tiles[0]?.item.workspaceId ?? null, waiting, shown.map((t) => t.item.viewKey));

  useEffect(() => void loadWallPlaces(), []);
  const here = tiles.map(({ item }) => `${item.workspaceId}\0${item.id}\0${item.viewKey}`).sort().join("\n");
  const latest = useRef(tiles);
  latest.current = tiles;
  useEffect(() => {
    for (const ws of new Set(latest.current.map((t) => t.item.workspaceId))) noteWallPlaces(ws, latest.current.map((t) => t.item).filter((i) => i.workspaceId === ws));
  }, [here, loaded]);

  const still = useCallback(() => {
    window.clearTimeout(rest.current);
    setPointed(false);
  }, []);
  const moved = useCallback(() => {
    window.clearTimeout(rest.current);
    rest.current = window.setTimeout(() => setPointed(false), HOLD_MS);
    setPointed(true);
  }, []);
  const typing = useCallback(() => {
    window.clearTimeout(typedLast.current);
    typedLast.current = window.setTimeout(() => setTyped(false), HOLD_MS);
    setTyped(true);
  }, []);
  useEffect(() => () => { window.clearTimeout(rest.current); window.clearTimeout(typedLast.current); }, []);
  const lost = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = lost.current;
    lost.current = null;
    if (id === null || (document.activeElement && document.activeElement !== document.body)) return;
    const its = tiles.find((t) => t.item.id === id)?.item.viewKey;
    [...(root.current?.querySelectorAll<HTMLElement>("[data-wall-item]") ?? [])].find((x) => its && x.dataset.wallItem === its)?.querySelector<HTMLElement>(".wall-tile-open")?.focus();
  });
  // It was there while this was drawn, and went with its tile; or the drag has
  // just ended.
  useLayoutEffect(() => {
    if ((focused && !inside()) || (wasDragged && !moving)) drawAgain((n) => n + 1);
  });
  const left = useCallback((e: FocusEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget)) drawAgain((n) => n + 1);
  }, []);
  return (
    <div
      ref={root}
      className="wall-board"
      data-moving={moving ? "true" : undefined}
      onPointerDownCapture={(e) => { if (playing) e.stopPropagation(); }}
      onClickCapture={(e) => {
        if (!playing) return;
        e.stopPropagation();
        e.preventDefault();
        stopReplay();
      }}
      onKeyDownCapture={(e) => {
        // Alt alone says nothing yet: the key after it is the press.
        if (!playing || !e.altKey || e.key === "Alt") return;
        e.stopPropagation();
        e.preventDefault();
        stopReplay();
      }}
      onMouseEnter={moved}
      onMouseMove={moved}
      onMouseLeave={still}
      onFocus={typing}
      onBlur={left}
      onPointerDown={onPointerDown}
      onKeyDown={(e) => {
        typing();
        onKeyDown(e);
      }}
    >
      <WallGrid label={label} hint={moveHint()}>
        {front}
        {/* Not before their places are read: they would jump. */}
        {loaded && shown.map((t) => (
          <One key={t.item.viewKey} item={t.item} spoken={t.spoken} tile={t.tile} onOpen={onOpen} lost={lost} replay={replay ? saidThen(replay, t.item.viewKey) : undefined} />
        ))}
        {end}
      </WallGrid>
      <p className="wall-unseen" role="status">{said}</p>
    </div>
  );
}
