import { create } from "zustand";
import type { WallTeam } from "../lib/wallItems";

/** What each open project's Connect says now, for whoever isn't its grid.
 *  Only `useConnect` writes it: nobody asks the backend a second time. */
export const useConnectView = create<{
  byWorkspace: Readonly<Record<string, WallTeam>>;
  /** When each project's grid went: what was read of its team before that is
   *  older than what the grid knew. */
  goneAt: Readonly<Record<string, number>>;
  /** Null: that project's grid is gone. */
  publish: (workspaceId: string, state: WallTeam | null) => void;
}>((set) => ({
  byWorkspace: {},
  goneAt: {},
  publish: (workspaceId, state) =>
    set((s) => {
      if ((s.byWorkspace[workspaceId] ?? null) === state) return s;
      const { [workspaceId]: _, ...rest } = s.byWorkspace;
      return state ? { byWorkspace: { ...rest, [workspaceId]: state } } : { byWorkspace: rest, goneAt: { ...s.goneAt, [workspaceId]: Date.now() } };
    }),
}));
