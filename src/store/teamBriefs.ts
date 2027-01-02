import { create } from "zustand";
import type { TeamBrief } from "../lib/teamBrief";

const NONE: readonly TeamBrief[] = [];
/** The teams of each open project, in few words. Only Connect's own state
 *  writes it (`wallPage/TeamBriefs.tsx`), while the Wall is on. */
export const useTeamBriefs = create<{ byWorkspace: Readonly<Record<string, readonly TeamBrief[]>> }>(() => ({ byWorkspace: {} }));
export const briefsOf = (ws: string) => (s: { byWorkspace: Readonly<Record<string, readonly TeamBrief[]>> }): readonly TeamBrief[] => s.byWorkspace[ws] ?? NONE;

/** Null: that team is gone. The same object while nothing it says changed. */
export function tellBrief(ws: string, key: string, brief: TeamBrief | null): void {
  const all = briefsOf(ws)(useTeamBriefs.getState()), was = all.find((b) => b.key === key);
  if (JSON.stringify(was ?? null) === JSON.stringify(brief)) return;
  const next = !brief ? all.filter((b) => b.key !== key) : was ? all.map((b) => (b.key === key ? brief : b)) : [...all, brief];
  useTeamBriefs.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [ws]: next.length ? next : NONE } }));
}
