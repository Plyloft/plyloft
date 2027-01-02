import { updateFlow } from "../components/UpdatePrompt";
import { useAddProject } from "./addProjectStore";
import { useArchive } from "./archiveStore";
import { useChecksConsent } from "./checksConsentStore";
import { closeWallNews, useHelp } from "./helpStore";
import { useKeepVersions } from "./keepVersions";
import { closeDirectionEditor, useNextImprovement } from "./nextImprovementStore";
import { useProjectFolder } from "./projectFolderStore";
import { showSheet } from "./orchestrator";
import { usePutOnGithub } from "./putOnGithubStore";
import { useRepair } from "./repairStore";
import { useSettingConflict } from "./settingConflictStore";
import { closeSettingsFlow } from "./settingsFlowStore";
import { useSettings } from "./settingsStore";
import { useSetup } from "./setupStore";
import { useUi } from "./uiStore";

/** What App draws over the page, by its name, and what closes each where it
 *  was opened from. Nothing to close: it forgets by itself what it asked, and
 *  a question that is waited for is answered with no. */
export const GUARDED_SHEETS = {
  Settings: () => {
    closeSettingsFlow();
    useUi.getState().setSettingsOverlayOpen(false);
    // It opens on the last page, which may be the one that failed.
    void useSettings.getState().update((s) => ({ ...s, windows: { ...s.windows, settingsPage: null } })).catch(() => {});
  },
  Search: () => useUi.getState().closePalette(),
  Setup: () => useSetup.getState().closeSetup(),
  Help: () => {
    if (useHelp.getState().wallNews) closeWallNews();
    useHelp.setState({ whatsNew: null, getHelp: false });
  },
  "Keyboard shortcuts": () => useUi.getState().setShortcutsOpen(false),
  "This entry": () => useUi.getState().openHistorySheet(null),
  "Add a project": () => useAddProject.getState().closeAddProject(),
  "Archived projects": () => useArchive.setState({ ask: null, listOpen: false }),
  Release: () => useUi.getState().setReleaseSheet(null),
  "The orchestrator": () => showSheet(null),
  "The update": () => updateFlow().later(),
  Repair: () => useRepair.getState().dismiss(),
  "This choice": () => useSettingConflict.getState().close(),
  "The install step": () => useChecksConsent.getState().closeInstallSheet(),
  "The direction": () => {
    closeDirectionEditor();
    useNextImprovement.setState({ adoptAsk: null });
  },
  "Put it on GitHub": () => usePutOnGithub.setState({ asked: null }),
  "Keep versions": () => useKeepVersions.getState().asked?.answer(false),
  "The folder’s changes": () => useProjectFolder.getState().closeSheet(),
  "The old app": undefined,
  "The self-check": undefined,
  "This question": undefined,
  "The close question": undefined,
  "The quit question": undefined,
} satisfies Record<string, (() => void) | undefined>;
