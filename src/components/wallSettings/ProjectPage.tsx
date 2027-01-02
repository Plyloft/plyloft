import { useEffect, useState } from "react";
import { projectConfigDetect, workspaceDefinitionBranches, type BranchChoices, type VerifyKind } from "../../ipc";
import { areaList } from "../../lib/areasPage";
import { machineWords } from "../../lib/platform";
import {
  BUILD_FIELDS,
  SHIPPING_ORDER,
  restingHint,
  rowLabel,
  verifyStepText,
  type FieldKey,
} from "../../lib/repositoryPage";
import { useShipOffersPr } from "../../hooks/useDefaultReleaseKind";
import { reDetectProblem } from "../../lib/publishDraft";
import { WALL_PAGES, WALL_SUBS, subOfField, type WallSubId } from "../../lib/wallSettings";
import { projectModels } from "../../lib/wallBrief";
import { onlyInSummary } from "../../lib/workspaceModels";
import { useModelCatalog } from "../../store/modelCatalogStore";
import { usePutOnGithub } from "../../store/putOnGithubStore";
import { useSettings } from "../../store/settingsStore";
import { useTeamModels } from "../../store/teamModelsStore";
import { useUi } from "../../store/uiStore";
import type { Workspace } from "../../store/workspaceStore";
import { RepositoryPage, type RepositoryDraft, type SubPage } from "../RepositoryPage";
import {
  BlockingFindingsRow,
  CachePathsPage,
  ChecklistPage,
  InstallRow,
  ListRow,
  LocalResetSheet,
  NameRow,
  SetupCommandRow,
  ToggleRow,
  TryCommandRow,
  VersionFilesPage,
  WorktreeCopyPage,
  hasLocalSettings,
  sayIfSharedChecksChange,
  useAllowedNotes,
} from "../RepositorySettings";
import {
  CardsGoToRow,
  DeleteBranchesRow,
  FixChecksRow,
  GoLive,
  Releases,
  ShipViaRow,
} from "../settings/ShippingPage";
import { TeamModelsPage, WorkspaceModelsSection, catalogName } from "../settings/WorkspaceModelsSection";
import { Group, Row, Section, TypeOrChoose } from "../ux";
import { checksFromText } from "../../lib/checksFromText";
import { GoRow, PageMenu, ThisMac, useWallNav } from "./parts";

const ORDER: readonly FieldKey[] = ["name", ...BUILD_FIELDS, ...SHIPPING_ORDER];

/** The places inside that hold this page's draft; Areas and Sharing have
 *  their own. */
const INSIDE: readonly WallSubId[] = [
  "review",
  "checklist",
  "releases",
  "version-files",
  "copies",
  "worktree-copy",
  "cache-paths",
  "project-ai",
  "team-models",
];
const SUB_PAGES: Record<string, SubPage> = Object.fromEntries(
  INSIDE.map((id) => [id, { title: WALL_SUBS[id].label, lede: machineWords(WALL_SUBS[id].lede) }]),
);

