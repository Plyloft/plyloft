import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { wallOn } from "../lib/settingsShape";
import { placeIn, wallFront, type WallPlace } from "../lib/wallPlace";
import { useSettings } from "../store/settingsStore";
import { behindIsWall, useUi } from "../store/uiStore";
import { useWallOpen } from "../store/wallOpen";
import { useWorkspaces } from "../store/workspaceStore";

const NONE: readonly string[] = [];

/** A project's terminals in front on the Wall; null: Terminals' own grid. */
export function useWallFront(workspaceId: string): readonly string[] | null {
  const activeId = useWorkspaces((s) => s.activeId);
  const shown = useUi((s) => activeId !== null && behindIsWall(s, activeId));
  const own = useUi((s) => behindIsWall(s, workspaceId));
  const open = useWallOpen((s) => s.byWorkspace[workspaceId] ?? NONE);
  return wallFront({ shown, own, active: activeId === workspaceId, open });
}

/** One terminal's; null too for one that is in no grid (a card's). */
export function useWallPlace(workspaceId: string | undefined, tileId: string | undefined): WallPlace | null {
  const front = useWallFront(workspaceId ?? "");
  return workspaceId && tileId ? placeIn(front, tileId) : null;
}

type Size = { width: number; height: number };

/**
 * A terminal's box: free while it is shown, held at the size it last had while
 * it is parked, so its program is told nothing. One never shown takes the
 * front's size, once. In memory, and only while the Wall is on.
 */
export function useParkedSize(place: WallPlace | null): { ref: RefObject<HTMLDivElement | null>; style: CSSProperties | undefined } {
  const on = useSettings((s) => wallOn(s.settings));
  const ref = useRef<HTMLDivElement | null>(null);
  const last = useRef<Size | null>(null);
  const [, held] = useState<Size | null>(null);
  const parked = place === "parked";
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el) {
      last.current = null;
      return;
    }
    if (parked && last.current) return;
    const note = () => {
      if (parked && last.current) return;
      // Not `offsetWidth`: rounded, it could be a column less.
      const { width, height } = el.getBoundingClientRect();
      // In a page that isn't shown it has none, and the last one stays.
      if (!width || !height) return;
      last.current = { width, height };
      if (parked) held(last.current);
    };
    note();
    const watch = new ResizeObserver(note);
    watch.observe(el);
    return () => watch.disconnect();
  }, [on, parked]);
  return { ref, style: parked && last.current ? { flex: "none", ...last.current } : undefined };
}
