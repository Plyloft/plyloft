import { useEffect, useMemo } from "react";
import { releaseTile, type ReleaseTile } from "../lib/wallNoChat";
import { useCurrentArea } from "../store/areaStore";
import { useKanban } from "../store/kanbanStore";
import { useTeamAllowed } from "../store/accountStore";
import { useReleaseScopes, useScopesReading } from "../store/releaseScopeStore";
import { useWorkspaces } from "../store/workspaceStore";

/** A board backed by GitHub without the plan that writes to it: the Board
 *  releases nothing there, and says why. */
export function useBoardReadOnly(workspaceId: string | null): boolean {
  const allowed = useTeamAllowed();
  return useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId)?.kanbanSyncMode === "githubIssues") && !allowed;
}

/** What of this project is shipped and not released, from the last reading. */
export function useReleaseTile(workspaceId: string | null): ReleaseTile | null {
  const { scopes } = useScopesReading(workspaceId);
  const area = useCurrentArea(workspaceId)?.id ?? null;
  const readOnly = useBoardReadOnly(workspaceId);
  return useMemo(() => (readOnly ? null : releaseTile(scopes, area)), [scopes, area, readOnly]);
}

const AGAIN_AFTER = 5 * 60_000;
const readAt = new Map<string, number>();

/** For the Wall, while it is shown: the reading asks GitHub, so it is made
 *  only of a project with a card done, and not at every visit. What a ship or
 *  a release changes is read again by the store. */
export function useReleaseTileRead(workspaceId: string): void {
  const done = useKanban((s) => s.byWorkspace[workspaceId]?.cards.some((c) => c.columnId === "complete") === true);
  useEffect(() => {
    const now = Date.now();
    const at = readAt.get(workspaceId);
    if (!done || (at !== undefined && now - at < AGAIN_AFTER)) return;
    readAt.set(workspaceId, now);
    void useReleaseScopes.getState().read(workspaceId);
  }, [workspaceId, done]);
}
export const resetReleaseTileForTests = (): void => readAt.clear();
