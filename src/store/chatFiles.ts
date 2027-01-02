import { useMemo } from "react";
import { create } from "zustand";
import { terminalLinkTarget } from "../ipc";
import { FILE_GONE, type FileWord } from "../lib/chatNames";
import { filesWhere, inChatFolder } from "../lib/chatFiles";
import { openInEditor } from "../lib/openInEditor";
import { wallPanelAt, type PanelPlace } from "../lib/wallPlace";
import { isFileDirty, useEditor, type OpenFile } from "./editorStore";
import { focusTile } from "./tileActions";
import { pushToast } from "./toastStore";
import { useTiles, type Tile } from "./tileStore";
import { effectiveCenterMode, useUi, type ReadingTarget } from "./uiStore";
import { useWallOpen } from "./wallOpen";
import { useWorkspaces } from "./workspaceStore";

/** Where Code's own page is drawn while a file is open beside a chat of the
 *  Wall (card 3.6): there is one editor, and it goes there by CSS. Told by
 *  `ChatFiles`, which leaves the place empty. */
export interface CodeBeside {
  tileId: string;
  folder: string;
  at: { kind: "beside"; width: number } | { kind: "whole" } | { kind: "half"; side: "left" | "right" };
}
export const useCodePlaces = create<{ byWorkspace: Readonly<Record<string, CodeBeside>> }>(() => ({ byWorkspace: {} }));

export function placeCode(workspaceId: string, at: CodeBeside | null): void {
  useCodePlaces.setState(({ byWorkspace: { [workspaceId]: _, ...rest } }) => ({ byWorkspace: at ? { ...rest, [workspaceId]: at } : rest }));
}

/** Code beside a chat; null: Code's own page, or it isn't shown. */
export function useCodeBeside(workspaceId: string): CodeBeside | null {
  const onWall = useUi((s) => effectiveCenterMode(s.centerMode, workspaceId) === "wall");
  const at = useCodePlaces((s) => s.byWorkspace[workspaceId] ?? null);
  return onWall ? at : null;
}

/** The keyboard is in Code beside a chat. */
export const keyboardInCodeBeside = (): boolean => !!document.activeElement?.closest("[data-code-beside]");
/** Or in the panel itself: the files, what changed, a file to read. */
export const keyboardInPanel = (): boolean => !!document.activeElement?.closest(".ux-reading-panel");

const NO_PANEL = { target: null, place: null };
/** The chats' panel of a project on its Wall: what it shows, and where. One
 *  panel for a file, what changed, and the files. Those of a chat that isn't
 *  in front wait for it. */
export function useWallPanel(workspaceId: string, front: readonly string[] | null, current: string | null): { target: ReadingTarget | null; place: PanelPlace | null } {
  const target = useUi((s) => s.readingPanel[workspaceId] ?? null);
  const fits = useWallOpen((s) => s.panelSide !== null);
  const place = useMemo(() => (front ? wallPanelAt(target, front, current, fits) : null), [target, front, current, fits]);
  // Terminals has no files of a chat; the Wall none of one that isn't in front.
  return target && (place || (!front && !target.filesOf)) ? { target, place } : NO_PANEL;
}

const NO_FILES: readonly OpenFile[] = [];
export function useUnsavedIn(workspaceId: string, folder: string): readonly OpenFile[] {
  const files = useEditor((s) => s.byWorkspace[workspaceId]?.openFiles ?? NO_FILES);
  return useMemo(() => files.filter((f) => !f.refused && isFileDirty(f) && inChatFolder(f.path, folder)), [files, folder]);
}

const tileOf = (workspaceId: string, tileId: string): Tile | undefined => useTiles.getState().byWorkspace[workspaceId]?.tiles.find((t) => t.id === tileId);

/** Where the files of this chat are; null: it has none to show. */
export function useFilesWhere(tile: Pick<Tile, "workspaceId" | "cwd">): string | null {
  const project = useWorkspaces((s) => s.workspaces.find((w) => w.id === tile.workspaceId)?.cwd ?? "");
  return filesWhere(tile.cwd, project);
}

