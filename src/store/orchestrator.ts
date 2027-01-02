/**
 * Each project's orchestrator, as `orchestrator.rs` has it: whether it was
 * turned on, and its terminal while it is open. Nothing of it starts by
 * itself: every press here is the person's.
 */
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import type { ShellEnvInfo } from "../ipc";
import { newPtyId } from "../lib/earlyPtyEvents";
import { ORCHESTRATOR, ORCHESTRATOR_MARK, orchestratorLeaveOut, orchestratorLetRead, orchestratorLoad, orchestratorNoThanks, orchestratorLimit, orchestratorProposalDone, orchestratorUsage, orchestratorTurnOff, orchestratorTurnOn, type OrchestratorConsent, type OrchestratorUsage, type OrchestratorView, type ReadChat, type Reads } from "../lib/orchestrator";
import { readPaused } from "./pausedStore";
import { resumeConversation } from "./resumeConversation";
import { showTile } from "./tileActions";
import { useTiles } from "./tileStore";
import { pushToast } from "./toastStore";
import { useWorkspaces } from "./workspaceStore";

export const useOrchestrator = create<{
  byWorkspace: Readonly<Record<string, OrchestratorView | undefined>>;
  /** The project whose "Turn on" sheet is open. */
  asking: string | null;
  /** Opened from its ⋯, wherever that is. */
  sheet: { workspaceId: string; of: "chats" | "used" } | null;
  /** By message: what the person changed in it, and that it is already in the
   *  other chat's box. Its chat can be drawn again meanwhile. */
  drafts: Readonly<Record<string, { text?: string; left?: boolean } | undefined>>;
}>(() => ({ byWorkspace: {}, asking: null, sheet: null, drafts: {} }));
export const draftProposal = (id: string, draft: { text?: string; left?: boolean } | null): void =>
  useOrchestrator.setState((s) => ({ drafts: { ...s.drafts, [id]: draft ? { ...s.drafts[id], ...draft } : undefined } }));
export const showSheet = (sheet: { workspaceId: string; of: "chats" | "used" } | null): void => useOrchestrator.setState({ sheet });
export const useOrchestratorOf = (ws: string): OrchestratorView | undefined => useOrchestrator((s) => s.byWorkspace[ws]);

/** The last reading asked of each project: an older answer is late. */
const asked = new Map<string, number>();
function set(ws: string, view: OrchestratorView): void {
  useOrchestrator.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [ws]: view } }));
  // Plyloft says it is on while the terminal opens: its tile hasn't the
  // terminal's id yet, and is known by the conversation it goes on with.
  const tile = view.pty && (useTiles.getState().getTileByPtyId(view.pty) ??
    useTiles.getState().byWorkspace[ws]?.tiles.find((t) => t.kind === "claude" && !t.ptyId && !t.pendingClose && (t.status === "running" || t.status === "pending") && !!view.consent && !!t.cliSessionId && t.cliSessionId === view.conversation));
  // However it was opened, its tile knows: a restart opens the same thing.
  if (tile && !tile.orchestrator) useTiles.getState().markOrchestrator(tile.id);
}

export async function loadOrchestrator(ws: string): Promise<void> {
  const at = (asked.get(ws) ?? 0) + 1;
  asked.set(ws, at);
  const view = await orchestratorLoad(ws).catch(() => null);
  if (view && asked.get(ws) === at) set(ws, view);
}

/** The window is asked which chats there are, once for each question. */
export const useAskedChats = create<{ asked: readonly { request: string; workspaceId: string }[] }>(() => ({ asked: [] }));
export const answeredChats = (request: string): void => useAskedChats.setState((s) => ({ asked: s.asked.filter((a) => a.request !== request) }));

/** Its terminal is there, or went; and what its chat asks. For the whole run. */
export function followOrchestrators(): () => void {
  const on = [
    listen<string>("orchestrator://changed", ({ payload }) => void loadOrchestrator(payload)),
    listen<{ request: string; workspaceId: string }>("orchestrator://chats", ({ payload }) => useAskedChats.setState((s) => ({ asked: [...s.asked, payload] }))),
  ].map((l) => Promise.resolve(l).catch(() => undefined));
  return () => on.forEach((l) => void l.then((stop) => stop?.()));
}

