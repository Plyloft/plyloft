/**
 * The Wall's Resume (`WallTileActions.tsx`) and Resume all
 * (`WallBarActions.tsx`): the chats that were open when Plyloft stopped, by
 * the person's press only, one at a time in the line of `reopenAll.ts`.
 *
 * What the list says of a chat is as old as its last reading, so its folder,
 * its conversation and its account are looked at again right before
 * (`pausedNow`, then `resumeConversation`'s own check). A question the CLI
 * asks as it opens is the person's. Cards and teams go on from their own
 * pages: neither press touches one.
 */
import { create } from "zustand";
import type { ShellEnvInfo, TerminalConversation } from "../ipc";
import { ACCOUNT_REMOVED, resumeAccountOf } from "../lib/claudeAccountNames";
import { machineWords } from "../lib/platform";
import { conversationTitle, FILE_GONE, KIND_WORD, ORCHESTRATOR_READ_ONLY, ROW_FOLDER_GONE } from "../lib/terminalConversations";
import type { WallItem } from "../lib/wallItems";
import { pausedChats } from "../lib/wallOrder";
import { useDoctor } from "./doctorStore";
import { closePaused, pausedNow, usePaused, type PausedSession } from "./pausedStore";
import { askWarm, resumeInLine, rowsInLine, useReopenAll } from "./reopenAll";
import { resumeConversation, type ResumeOutcome } from "./resumeConversation";
import { pushToast } from "./toastStore";
import { useUi } from "./uiStore";
import { useWorkspaces } from "./workspaceStore";

/** Why one didn't open. `anyway`: only a hint says it is open elsewhere.
 *  `project`: in the project folder, as Resume… offers it. `gone`: it can't
 *  come back. */
export type NotResumed = { words: string; can: "again" | "anyway" | "project" | "gone" };
/** By the record's id. In memory. */
export const useNotResumed = create<{ byRow: Readonly<Record<string, NotResumed>> }>(() => ({ byRow: {} }));

/** Why a chat can't go on here, or null: its AI is on this computer, or it
 *  isn't known yet. */
export const aiMissing = (kind: "claude" | "codex", env: ShellEnvInfo | null | undefined): string | null =>
  env && !(kind === "claude" ? env.claudePath : env.codexPath) ? machineWords(`${KIND_WORD[kind]} isn’t on this Mac.`) : null;

/** `byRow` as it is for these: one whose AI isn't here can't come back,
 *  whatever was said before. */
export function notResumedOf(rows: readonly { id: string; kind: "claude" | "codex" }[], byRow: Readonly<Record<string, NotResumed>>, env: ShellEnvInfo | null | undefined): Readonly<Record<string, NotResumed>> {
  const missing = rows.flatMap((r) => { const words = aiMissing(r.kind, env); return words ? [[r.id, { words, can: "gone" }] as const] : []; });
  return missing.length ? { ...byRow, ...Object.fromEntries(missing) } : byRow;
}

const CANT_CHECK = "Plyloft couldn't check this conversation. Try again in a moment.";

/** Said with `RESUME_IN_PROJECT`: Codex goes on elsewhere too. */
export const PICKED_COPY_GONE = "The copy it ran in is no longer there.";

const BACK: ReadonlySet<string | undefined> = new Set([ROW_FOLDER_GONE, FILE_GONE, CANT_CHECK]);

function say(rowId: string, words: NotResumed | null): void {
  useNotResumed.setState(({ byRow }) => {
    if (!words && !byRow[rowId]) return { byRow };
    const { [rowId]: _, ...rest } = byRow;
    return { byRow: words ? { ...rest, [rowId]: words } : rest };
  });
}

const why = (out: Extract<ResumeOutcome, { kind: "failed" }>): NotResumed => {
  if (out.folderGone) return { words: ROW_FOLDER_GONE, can: "gone" };
  if (out.gone) return { words: out.message === ACCOUNT_REMOVED || out.message === ORCHESTRATOR_READ_ONLY ? out.message : FILE_GONE, can: "gone" };
  return { words: machineWords(out.message || CANT_CHECK), can: out.canOpenAnyway ? "anyway" : "again" };
};

