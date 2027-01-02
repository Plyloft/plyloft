// The name and the state of a chat stand over it. With one chat open on the
// Wall they are in the page's one row, outside its tile: these find one from
// the other.

/** That row: a tile's own in Terminals, an open chat's on the Wall. */
export const HEADER = ".tile-header, .wall-chat-bar";

/** The row over this tile, wherever it is drawn. */
export function headerOf(tile: HTMLElement): HTMLElement | null {
  const own = tile.querySelector<HTMLElement>(":scope > .tile-header, :scope > .wall-chat-bar");
  const id = tile.dataset.tileId;
  return own ?? (id ? document.querySelector<HTMLElement>(`.wall-chat-bar[data-header-of="${CSS.escape(id)}"]`) : null);
}

/** The tile of what is pressed or has the keyboard: the one around it, or the
 *  one whose row it is in. */
export function tileOf(el: Element | null | undefined): HTMLElement | null {
  const tile = el?.closest<HTMLElement>("[data-tile-id]");
  if (tile) return tile;
  const id = el?.closest<HTMLElement>("[data-header-of]")?.dataset.headerOf;
  return id ? document.querySelector<HTMLElement>(`[data-tile-id="${CSS.escape(id)}"]`) : null;
}