const failed = (title: string, e: unknown) => pushToast({ kind: "error", title, body: String(e instanceof Error ? e.message : e) });

export const askOrchestrator = (ws: string | null): void => useOrchestrator.setState({ asking: ws });

export async function noThanks(ws: string): Promise<void> {
  try {
    set(ws, await orchestratorNoThanks(ws));
  } catch (e) {
    failed("That wasn’t saved", e);
  }
}

/** The person's yes to one more AI or account. */
export async function letItRead(ws: string, reads: Reads): Promise<void> {
  try {
    set(ws, await orchestratorLetRead(ws, reads));
  } catch (e) {
    failed("That wasn’t saved", e);
  }
}

export const useOrchestratorUsage = create<{ byWorkspace: Readonly<Record<string, OrchestratorUsage | undefined>> }>(() => ({ byWorkspace: {} }));
const used = (ws: string, u: OrchestratorUsage) => useOrchestratorUsage.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [ws]: u } }));
export const loadUsage = (ws: string): Promise<void> => orchestratorUsage(ws).then((u) => used(ws, u), () => undefined);
/** Null: "Go on today", until midnight. */
export async function setLimit(ws: string, limit: number | null): Promise<void> {
  try {
    used(ws, await orchestratorLimit(ws, limit));
  } catch (e) {
    failed("That wasn’t saved", e);
  }
}

/** Sent or dismissed. */
export async function proposalDone(ws: string, id: string): Promise<void> {
  try {
    set(ws, await orchestratorProposalDone(ws, id));
    draftProposal(id, null);
  } catch (e) {
    failed("That wasn’t saved", e);
  }
}

export async function leaveOut(ws: string, chat: Pick<ReadChat, "pty" | "conversation">, out: boolean): Promise<void> {
  if (!chat.pty) return;
  try {
    set(ws, await orchestratorLeaveOut(ws, chat.pty, chat.conversation, out));
  } catch (e) {
    failed("That wasn’t saved", e);
  }
}

/** A sentence: why it wasn't turned on. */
export async function turnOnOrchestrator(ws: string, consent: OrchestratorConsent): Promise<string | null> {
  const cwd = useWorkspaces.getState().workspaces.find((w) => w.id === ws)?.cwd;
  if (!cwd) return "This project isn’t open any more.";
  try {
    set(ws, await orchestratorTurnOn(ws, consent));
  } catch (e) {
    return String(e instanceof Error ? e.message : e);
  }
  const tile = useTiles.getState().addClaudeTile(ws, cwd, {
    pty: newPtyId(), account: consent.account, args: [ORCHESTRATOR_MARK], label: ORCHESTRATOR, labelSource: "user",
  });
  useTiles.getState().markOrchestrator(tile.id);
  askOrchestrator(null);
  showTile(ws, tile.id);
  return null;
}

/** The same conversation, under the same consent. */
export async function resumeOrchestrator(ws: string, env: ShellEnvInfo | null): Promise<void> {
  const view = useOrchestrator.getState().byWorkspace[ws];
  const cwd = useWorkspaces.getState().workspaces.find((w) => w.id === ws)?.cwd;
  if (!view?.consent || view.pty || !view.conversation || !cwd || !env) return;
  const out = await resumeConversation(
    { workspaceId: ws, cwd, kind: "claude", cliSessionId: view.conversation, title: ORCHESTRATOR, titleSource: "user", account: view.consent.account }, env, {},
  ).catch((e) => ({ kind: "failed" as const, message: String(e) }));
  if (out.kind === "failed") failed("The orchestrator couldn’t be resumed", out.message);
}

/** Its chat closes, and reading stops: nothing opens it but another consent. */
export async function turnOffOrchestrator(ws: string): Promise<void> {
  try {
    set(ws, await orchestratorTurnOff(ws));
  } catch (e) {
    failed("The orchestrator wasn’t turned off", e);
    return;
  }
  // Also the one whose terminal was still opening.
  for (const tile of useTiles.getState().byWorkspace[ws]?.tiles.filter((t) => t.orchestrator) ?? []) await useTiles.getState().closeTile(tile.id);
  // Off while it was paused, it is no chat to resume.
  await readPaused([ws]);
}
