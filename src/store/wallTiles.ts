import { closeWallCopies, useWallCopies } from "./wallCopies";
import { useTiles } from "./tileStore";
import { useWallMap } from "./wallMap";
import { putWallChats, setWallOpen, wallChatsOf, type WallChats } from "./wallOpen";

/** What is in front of a Wall's tiles: open chats, a Map, a new team, Copies. */
export interface InFront { chats: WallChats | null; map: boolean; making: boolean; copies: string | null | undefined }

export function inFrontOfTiles(ws: string): InFront | null {
  const { on, making } = useWallMap.getState();
  const copies = useWallCopies.getState();
  const now: InFront = { chats: wallChatsOf(ws), map: !!on[ws], making: !!making[ws], copies: copies.of === ws ? copies.from : undefined };
  return now.chats || now.map || now.making || now.copies !== undefined ? now : null;
}

const put = (ws: string, map: boolean, making: boolean) =>
  useWallMap.setState((s) => ({ on: { ...s.on, [ws]: map }, making: { ...s.making, [ws]: making } }));

/** A tour points at the tiles and at the box under them. What was in front
 *  goes on behind, and is given back as it was: no chat is closed, and a page
 *  of the Map keeps its place. */
export function showWallTiles(ws: string): void {
  const was = inFrontOfTiles(ws);
  if (!was) return;
  if (was.chats) setWallOpen(ws, null);
  if (was.map || was.making) put(ws, false, false);
  if (was.copies !== undefined) closeWallCopies();
}

export function putBackInFront(ws: string, was: InFront | null): void {
  // One the person opened meanwhile stays in front.
  if (!was || inFrontOfTiles(ws)) return;
  const there = (id: string) => !!useTiles.getState().byWorkspace[ws]?.tiles.some((t) => t.id === id && !t.pendingClose);
  if (was.chats?.open.some(there)) putWallChats(ws, { open: was.chats.open.filter(there), used: was.chats.used.filter(there) });
  if (was.map || was.making) put(ws, was.map, was.making);
  if (was.copies !== undefined) useWallCopies.setState({ of: ws, from: was.copies });
}
