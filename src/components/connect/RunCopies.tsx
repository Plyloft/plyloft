import { useEffect, useState } from "react";
import type { RunAfter, RunSlot, TeamRun } from "../../lib/connectIpc";
import { placeName } from "../../lib/connectRunView";
import { copyChangedWords, copyPrWords, OPEN_A_PULL_REQUEST } from "../../lib/copyWords";
import type { CopyView } from "../../lib/copies";
import { AFTER_CHECKS, AFTER_REVIEW, CHECKS_LEFT_OUT, checksLeftOut, TAKEN_AS_IS } from "../../lib/teamRunWords";
import { useCopies, useWorkspaceCopies } from "../../store/copiesStore";
import { CopyPrSheet } from "../CopiesView";
import { CBtn } from "../ux";

/** What is known of the last tasks done there, never better than the worst. */
export function checkedWords(after: readonly RunAfter[], run: TeamRun): string {
  const done = after.filter((a) => a.stage === "done");
  if (after.length > done.length) return "A task there isn’t over yet";
  if (!done.length) return "No finished task there";
  if (done.some((a) => a.taken)) return TAKEN_AS_IS;
  const checks = (["failed", "notAllowed", "noDisk", "notRun", "sharedFolder", "noneSet", "passed"] as const).find((c) => done.some((a) => a.checks === c));
  const review = (["changes", "notDone", "approve"] as const).find((r) => done.some((a) => a.review === r));
  const chosen = checks === "notRun" && done.every((a) => a.checks !== "notRun" || checksLeftOut(run, a));
  return [chosen ? CHECKS_LEFT_OUT : checks ? AFTER_CHECKS[checks] : AFTER_CHECKS.notRun, review ? AFTER_REVIEW[review] : AFTER_REVIEW.notDone].join(" · ");
}

/** Where the work is: one row for each copy of the team. */
export function RunCopies({ ws, run, name, byChat, onOpenCopies }: {
  ws: string; run: TeamRun; name?: (slot: RunSlot) => string; /** Each by its chat, not by its folder. */ byChat?: boolean; onOpenCopies: () => void;
}) {
  const copies = useWorkspaceCopies(ws);
  const [pr, setPr] = useState<CopyView | null>(null);
  const settled = run.after.filter((a) => a.stage === "done").length;
  useEffect(() => { void useCopies.getState().refresh(ws); }, [ws, settled, run.ready]);
  const rows = run.slots.flatMap((slot) => (slot.copyId ? [{ slot, copy: copies.find((c) => c.id === slot.copyId) }] : []));
  if (run.place === "project") {
    return <p className="ux-connect-panel-hint">The team works in the project folder, on the branch open there. There are no copies: look at the changes there before you commit or push them.</p>;
  }
  if (!rows.length) return <p className="ux-connect-panel-hint">No copy was made yet.</p>;
  return (
    <>
      <ul className="ux-connect-team-rows">
        {rows.map(({ slot, copy }) => {
          const live = copy?.state === "active" && copy.present;
          const open = copy?.pr && copy.pr.state !== "closed";
          const called = (byChat ? undefined : copy?.name) ?? name?.(slot) ?? placeName(run, slot);
          return (
            <li key={slot.slot} className="ux-connect-team-row">
              <div>
                <b>{called}</b>
                {live ? <>
                  <small>Branch {copy.branch}</small>
                  <small>{copyChangedWords(copy.changed).replace(/^./, (c) => c.toUpperCase())}</small>
                  {copy.pr && <small>{copyPrWords(copy.pr)}</small>}
                </> : <small>{copy ? "Not in Copies any more" : "Plyloft can’t read this copy now"}</small>}
                {slot.part !== "reviewer" && <small>{checkedWords(run.after.filter((a) => a.slot === slot.slot), run)}</small>}
              </div>
              {live && !open && (copy.changed.count > 0 || copy.saved > 0) &&
                <CBtn size="sm" aria-label={`${OPEN_A_PULL_REQUEST}: ${called}`} onClick={() => setPr({ ...copy, name: called })}>Pull request…</CBtn>}
            </li>
          );
        })}
      </ul>
      <div className="ux-connect-run-foot">
        <p className="ux-connect-panel-hint">Nothing is merged yet. In Copies you can make a card of one, open a pull request or throw it away.</p>
        <CBtn size="sm" onClick={onOpenCopies}>Open Copies</CBtn>
      </div>
      {pr && <CopyPrSheet workspaceId={ws} copy={pr} onClose={() => setPr(null)} onMakeCard={() => { setPr(null); onOpenCopies(); }} />}
    </>
  );
}
