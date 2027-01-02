import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import type { TerminalSession } from "../ipc";
import { useTiles } from "./tileStore";

/**
 * The Wall's paused chats: open when Plyloft last stopped, and neither gone
 * on, closed, nor lost since. The record is the backend's
 * (`terminal_sessions/paused.rs`); here one leaves as soon as its
 * conversation is in a terminal, whoever opened it. The offer to reopen
 * (`reopenStore.ts`) is another thing: putting it away closes none of these.
 */
export type PausedSession = TerminalSession & {
  /** Its disk didn't answer in time: its folder, its conversation and the
   *  account it goes on with were not looked at. Whoever resumes one looks at
   *  all three again first, for every row: any of them can have gone since. */
  notChecked?: true;
};
export const usePaused = create<{ byWorkspace: Readonly<Record<string, readonly PausedSession[]>> }>(() => ({ byWorkspace: {} }));

/** Out for good in this launch: an answer still on its way can't bring one
 *  back. */
const gone = new Set<string>();
/** The last reading asked of each project: an older one's answer is late. */
const asked = new Map<string, number>();
let readings = 0;

const talkOf = (kind: string, id: string) => `${kind}:${id}`;

function set(all: Readonly<Record<string, readonly PausedSession[]>>): void {
  const before = usePaused.getState().byWorkspace;
  const next = Object.fromEntries(
    Object.entries(all)
      .map(([ws, rows]) => [ws, rows.some((r) => gone.has(r.id)) ? rows.filter((r) => !gone.has(r.id)) : rows] as const)
      .filter(([, rows]) => rows.length > 0),
  );
  const ids = Object.keys(next);
  if (ids.length !== Object.keys(before).length || ids.some((ws) => next[ws] !== before[ws])) usePaused.setState({ byWorkspace: next });
}

/** The ones in a terminal by now. */
function dropResumed(tiles: Pick<ReturnType<typeof useTiles.getState>, "byWorkspace"> = useTiles.getState()): void {
  const all = usePaused.getState().byWorkspace;
  if (Object.keys(all).length === 0) return;
  const open = new Set(Object.values(tiles.byWorkspace).flatMap((w) => w.tiles).flatMap((t) => (t.ptyId && t.cliSessionId ? [talkOf(t.kind, t.cliSessionId)] : [])));
  if (open.size === 0) return;
  for (const r of Object.values(all).flat()) if (r.cliSessionId && open.has(talkOf(r.kind, r.cliSessionId))) gone.add(r.id);
  set(all);
}

useTiles.subscribe((s, prev) => {
  if (s.byWorkspace !== prev.byWorkspace) dropResumed(s);
});

/** Read again for these projects, whenever the Wall opens or they change; the
 *  others stay as they were. A failed read leaves what is there. False: to
 *  be asked again, since it failed or a disk didn't answer. */
export async function readPaused(workspaceIds: readonly string[]): Promise<boolean> {
  const mine = ++readings;
  for (const id of workspaceIds) asked.set(id, mine);
  const all = await invoke<Record<string, PausedSession[]> | null>("terminal_paused", { workspaceIds }).catch(() => null);
  const its = workspaceIds.filter((id) => asked.get(id) === mine);
  if (!all || typeof all !== "object") return its.length === 0;
  const next = { ...usePaused.getState().byWorkspace };
  for (const id of its) next[id] = all[id] ?? [];
  set(next);
  dropResumed();
  return !its.some((id) => next[id].some((r) => r.notChecked));
}

/** An archived project is back: the chats it was put down with are paused now,
 *  also one that was in a terminal, or gone on in one, before. */
export async function resumableAgain(workspaceId: string): Promise<void> {
  for (const r of (await pausedNow(workspaceId)) ?? []) gone.delete(r.id);
  await readPaused([workspaceId]);
}

/** One project's, looked at again now, for whoever is about to resume one:
 *  null when they couldn't be read. The list keeps what it had, so that one
 *  that can't come back says so where it is. */
export async function pausedNow(workspaceId: string): Promise<readonly PausedSession[] | null> {
  const all = await invoke<Record<string, PausedSession[]> | null>("terminal_paused", { workspaceIds: [workspaceId] }).catch(() => null);
  return all && typeof all === "object" ? (all[workspaceId] ?? []) : null;
}

/** These rows are never paused again, in this launch or a later one: closed
 *  by the person, or gone on in a terminal. If it can't be saved they are
 *  back, and the caller says so. */
export async function closePaused(workspaceId: string, rows: readonly string[]): Promise<void> {
  const before = usePaused.getState().byWorkspace;
  const its = (before[workspaceId] ?? []).filter((r) => rows.includes(r.id) && !gone.has(r.id));
  for (const id of rows) gone.add(id);
  set(before);
  try {
    await invoke<void>("terminal_paused_close", { workspaceId, rows });
  } catch (error) {
    for (const id of rows) gone.delete(id);
    const now = usePaused.getState().byWorkspace;
    if (its.length) set({ ...now, [workspaceId]: [...(now[workspaceId] ?? []).filter((r) => !rows.includes(r.id)), ...its] });
    throw error;
  }
}

/** How long a disk that didn't answer is left alone. */
export const PAUSED_AGAIN_MS = 15_000;

/** Tests: start again. */
export function resetPausedForTests(): void {
  gone.clear();
  asked.clear();
  usePaused.setState({ byWorkspace: {} });
}
