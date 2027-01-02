import "./teamProposal.css";
import type { AccountRows } from "../../lib/connectAccounts";
import { runsOnWords, type ProposedTeam } from "../../lib/newTeam";
import { useConnectView } from "../../store/connectView";
import { proposalDone, useOrchestrator } from "../../store/orchestrator";
import { backToWall } from "../../store/tileActions";
import { showNewTeam } from "../../store/wallMap";
import { WallButton } from "../wall";
import { forgetProposed } from "./NewTeam";

export const TEAM_READY = "A team ready to look at";
/** The first line, and a sign that there is more to read on the page. */
const line = (text: string) => text.trim().replace(/\s*\n[\s\S]*$/, "…");

/** Over the orchestrator's box: a team it proposed. Nothing starts here: the
 *  one button opens the New team page with these words in it. */
export function TeamProposal({ workspaceId, team, rows }: { workspaceId: string; team: ProposedTeam; rows: AccountRows }) {
  const here = useConnectView((s) => s.byWorkspace[workspaceId]);
  const open = () => {
    backToWall(workspaceId);
    showNewTeam(workspaceId, true, team);
  };
  const dismiss = async () => {
    await proposalDone(workspaceId, team.id);
    if (useOrchestrator.getState().byWorkspace[workspaceId]?.team?.id !== team.id) forgetProposed(workspaceId, team);
  };
  return (
    <section className="wall-team-proposal" aria-label="Team it proposes">
      <div>
        <h3 dir="auto">{line(team.goal)}</h3>
        <ol>
          {team.tasks.map((t, i) => <li key={i}><span dir="auto">{line(t.text)}</span>{t.provider && <span>{runsOnWords(rows, { provider: t.provider, ...(t.account ? { account: t.account } : {}) })}</span>}</li>)}
        </ol>
        <p role="status">{!here ? "Teams can’t be used here now." : here.run ? "End the team that is here first. This one waits." : "Nothing has started. Read the whole team before you start it."}</p>
        <div className="wall-team-proposal-acts">
          {here && !here.run && <WallButton look="main" onClick={open}>Look at the team</WallButton>}
          <WallButton onClick={() => void dismiss()}>Dismiss</WallButton>
        </div>
      </div>
    </section>
  );
}
