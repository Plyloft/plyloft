import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { nextFrameOrTimer } from "../../lib/nextFrame";
import { isWindows } from "../../lib/platform";

/** Less than this is a click by an unsteady hand. */
const MOVES_AT = 5;
/** So near the top or the bottom of the page, it scrolls. */
const EDGE = 48;
const SCROLL = 12;

type Slot = { left: number; top: number; right: number; bottom: number };
const away = (s: Slot, x: number, y: number) => Math.hypot(Math.max(s.left - x, 0, x - s.right), Math.max(s.top - y, 0, y - s.bottom));

/** The tiles that take a place. *For you* and the release (`data-wall-aside`)
 *  stand in the same grid and stay where they are. */
export const placed = (grid: Element): Element[] => [...grid.children].filter((c) => !c.hasAttribute("data-wall-aside"));

/** The grid a tile is in, and its own place there: itself, or what holds it. */
function placeIn(target: Element): { tile: HTMLElement; slot: Element; grid: HTMLElement } | null {
  const tile = target.closest<HTMLElement>(".wall-tile");
  const grid = tile?.closest<HTMLElement>(".wall-grid");
  const slot = grid && placed(grid).find((c) => c.contains(tile));
  return tile && grid && slot ? { tile, slot, grid } : null;
}

/** What scrolls the tiles: the page, or the part of it they are in. */
function scrollerOf(grid: Element): HTMLElement | null {
  let at = grid.parentElement;
  while (at && !/auto|scroll/.test(getComputedStyle(at).overflowY)) at = at.parentElement;
  return at;
}

/** What says it can be done, for who can't see the tiles. */
export const moveHint = () => `${isWindows() ? "Alt" : "Option"} with an arrow key, Home or End moves a tile.`;

/** How many tiles are in the first row. */
function columnsOf(grid: Element): number {
  const tops = [...grid.children].map((c) => c.getBoundingClientRect().top);
  const second = tops.findIndex((top) => top > tops[0] + 1);
  return second < 0 ? tops.length : second;
}

/**
 * Moving a tile of the Wall, by dragging it or with Alt (⌥) and the arrows,
 * Home and End. `keys` are the tiles in the order shown, which is the order of
 * the grid's children. While one is dragged `moving` says where it would land,
 * and the page shows it there; `drop` is called once, when it is let go.
 *
 * It never uses the browser's own drag and drop, nor one tile on another: a
 * tile takes a place, and whoever was there moves on.
 */