/** The records of a tile's paused chats (`pausedChats`). */
export function pausedOf(item: WallItem, saved: readonly PausedSession[] | undefined): readonly PausedSession[] {
  const ids = new Set(pausedChats(item).map((m) => m.id));
  return ids.size && saved ? saved.filter((r) => ids.has(r.id)).sort((a, b) => a.startedAt - b.startedAt) : [];
}

/** Its own sentence is the paused chats': nobody else is there. */
export const allPaused = (item: WallItem) => (item.kind === "chat" || item.kind === "copy") && item.state.kind === "paused";

/** The ones Resume all opens: Plyloft knows their conversation, and nothing
 *  said that they can't come back or are open elsewhere. */
export function resumable(items: readonly WallItem[], saved: readonly PausedSession[] | undefined, not: Readonly<Record<string, NotResumed>>): PausedSession[] {
  return items.flatMap((i) => pausedOf(i, saved)).filter((r) => r.cliSessionId && (not[r.id]?.can ?? "again") === "again").sort((a, b) => a.startedAt - b.startedAt);
}

/** What the person picked for a Codex chat Plyloft can't tell the conversation
 *  of, by the record's id, and the one they are picking for. In memory. */
type Picked = Pick<TerminalConversation, "cliSessionId" | "cwd" | "title" | "titleSource">;
export const usePicking = create<{ workspaceId: string; row: PausedSession } | { workspaceId: null; row: null }>(() => ({ workspaceId: null, row: null }));
export const stopPicking = () => usePicking.setState({ workspaceId: null, row: null });
const picked = new Map<string, Picked>();

/** What Resume does with a tile's paused chats now. */
export type TileResume = {
  /** The ones it opens. */
  rows: readonly PausedSession[];
  how: NotResumed["can"] | "pick";
};
export function tileResume(paused: readonly PausedSession[], not: Readonly<Record<string, NotResumed>>): TileResume {
  const can = (r: PausedSession) => not[r.id]?.can ?? "again";
  const known = paused.filter((r) => r.cliSessionId || picked.has(r.id));
  for (const how of ["again", "anyway", "project"] as const) {
    const rows = known.filter((r) => can(r) === how);
    if (rows.length) return { rows, how };
  }
  const unknown = paused.filter((r) => can(r) !== "gone" && !known.includes(r));
  return unknown.length ? { rows: unknown.slice(0, 1), how: "pick" } : { rows: [], how: "gone" };
}

/** A tile's Resume, and a press on a tile of paused chats alone. False: none
 *  of them can come back. */
export function resumeTile(item: WallItem): boolean {
  const { workspaceId } = item;
  const { env } = useDoctor.getState();
  const paused = pausedOf(item, usePaused.getState().byWorkspace[workspaceId]);
  const { rows, how } = tileResume(paused, notResumedOf(paused, useNotResumed.getState().byRow, env));
  if (how === "gone") return false;
  // Not known yet which AIs are here.
  if (!env) return true;
  if (how === "project") {
    const { cwd } = useWorkspaces.getState().workspaces.find((w) => w.id === workspaceId) ?? {};
    for (const r of rows) picked.set(r.id, { ...picked.get(r.id)!, cwd });
  }
  if (how === "pick") usePicking.setState({ workspaceId, row: rows[0] });
  else resumePaused(workspaceId, rows, { show: true, anyway: how === "anyway" });
  return true;
}

/** Picked: it goes on in the line like any other. */
export function resumePicked(workspaceId: string, row: PausedSession, talk: Picked): void {
  stopPicking();
  picked.set(row.id, talk);
  resumePaused(workspaceId, [row], { show: true });
}

/** `show`: the person asked for this one alone, and goes to it when they are
 *  still on this Wall as it opens. */
