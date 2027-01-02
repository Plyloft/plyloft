import { useMemo } from "react";
import { create } from "zustand";
import { namedLoad, type MachineLoad, type NamedLoad } from "../lib/machineLoad";
import { machineLoad } from "../lib/machineLoadIpc";
import { useBuildBoth } from "./buildBothStore";
import { useKanban } from "./kanbanStore";
import { showTile } from "./tileActions";
import { useTiles } from "./tileStore";
import { useUi } from "./uiStore";
import { useWorkspaces } from "./workspaceStore";

/** The last answer; null before the first and after one that failed. */
export const useMachineLoad = create<{ load: MachineLoad | null }>(() => ({ load: null }));

/** *This computer*, in the Wall's More, asked for the list: its row shows until
 *  the list closes. */
export const useLoadList = create<{ asked: boolean }>(() => ({ asked: false }));

/** One question at a time, however slow the computer answers: since when. An
 *  answer this late takes the old figures away. */
let asking: number | null = null;
const LATE = 15_000;

export async function readMachineLoad(watching: boolean): Promise<void> {
  if (asking != null) {
    if (Date.now() - asking >= LATE) useMachineLoad.setState({ load: null });
    return;
  }
  asking = Date.now();
  try {
    const load = await machineLoad(watching);
    // Looks are 5 to 15 s apart: the same answer draws nothing again.
    if (JSON.stringify(load) !== JSON.stringify(useMachineLoad.getState().load)) useMachineLoad.setState({ load });
  } catch {
    useMachineLoad.setState({ load: null });
  } finally {
    asking = null;
  }
}

const NONE: NamedLoad[] = [];

/** Every session's figures with its name, the heaviest first. */
export function useNamedLoads(): NamedLoad[] {
  const load = useMachineLoad((s) => s.load);
  const workspaces = useWorkspaces((s) => s.workspaces);
  const tiles = useTiles((s) => s.byWorkspace);
  const boards = useKanban((s) => s.byWorkspace);
  return useMemo(
    () => (load && load.sessions.length > 0 ? load.sessions.map((s) => namedLoad(s, { workspaces, tiles, boards })) : NONE),
    [load, workspaces, tiles, boards],
  );
}

/** Goes to the session: its tile, its card's Builder, or the card. */
export function openLoad({ workspaceId, target }: Pick<NamedLoad, "workspaceId" | "target">): void {
  if (!workspaceId || !target) return;
  const workspaces = useWorkspaces.getState();
  if (workspaces.activeId !== workspaceId) void workspaces.setActive(workspaceId);
  if (target.kind === "tile") return showTile(workspaceId, target.tileId);
  useUi.getState().selectCard(workspaceId, target.cardId, true);
  if (target.session) useUi.getState().openCardSession(target.cardId);
  if (target.lane) useBuildBoth.getState().showLane(workspaceId, target.cardId, target.lane);
}
