/**
 * QoL 1.168 S1-1 + E4: what ⌘W, ⌘S and ⌘⌥S do, by where the person is.
 *
 * ⌘W closes the active file only while Code is on screen (through the tab's
 * × path, which asks first about unsaved changes); in Terminals it restores
 * an expanded tile, on the Wall it closes the view of the open chat (never the
 * chat); anywhere else it does nothing — it used to close a hidden
 * editor tab from the Board, unsaved changes and all. ⌘S inside the text is
 * the editor's own; elsewhere in Code it saves the active file; ⌘⌥S saves all
 * of the workspace's files. Outside Code neither does anything.
 *
 * Pure, so node runs it (`editorKeys.test.ts`).
 */

export interface KeyPlace {
  /** The active workspace's mode (`effectiveCenterMode`). */
  mode: string;
  /** Settings is over the shell. */
  settingsOpen: boolean;
  /** A sheet or dialog is on screen. */
  modalOpen: boolean;
  /** The keyboard is in Code beside a chat of the Wall (card 3.6). */
  inCodeBeside?: boolean;
}

export type CloseTabAction = "closeFile" | "collapseTile" | "backToWall" | "closeFiles" | "nothing";

export function codeOnScreen(p: KeyPlace): boolean {
  return (p.mode === "code" || (p.mode === "wall" && !!p.inCodeBeside)) && !p.settingsOpen && !p.modalOpen;
}

export function closeTabAction(
  p: KeyPlace & { expandedTile: boolean; activeFile: boolean; wallChat?: boolean; inFiles?: boolean },
): CloseTabAction {
  if (p.modalOpen) return "nothing";
  if (codeOnScreen(p)) return p.activeFile ? "closeFile" : "nothing";
  if (p.mode === "terminals" && !p.settingsOpen && p.expandedTile) return "collapseTile";
  if (p.mode === "wall" && !p.settingsOpen && p.inFiles) return "closeFiles";
  if (p.mode === "wall" && !p.settingsOpen && p.wallChat) return "backToWall";
  return "nothing";
}

export type SaveKeyAction = "editor" | "saveActive" | "saveAll" | "ignore";

export function saveKeyAction(
  id: "save" | "saveAll",
  p: KeyPlace & { inEditorText: boolean },
): SaveKeyAction {
  if (id === "save" && p.inEditorText) return "editor";
  if (!codeOnScreen(p)) return "ignore";
  return id === "saveAll" ? "saveAll" : "saveActive";
}
