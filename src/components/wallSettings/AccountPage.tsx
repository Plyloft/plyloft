import { useEffect } from "react";
import { accountRow } from "../../lib/githubStep";
import { useGithubStatus } from "../../store/githubStatusStore";
import { useSettings } from "../../store/settingsStore";
import { useSetup } from "../../store/setupStore";
import { PlanPage } from "../settings/PlanPage";
import { SETUP_PAGE_WORDS, githubAccountsWords } from "../settings/SetupPage";
import { RowsOf } from "../settings/rows";
import { CBtn, Group, Row, RowValue, Section } from "../ux";
import { WallPage } from "./parts";

export function AccountPage() {
  const email = useSettings((s) => s.settings.identity?.userEmail ?? null);
  const github = useGithubStatus((s) => s.status);
  useEffect(() => {
    void useGithubStatus.getState().refresh(false);
  }, []);
  const view = accountRow(github);
  return (
    <WallPage>
      <RowsOf>
        <PlanPage scope="ply" onWall />
      </RowsOf>
      <Section title="GitHub and Git">
        <Group label="GitHub and Git">
          <Row
            kind="value"
            label="GitHub accounts"
            hint={view.state === "signed-in" ? view.hint : SETUP_PAGE_WORDS.githubHint}
            action={<CBtn onClick={() => useSetup.getState().openSetup("rerun", "github")}>Manage…</CBtn>}
          >
            <RowValue>{githubAccountsWords(github)}</RowValue>
          </Row>
          <Row
            kind="value"
            label="Git identity"
            hint={email ? "Who made what you share: cards, notes and commits." : "Without it, nothing you share can say who made it."}
            action={
              <CBtn onClick={() => useSetup.getState().openSetup("rerun", "git")}>{email ? "Change…" : "Set…"}</CBtn>
            }
          >
            <RowValue mono>{email ?? "not set"}</RowValue>
          </Row>
        </Group>
      </Section>
    </WallPage>
  );
}
