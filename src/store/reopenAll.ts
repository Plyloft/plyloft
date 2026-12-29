/**
 * 1.186.0: reopening the sessions of the last quit, for every project from
 * one place (the Inbox), one session at a time.
 *
 * Only on the person's press, never by itself. The next one starts once the
 * one before is up (at its prompt, on a question, or ended) or after
 * `UP_WAIT_MS`, so ten sessions never start together. Stop lets the one that
 * is starting finish and leaves the rest offered. Each goes through Resume…'s
 * own path and checks (`resumeConversation`), in its project's Terminals,
 * without taking the person there: a project not opened yet is opened in the
 * background (`useWarmAsk`, answered by `App.tsx`), or its tile would have no
 * terminal to start in.
 *
 * A Codex session Plyloft can't tell the conversation of stays offered: it
 * is chosen in that project's Terminals (`ReopenSessionsOffer`).
 */
import { create } from "zustand";
import type { ShellEnvInfo, TerminalSession } from "../ipc";
import { resumeAccountOf } from "../lib/claudeAccountNames";
import { machineWords } from "../lib/platform";
import { conversationTitle, reopenedAllWords, reopenOutcome, resumableKinds } from "../lib/terminalConversations";
import { holdReopen, settleReopen, restoreReopenPosition, useReopen } from "./reopenStore";
import { resumeConversation } from "./resumeConversation";
import { useTiles, type Tile } from "./tileStore";
import { pushToast } from "./toastStore";

/** A session that isn't up by then no longer holds the line. */
export const UP_WAIT_MS = 20_000;

type Known = TerminalSession & { cliSessionId: string };
export type ReopenRun = {
  /** The projects in line, the one being reopened first. */
  queue: string[];
  /** What is opening now. */
  now: { workspaceId: string; title: string } | null;
  /** Of all the sessions asked for so far: started or refused, and all. */
  done: number;
  total: number;
  stopping: boolean;
};

export const useReopenAll = create<{ run: ReopenRun | null }>(() => ({ run: null }));

/** Projects whose terminals are needed though nobody is looking at them. */
export const useWarmAsk = create<{ ids: readonly string[] }>(() => ({ ids: [] }));

/** 1.191.0: one session starts at a time also between this line and the chats
 *  of a Connect team, of any project. */
const useTeamTurn = create<{ taken: boolean }>(() => ({ taken: false }));
/** The turn to open one chat, with the way to give it back. Null: not now. */
export function takeTurn(): (() => void) | null {
  if (useTeamTurn.getState().taken || useReopenAll.getState().run) return null;
  useTeamTurn.setState({ taken: true });
  return () => useTeamTurn.setState({ taken: false });
}

function askWarm(workspaceId: string): void {
  useWarmAsk.setState((s) => (s.ids.includes(workspaceId) ? s : { ids: [...s.ids, workspaceId] }));
}

/** What an offer can still give: not already back in a tile, its AI here. */
export function stillOffered(
  rows: readonly TerminalSession[],
  env: ShellEnvInfo | null | undefined,
  tiles: readonly Pick<Tile, "kind" | "status" | "cliSessionId">[],
): TerminalSession[] {
  const kinds = resumableKinds(env);
  const open = new Set(tiles.filter((t) => t.status === "running" && t.cliSessionId).map((t) => `${t.kind}:${t.cliSessionId}`));
  return rows.filter((r) => kinds.includes(r.kind) && (r.cliSessionId ? !open.has(`${r.kind}:${r.cliSessionId}`) : r.kind === "codex"));
}

const tilesOf = (workspaceId: string) => useTiles.getState().byWorkspace[workspaceId]?.tiles ?? [];

function knownOf(workspaceId: string, env: ShellEnvInfo | null | undefined): Known[] {
  const rows = stillOffered(useReopen.getState().byWorkspace[workspaceId] ?? [], env, tilesOf(workspaceId));
  return rows.filter((r): r is Known => !!r.cliSessionId);
}

const patch = (over: Partial<ReopenRun>) => useReopenAll.setState((s) => (s.run ? { run: { ...s.run, ...over } } : s));

export function stopReopening(): void {
  patch({ stopping: true });
}

