import { create } from "zustand";
import { readClosedProjects, type WallProjectRead } from "../lib/wallIpc";
import { withShownNames } from "./teamCopyNames";

/**
 * What was read of the projects nobody has opened since launch, for whoever
 * asks: in memory, one project at a time, and never the same one twice at
 * once. Each says how old a reading it takes; nothing is read on a beat.
 */
export const useClosedProjects = create<{
  byWorkspace: Readonly<Record<string, WallProjectRead>>;
  /** Asked again by the person, not answered yet. */
  again: ReadonlySet<string>;
}>(() => ({ byWorkspace: {}, again: new Set() }));

/** One that doesn't answer (a disk that went away) is let go after this: the
 *  others have their turn, and its answer still counts if it comes. */
export const READ_LIMIT_MS = 30_000;

/** Waiting, or being read. */
const asked = new Set<string>();
let turn: Promise<void> = Promise.resolve();

/** An answer older than the one there changes nothing. */
const put = (id: string, read: WallProjectRead) =>
  useClosedProjects.setState((s) => ((s.byWorkspace[id]?.at ?? 0) > read.at ? s : { byWorkspace: { ...s.byWorkspace, [id]: read } }));

/** These now, by the person's press. */
export function readAgain(workspaceIds: readonly string[]): void {
  if (workspaceIds.length === 0) return;
  useClosedProjects.setState((s) => ({ again: new Set([...s.again, ...workspaceIds]) }));
  void readClosed(workspaceIds, 0);
}

/** Reads the ones never read, or read longer than `maxAgeMs` ago. */
export function readClosed(workspaceIds: readonly string[], maxAgeMs: number): Promise<void> {
  const now = Date.now();
  for (const id of workspaceIds) {
    const its = useClosedProjects.getState().byWorkspace[id];
    if (asked.has(id) || (its && now - its.at < maxAgeMs)) continue;
    asked.add(id);
    turn = turn.then(async () => {
      try {
        const at = Date.now();
        const its = readClosedProjects([id]).then(async ({ [id]: read }) => put(id, { ...read, copies: read.copies && (await withShownNames(id, read.copies)) }));
        let timer: number | undefined;
        const late = new Promise<void>((done) => {
          timer = window.setTimeout(() => {
            // What was read before stays: it is as old as it says.
            if (!useClosedProjects.getState().byWorkspace[id]?.cards) put(id, { cards: null, copies: null, team: null, at });
            done();
          }, READ_LIMIT_MS);
        });
        await Promise.race([its, late]);
        window.clearTimeout(timer);
      } finally {
        asked.delete(id);
        const { again } = useClosedProjects.getState();
        if (again.has(id)) useClosedProjects.setState({ again: new Set([...again].filter((x) => x !== id)) });
      }
    });
  }
  return turn;
}

/** Tests: start again. */
export function resetClosedForTests(): void {
  asked.clear();
  useClosedProjects.setState({ byWorkspace: {}, again: new Set() });
}