export function useWallMove(keys: readonly string[], drop: (key: string, place: number) => void) {
  const [moving, setMoving] = useState<{ key: string; place: number | null } | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  const latest = useRef({ keys, drop });
  latest.current = { keys, drop };
  // One that came or went meanwhile: where it was picked up is no more.
  const there = [...keys].sort().join("\0");
  useLayoutEffect(() => () => cancel.current?.(), [there]);

  function onPointerDown(e: PointerEvent<HTMLElement>) {
    if (e.button !== 0 || !e.isPrimary || e.pointerType === "touch" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || cancel.current) return;
    const its = placeIn(e.target as Element);
    if (!its || (e.target as Element).closest(".wall-tile-acts, .wall-tile-menu")) return;
    const { tile, slot, grid } = its;
    const from = placed(grid).indexOf(slot);
    const key = latest.current.keys[from];
    const page = scrollerOf(grid);
    if (!key || !page) return;
    const { pointerId } = e;
    // A mouse that never says which buttons are down says nothing by it.
    const pressed = (e.buttons & 1) === 1;
    // The press is about to take the keyboard: whether a key had put it here.
    const kept = document.activeElement?.matches(":focus-visible") ? document.activeElement : null;
    let left = false;
    const start = { x: e.clientX, y: e.clientY };
    let at = start;
    let slots: Slot[] | null = null;
    let place: number | null = null;
    let frame = () => {};

    // The places as they were when it was picked up, so that the others moving
    // aside never change what the mouse is over.
    const look = () => {
      const its = grid.getBoundingClientRect();
      const on = page.getBoundingClientRect();
      const [x, y] = [at.x - its.left, at.y - its.top];
      let next: number | null = null;
      if (at.x >= on.left && at.x <= on.right && at.y >= on.top && at.y <= on.bottom) {
        const far = slots!.map((s) => away(s, x, y));
        next = far.indexOf(Math.min(...far));
      }
      if (next === place) return;
      place = next;
      left = true;
      setMoving({ key, place });
    };
    const scroll = () => {
      const on = page.getBoundingClientRect();
      const by = at.y < on.top + EDGE ? -SCROLL : at.y > on.bottom - EDGE ? SCROLL : 0;
      if (by && at.x >= on.left && at.x <= on.right) page.scrollTop += by;
      look();
      frame = nextFrameOrTimer(scroll);
    };
    // The press that ends a drag opens nothing, also after Esc.
    const swallow = (click: Event) => {
      click.preventDefault();
      click.stopPropagation();
    };
    const free = () => window.removeEventListener("click", swallow, true);
    const released = () => {
      window.removeEventListener("pointerup", released, true);
      window.removeEventListener("pointerdown", released, true);
      setTimeout(free);
    };

    function move(event: globalThis.PointerEvent) {
      if (event.pointerId !== pointerId) return;
      // Let go where no window could say so.
      if (event.type === "pointermove" && pressed && !(event.buttons & 1)) {
        stop();
        return released();
      }
      at = { x: event.clientX, y: event.clientY };
      if (!slots) {
        if (Math.hypot(at.x - start.x, at.y - start.y) < MOVES_AT) return;
        const its = grid!.getBoundingClientRect();
        slots = placed(grid!).map((c) => {
          const r = c.getBoundingClientRect();
          return { left: r.left - its.left, top: r.top - its.top, right: r.right - its.left, bottom: r.bottom - its.top };
        });
        place = from;
        grid!.setPointerCapture?.(pointerId);
        tile!.dataset.moving = "true";
        window.getSelection()?.removeAllRanges();
        window.addEventListener("click", swallow, true);
        window.addEventListener("pointerup", released, true);
        window.addEventListener("pointerdown", released, true);
        setMoving({ key, place });
        frame = nextFrameOrTimer(scroll);
      }
      look();
    }
    function stop() {
      cancel.current = null;
      frame();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      grid!.removeEventListener("lostpointercapture", end);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", stop);
      if (!slots) return;
      if (grid!.hasPointerCapture?.(pointerId)) grid!.releasePointerCapture(pointerId);
      delete tile!.dataset.moving;
      // Windows leaves the keyboard in what was pressed, and the tiles would
      // wait for it to go.
      const its = document.activeElement;
      if (its !== kept && grid!.contains(its)) (its as HTMLElement).blur();
      setMoving(null);
    }
    function end(event: Event) {
      if ((event as globalThis.PointerEvent).pointerId !== pointerId) return;
      if (event.type === "pointerup" && slots) move(event as globalThis.PointerEvent);
      const to = event.type === "pointerup" && slots ? place : null;
      stop();
      // It never left its own place: a click with a slip, and the browser's
      // own is swallowed.
      if (to === from && !left) setTimeout(() => tile!.isConnected && tile!.querySelector<HTMLElement>(".wall-tile-open")?.click());
      if (to !== null && to !== from) latest.current.drop(key, to);
    }
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape" || !slots) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      stop();
    }
    cancel.current = stop;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    grid.addEventListener("lostpointercapture", end);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", stop);
  }

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || cancel.current) return;
    const its = placeIn(e.target as Element);
    if (!its) return;
    const { tile, slot, grid } = its;
    const from = placed(grid).indexOf(slot);
    const columns = columnsOf(grid);
    const to: Record<string, number> = {
      ArrowLeft: from - 1, ArrowRight: from + 1, ArrowUp: from - columns, ArrowDown: from + columns, Home: 0, End: keys.length - 1,
    };
    if (!(e.key in to)) return;
    // On Windows Alt and an arrow is the browser's Back.
    e.preventDefault();
    e.stopPropagation();
    const place = to[e.key];
    if (place === from || place < 0 || place >= keys.length) return;
    drop(keys[from], place);
    requestAnimationFrame(() => tile.scrollIntoView?.({ block: "nearest" }));
  }

  return { moving, onPointerDown, onKeyDown };
}
