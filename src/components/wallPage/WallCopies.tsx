import { useEffect, useRef, useState } from "react";
import { visibleModalOpen } from "../../lib/visibleModal";
import { useDoctor } from "../../store/doctorStore";
import { setupIsOpen } from "../../store/setupStore";
import { useUi } from "../../store/uiStore";
import { closeWallCopies, leaveWallCopies } from "../../store/wallCopies";
import { keptBranches } from "../../lib/branchCleanup";
import { EMPTY_ARRAY } from "../../lib/empties";
import { useKanban } from "../../store/kanbanStore";
import { CopiesView } from "../CopiesView";
import { KeptBranchesPage } from "../settings/ShippingPage";
import { WorktreesPage } from "../settings/WorktreesPage";
import { RowsOf } from "../settings/rows";

/** Terminals' Copies, in the place of the Wall's tiles. Esc gives them back. */
export function WallCopies({ workspaceId }: { workspaceId: string }) {
  const env = useDoctor((s) => s.env);
  const page = useRef<HTMLDivElement | null>(null);
  const [noneUnder, setNoneUnder] = useState(false);
  useEffect(() => {
    page.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || setupIsOpen() || visibleModalOpen() || useUi.getState().settingsOverlayOpen) return;
      if (e.target instanceof Element && e.target.closest('input, textarea, [role="menu"]')) return;
      leaveWallCopies(workspaceId);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [workspaceId]);
  return (
    <div ref={page} tabIndex={-1} role="region" aria-label="Copies" className="wall-sheet wall-copies">
      <CopiesView workspaceId={workspaceId} env={env} onWall onShowTerminals={closeWallCopies} footHasNone={noneUnder} foot={<CardCopies workspaceId={workspaceId} onNone={setNoneUnder} />} />
    </div>
  );
}

/** Card 6.4: what Settings listed — the cards' copies, the folders a deleted
 *  card left, and the branches kept after shipping. */
function CardCopies({ workspaceId, onNone }: { workspaceId: string; onNone: (none: boolean) => void }) {
  const branches = useKanban((s) => keptBranches(s.byWorkspace[workspaceId]?.cards ?? EMPTY_ARRAY).length > 0);
  return (
    <RowsOf>
      <WorktreesPage scope="this-mac" workspaceId={workspaceId} onWall onNone={onNone} />
      {branches && <KeptBranchesPage workspaceId={workspaceId} />}
    </RowsOf>
  );
}
