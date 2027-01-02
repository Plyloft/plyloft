import { create } from "zustand";

/** The chats of the open one's team, where no small Map has them. */
export interface WallMates {
  name: string;
  chats: readonly { id: string; label: string; tileId: string | null }[];
}

/** What a project's Wall gives the row of its open chat: the place at the end
 *  of the path, while one alone is open, and its team's chats. */
export const useWallBar = create<{ slot: Readonly<Record<string, HTMLElement | null>>; mates: Readonly<Record<string, WallMates | null>> }>(() => ({ slot: {}, mates: {} }));

export function noteWallBarSlot(workspaceId: string, el: HTMLElement | null): void {
  useWallBar.setState((s) => ((s.slot[workspaceId] ?? null) === el ? s : { slot: { ...s.slot, [workspaceId]: el } }));
}

const key = (m: WallMates | null | undefined) => (m ? JSON.stringify([m.name, m.chats.map((c) => [c.id, c.label, c.tileId])]) : "");
export function noteWallMates(workspaceId: string, mates: WallMates | null): void {
  useWallBar.setState((s) => (key(s.mates[workspaceId]) === key(mates) ? s : { mates: { ...s.mates, [workspaceId]: mates } }));
}
