/**
 * Where a project's terminals are while the Wall is shown. They stay where
 * `TileGrid` mounted them: up to four are `front`, in the Wall's place for open
 * chats; the others are `parked`, out of the window at the size they last had.
 *
 * Pure: `wallPlace.test.ts`.
 */
export type WallPlace = "front" | "parked";

const NONE: readonly string[] = [];

/** The terminals in front, or null where the grid is drawn as Terminals draws
 *  it. `shown`: the project on screen is on its Wall; then the others' grids
 *  have the Wall's size too, and park. `own`: this project was left on its
 *  Wall, and comes back there. */
export function wallFront({ shown, own, active, open }: { shown: boolean; own: boolean; active: boolean; open: readonly string[] }): readonly string[] | null {
  if (!shown && !own) return null;
  return active ? open : NONE;
}

export const placeIn = (front: readonly string[] | null, tileId: string): WallPlace | null =>
  front && (front.includes(tileId) ? "front" : "parked");

/** The chat after (or before) the one open, round the end. `items`: the chats
 *  of each tile of the Wall, in its order, the one a press opens first. */
export function nextChat(items: readonly (readonly string[])[], open: string, by: 1 | -1): string | null {
  const with_ = items.filter((chats) => chats.length > 0);
  if (with_.length === 0) return null;
  const at = with_.findIndex((chats) => chats.includes(open));
  if (at < 0) return with_[by === 1 ? 0 : with_.length - 1][0];
  return with_.length === 1 ? null : with_[(at + by + with_.length) % with_.length][0];
}

/** Where an arrow, Home or End goes among `count` tiles, `columns` a row;
 *  null: the key isn't one, or there is nothing that way. */
export function arrowTo(key: string, at: number, count: number, columns: number): number | null {
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + columns, ArrowUp: at - columns, Home: 0, End: count - 1 }[key];
  return to === undefined || to < 0 || to >= count || to === at ? null : to;
}

/** Side by side at most: two by two. */
export const MOST_BESIDE = 4;
/** Under this Codex's notices cover its prompt. */
export const LEAST_COLUMNS = 58;
/** Under this a long question of an AI's isn't whole on the screen. */
export const LEAST_ROWS = 22;
/** The text's left space (a shell's, the widest) and xterm's scrollbar. */
const NOT_TEXT = 16 + 14;
/** The list beside them (`--stage-wall-side`, App.css): beside one, beside
 *  several. */
const SIDE_OF_ONE = 288;
const SIDE = 240;
/** A chat's own row (wallChatBar.css), with its line. */
const HEADER = 50;
type Box = { width: number; height: number };
export const least = (cell: number): number => Math.ceil(LEAST_COLUMNS * cell + NOT_TEXT);

/** How many chats have room in this page: two in a row, and two rows of them
 *  where each is tall enough. */
export function chatsThatFit(page: Box, cell: Box): number {
  if (page.width - SIDE - 1 < 2 * least(cell.width)) return 1;
  return page.height - 1 >= 2 * (HEADER + LEAST_ROWS * cell.height) ? MOST_BESIDE : 2;
}

/** Beside one chat the list gives way first: narrower, then away. */
export type WallSideFit = "whole" | "narrow" | "none";
export function sideThatFits(page: number, cell: number): WallSideFit {
  return page - SIDE_OF_ONE >= least(cell) ? "whole" : page - SIDE >= least(cell) ? "narrow" : "none";
}

/** The panel beside one chat: a file, what changed. Under the least a line of
 *  code is cut in half; with the list whole beside it, it has more. */
const PANEL_LEAST = 360;
const PANEL_WITH_LIST = 480;
const PANEL_GRIP = 5;
/** The list's size with the panel open: it gives way so that the chat keeps
 *  its columns. Null: no room for both, and the panel lies over the chat. */
export function sideWithPanel(page: number, cell: number): WallSideFit | null {
  const room = page - least(cell) - PANEL_GRIP;
  return room >= SIDE_OF_ONE + PANEL_WITH_LIST ? "whole" : room >= SIDE + PANEL_LEAST ? "narrow" : room >= PANEL_LEAST ? "none" : null;
}

export type PanelPlace = { kind: "beside" } | { kind: "whole" } | { kind: "half"; side: "left" | "right" };
/** Which half a chat is in, of several in front (App.css, `data-front`). */
const halfOf = (front: readonly string[], id: string): "left" | "right" => ([0, 3].includes(front.indexOf(id)) ? "left" : "right");
/** Where the panel of chat `of` goes. With several in front, over the half its
 *  chat isn't in: nobody's size changes, and the chat stays in view. */
export function panelPlace(front: readonly string[], of: string | null, fits: boolean): PanelPlace {
  if (front.length < 2) return { kind: fits ? "beside" : "whole" };
  if (!of || !front.includes(of)) return { kind: "whole" };
  return { kind: "half", side: halfOf(front, of) === "left" ? "right" : "left" };
}
type PanelOf = { filesOf?: string; changesOf?: string };
/** Whose panel it is, and where; null: none, or it waits for its chat. A file
 *  only to read is of the chat the person is in. */
export function wallPanelAt(target: PanelOf | null | undefined, front: readonly string[], current: string | null, fits: boolean): PanelPlace | null {
  if (!target || (target.filesOf && !front.includes(target.filesOf))) return null;
  return panelPlace(front, target.filesOf ?? target.changesOf ?? current, fits);
}
/** Of those in front, the ones the person can see: not those under the panel. */
export const inView = (front: readonly string[], place: PanelPlace | null): readonly string[] =>
  !place || place.kind === "beside" ? front : front.filter((id) => place.kind === "half" && !isUnder(front, place, id));
/** The chat is under the panel. */
export const isUnder = (front: readonly string[] | null, place: PanelPlace | null, id: string | null): boolean =>
  place?.kind === "half" && !!id && !!front?.includes(id) && halfOf(front, id) === place.side;

/** Those shown of the ones open: with no room for all, the ones used last. */
export function inFront(open: readonly string[], used: readonly string[], fit: number): readonly string[] {
  return open.length <= fit ? open : open.filter((id) => used.slice(-fit).includes(id));
}
