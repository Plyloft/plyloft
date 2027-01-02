// What stands at the foot of both sidebars, today's (WorkspaceSidebar) and the
// Wall's (wallPage/WallSidebar): the status rows, and the release of several
// cards.
import type { ShellEnvInfo } from "../ipc";
import { SHIP_BATCH_BY_AREA, SHIP_BATCH_BY_PROJECT, shipBatchLabel, shipBatchShown } from "../lib/boardSemantics";
import { openHeaderRelease, useHeaderRelease } from "../store/projectRelease";
import { useSetupFinishFeed, useSetupRequired } from "../store/setupFinishStore";
import { useFirstShown } from "../store/projectsPage";
import { useShipReadyTotal } from "../store/shipReadyHooks";
import { useWorkspaces } from "../store/workspaceStore";
import { CardChecksLine } from "./CardChecksLine";
import { MachineLoadRows } from "./MachineLoad";
import { NeedsAttentionRow, PlanStatusRow, SetupFinishRow, ShipStatusRows, useMissingTools, WallFinishRow } from "./SidebarStatus";
import { UpdateStatusRow } from "./UpdatePrompt";
import { TutorialStatusRow } from "./tutorial/HelpMenu";

/** App.tsx owns the command palette (⌘K); the Search row opens it through
 *  this event so the sidebar needs no handle on it. */
export const OPEN_PALETTE_EVENT = "ply:open-palette";

export function SidebarStatusRows({ env, onNavigate, onlySlow }: { env: ShellEnvInfo | null; onNavigate?: () => void; /** Computer CPU only while it slows things. */ onlySlow?: boolean }) {
  // Reads the doctor report once if nobody has yet.
  useMissingTools();
  useSetupFinishFeed();
  const { finish, wallFinish } = useSetupRequired();
  const first = useFirstShown();
  // Nothing is begun: only what is true of Plyloft itself.
  if (first) {
    return (
      <>
        <UpdateStatusRow />
        <PlanStatusRow />
      </>
    );
  }
  return (
    <>
      <MachineLoadRows onNavigate={onNavigate} onlySlow={onlySlow} />
      <CardChecksLine />
      {/* UX-3.8: what floated over the window as banners is a quiet row
          here — an update, a missing tool, a drain. */}
      <UpdateStatusRow />
      {/* QoL 12.4 (G21): a plan problem is seen here, not only in Settings. */}
      <PlanStatusRow />
      {/* OB-15 (§9.1): one row, not two, for the same fact — while Setup
          isn't finished its row says what the doctor's would. */}
      {finish ? (
        <SetupFinishRow finish={finish} />
      ) : wallFinish ? (
        <WallFinishRow finish={wallFinish} />
      ) : (
        <>
          {/* 1.176.1: one row for what needs the person, by priority. */}
          <NeedsAttentionRow env={env} />
          {/* TU-4 (§3.4): the tour's row, in the Setup row's slot — the
              Setup row wins when both apply. */}
          <TutorialStatusRow />
        </>
      )}
      <ShipStatusRows />
    </>
  );
}

/** "Release N…": two or more cards (1.171.0 E3, owner D5), else null.
 *
 *  QoL 1.168 C7: the one list every "Ship N" reads. 1.174.0 (DR3 round 1):
 *  the row is the active project's — a release is of one project, and its
 *  sheet opens on that project's ready cards. */
export function useShipBatchRow(onNavigate?: () => void): { label: string; title: string; open: () => void } | null {
  const activeId = useWorkspaces((s) => s.activeId);
  // 1.174.1 P3 (T3): the same count and press as the Board header's — on
  // All areas of a project with areas, the one area the sheet opens.
  const activeRelease = useHeaderRelease(activeId);
  // Challenger P3-2: the active project's count, read or not (it falls back
  // to the Board's own ready cards); the backend's total over every project
  // only with no active project.
  const total = useShipReadyTotal();
  const count = activeId ? activeRelease.cardIds.length : total;
  if (!shipBatchShown(count)) return null;
  return {
    // SP-D: the row is the Ship batch's — it counts what a batch takes,
    // fewer than the Board's "Ready to ship" chips when an approved
    // Builder card's session is still open (1.171.0 F1).
    label: shipBatchLabel(count),
    title: activeRelease.asks ? SHIP_BATCH_BY_AREA : SHIP_BATCH_BY_PROJECT,
    open: () => {
      // 1.174.0 (DR3): the active project's Release sheet, its ready
      // cards ticked (1.174.1 P3: as the Board header opens it).
      if (activeId) openHeaderRelease(activeId, activeRelease);
      onNavigate?.();
    },
  };
}
