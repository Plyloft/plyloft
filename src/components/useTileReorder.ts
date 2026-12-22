import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { useWorkspaces } from "../store/workspaceStore";
import { useUi } from "../store/uiStore";
import { useTiles } from "../store/tileStore";

// Pointer capture keeps this separate from file drops and xterm selection.
// Only commit on release. Until then all hit boxes stay where the drag began.
export function useTileReorder(workspaceId: string, ids: string[], columns: number) {
  const cancel = useRef<(() => void) | null>(null);
  // Warm workspaces stay mounted when the user switches away.
  const active = useWorkspaces((s) => s.activeId === workspaceId);
  const mode = useUi((s) => s.centerMode[workspaceId]);
  const sequence = ids.join("\0");
  useLayoutEffect(() => () => cancel.current?.(), [workspaceId, sequence, columns, active, mode]);

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (!active || !ids.length || e.button !== 0 || !e.isPrimary || cancel.current) return;
    const grid = e.currentTarget;
    const title = (e.target as Element).closest<HTMLElement>(".tile-identity");
    if (!title?.querySelector('.tile-label[role="slider"]') || (e.target as Element).closest("button, input")) return;
    const source = title.closest<HTMLElement>(".tile")!;
    const from = source.dataset.tileId!;
    if (source.parentElement !== grid || !ids.includes(from)) return;
    const { pointerId, clientX, clientY } = e;
    grid.setPointerCapture(pointerId);
    let moving = false;
    let marked: HTMLElement | null = null;
    const targetAt = (event: globalThis.PointerEvent) => {
      const tile = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>(".tile");
      if (!tile || tile === source || tile.parentElement !== grid || tile.dataset.tileWorkspace !== workspaceId) return null;
      return ids.includes(tile.dataset.tileId!) ? tile : null;
    };
    function move(event: globalThis.PointerEvent) {
      if (event.pointerId !== pointerId) return;
      if (!moving && Math.hypot(event.clientX - clientX, event.clientY - clientY) < 5) return;
      moving = true;
      source.dataset.moving = "true";
      const tile = targetAt(event);
      const next = tile?.querySelector<HTMLElement>(".tile-header") ?? null;
      if (marked === next) return;
      if (marked) delete marked.dataset.moveTarget;
      marked = next;
      if (marked && tile) marked.dataset.moveTarget = `Move to position ${ids.indexOf(tile.dataset.tileId!) + 1}`;
    }
    function stop() {
      cancel.current = null;
      grid.removeEventListener("pointermove", move);
      grid.removeEventListener("pointerup", end);
      grid.removeEventListener("pointercancel", end);
      grid.removeEventListener("lostpointercapture", end);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", stop);
      if (grid.hasPointerCapture(pointerId)) grid.releasePointerCapture(pointerId);
      delete source.dataset.moving;
      if (marked) delete marked.dataset.moveTarget;
    }
    function end(event: globalThis.PointerEvent) {
      if (event.pointerId !== pointerId) return;
      const to = moving && event.type === "pointerup" ? targetAt(event)?.dataset.tileId : null;
      stop();
      if (to) useTiles.getState().moveTile(workspaceId, from, to);
    }
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      stop();
    }
    cancel.current = stop;
    grid.addEventListener("pointermove", move);
    grid.addEventListener("pointerup", end);
    grid.addEventListener("pointercancel", end);
    grid.addEventListener("lostpointercapture", end);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", stop);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!active || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || cancel.current) return;
    const label = e.target as HTMLElement;
    if (!label.matches('.tile-label[role="slider"]')) return;
    const from = label.closest<HTMLElement>(".tile")?.dataset.tileId;
    if (!from) return;
    const index = ids.indexOf(from);
    if (index < 0) return;
    const destinations: Record<string, number> = {
      ArrowLeft: index - 1, ArrowRight: index + 1,
      ArrowUp: index - columns, ArrowDown: index + columns,
      Home: 0, End: ids.length - 1,
    };
    const next = destinations[e.key];
    if (typeof next !== "number") return;
    e.preventDefault();
    e.stopPropagation();
    if (ids[next]) useTiles.getState().moveTile(workspaceId, from, ids[next]);
  }

  return { onPointerDown, onKeyDown };
}
