import { useEffect, useState } from "react";
import { CBtn, Group, Row, Select, Sheet, TypeOrChoose } from "./ux";
import { useProjectChecks } from "./connect/ChecksToAllow";
import { AccountSelect, AccountWayOn, choosesAccount } from "./AccountChoice";
import { accountIn, accountTrouble, openLimits } from "../lib/connectAccounts";
import { useClaudeAccounts } from "../store/claudeAccountsStore";
import { useTeamAccounts } from "../store/teamAccounts";
import { useBuildBoth } from "../store/buildBothStore";
import { useKanban } from "../store/kanbanStore";
import { cardInWorkspace } from "../lib/cardClaim";
import { bothReceiveWords, claudeChecksWords } from "../lib/connectRunView";
import { useSettings } from "../store/settingsStore";
import { useWorkspaces } from "../store/workspaceStore";
import { startFieldHint, startModelPrefill, startModelsRequest } from "../lib/buildBoth";
import { EMPTY_ROLE_MODELS } from "../lib/roleModels";
import { effortOptions, modelSuggestions } from "../lib/modelCatalog";
import { useModelCatalog } from "../store/modelCatalogStore";
import { useTeamModels } from "../store/teamModelsStore";
import { withTeam } from "../lib/workspaceModels";

const CLI_DEFAULT = "The tool's default";
const FOOTNOTE = "Or type the name of any model the tool accepts.";
/** How long the start waits for the accounts, when they can't be read. */
const ACCOUNTS_LIMIT_MS = 5_000;
const EFFORT_HEAD = [{ value: "", label: CLI_DEFAULT }];

/**
 * CL-8 — Build with both, pressed: the model of each build, for this card
 * only, before anything moves. Each field starts at its vendor's effective
 * Builder row (this workspace, then the app, then the CLI's own default),
 * and says where that came from. The models chosen are kept on each build
 * and used on its start and on every Resume. With more than one Claude
 * account, so is the account of Claude's build. Rendered by the card panel of
 * the workspace whose card asked.
 */
export function BuildBothStartSheet({ workspaceId }: { workspaceId: string }) {
  const choosing = useBuildBoth((s) => s.choosing);
  if (!choosing || choosing.workspaceId !== workspaceId) return null;
  return <StartSheet key={choosing.cardId} workspaceId={workspaceId} cardId={choosing.cardId} />;
}

