import { terminalSessionsHistoryAll } from "../ipc";
import { terminalTeamName } from "../lib/teamNameIpc";
import type { ConnectState } from "../lib/connectIpc";
import { wallOn } from "../lib/settingsShape";
import { copyShown, endedNames, isTeamCopy } from "../lib/teamCopyNames";
import { useConnectView } from "./connectView";
import { useCopies } from "./copiesStore";
import { useSettings } from "./settingsStore";
import { leftName } from "./teamNames";
import { useTiles } from "./tileStore";

type Copy = { id: string; name: string; path: string; createdAt: number };

/** The copies with the names they are shown under. Only a team's is another
 *  than its own; Terminals' record is read only where one is there. */
export async function withShownNames<T extends Copy>(workspaceId: string, rows: T[]): Promise<T[]> {
  if (!wallOn(useSettings.getState().settings) || !rows.some((r) => isTeamCopy(r.name))) return rows;
  const all = await terminalSessionsHistoryAll().catch(() => null);
  const past = (all?.sessions ?? []).filter((s) => s.workspaceId === workspaceId);
  const open = (useTiles.getState().byWorkspace[workspaceId]?.tiles ?? []).flatMap((t) => {
    const label = t.labelSource === "user" ? t.label : leftName(t);
    return label ? [{ cwd: t.cwd, label }] : [];
  });
  const run = useConnectView.getState().byWorkspace[workspaceId]?.run;
  return rows.map((r) => {
    const name = copyShown(r, run, open, past);
    return name === r.name ? r : { ...r, name };
  });
}

/** A team ended: its chats are shown as it called them, with what each did.
 *  Only to show: no title of theirs changes, and nothing is typed in them.
 *  `was`: the team as it was just before. */
export function nameEndedTeam(ws: string, was: Pick<ConnectState, "run" | "items" | "before" | "nodes">): void {
  const { run } = was;
  if (!run || !wallOn(useSettings.getState().settings)) return;
  const ptyOf = (s: (typeof run.slots)[number]) => s.pty ?? was.nodes.find((p) => p.id === s.chat)?.pty ?? null;
  const own = new Set(run.slots.map(ptyOf));
  const copies = new Set(run.slots.map((s) => s.copyId));
  const tiles = useTiles.getState().byWorkspace[ws]?.tiles ?? [];
  const taken = new Set([
    ...tiles.filter((t) => !own.has(t.ptyId)).flatMap((t) => [t.label, t.teamName ?? t.label]),
    ...(useCopies.getState().byWorkspace[ws] ?? []).filter((c) => !copies.has(c.id)).map((c) => c.name),
  ]);
  const names = endedNames(run, was, taken);
  const kept = run.slots.flatMap((slot) => {
    const pty = ptyOf(slot), name = names.get(slot.slot), talk = slot.conversation ?? null;
    const tile = tiles.find((t) => pty && t.ptyId === pty);
    if ((!pty && !talk) || !name || tile?.labelSource === "user") return [];
    if (tile) useTiles.getState().setTeamName(tile.id, name);
    // A look that began before this was kept would take it away.
    return [terminalTeamName(ws, pty, talk, name).catch(() => null).then(() => tile && useTiles.getState().setTeamName(tile.id, name))];
  });
  void Promise.all(kept).then(() => useCopies.getState().refresh(ws));
}