export function resumePaused(workspaceId: string, rows: readonly PausedSession[], how: { show?: boolean; anyway?: boolean } = {}): void {
  const env = useDoctor.getState().env;
  const run = useReopenAll.getState().run;
  const known = rows.filter((r) => r.cliSessionId || picked.has(r.id));
  const mine = rowsInLine(run);
  // Behind another it can take a while: nobody is taken anywhere by then.
  const show = how.show === true && known.length === 1 && !run;
  const joined = resumeInLine(
    { workspaceId, rows: known.map((r) => ({ id: r.id, title: conversationTitle(r) })), open: (id) => open(workspaceId, known.find((r) => r.id === id)!, env, show, how.anyway === true) },
    env,
  );
  if (joined) for (const r of known) if (!mine.has(r.id)) say(r.id, null);
}

async function open(workspaceId: string, was: PausedSession, env: ShellEnvInfo | null | undefined, show: boolean, anyway: boolean): Promise<string | null | undefined> {
  // Closed, or resumed by hand, while it was in line.
  if (!usePaused.getState().byWorkspace[workspaceId]?.some((r) => r.id === was.id)) return undefined;
  const rows = await pausedNow(workspaceId);
  const now = rows?.find((r) => r.id === was.id);
  if (!rows || now?.notChecked) {
    say(was.id, { words: CANT_CHECK, can: "again" });
    return undefined;
  }
  const chosen = was.cliSessionId ? undefined : picked.get(was.id);
  const r = { ...(now ?? was), ...(chosen && { ...chosen, cwd: chosen.cwd ?? was.cwd }) };
  const here = () => useUi.getState().centerMode[workspaceId] === "wall" && useWorkspaces.getState().activeId === workspaceId;
  const out = await resumeConversation(
    { workspaceId, cwd: r.cwd, kind: r.kind, cliSessionId: r.cliSessionId ?? was.cliSessionId!, title: r.title ?? null, titleSource: r.titleSource ?? null, account: resumeAccountOf(r), beganAt: was.startedAt },
    env,
    // No longer listed: it can only say why, or show where it is open.
    { show: show && here(), anyway, ...(now ? {} : { start: async () => null }) },
  ).catch((): ResumeOutcome => ({ kind: "failed", message: CANT_CHECK }));
  if (out.kind === "failed") {
    const said = why(out);
    if (chosen && out.folderGone) {
      say(was.id, { words: PICKED_COPY_GONE, can: "project" });
      return undefined;
    }
    if (chosen && said.can !== "anyway") {
      // That one can't, but the chat may still be another.
      picked.delete(was.id);
      say(was.id, { ...said, can: "again" });
      return undefined;
    }
    say(was.id, said);
    return said.can === "gone" ? null : undefined;
  }
  // As for the Inbox's: its terminal starts also in a project left meanwhile.
  askWarm(workspaceId);
  return out.tileId;
}

/** Off the Wall for good. History keeps the conversation, with its Resume,
 *  and what was written and not sent waits for it. */
export async function closeOnWall(workspaceId: string, rows: readonly PausedSession[]): Promise<void> {
  try {
    await closePaused(workspaceId, rows.map((r) => r.id));
    rows.forEach((r) => say(r.id, null));
  } catch {
    pushToast({ kind: "error", title: "That chat couldn't be closed", body: "Plyloft couldn't save it. Try again in a moment." });
  }
}

/** Read again, and there: its folder and its conversation are back, or were
 *  looked at after all. */
usePaused.subscribe(({ byWorkspace }, before) => {
  const had = new Set(Object.values(before.byWorkspace).flat());
  for (const r of Object.values(byWorkspace).flat()) {
    if (!had.has(r) && !r.notChecked && BACK.has(useNotResumed.getState().byRow[r.id]?.words)) say(r.id, null);
  }
});

export function resetWallResumeForTests(): void {
  stopPicking();
  picked.clear();
  useNotResumed.setState({ byRow: {} });
}
