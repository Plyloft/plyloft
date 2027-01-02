import { WALL_ROW } from "../../lib/wallSettings";
import { isWindows } from "../../lib/platform";
import { shortcutKeys } from "../../lib/shortcuts";
import { NotificationAccessRow } from "../NotificationAccessRow";
import { DictationPage } from "../settings/DictationPage";
import { THEMES, THEME_HINT } from "../settings/ThisMacPages";
import { field } from "../settings/fields";
import { RowsOf, TextBox, ToggleRow } from "../settings/rows";
import { useMacSettings } from "../settings/useMacSettings";
import { Captioned, Group, Row, Section, Segmented } from "../ux";
import { GoRow, WallPage, useWallNav } from "./parts";

export function LookPage() {
  const { place } = useWallNav();
  const mac = useMacSettings();
  const theme = String(mac.value(field("appearance.theme")) ?? "system");
  if (place.sub === "dictation") {
    return (
      <WallPage>
        <RowsOf>
          <DictationPage scope="this-mac" onWall />
        </RowsOf>
      </WallPage>
    );
  }
  return (
    <WallPage>
      <Section title="Look">
        <Group label="Look">
          <Row kind="choice" label="Theme" hint={THEME_HINT[theme] ?? THEME_HINT.system}>
            <Segmented
              label="Theme"
              value={theme}
              options={THEMES}
              onChange={(next) => void mac.set(field("appearance.theme"), next)}
            />
          </Row>
          <Row
            kind="text"
            label={WALL_ROW.textSize}
            hint={`From 10 to 24. ${shortcutKeys("zoomIn")} and ${shortcutKeys("zoomOut")} change the one you are in.`}
          >
            <Captioned caption="Files">
              <TextBox mac={mac} field={field("editor.textSize")} name="Text size in files" inputMode="numeric" />
            </Captioned>
            <Captioned caption="Terminals">
              <TextBox mac={mac} field={field("terminals.textSize")} name="Text size in terminals" inputMode="numeric" />
            </Captioned>
          </Row>
          <ToggleRow
            mac={mac}
            field={field("appearance.screenReader")}
            label="Screen reader support"
            hint={`The terminal you type in tells ${isWindows() ? "Narrator or NVDA" : "VoiceOver"} what it prints. It slows a busy terminal.`}
          />
        </Group>
      </Section>
      <Section title="When it calls you">
        <Group label="When it calls you">
          <ToggleRow
            mac={mac}
            field={field("behavior.notifyOnAgentDone")}
            label="Tell me about my cards"
            hint="When a card is ready to ship, needs a fix or shipped, while you’re elsewhere."
          />
          <ToggleRow
            mac={mac}
            field={field("behavior.notifyOnSessionWaiting")}
            label={WALL_ROW.waiting}
            hint="While you’re in another project or another app."
          />
          <NotificationAccessRow onlyBlocked />
        </Group>
      </Section>
      <Section title="Speaking">
        <Group label="Speaking">
          <GoRow
            to="dictation"
            hint="Hold Space and speak instead of typing."
            value={mac.value(field("behavior.dictation.enabled")) === true ? "On" : "Off"}
          />
        </Group>
      </Section>
    </WallPage>
  );
}
