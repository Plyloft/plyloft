import { getVersion } from "@tauri-apps/api/app";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { CARD_CHECKS_HINT, cardChecksChoices } from "../../lib/checkQueue";
import { machineWords, isWindows } from "../../lib/platform";
import { PUT_BACK } from "../../lib/wallPutBack";
import { howManyWaitHint, howManyWaitLabel } from "../../lib/settingsShape";
import { WALL_ROW } from "../../lib/wallSettings";
import { changedBefore, type ChangedBefore } from "../../lib/wallChangedBefore";
import { useDoctor } from "../../store/doctorStore";
import { pushToast } from "../../store/toastStore";
import { useWorkMode } from "../../store/workModeStore";
import { RETENTIONS } from "../settings/BuildsRunsPage";
import { BuildCache, DiagnosticsPage } from "../settings/DiagnosticsPage";
import { UpdatesRow } from "../settings/ProfilePage";
import { ProgramFoldersRow } from "../settings/ProgramFoldersRow";
import { ResetThisMac } from "../settings/ResetPage";
import { ProjectsFolderRow } from "../settings/SetupPage";
import { ShellIntegrationSnippet, TileShellGroup } from "../settings/ThisMacPages";
import { field } from "../settings/fields";
import { ChoiceRow, ChooseField, RowsOf, TextBox, TextRow, ToggleRow } from "../settings/rows";
import { useMacSettings, type MacSettings } from "../settings/useMacSettings";
import { CBtn, Captioned, Group, Row, RowValue, Section, Select } from "../ux";
import { GoRow, WallPage, useWallNav } from "./parts";

export function AdvancedPage() {
  const { place } = useWallNav();
  const mac = useMacSettings();
  return <WallPage>{INSIDE[place.sub ?? ""]?.(mac) ?? <Everything mac={mac} />}</WallPage>;
}

const INSIDE: Record<string, (mac: MacSettings) => ReactNode> = {
  broken: () => (
    <RowsOf>
      <DiagnosticsPage scope="this-mac" onWall />
    </RowsOf>
  ),
  terminal: (mac) => <Terminal mac={mac} />,
  files: (mac) => <Files mac={mac} />,
  computer: (mac) => <Computer mac={mac} />,
  changed: (mac) => <Changed mac={mac} />,
  reset: (mac) => <PutBack mac={mac} />,
};

function Everything({ mac }: { mac: MacSettings }) {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    getVersion()
      .then((v) => live && setVersion(v))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const ready = useDoctor((s) => s.report?.allRequiredOk);
  const changed = changedBefore(mac.settings).length;
  return (
    <>
      <Group label="Plyloft">
        <Row kind="value" label="Plyloft" readOnly hint="The version on this computer.">
          <RowValue mono>{version ? `v${version}` : "—"}</RowValue>
        </Row>
        <UpdatesRow />
      </Group>
      <Group label="More">
        <GoRow to="broken" press="Check…" value={ready === false ? "Needs fixing" : undefined} />
        <GoRow to="terminal" />
        <GoRow to="files" />
        <GoRow to="computer" />
        {changed > 0 && <GoRow to="changed" press="See…" value={String(changed)} />}
        <GoRow to="reset" press="Choose…" />
      </Group>
    </>
  );
}

function Terminal({ mac }: { mac: MacSettings }) {
  const loginShell = useDoctor((s) => s.env?.shell ?? null);
  const blocks = field("behavior.commandBlocksEnabled");
  return (
    <>
      <Group label="Terminal">
        <TextRow
          mac={mac}
          field={field("terminals.scrollbackLines")}
          label="Scrollback"
          hint="How many lines a terminal keeps, from 500 to 100,000."
          inputMode="numeric"
        />
      </Group>
      <TileShellGroup mac={mac} loginShell={loginShell} onSaved={() => void useDoctor.getState().refresh()} />
      <ProgramFoldersRow mac={mac} />
      <Group label="Commands">
        <ToggleRow
          mac={mac}
          field={blocks}
          label="Mark where each command starts and ends"
          hint="Experimental. Your shell needs a few lines in its own file, shown here once this is on."
        />
      </Group>
      {mac.value(blocks) === true && <ShellIntegrationSnippet />}
    </>
  );
}

function Files({ mac }: { mac: MacSettings }) {
  return (
    <Group label="Files">
      <TextRow mac={mac} field={field("editor.tabSize")} label="Tab size" hint="How wide one indent is, in spaces." inputMode="numeric" />
      <ToggleRow
        mac={mac}
        field={field("editor.wordWrap")}
        label="Wrap long lines"
        hint="A long line folds instead of running off the side. Markdown always wraps."
      />
      <ToggleRow
        mac={mac}
        field={field("behavior.fileWatcherEnabled")}
        label="Watch files for changes"
        hint="Plyloft notices when a chat or another app writes a file you have open."
      />
    </Group>
  );
}