/** Card 6.4: everything about one project, on one page and one draft. */
export function ProjectPage({ ws }: { ws: Workspace }) {
  const { place, go } = useWallNav();
  const [discovery, setDiscovery] = useState<BranchChoices | null>(null);
  const [found, setFound] = useState<{ installScript: string | null; verifyPipeline: VerifyKind[] | null } | null>(null);
  const putCount = usePutOnGithub((s) => s.puts[ws.id] ?? 0);
  useEffect(() => {
    let live = true;
    workspaceDefinitionBranches(ws.id)
      .then((choices) => live && setDiscovery(choices))
      .catch((e) => live && setDiscovery({ branches: [], defaultBranch: "", error: String(e), hasOrigin: false }));
    return () => {
      live = false;
    };
  }, [ws.id, putCount]);
  // What is really in the folder: a menu never offers a script that isn't.
  useEffect(() => {
    let live = true;
    projectConfigDetect(ws.id)
      .then(
        ({ config }) =>
          live && setFound({ installScript: config.installScript ?? null, verifyPipeline: config.verifyPipeline ?? null }),
      )
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [ws.id]);
  const drafted = useUi((s) => s.checklistDraft);

  return (
    <RepositoryPage
      workspaceId={ws.id}
      order={ORDER}
      title={WALL_PAGES.project.label}
      lede="What belongs to this project."
      ledeWhen={(shared) =>
        machineWords(
          shared
            ? `Shared with everyone who opens ${ws.name}, except where it says “This Mac”.`
            : "Kept on this Mac, and saved as you change it.",
        )
      }
      subPages={SUB_PAGES}
      subs={{
        open: place.sub ?? null,
        go: (id) => go({ page: "project", ...(id ? { sub: id as WallSubId } : {}) }),
        of: subOfField,
      }}
      openAt={drafted?.workspaceId === ws.id ? "checklist" : null}
      fallbackBranch={discovery?.defaultBranch || null}
    >
      {(d) => (
        <Inside
          d={d}
          ws={ws}
          discovery={discovery}
          verify={found?.verifyPipeline ?? null}
          install={found?.installScript ?? null}
          onInstall={(installScript) =>
            setFound((f) => ({ installScript, verifyPipeline: f?.verifyPipeline ?? null }))
          }
          onFound={setFound}
        />
      )}
    </RepositoryPage>
  );
}

function Inside({
  d,
  ws,
  discovery,
  verify,
  install,
  onInstall,
  onFound,
}: {
  d: RepositoryDraft;
  ws: Workspace;
  discovery: BranchChoices | null;
  verify: VerifyKind[] | null;
  install: string | null;
  onInstall: (script: string | null) => void;
  onFound: (found: { installScript: string | null; verifyPipeline: VerifyKind[] | null }) => void;
}) {
  const onGitHub = useShipOffersPr(ws.id);
  switch (d.sub as WallSubId | null) {
    case "review":
      return (
        <Group label="Review">
          <ThisMac>
            <BlockingFindingsRow draft={d} workspaceId={ws.id} />
          </ThisMac>
          <ToggleRow draft={d} field="selfCheck" />
          <ListRow draft={d} field="reviewChecklist" sub="checklist" />
          <ThisMac>
            <FixChecksRow workspaceId={ws.id} onGitHub={onGitHub} />
          </ThisMac>
        </Group>
      );
    case "checklist":
      return <ChecklistPage draft={d} workspaceId={ws.id} />;
    case "releases":
      return <Releases d={d} workspaceId={ws.id} onGitHub={onGitHub} />;
    case "version-files":
      return <VersionFilesPage draft={d} cwd={ws.cwd} workspaceId={ws.id} onDetected={onInstall} />;
    case "copies":
      return (
        <Group label="Copies">
          <ListRow draft={d} field="worktreeCopy" sub="worktree-copy" />
          <ToggleRow draft={d} field="sharedBuildCache" />
          <ListRow draft={d} field="cachePaths" sub="cache-paths" />
          <ThisMac>
            <DeleteBranchesRow workspaceId={ws.id} />
          </ThisMac>
        </Group>
      );
    case "worktree-copy":
      return <WorktreeCopyPage draft={d} />;
    case "cache-paths":
      return <CachePathsPage draft={d} />;
    case "project-ai":
      return <ProjectAi ws={ws} />;
    case "team-models":
      return <TeamModelsPage workspaceId={ws.id} />;
    default:
      return (
        <Main d={d} ws={ws} discovery={discovery} verify={verify} install={install} onGitHub={onGitHub} onFound={onFound} />
      );
  }
}

function Main({
  d,
  ws,
  discovery,
  verify,
  install,
  onGitHub,
  onFound,
}: {
  d: RepositoryDraft;
  ws: Workspace;
  discovery: BranchChoices | null;
  verify: VerifyKind[] | null;
  install: string | null;
  onGitHub: boolean | null;
  onFound: (found: { installScript: string | null; verifyPipeline: VerifyKind[] | null }) => void;
}) {
  const [reading, setReading] = useState(false);
  const [resetting, setResetting] = useState(false);
  const named = catalogName(useModelCatalog());
  const areas = areaList(d.value("areas")).length;
  const classes = (d.value("reviewChecklist") as unknown[] | null)?.length ?? 0;
  const copied = (d.value("worktreeCopy") as unknown[] | null)?.length ?? 0;
  const files = (d.value("versionFiles") as { path?: string }[] | null) ?? [];
  const blocking = d.repo.review?.blockingFindings ?? "p1-p2";

  async function readAgain() {
    setReading(true);
    try {
      const { config } = await projectConfigDetect(ws.id);
      const next = {
        versionFiles: config.versionFiles,
        installScript: config.installScript ?? null,
        verifyPipeline: config.verifyPipeline ?? null,
      };
      onFound(next);
      if (await d.setMany(next)) {
        d.fail(null);
        sayIfSharedChecksChange(d, next.verifyPipeline);
      }
    } catch (e) {
      d.fail(reDetectProblem(String(e)));
    } finally {
      setReading(false);
    }
  }

  return (
    <>
      <PageMenu
        label={`More for ${ws.name}`}
        items={[
          {
            label: reading ? "Reading…" : "Read the repository again",
            disabled: reading || d.frozen || d.readOnly,
            hint: d.readOnly ? "Needs write access" : undefined,
            onSelect: () => void readAgain(),
          },
          ...(!d.repo.shared && hasLocalSettings(d)
            ? [
                {
                  label: machineWords("Reset this repository’s settings on this Mac…"),
                  danger: true,
                  disabled: d.busy,
                  onSelect: () => setResetting(true),
                },
              ]
            : []),
        ]}
      />
      {resetting && <LocalResetSheet workspaceId={ws.id} draft={d} onClose={() => setResetting(false)} />}
      <Section title="Project">
        <Group label="Project">
          <NameRow draft={d} workspaceId={ws.id} />
          <TryCommandRow workspaceId={ws.id} draft={d} project={ws.cwd} />
          <GoRow
            to="sharing"
            hint={[
              d.repo.shared
                ? `The setup is on GitHub, on ${d.repo.branch}.`
                : machineWords("The setup is only on this Mac."),
              ws.kanbanSyncMode === "githubIssues" ? "The cards are GitHub Issues." : null,
            ]
              .filter(Boolean)
              .join(" ")}
          />
        </Group>
      </Section>
      <Section title="Checks">
        <Group label="Checks">
          <SetupCommandRow draft={d} project={ws.cwd} plain />
          <ChecksRow draft={d} detected={verify} />
        </Group>
      </Section>
      <Section title="Shipping">
        <Group label="Shipping">
          <CardsGoToRow d={d} workspaceId={ws.id} discovery={discovery} />
          <ThisMac>
            <ShipViaRow workspaceId={ws.id} onGitHub={onGitHub} />
          </ThisMac>
          <InstallRow draft={d} detected={install} />
          <GoLive workspaceId={ws.id} shared={d.repo.shared} row />
        </Group>
      </Section>
      <Section title="More">
        <Group label="More">
          <GoRow
            to="areas"
            press={areas ? "Change…" : "Add…"}
            hint={areas ? undefined : "For one repository with more than one product."}
            value={areas ? String(areas) : "None"}
          />
          <GoRow
            to="review"
            hint={[
              BLOCKING_WORDS[blocking] ?? BLOCKING_WORDS["p1-p2"],
              classes ? `${classes} ${classes === 1 ? "class" : "classes"} of your own.` : null,
            ]
              .filter(Boolean)
              .join(" ")}
          />
          <GoRow
            to="releases"
            hint={
              files.length === 0
                ? "No version number yet."
                : files.length === 1 && files[0].path
                  ? `The version is in ${files[0].path}.`
                  : `The version is in ${files.length} files.`
            }
          />
          <GoRow
            to="copies"
            hint={copied ? `${copied === 1 ? "1 file is" : `${copied} files are`} copied in.` : "Each card works in a copy of its own."}
          />
          <ThisMac>
            <GoRow to="project-ai" hint={projectModels(onlyInSummary(ws.models, named) ?? "As in Settings.")} />
          </ThisMac>
        </Group>
      </Section>
    </>
  );
}

const BLOCKING_WORDS: Record<string, string> = {
  p1: "Only serious findings stop a card.",
  "p1-p2": "Findings that are serious or should be fixed stop a card.",
  all: "Every finding counts.",
};

/** Checks before shipping: what the folder holds, or a command of the
 *  person's own (`{kind: "script", path: "npm test"}`, `verify.rs`). */
function ChecksRow({ draft, detected }: { draft: RepositoryDraft; detected: VerifyKind[] | null }) {
  const allowed = useAllowedNotes(draft).checks;
  const value = (draft.value("verifyPipeline") as VerifyKind[] | null) ?? null;
  const inUse = (draft.repo.values.verifyPipeline as VerifyKind[] | null) ?? null;
  const text = (steps: VerifyKind[] | null) => (steps ?? []).map(verifyStepText).join(" → ");
  const offered = [inUse, value, detected].filter((steps): steps is VerifyKind[] => !!steps?.length);
  const known = [...new Set(offered.map((steps) => text(steps)))];
  const committed = text(value);
  const [typed, setTyped] = useState(committed);
  const [refused, setRefused] = useState<string | null>(null);
  const back = () => {
    setTyped(committed);
    setRefused(null);
  };
  useEffect(() => {
    setTyped(committed);
    setRefused(null);
  }, [committed]);
  return (
    <Row
      kind="text"
      label={rowLabel("verifyPipeline")}
      error={refused}
      {...draft.rowProps("verifyPipeline", [restingHint("verifyPipeline", value), allowed].filter(Boolean).join(" "))}
    >
      <TypeOrChoose
        value={typed}
        onChange={(next) => {
          setTyped(next);
          setRefused(null);
        }}
        onCommit={(next) => {
          if (next.trim() === committed) return back();
          const read = checksFromText(next, offered);
          if ("refused" in read) return setRefused(read.refused);
          void draft.set("verifyPipeline", read.steps).then((ok) => {
            if (!ok) back();
          });
        }}
        onCancel={typed === committed ? undefined : back}
        options={known}
        defaultLabel="None"
        placeholder="Example: npm test"
        footnote="Or type any command that fails when something is wrong. To run a program of the project, put its runner first: npx tsc."
        label={rowLabel("verifyPipeline")}
      />
    </Row>
  );
}

function ProjectAi({ ws }: { ws: Workspace }) {
  const models = useSettings((s) => s.settings.behavior.models);
  const team = useTeamModels(ws.id);
  return (
    <>
      <ThisMac>
        <WorkspaceModelsSection app={models} vendor="claude" title="Claude" />
        <WorkspaceModelsSection app={models} vendor="codex" title="Codex" />
      </ThisMac>
      {team.shared && (
        <Section title="For the team">
          <Group label="For the team">
            <GoRow to="team-models" />
          </Group>
        </Section>
      )}
    </>
  );
}