/** Reopen these projects' sessions; while a run is on, they join its line. */
export async function reopenProjects(workspaceIds: readonly string[], env: ShellEnvInfo | null | undefined): Promise<void> {
  const on = useReopenAll.getState().run;
  const ids = workspaceIds.filter((id) => !on?.queue.includes(id) && knownOf(id, env).length > 0);
  // While it stops nothing joins the line: the stopped ones would go on.
  if (ids.length === 0 || on?.stopping) return;
  const more = ids.reduce((n, id) => n + knownOf(id, env).length, 0);
  if (on) {
    patch({ queue: [...on.queue, ...ids], total: on.total + more });
    return;
  }
  useReopenAll.setState({ run: { queue: ids, now: null, done: 0, total: more, stopping: false } });
  let opened = 0;
  const projects = new Set<string>();
  const failed: { title: string; message: string }[] = [];
  try {
    for (;;) {
      const run = useReopenAll.getState().run;
      const workspaceId = run?.queue[0];
      if (!run || !workspaceId || run.stopping) break;
      const settled = new Map<string, string | null>();
      holdReopen(workspaceId);
      const rows = useReopen.getState().byWorkspace[workspaceId] ?? [];
      for (const r of knownOf(workspaceId, env)) {
        await untilSeen(true);
        if (useReopenAll.getState().run?.stopping) break;
        patch({ now: { workspaceId, title: conversationTitle(r) } });
        const tileId = await reopenOne(workspaceId, r, env, failed);
        // One that may work the next time stays offered.
        if (tileId !== undefined) settled.set(r.id, tileId);
        if (tileId) {
          opened += 1;
          projects.add(workspaceId);
          restoreReopenPosition(workspaceId, rows.map((row) => settled.get(row.id) ?? undefined), tileId);
          await untilUp(workspaceId, tileId);
        }
        patch({ done: (useReopenAll.getState().run?.done ?? 0) + 1 });
      }
      settleReopen(workspaceId, settled);
      patch({ queue: (useReopenAll.getState().run?.queue ?? []).filter((id) => id !== workspaceId) });
    }
  } finally {
    useReopenAll.setState({ run: null });
  }
  const bad = reopenOutcome(opened, failed);
  if (bad) pushToast({ kind: opened === 0 ? "error" : "warn", ...bad });
  else if (opened > 0) pushToast({ kind: "info", title: reopenedAllWords(opened, projects.size) });
}

async function reopenOne(
  workspaceId: string,
  r: Known,
  env: ShellEnvInfo | null | undefined,
  failed: { title: string; message: string }[],
): Promise<string | null | undefined> {
  const out = await resumeConversation(
    {
      workspaceId,
      cwd: r.cwd,
      kind: r.kind,
      cliSessionId: r.cliSessionId,
      title: r.title ?? null,
      titleSource: r.titleSource ?? null,
      account: resumeAccountOf(r),
    },
    env,
    { show: false },
  ).catch(() => ({ kind: "failed" as const, gone: false, message: "Plyloft couldn't open it. Try Resume… for it." }));
  if (out.kind === "failed") {
    failed.push({ title: conversationTitle(r), message: machineWords(out.message) });
    return out.gone ? null : undefined;
  }
  // The tile first: a project with a live tile is never the one that makes
  // room for another (`lib/warmedEviction.ts`).
  askWarm(workspaceId);
  return out.tileId;
}

/** Up: at its prompt, on a question or a menu, or ended (or closed). */
export function isUp(t: Tile | undefined): boolean {
  if (!t || (t.status !== "running" && t.status !== "pending")) return true;
  return t.ptyId != null && (t.promptBoxIdle === true || t.question != null || t.menuInView === true);
}

/** A hidden window draws no terminal and starts none: the line waits, or they
 *  would all start together when it comes back. Stop ends the wait. */
function untilSeen(turn = false): Promise<void> {
  return new Promise((resolve) => {
    const look = () => {
      if ((document.hidden || (turn && useTeamTurn.getState().taken)) && !useReopenAll.getState().run?.stopping) return;
      document.removeEventListener("visibilitychange", look);
      unsubscribe();
      unfollow();
      resolve();
    };
    const unsubscribe = useReopenAll.subscribe(look);
    const unfollow = useTeamTurn.subscribe(look);
    document.addEventListener("visibilitychange", look);
    look();
  });
}

function untilUp(workspaceId: string, tileId: string): Promise<void> {
  return new Promise((resolve) => {
    let unsubscribe = () => {};
    const look = () => {
      if (!isUp(tilesOf(workspaceId).find((t) => t.id === tileId))) return;
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    // Time with the window hidden is no time to start in.
    const late = () => {
      if (document.hidden && !useReopenAll.getState().run?.stopping) return void untilSeen().then(() => (timer = setTimeout(late, UP_WAIT_MS)));
      unsubscribe();
      resolve();
    };
    let timer = setTimeout(late, UP_WAIT_MS);
    unsubscribe = useTiles.subscribe(look);
    look();
  });
}

export function resetReopenAllForTests(): void {
  useReopenAll.setState({ run: null });
  useWarmAsk.setState({ ids: [] });
  useTeamTurn.setState({ taken: false });
}
