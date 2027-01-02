import { useEffect, type RefObject } from "react";
import { flushSync } from "react-dom";
import { create } from "zustand";
import { showWallMap } from "../../store/wallMap";
import { useWallOpen } from "../../store/wallOpen";
import { StateMark, WallButton } from "../wall";
import { placed } from "./useWallMove";

/** The tiles of a project's Wall that wait for the person and are out of
 *  sight: how many, and the way to the first. */
type Hidden = { count: number; show: (focus: boolean) => void };
const useHidden = create<{ byWorkspace: Readonly<Record<string, Hidden>> }>(() => ({ byWorkspace: {} }));

function say(ws: string, its: Hidden | null): void {
  const { [ws]: before, ...rest } = useHidden.getState().byWorkspace;
  if (!before && !its) return;
  useHidden.setState({ byWorkspace: its ? { ...rest, [ws]: its } : rest });
}

/** Of its name and its mark: less than this doesn't count as seen. */
const SEEN = 0.5;

/** For the board: `waiting` are the indexes, among the tiles that take a place, of the
 *  ones that wait, `keys` everyone's names in that order. */
export function useWaitingSeen(board: RefObject<HTMLElement | null>, ws: string | null, waiting: readonly number[], keys: readonly string[]): void {
  const which = waiting.map((i) => keys[i]).sort().join("\n");
  useEffect(() => {
    const grid = board.current?.querySelector(".wall-grid");
    if (!ws || !which || !grid || typeof IntersectionObserver === "undefined") return;
    const its = placed(grid);
    const heads = waiting.flatMap((i) => its[i]?.querySelector(".wall-tile-head") ?? []);
    const hidden = new Set<Element>();
    const watch = new IntersectionObserver((seen) => {
      for (const { target, intersectionRatio } of seen) hidden[intersectionRatio < SEEN ? "add" : "delete"](target.closest(".wall-tile")!);
      say(ws, hidden.size ? {
        count: hidden.size,
        show: (focus) => {
          // The first as the page has them now.
          const to = [...grid.children].find((tile) => hidden.has(tile));
          to?.scrollIntoView({ block: "center" });
          if (focus) to?.querySelector<HTMLElement>(".wall-tile-open")?.focus({ preventScroll: true });
        },
      } : null);
    }, { threshold: SEEN });
    for (const head of heads) watch.observe(head);
    return () => {
      watch.disconnect();
      say(ws, null);
    };
    // The names say when the tiles are others.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, ws, which]);
}

/** Somebody who waits can't be seen. Beside a chat the list says it. */
export function useWaitingUnseen(workspaceId: string): boolean {
  const hidden = useHidden((s) => s.byWorkspace[workspaceId] !== undefined);
  const chat = useWallOpen((s) => (s.byWorkspace[workspaceId]?.length ?? 0) > 0);
  return hidden && !chat;
}

/** In the Wall's bar, only while `useWaitingUnseen`. */
export function WallWaiting({ workspaceId }: { workspaceId: string }) {
  const hidden = useHidden((s) => s.byWorkspace[workspaceId]);
  if (!hidden) return null;
  return (
    // Pressed by the keyboard, it is about to go: the keyboard goes along.
    <WallButton look="quiet" aria-label={`${hidden.count} waiting for you`} title={`${hidden.count} waiting for you`} onClick={(e) => {
      // On a team's Map the tiles aren't drawn: back to them first.
      flushSync(() => showWallMap(workspaceId, false));
      hidden.show(e.detail === 0);
    }}>
      <StateMark state="needs-you" />
      <span className="wall-waiting-words">{hidden.count}<span> waiting for you</span></span>
    </WallButton>
  );
}