function StartSheet({ workspaceId, cardId }: { workspaceId: string; cardId: string }) {
  // 1.169.0 (A2): prefilled through the team's suggestions too.
  const team = useTeamModels(workspaceId).models;
  const app = withTeam(useSettings((s) => s.settings.behavior.models) ?? EMPTY_ROLE_MODELS, team);
  const own = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId)?.models ?? null);
  const cardModels = useKanban((s) => s.byWorkspace[workspaceId]?.cards.find((c) => c.id === cardId)?.models ?? null);
  // As `run_compare` reads the card's Builder.
  const ownBuilder = useKanban((s) => s.byWorkspace[workspaceId]?.cards.find((c) => c.id === cardId)?.builderVendorPref);
  const builder = useSettings((s) => ownBuilder ?? s.settings.behavior.builderVendor);
  // Each build runs the project's checks, a Claude command too.
  const claudeChecks = claudeChecksWords("both builds", useProjectChecks(workspaceId)?.current ?? null);
  // Read once, when the sheet opens: what the person edits is theirs.
  const [claude] = useState(() => startModelPrefill(own, app, "claude", cardModels));
  const [codex] = useState(() => startModelPrefill(own, app, "codex", cardModels));
  const catalog = useModelCatalog();
  const [claudeModel, setClaudeModel] = useState(claude.model);
  const [claudeEffort, setClaudeEffort] = useState(claude.reasoning);
  const [codexModel, setCodexModel] = useState(codex.model);
  const [codexEffort, setCodexEffort] = useState(codex.reasoning);
  // Codex has one account: only its limit can be said.
  const { rows, limits } = useTeamAccounts();
  // The card's own Builder account, when one was chosen there.
  const [account, setAccount] = useState<string | undefined>(
    () => cardInWorkspace(useKanban.getState().byWorkspace, workspaceId, cardId)?.accounts?.claude?.builder ?? undefined,
  );
  // Never started on an account that isn't named here yet.
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    const done = () => setAsked(true);
    if (useClaudeAccounts.getState().rows) return done();
    const timer = setTimeout(done, ACCOUNTS_LIMIT_MS);
    void useClaudeAccounts.getState().refresh().then(done);
    return () => clearTimeout(timer);
  }, []);
  const reading = !rows && !asked;
  const [anyway, setAnyway] = useState<ReadonlySet<string>>(new Set());
  const builds = [
    { pick: { provider: "Claude" as const, account }, who: "Claude’s build" },
    { pick: { provider: "Codex" as const }, who: "Codex’s build" },
  ];
  const troubles = builds.flatMap(({ pick, who }) => accountTrouble(rows, limits, pick, who, null, anyway) ?? []);
  const several = choosesAccount(rows, builds[0].pick);
  const { cancelStart, startWith } = useBuildBoth.getState();
  const begin = () =>
    void startWith(
      workspaceId,
      cardId,
      startModelsRequest({
        claude: { model: claudeModel, reasoning: claudeEffort },
        codex: { model: codexModel, reasoning: codexEffort },
      }),
      several ? accountIn(rows, builds[0].pick) : undefined,
    );
  return (
    <Sheet
      title="Build with both"
      size="confirm"
      lede={`Claude and Codex each build this card in their own copy of the repository; the Reviewer compares the two and you pick one. ${bothReceiveWords(builder === "codex" ? "Codex" : "Claude")}${claudeChecks && ` ${claudeChecks}`} Choose each build's model — for this card only.`}
      onClose={cancelStart}
      actions={
        <>
          <CBtn tone="quiet" onClick={cancelStart}>
            Cancel
          </CBtn>
          <CBtn tone="strong" disabled={reading || troubles.length > 0} title={reading ? "Reading your Claude accounts…" : troubles.length > 0 ? "Answer what is asked first." : undefined} onClick={begin} data-ply-build-both-begin="">
            Start both builds
          </CBtn>
        </>
      }
    >
      <Group label="This card only">
        <Row kind="text" label="Build (Claude)" hint={startFieldHint(claude, claudeModel, claudeEffort)}>
          <TypeOrChoose
            value={claudeModel}
            onChange={setClaudeModel}
            onCommit={setClaudeModel}
            options={modelSuggestions(catalog, "claude")}
            defaultLabel={CLI_DEFAULT}
            footnote={FOOTNOTE}
            label="Build model (Claude)"
          />
          <Select
            value={claudeEffort}
            options={effortOptions(catalog, "claude", claudeModel, claudeEffort, EFFORT_HEAD)}
            label="Build effort (Claude)"
            onChange={setClaudeEffort}
          />
        </Row>
        {several && (
          <Row kind="text" label="Account (Claude)" hint="Claude’s build stays on it, also after a restart.">
            <AccountSelect label="Account (Claude)" rows={rows} pick={builds[0].pick} onChange={setAccount} />
          </Row>
        )}
        <Row kind="text" label="Build (Codex)" hint={startFieldHint(codex, codexModel, codexEffort)}>
          <TypeOrChoose
            value={codexModel}
            onChange={setCodexModel}
            onCommit={setCodexModel}
            options={modelSuggestions(catalog, "codex")}
            defaultLabel={CLI_DEFAULT}
            footnote={FOOTNOTE}
            label="Build model (Codex)"
          />
          <Select
            value={codexEffort}
            options={effortOptions(catalog, "codex", codexModel, codexEffort, EFFORT_HEAD)}
            label="Build effort (Codex)"
            onChange={setCodexEffort}
          />
        </Row>
      </Group>
      {troubles.map((t) => (
        <div key={t.words} role="status" data-ply-build-both-account={t.why}>
          <p>{t.words}</p>
          <AccountWayOn trouble={t} onAnyway={(key) => setAnyway(new Set([...anyway, key]))} />
        </div>
      ))}
      {openLimits(rows, limits, builds).map((words) => (
        <p key={words} className="ux-card-muted" role="status">
          {words}
        </p>
      ))}
    </Sheet>
  );
}
