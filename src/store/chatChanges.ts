import { useEffect } from "react";
import { create } from "zustand";
import { chatChanges, type ChatChanges, type FromBefore } from "../lib/chatChanges";
import { joinPath } from "../lib/paths";
import { changedSince, folderIsWatched, folderKey, useFolderChanges } from "./folderChanges";
import { useSettings } from "./settingsStore";
import type { Tile } from "./tileStore";
import { useWorkspaces } from "./workspaceStore";

export type ReadChanges = ChatChanges & {
  /** The last reading failed: this is the one before. */
  old: boolean;
};

/** What changed since each chat in front on the Wall began. In memory only. */
export const useChatChanges = create<{ byTile: Record<string, ReadChanges> }>(() => ({ byTile: {} }));

/** By chat: the files seen already changed when it began, and the ones that
 *  had changed since at the first reading, where that can't be known. One in
 *  neither was as in its commit then. */
interface Known {
  base: string;
  since: number;
  yes: Set<string>;
  maybe: Set<string>;
  whole: boolean;
}
const known = new Map<string, Known>();

/** Whether what a file has now includes edits from before the chat. */
export function fromBefore(tileId: string, path: string): FromBefore {
  const its = known.get(tileId);
  if (its?.yes.has(path)) return "yes";
  return its?.whole && !its.maybe.has(path) ? "no" : "maybe";
}

function learn(tileId: string, got: ChatChanges): void {
  const its = known.get(tileId);
  // Another conversation in the same terminal began at another time.
  if (its && its.base === got.base && its.since === got.since) got.before.forEach((p) => its.yes.add(p));
  else known.set(tileId, { base: got.base, since: got.since, yes: new Set(got.before), maybe: new Set([...got.files.map((f) => f.path), ...got.undated]), whole: got.whole });
}

function keep(tile: Pick<Tile, "id" | "workspaceId" | "cwd" | "startedAt">, got: ChatChanges | null): void {
  const last = useChatChanges.getState().byTile[tile.id];
  if (!got && !last) return;
  if (got) learn(tile.id, got);
  const next = got ? { ...dated(got, tile), old: false } : { ...last, old: true };
  useChatChanges.setState((s) => ({ byTile: { ...s.byTile, [tile.id]: next } }));
}

/** Git can't say when a file went. One of which Plyloft saw something happen
 *  since the chat began went after that. */
function dated(got: ChatChanges, tile: Pick<Tile, "workspaceId" | "cwd" | "startedAt">): ChatChanges {
  const seen = useFolderChanges.getState().byWorkspace[tile.workspaceId] ?? {};
  const since = (path: string) => (seen[folderKey(joinPath(tile.cwd, path))]?.at ?? 0) >= tile.startedAt;
  const gone = got.undated.filter(since).map((path) => ({ path, kind: "removed" as const }));
  if (gone.length === 0) return got;
  const files = [...got.files, ...gone].sort((a, b) => (a.path < b.path ? -1 : 1));
  return { ...got, count: got.count + gone.length, files, undated: got.undated.filter((p) => !since(p)) };
}

/** After the last change: an agent writes several files at once. */
const SETTLES = 800;
/** Where nothing says that a file changed. */
const LOOKS_AGAIN = 15_000;

/** Reads them while the chat is in front: at once, when a file of its folder
 *  changes, and when the person comes back to Plyloft. */
export function useReadChatChanges(tile: Pick<Tile, "id" | "ptyId" | "workspaceId" | "cwd" | "startedAt">): ReadChanges | null {
  const { id, ptyId, workspaceId, cwd, startedAt } = tile;
  const watched = useWorkspaces((s) => !s.cwdMissing?.[workspaceId] && folderIsWatched(cwd, s.workspaces.find((w) => w.id === workspaceId)?.cwd));
  const told = useSettings((s) => s.settings.behavior.fileWatcherEnabled !== false) && watched;
  useEffect(() => {
    if (!ptyId) return;
    let over = false;
    let reading = false;
    let again = false;
    let readAt = 0;
    let timer = 0;
    const read = async () => {
      if (document.hidden) return;
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      readAt = Date.now();
      const got = await chatChanges(workspaceId, ptyId, cwd, startedAt).catch(() => null);
      reading = false;
      if (over) return;
      keep({ id, workspaceId, cwd, startedAt }, got);
      if (again) {
        again = false;
        soon();
      }
    };
    const soon = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => void read(), SETTLES);
    };
    void read();
    const stop = useFolderChanges.subscribe((s, was) => {
      const now = s.byWorkspace[workspaceId];
      if (now !== was.byWorkspace[workspaceId] && changedSince(now, cwd, readAt).count > 0) soon();
    });
    const beat = told ? 0 : window.setInterval(() => void read(), LOOKS_AGAIN);
    const back = () => void read();
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      over = true;
      stop();
      clearTimeout(timer);
      clearInterval(beat);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [id, ptyId, workspaceId, cwd, startedAt, told]);
  // It leaves with the chat, not with a reading.
  useEffect(() => () => useChatChanges.setState(({ byTile: { [id]: _, ...rest } }) => ({ byTile: rest })), [id]);
  return useChatChanges((s) => s.byTile[id] ?? null);
}
