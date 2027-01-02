// Card 3.4: what is dropped on a chat of the Wall, or pasted in its
// box. It waits there: nothing leaves until the person sends it.
import { fileNameOf, withFiles } from "../lib/wallChatFiles";
import type { BoxFile } from "../lib/wallBoxWords";
import { takeFiles } from "./boxFiles";
import { useTiles } from "./tileStore";
import { chatViewOf, setChatView, useWallChatView } from "./wallChatView";

const now = (tileId: string) => chatViewOf(useWallChatView.getState(), tileId);
/** A sentence about the last press goes once the box changes. */
const quiet = (tileId: string) => (now(tileId).going === "no" ? { says: null } : {});
const wsOf = (tileId: string) => Object.entries(useTiles.getState().byWorkspace).find(([, w]) => w?.tiles.some((t) => t.id === tileId))?.[0];

const add = (tileId: string, files: readonly BoxFile[]) => {
  if (wsOf(tileId)) setChatView(tileId, { files: withFiles(now(tileId).files, files), ...quiet(tileId) });
};
export const takeFromChat = (tileId: string, path: string) => setChatView(tileId, { files: now(tileId).files.filter((f) => f.path !== path), ...quiet(tileId) });

export async function filesToChat(tileId: string, files: readonly File[], pasted: boolean): Promise<void> {
  const ws = wsOf(tileId);
  if (!ws || files.length === 0) return;
  setChatView(tileId, { reading: now(tileId).reading + 1 });
  await takeFiles(ws, files, pasted, (f) => add(tileId, [f]));
  if (wsOf(tileId)) setChatView(tileId, { reading: now(tileId).reading - 1 });
}

/** Files, a file of the project, or words. Read at once: after the drop's own
 *  turn there is nothing left in it. */
export function dropOnChat(tileId: string, data: DataTransfer): void {
  if (data.files.length) return void filesToChat(tileId, Array.from(data.files), false);
  const path = data.getData("application/x-atelier-path");
  if (path) return add(tileId, [{ path, name: fileNameOf(path) }]);
  const words = data.getData("text/plain") || data.getData("text/uri-list").split(/\r?\n/).find((l) => l.trim() && !l.startsWith("#")) || "";
  if (words.trim()) wordsToChat(tileId, words.trim());
}

/** After what is in its box. */
export function wordsToChat(tileId: string, words: string): void {
  const { draft } = now(tileId);
  setChatView(tileId, { draft: `${draft}${draft && !/\s$/.test(draft) ? " " : ""}${words}`, ...quiet(tileId) });
}
