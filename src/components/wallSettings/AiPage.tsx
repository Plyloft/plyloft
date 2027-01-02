import { useEffect } from "react";
import {
  BUILDER_PERMISSIONS,
  builderPermissionsHelper,
  builderPermissionsLabel,
  readBuilderPermissions,
} from "../../lib/builderPermissions";
import { openRepair } from "../../lib/openRepair";
import type { AgentVendor } from "../../lib/roleModels";
import { setupFixes, singleInstalled, vendorOption, vendorReadiness } from "../../lib/vendorReadiness";
import { WALL_ROW } from "../../lib/wallSettings";
import { withOwnDefault } from "../../lib/wallBrief";
import { vendorSummary } from "../../lib/workspaceModels";
import { useDoctor } from "../../store/doctorStore";
import { useModelCatalog } from "../../store/modelCatalogStore";
import { useSetup } from "../../store/setupStore";
import { VendorModelsPage } from "../settings/BuildsRunsPage";
import { ClaudeAccountsSection } from "../settings/ClaudeAccountsSection";
import { InboxAnswersNote } from "../settings/InboxAnswersNote";
import { catalogName } from "../settings/WorkspaceModelsSection";
import { field } from "../settings/fields";
import { RowsOf, ToggleRow } from "../settings/rows";
import { useMacSettings } from "../settings/useMacSettings";
import { CBtn, Group, Row, RowValue, Section, Select } from "../ux";
import { GoRow, WallPage, useWallNav } from "./parts";

const NAME: Record<AgentVendor, string> = { claude: "Claude", codex: "Codex" };

export function AiPage() {
  const { place } = useWallNav();
  const mac = useMacSettings();
  const catalog = useModelCatalog();
  const named = catalogName(catalog);
  const report = useDoctor((s) => s.report);
  useEffect(() => {
    // A sign-in made in a terminal since the last look.
    void useDoctor.getState().refresh({ withAuth: true });
  }, []);

  if (place.sub === "claude-models" || place.sub === "codex-models") {
    const vendor = place.sub === "codex-models" ? "codex" : "claude";
    return (
      <WallPage>
        <RowsOf>
          <VendorModelsPage key={vendor} vendor={vendor} mac={mac} catalog={catalog} scope="this-mac" everyProjectOnly />
        </RowsOf>
      </WallPage>
    );
  }

  const readiness = vendorReadiness(report);
  const only = singleInstalled(readiness);
  const fixes = setupFixes(readiness);
  const fixOf = (vendor: AgentVendor) => fixes.find((f) => f.vendor === vendor);
  const press = (vendor: AgentVendor) => {
    const fix = fixOf(vendor);
    if (!fix) return undefined;
    return (
      <CBtn onClick={() => (fix.repair ? void openRepair(vendor) : useSetup.getState().openSetup("rerun", "ai"))}>
        {fix.label}
      </CBtn>
    );
  };
  const builder: AgentVendor = mac.value(field("behavior.builderVendor")) === "codex" ? "codex" : "claude";
  const other: AgentVendor = builder === "codex" ? "claude" : "codex";
  const permissions = readBuilderPermissions(mac.value(field("behavior.builderPermissions"))) ?? "asks";
  const questions = field("behavior.answerQuestionsOnWall");

  return (
    <WallPage>
      <ClaudeAccountsSection
        title="Accounts"
        others={
          <>
            {/* Claude’s own way out, when it can’t run or isn’t signed in. */}
            {fixOf("claude") && (
              <Row kind="value" label="Claude" hint={fixOf("claude")!.sentence} action={press("claude")} />
            )}
            <Row
              kind="value"
              label="Codex"
              hint={fixOf("codex")?.sentence ?? "With the ChatGPT account the codex command is signed in to."}
              action={press("codex")}
            >
              {readiness.codex.ready && <RowValue>Ready</RowValue>}
            </Row>
          </>
        }
      />
      <Section title="New cards">
        <Group label="New cards">
          <Row
            kind="choice"
            label={WALL_ROW.whoBuilds}
            hint={
              only ? `${NAME[only]} also reviews, in a chat of its own.` : `${NAME[other]} reviews. Each card can choose its own.`
            }
          >
            <Select
              label={WALL_ROW.whoBuilds}
              value={builder}
              options={[vendorOption("claude", "Claude", readiness), vendorOption("codex", "Codex", readiness)]}
              onChange={(next) => void mac.set(field("behavior.builderVendor"), next)}
            />
          </Row>
          <Row kind="choice" label={WALL_ROW.howItAsks} hint={builderPermissionsHelper(permissions, builder)}>
            <Select
              label={WALL_ROW.howItAsks}
              value={permissions}
              options={BUILDER_PERMISSIONS.map((p) => ({ value: p, label: builderPermissionsLabel(p, builder) }))}
              onChange={(next) => void mac.set(field("behavior.builderPermissions"), next)}
            />
          </Row>
        </Group>
      </Section>
      <Section title="Chats">
        <Group label="Chats">
          <ToggleRow
            mac={mac}
            field={questions}
            label={WALL_ROW.questions}
            hint="When Claude asks you to choose, answer on its tile. Permissions stay in the chat. For new chats."
          />
        </Group>
        <InboxAnswersNote on={mac.value(questions) === true} />
      </Section>
      <Section title="Models">
        <Group label="Models">
          {(["claude", "codex"] as const).map((v) => (
            <GoRow
              key={v}
              to={v === "codex" ? "codex-models" : "claude-models"}
              label={NAME[v]}
              hint={readiness[v].ready ? withOwnDefault(vendorSummary(mac.settings.behavior.models, v, named), v) : "Not set up"}
            />
          ))}
        </Group>
        <p className="ux-section-note">A card’s own choice comes first, then the project’s, then these.</p>
      </Section>
    </WallPage>
  );
}