/** The last file asked for, of each project. */
const asked = new Map<string, number>();
/** Opens a file beside its chat, in Code's editor: to read, and to change.
 *  `focus`: the keyboard goes there; from a word of the chat it stays, or what
 *  the person types next would end in the file. `named`: from a word of it. */
export async function openChatFile(workspaceId: string, tileId: string, path: string, { line, col, focus = false, named = false }: { line?: number; col?: number; focus?: boolean; named?: boolean } = {}): Promise<void> {
  const mine = (asked.get(workspaceId) ?? 0) + 1;
  asked.set(workspaceId, mine);
  const panel = () => useUi.getState().readingPanel[workspaceId];
  const before = panel();
  if (!(await openInEditor(workspaceId, path)) || !tileOf(workspaceId, tileId)) return;
  const now = panel();
  // Read slowly: another was asked for since, or the panel was closed.
  if (asked.get(workspaceId) !== mine || (before && !now)) {
    if (now?.filesOf && now.path) useEditor.getState().setActive(workspaceId, now.path);
    return;
  }
  useUi.getState().openChatFiles(workspaceId, tileId, path, named);
  if (!line && !focus) return;
  // Code's page may be drawn for the first time now: asked until it is there.
  let tries = 60;
  const ask = () => {
    const heard = line
      ? !window.dispatchEvent(new CustomEvent("atelier:goto-line", { cancelable: true, detail: { workspaceId, path, line, col, focus } }))
      : focusCode();
    if (!heard && (tries -= 1) > 0) requestAnimationFrame(ask);
  };
  requestAnimationFrame(() => requestAnimationFrame(ask));
}

function focusCode(): boolean {
  const host = document.querySelector("[data-code-beside]");
  const text = host?.querySelector<HTMLElement>(".editor-refused button") ?? host?.querySelector<HTMLElement>(".cm-content");
  text?.focus();
  return !!text;
}

/** A file named by a chat of the Wall: beside it, to change, when it is in the
 *  chat's own folder. False: not one of those, it opens as from Terminals. */
export function openNamedFile(workspaceId: string, tileId: string | undefined, path: string, line?: number, col?: number): boolean {
  const tile = tileId ? tileOf(workspaceId, tileId) : undefined;
  if (!tile || effectiveCenterMode(useUi.getState().centerMode, workspaceId) !== "wall" || !inChatFolder(path, tile.cwd)) return false;
  void openChatFile(workspaceId, tile.id, path, { line, col, named: true });
  return true;
}

/** The file a chat's conversation names, when it is one of the chat's own
 *  folder, links followed; null for anything else. */
async function fileNamed(tileId: string, path: string): Promise<{ workspaceId: string; path: string } | null> {
  const tile = Object.values(useTiles.getState().byWorkspace).flatMap((w) => w?.tiles ?? []).find((t) => t.id === tileId);
  const file = tile && (await terminalLinkTarget(tile.workspaceId, tile.cwd, path));
  return tile && file && inChatFolder(file, tile.cwd) ? { workspaceId: tile.workspaceId, path: file } : null;
}
export const chatNamesFile = async (tileId: string, path: string): Promise<boolean> => (await fileNamed(tileId, path)) !== null;

/** Pressed: asked again, for the file may have gone, or be a link elsewhere
 *  by now. False: it isn't one any more, and that is said. */
export async function openFileWord(tileId: string, { path, line, col }: FileWord): Promise<boolean> {
  const file = await fileNamed(tileId, path).catch(() => null);
  if (file) return openNamedFile(file.workspaceId, tileId, file.path, line, col);
  pushToast({ kind: "info", title: FILE_GONE });
  return false;
}

/** Esc in the files: from a file back to the list it was opened from; one the
 *  chat named closes at once, and the keyboard is the chat's again. */
export function escapeFiles(workspaceId: string): void {
  const ui = useUi.getState();
  const target = ui.readingPanel[workspaceId];
  if (!target?.filesOf) return;
  if (target.path && !target.named) return ui.openChatFiles(workspaceId, target.filesOf);
  ui.closeReadingPanel(workspaceId);
  if (target.named) return focusTile(target.filesOf);
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-chat-files-open="${CSS.escape(target.filesOf!)}"]`)?.focus());
}
