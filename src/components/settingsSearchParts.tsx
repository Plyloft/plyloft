import { useEffect } from "react";
import { useRepositoryDefinition } from "../hooks/useRepositoryDefinition";
import type { Values } from "../lib/repositoryPage";
import type { ElsewhereEntry } from "../lib/settingsSearch";
import { openWhatsNew } from "../store/helpStore";
import { openGuide } from "../store/tutorialStore";
import { openCenterMode, openLibraryPage, useUi } from "../store/uiStore";
import { openUserGuide } from "./tutorial/HelpMenu";

/** What a search in Settings finds outside it (Help, the Library, the Board):
 *  its press, once Settings is closed. */
export function openElsewhereFrom(e: ElsewhereEntry, activeWs: { id: string } | null): void {
  switch (e.id) {
    case "shortcuts":
      useUi.getState().setShortcutsOpen(true);
      return;
    case "skills":
    case "instructions":
      if (activeWs) openLibraryPage(activeWs.id, e.id);
      return;
    case "whats-new":
      openWhatsNew();
      return;
    case "guide":
      openUserGuide();
      return;
    case "getting-started":
      void openGuide();
      return;
    // 1.174.0 (DS8): the Board's ⋯ entries, on the open workspace's Board.
    case "go-live":
    case "release":
      if (activeWs) {
        openCenterMode(activeWs.id, "board");
        // An open card's page covers the Board; what the ask opens
        // is drawn over the Board itself.
        useUi.getState().selectCard(activeWs.id, null);
        useUi.getState().askBoard(activeWs.id, e.id);
      }
      return;
    case "my-library":
      useUi.getState().setAllSkillsOpen(true);
      return;
  }
}

/**
 * The repository's own settings, for the results that show what a shared
 * setting holds (`Verify pipeline · npm run verify`). It draws nothing: it
 * exists so the read happens while somebody is searching rather than on every
 * ⌘,.
 *
 * It is the hook the two Repository pages use — no new IPC command, no new
 * subscription kind — but it **is** a second reader: searching while Build &
 * release or General is open reads the definition twice, once for the page and
 * once for the results (review 1, MINOR 6). Lifting the page's own values out
 * of it would mean a context around the whole router for a value only the
 * results use; the read is three commands on a query and none at rest.
 */
export function RepositoryValues({
  workspaceId,
  onValues,
}: {
  workspaceId: string;
  onValues: (values: Values | null) => void;
}) {
  const repo = useRepositoryDefinition(workspaceId);
  const values = repo.loading ? null : repo.values;
  useEffect(() => {
    onValues(values);
  }, [values, onValues]);
  return null;
}