function Computer({ mac }: { mac: MacSettings }) {
  const checks = field("behavior.cardChecksAtOnce");
  const [trouble, setTrouble] = useState<string | null>(null);
  const onFailure = useCallback((message: string | null) => setTrouble(message), []);
  return (
    <>
      <Section title="The window">
        <Group label="The window">
          {isWindows() && (
            <ChoiceRow
              mac={mac}
              field={field("behavior.windowsCloseAction")}
              label="When I close the window"
              hint="Plyloft can keep running in the notification area, so chats and card checks go on, or quit completely."
              options={[
                { value: "ask", label: "Ask every time" },
                { value: "tray", label: "Keep running in the notification area" },
                { value: "quit", label: "Quit Plyloft" },
              ]}
            />
          )}
          <ToggleRow
            mac={mac}
            field={field("behavior.confirmQuitWithWorkingSessions")}
            label="Ask before quitting while a session is working"
            hint="Quitting stops Claude or Codex halfway. Unsaved files are always asked about."
          />
          <ToggleRow
            mac={mac}
            field={field("behavior.showHowManyWait")}
            label={howManyWaitLabel(isWindows())}
            hint={howManyWaitHint(isWindows())}
          />
        </Group>
      </Section>
      <Section title="Cards and chats">
        <Group label="Cards and chats">
          <Row kind="choice" label="Card checks at once" hint={CARD_CHECKS_HINT}>
            <Select
              label="Card checks at once"
              value={String(mac.value(checks))}
              onChange={(next) => void mac.set(checks, next)}
              options={cardChecksChoices(Number(mac.value(checks)))}
            />
          </Row>
          <ToggleRow
            mac={mac}
            field={field("behavior.injectGlobalMemories")}
            label="Give card work the notes kept on this Mac"
            hint="Card work always gets the project’s own notes. On, it also gets the ones that live only here."
          />
        </Group>
      </Section>
      <Section title="What it keeps">
        <Group label="What it keeps">
          <ProjectsFolderRow mac={mac} />
          <Row kind="text" label={WALL_ROW.runHistory} hint="Older work and what it printed are deleted from this Mac. Empty keeps everything.">
            <Captioned caption="Days">
              <ChooseField
                mac={mac}
                field={field("behavior.runHistoryRetention.days")}
                label="Keep run history for, in days"
                options={RETENTIONS}
                defaultLabel="For ever"
                footnote="Or type any number of days."
              />
            </Captioned>
            <Captioned caption="At most">
              <TextBox
                mac={mac}
                field={field("behavior.runHistoryRetention.maxRuns")}
                name="Keep at most, in runs"
                placeholder="No limit"
                inputMode="numeric"
              />
            </Captioned>
          </Row>
        </Group>
      </Section>
      <BuildCache onFailure={onFailure} />
      {trouble && (
        <Group label="Build cache trouble">
          <Row kind="value" label="The build cache couldn’t be read" error={trouble} />
        </Group>
      )}
    </>
  );
}

function Changed({ mac }: { mac: MacSettings }) {
  const list = changedBefore(mac.settings);
  const putBack = (c: ChangedBefore) =>
    void mac.set(field(c.id), c.original).then((ok) => {
      if (ok && c.id === "team.workMode") void useWorkMode.getState().refresh();
    });
  return (
    <Group label="Changed before">
      {list.length === 0 ? (
        <Row kind="value" label="Nothing left here" hint="Everything works as Plyloft comes." />
      ) : (
        list.map((c) => (
          <Row
            key={c.id}
            kind="procedure"
            label={c.label}
            hint={`You chose “${c.now}”. ${c.why}`}
            action={<CBtn onClick={() => putBack(c)}>Put back</CBtn>}
          />
        ))
      )}
    </Group>
  );
}

function PutBack({ mac }: { mac: MacSettings }) {
  const [what, setWhat] = useState<(typeof PUT_BACK)[number]["value"]>("appearance");
  const [busy, setBusy] = useState(false);
  const chosen = PUT_BACK.find((b) => b.value === what)!;
  return (
    <>
      <Group label={WALL_ROW.putBack}>
        <Row
          kind="procedure"
          label={WALL_ROW.putBack}
          hint={chosen.hint}
          action={
            <CBtn
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void mac
                  .reset(what)
                  .catch((e) => pushToast({ kind: "error", title: "Couldn’t put it back", body: "Your choices are as they were. Try again.", details: String(e) }))
                  .finally(() => setBusy(false));
              }}
            >
              {busy ? "Putting back…" : "Put back"}
            </CBtn>
          }
        >
          <Select
            label={machineWords("What to put back")}
            value={what}
            options={PUT_BACK.map(({ value, label }) => ({ value, label }))}
            onChange={(next) => setWhat(next as typeof what)}
          />
        </Row>
      </Group>
      <ResetThisMac />
    </>
  );
}
