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
 * The Wall's paused chats go through the same line (`resumeInLine`, asked by
 * `wallResume.ts`): there is one, whoever asks.
 *
 * A Codex session Plyloft can't tell the conversation of stays offered: it
 * is chosen in that project's Terminals (`ReopenSessionsOffer`).
 */
import { create } from "zustand";
import type { ShellEnvInfo, TerminalSession } from "../ipc";
import { resumeAccountOf } from "../lib/claudeAccountNames";
import { everyBeat } from "../lib/connectTick";
import { machineWords } from "../lib/platform";
import { conversationTitle, reopenedAllWords, reopenOutcome, resumableKinds } from "../lib/terminalConversations";
import { holdReopen, settleReopen, restoreReopenPosition, useReopen } from "./reopenStore";
import { resumeConversation } from "./resumeConversation";
import { useTiles, type Tile } from "./tileStore";
import { pushToast } from "./toastStore";

/** A session that isn't up by then no longer holds the line. */
export const UP_WAIT_MS = 20_000;

type Known = TerminalSession & { cliSessionId: string };
/** Chats of one project the Wall asked for. `open` gives the tile, null when
 *  it can't ever come back, undefined when it may the next time; it says why
 *  itself, where the person pressed. */
export type AskedChats = {
  workspaceId: string;
  rows: readonly { id: string; title: string }[];
  open: (rowId: string) => Promise<string | null | undefined>;
};
export type ReopenRun = {
  /** The projects in line, the one being reopened first. */
  queue: string[];
  /** The Wall's chats at the same place of `queue`; null: what its offer has. */
  asked: (AskedChats | null)[];
  /** What is opening now. */
  now: { workspaceId: string; title: string; rowId: string } | null;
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

export function askWarm(workspaceId: string): void {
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
    patch({ queue: [...on.queue, ...ids], asked: [...on.asked, ...ids.map(() => null)], total: on.total + more });
    return;
  }
  await goThrough({ queue: ids, asked: ids.map(() => null), now: null, done: 0, total: more, stopping: false }, env);
}

/** These chats join the line, or begin one. False: it is stopping. */
export function resumeInLine(asked: AskedChats, env: ShellEnvInfo | null | undefined): boolean {
  const on = useReopenAll.getState().run;
  if (on?.stopping) return false;
  const inLine = rowsInLine(on);
  const rows = asked.rows.filter((r) => !inLine.has(r.id));
  if (rows.length === 0) return true;
  const its = { ...asked, rows };
  if (on) patch({ queue: [...on.queue, asked.workspaceId], asked: [...on.asked, its], total: on.total + rows.length });
  else void goThrough({ queue: [asked.workspaceId], asked: [its], now: null, done: 0, total: rows.length, stopping: false }, env);
  return true;
}

/** The Wall's chats still to open, and the one that is opening. */
export const rowsInLine = (run: ReopenRun | null): ReadonlySet<string> => new Set(run?.asked.flatMap((a) => a?.rows.map((r) => r.id) ?? []));

async function goThrough(first: ReopenRun, env: ShellEnvInfo | null | undefined): Promise<void> {
  useReopenAll.setState({ run: first });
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
      const asked = run.asked[0];
      for (const { id, title } of asked?.rows ?? []) {
        await untilMyTurn();
        if (useReopenAll.getState().run?.stopping) break;
        patch({ now: { workspaceId, title, rowId: id } });
        const tileId = await asked!.open(id).catch(() => undefined);
        if (tileId !== undefined) settled.set(id, tileId);
        if (tileId) await untilUp(workspaceId, tileId);
        leaves(id);
      }
      const rows = useReopen.getState().byWorkspace[workspaceId] ?? [];
      for (const r of asked ? [] : knownOf(workspaceId, env)) {
        await untilMyTurn();
        if (useReopenAll.getState().run?.stopping) break;
        patch({ now: { workspaceId, title: conversationTitle(r), rowId: r.id } });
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
      const now = useReopenAll.getState().run;
      patch({ queue: now?.queue.slice(1), asked: now?.asked.slice(1) });
    }
  } finally {
    useReopenAll.setState({ run: null });
  }
  const bad = reopenOutcome(opened, failed);
  if (bad) pushToast({ kind: opened === 0 ? "error" : "warn", ...bad });
  else if (opened > 0) pushToast({ kind: "info", title: reopenedAllWords(opened, projects.size) });
}

/** One of the Wall's is done: it can be asked for again. */
function leaves(rowId: string): void {
  const run = useReopenAll.getState().run;
  if (!run) return;
  const [first, ...rest] = run.asked;
  patch({ done: run.done + 1, asked: [first && { ...first, rows: first.rows.filter((r) => r.id !== rowId) }, ...rest] });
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

/** Until no chat of a team is opening. Also in a window nobody sees: the page
 *  goes on there (`connectTick.ts`), and one starts at a time all the same.
 *  Stop ends the wait. */
function untilMyTurn(): Promise<void> {
  return new Promise((resolve) => {
    const look = () => {
      if (useTeamTurn.getState().taken && !useReopenAll.getState().run?.stopping) return;
      unsubscribe();
      unfollow();
      resolve();
    };
    const unsubscribe = useReopenAll.subscribe(look);
    const unfollow = useTeamTurn.subscribe(look);
    look();
  });
}

function untilUp(workspaceId: string, tileId: string): Promise<void> {
  return new Promise((resolve) => {
    const from = Date.now();
    const over = () => {
      stop();
      unsubscribe();
      resolve();
    };
    const look = () => {
      if (isUp(tilesOf(workspaceId).find((t) => t.id === tileId))) over();
    };
    // By the clock: a timer of its own can come late in a hidden window.
    const stop = everyBeat(1000, () => {
      if (Date.now() - from >= UP_WAIT_MS) over();
    });
    const unsubscribe = useTiles.subscribe(look);
    look();
  });
}

export function resetReopenAllForTests(): void {
  useReopenAll.setState({ run: null });
  useWarmAsk.setState({ ids: [] });
  useTeamTurn.setState({ taken: false });
}
