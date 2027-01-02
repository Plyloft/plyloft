import { useEffect } from "react";
import { create } from "zustand";
import { useClaimLogin } from "../components/CardClaimChip";
import type { KanbanCard } from "../ipc";
import { EMPTY_ARRAY } from "../lib/empties";
import { colleaguesCards } from "../lib/wallShow";
import { useIdentity } from "./identityStore";
import { useKanban } from "./kanbanStore";

const KEPT = "plyloft.wallEveryone.";

/** Whose cards the Wall shows, by project: mine unless the person chose
 *  everyone's here. The Board shows everyone's. */
export const useWallShow = create<{ everyone: Record<string, boolean | undefined> }>(() => ({ everyone: {} }));

function kept(workspaceId: string): boolean {
  try {
    return globalThis.localStorage?.getItem(KEPT + workspaceId) === "1";
  } catch {
    return false;
  }
}

export const useEveryone = (workspaceId: string): boolean => useWallShow((s) => s.everyone[workspaceId]) ?? kept(workspaceId);

export function showEveryone(workspaceId: string, on: boolean): void {
  try {
    if (on) globalThis.localStorage?.setItem(KEPT + workspaceId, "1");
    else globalThis.localStorage?.removeItem(KEPT + workspaceId);
  } catch {
    /* storage refused: mine again next time */
  }
  useWallShow.setState((s) => ({ everyone: { ...s.everyone, [workspaceId]: on } }));
}

/** A project's cards that colleagues hold, whether they are shown or not. */
export function useColleaguesCards(workspaceId: string): { cards: readonly KanbanCard[]; login: string | null } {
  const all = useKanban((s) => s.byWorkspace[workspaceId]?.cards) ?? (EMPTY_ARRAY as readonly KanbanCard[]);
  const login = useClaimLogin(workspaceId);
  const held = all.some((c) => (c.ghAssignees?.length ?? 0) > 0);
  useEffect(() => {
    if (!held) return;
    const read = () => void useIdentity.getState().loadGithubLogin();
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [held]);
  return { cards: colleaguesCards(all, login), login };
}
