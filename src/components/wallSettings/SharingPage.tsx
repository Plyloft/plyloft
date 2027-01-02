import { useEffect, useState } from "react";
import { useRepositoryDefinition } from "../../hooks/useRepositoryDefinition";
import { githubAccountWorkspaces, workspaceSetGithubAccount, type WorkspaceGithub } from "../../ipc";
import { pushErrorToast } from "../../lib/errorToast";
import { SHARE_IT } from "../../lib/niDirectionWords";
import { machineWords } from "../../lib/platform";
import { useGithubStatus } from "../../store/githubStatusStore";
import { useWorkspaces, type Workspace } from "../../store/workspaceStore";
import { confirmSheet } from "../../store/confirmStore";
import { shareWorkspaceSetup, useSetupShareable } from "../AdoptionBanner";
import { KeptOwnSetupRow, SharedSetupRow } from "../RepositorySettings";
import { BoardPage } from "../settings/BoardPage";
import { ACTIVE_ACCOUNT, accountChoiceNeeded, accountOptions, workspaceHint } from "../settings/GitHubAccountsSection";
import { RowsOf, useEntryFlow } from "../settings/rows";
import { CBtn, Group, Row, Section, Select } from "../ux";
import { ThisMac, WallPage } from "./parts";
import type { ComponentProps } from "react";

type Board = Pick<ComponentProps<typeof BoardPage>, "setByRepository" | "adoption" | "reading">;

/** A project's Sharing: where its cards live, and whether others get its
 *  setup. */
export function SharingPage({ ws, board }: { ws: Workspace; board: Board }) {
  // Choosing a repository for the cards is a question of its own.
  const flow = useEntryFlow("general");
  const cards = (
    <RowsOf flow={flow}>
      <BoardPage scope="repository" workspaceId={ws.id} {...board} />
    </RowsOf>
  );
  return (
    <WallPage>
      {cards}
      {!flow && <Setup workspaceId={ws.id} />}
      {!flow && <Account ws={ws} />}
    </WallPage>
  );
}

function Setup({ workspaceId }: { workspaceId: string }) {
  const repo = useRepositoryDefinition(workspaceId);
  const notShared = !repo.loading && !repo.shared;
  const { shareable, status, reload } = useSetupShareable(workspaceId, notShared, true);
  const [busy, setBusy] = useState(false);
  const before = status?.sharedSetup != null;

  async function share() {
    const yes = await confirmSheet({
      title: "Share the setup?",
      body: "Plyloft puts this project’s setup in its repository on GitHub, in .atelier/workspace.json. Everyone who opens the project gets it.",
      confirmLabel: "Share the setup",
    });
    if (!yes) return;
    setBusy(true);
    try {
      await shareWorkspaceSetup(workspaceId, status);
    } finally {
      setBusy(false);
      reload();
      void repo.reload();
    }
  }

  return (
    <Section title="The project’s setup">
      <Group label="The project’s setup">
        {notShared && !before && (
          <Row
            kind="procedure"
            label="Shared setup"
            hint={machineWords(
              shareable
                ? "Only on this Mac. Share it, and everyone who opens this project gets the same one."
                : "Only on this Mac. A project can be shared once it is on GitHub and you can write to it.",
            )}
            action={
              shareable ? (
                <CBtn disabled={busy} onClick={() => void share()}>
                  {busy ? "Sharing…" : SHARE_IT}
                </CBtn>
              ) : undefined
            }
          />
        )}
        <KeptOwnSetupRow workspaceId={workspaceId} />
        <SharedSetupRow workspaceId={workspaceId} offline={repo.publishing?.offline ?? false} />
      </Group>
    </Section>
  );
}

/** Which GitHub account this project uses: asked only of who has several. */
function Account({ ws }: { ws: Workspace }) {
  const status = useGithubStatus((s) => s.status);
  const several = accountChoiceNeeded(status);
  const [row, setRow] = useState<WorkspaceGithub | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    void useGithubStatus.getState().refresh(false);
  }, []);
  useEffect(() => {
    if (!several) return;
    let live = true;
    githubAccountWorkspaces()
      .then((list) => live && setRow((list ?? []).find((r) => r.id === ws.id) ?? null))
      .catch((e) => live && pushErrorToast("Couldn’t read this project’s GitHub account", e));
    return () => {
      live = false;
    };
  }, [several, ws.id]);
  if (!several || !row || !status?.accounts) return null;

  async function choose(value: string) {
    const account = value === ACTIVE_ACCOUNT ? null : value;
    setSaving(true);
    try {
      await workspaceSetGithubAccount(ws.id, account);
      setRow((r) => r && { ...r, account });
      void useWorkspaces.getState().refresh();
    } catch (e) {
      pushErrorToast("Couldn’t change this project’s GitHub account", e);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Section title="GitHub">
      <Group label="GitHub">
        <ThisMac>
          <Row kind="choice" label="Account" hint={workspaceHint(row, status.accounts)}>
            <Select
              label={`GitHub account for ${ws.name}`}
              value={row.account ?? ACTIVE_ACCOUNT}
              options={accountOptions(status.accounts, row.account)}
              disabled={saving}
              onChange={(next) => void choose(next)}
            />
          </Row>
        </ThisMac>
      </Group>
    </Section>
  );
}
