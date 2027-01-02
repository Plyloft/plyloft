import type { TerminalHistorySession } from "../ipc";
import type { ConnectState, RunSlot, TeamRun } from "./connectIpc";
import { mapName } from "./connectRunView";
import { pathKey } from "./paths";
import { APP_DATE_LOCALE } from "./planPage";
import { teamTasks } from "./teamTasks";

// What the chats and the copies of a team are called where a person reads it,
// also once the team is over. A copy keeps the name it was made with
// (`copyNameOf`): a window loaded again finds it by that.

/** `TITLE_MAX` in `terminal_sessions.rs`: a longer one would be cut there. */
const MAX = 60;
const cut = (text: string, max: number) => {
  const all = [...text];
  return all.length > max ? `${all.slice(0, max - 1).join("").trimEnd()}…` : text;
};
const firstLine = (text: string) => text.trim().split("\n")[0].trim().replace(/\.$/, "");

const TEAM_COPY = /^Team [a-z0-9]{1,6} (Claude|Codex) (\d+)$/;
export const isTeamCopy = (name: string) => TEAM_COPY.test(name);

type Team = Pick<ConnectState, "items" | "before">;
const roleOf = (run: TeamRun, slot: RunSlot) => slot.called ?? mapName(run, slot);

/** Its place, and the tasks it finished where they are known. */
export function doneName(run: TeamRun, state: Team, slot: RunSlot): string {
  const role = roleOf(run, slot);
  if (slot.called || slot.part !== "worker") return role;
  const did = teamTasks(run, state, [], [], "").tasks.filter((t) => t.slot?.slot === slot.slot && t.after?.stage === "done" && t.tone !== "off" && (t.item || state.before?.some((b) => b.id === t.id)));
  if (!did.length) return role;
  const more = did.length > 1 ? ` and ${did.length - 1} more` : "";
  return `${role} · ${cut(firstLine(did[0].text), MAX - role.length - 3 - more.length)}${more}`;
}

/** The names the chats of a team keep when it ends, by place. The ones the
 *  person named aren't here. `taken`: what the project's others are called. */
export function endedNames(run: TeamRun, state: Team, taken: ReadonlySet<string>): Map<string, string> {
  const names = new Map<string, string>(), all = new Set(taken);
  for (const slot of run.slots) {
    if (slot.called) continue;
    const done = doneName(run, state, slot);
    // With nothing else to tell it from the next team's, its team's goal does.
    const team = cut(firstLine(run.goal), Math.max(12, MAX - done.length - 3));
    const long = `${cut(done, MAX - 3 - [...team].length)} · ${team}`;
    let name = done === mapName(run, slot) || all.has(done) ? long : done;
    for (let n = 2; all.has(name); n += 1) name = `${cut(long, MAX - 3 - `${n}`.length)} · ${n}`;
    all.add(name);
    names.set(slot.slot, name);
  }
  return names;
}

const inside = (folder: string, root: string) => {
  const [at, top] = [pathKey(folder), pathKey(root)];
  return at === top || at.startsWith(`${top}/`) || at.startsWith(`${top}\\`);
};
type Copy = { id: string; name: string; path: string; createdAt: number };
type Chat = { cwd: string; label: string };
type Row = Pick<TerminalHistorySession, "cwd" | "title" | "titleSource" | "teamName" | "startedAt">;

/** What to show for a copy of a team: what its chat is called, or was. */
export function copyShown(copy: Copy, run: TeamRun | null | undefined, open: readonly Chat[], rows: readonly Row[]): string {
  const its = TEAM_COPY.exec(copy.name);
  if (!its) return copy.name;
  const slot = run?.slots.find((s) => s.copyId === copy.id);
  if (run && slot) return roleOf(run, slot);
  const chat = open.find((t) => inside(t.cwd, copy.path))?.label;
  if (chat) return chat;
  const named = (r: Row) => (r.titleSource === "user" ? r.title : r.teamName)?.trim();
  const row = rows.filter((r) => named(r) && inside(r.cwd, copy.path)).sort((a, b) => b.startedAt - a.startedAt)[0];
  if (row) return named(row)!;
  // Its chat was closed before the team ended: which place it had isn't known.
  const when = new Date(copy.createdAt).toLocaleString(APP_DATE_LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return `${its[1]} ${its[2]} · team of ${when}`;
}
