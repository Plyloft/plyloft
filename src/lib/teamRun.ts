import type { CopyView, TerminalHistorySession } from "../ipc";
import type { Tile } from "../store/tileStore";
import type { ConnectState, Provider, RunSlot, SlotWhy, TeamRun } from "./connectIpc";
import type { TileScreenNow } from "./tileScreen";

/** A run that goes on now. Connect's own pause stops it too. */
export const runOn = (state: ConnectState) => state.enabled && !state.paused && state.run?.state === "on";
export const leadOfRun = (state: ConnectState) => state.run?.slots.find((s) => s.part === "lead")?.chat ?? null;
const slotOf = (state: ConnectState, chat: string) => state.run?.slots.find((s) => s.chat === chat);
export const inRun = (state: ConnectState, chat: string) => !!slotOf(state, chat);
/** It is in the run and didn't get its message yet, or waits for the person. */
export const runWaits = (state: ConnectState, chat: string) => {
  const slot = slotOf(state, chat);
  return !!slot && slot.state !== "on";
};

export const kindOf = (provider: Provider) => (provider === "Claude" ? "claude" : "codex");

/** One name for one place: a window loaded again finds the copy by it. */
export const copyNameOf = (run: Pick<TeamRun, "id" | "slots">, slot: string) => {
  const at = run.slots.findIndex((s) => s.slot === slot);
  return `Team ${run.id.replace(/[^a-z0-9]/gi, "").slice(0, 6)} ${run.slots[at]?.provider ?? "chat"} ${at + 1}`;
};

/** Its chat's plain name, with the number its copy has. */
export const chatNameOf = (run: Pick<TeamRun, "slots">, slot: string) => {
  const at = run.slots.findIndex((s) => s.slot === slot);
  return at < 0 ? undefined : `${kindOf(run.slots[at].provider)} ${at + 1}`;
};

/** Why a chat can't be opened in this copy yet. Null: it can. */
export const copyWaits = (copy: Pick<CopyView, "setup">): "settingUp" | "setupFailed" | null =>
  copy.setup?.state === "running" ? "settingUp"
    : copy.setup?.state === "failed" || copy.setup?.approvalNeeded ? "setupFailed" : null;

/** The last record of a conversation in this project. */
export const recordOf = (rows: readonly TerminalHistorySession[], ws: string, provider: Provider, conversation: string) =>
  rows.filter((r) => r.workspaceId === ws && r.kind === kindOf(provider) && r.cliSessionId === conversation)
    .sort((a, b) => b.startedAt - a.startedAt)[0];

/** What stands on a chat's screen. Read only to say it and to leave it alone. */
export type Seen = { at: "asks"; why: SlotWhy } | { at: "prompt" | "text" | "working" | "starting" | "ended" | "limit" };

const SIGN_IN = /select login method|sign in with chatgpt|paste code here if prompted|please run \/login/i;
const PERMISSION = /do you want to (?:proceed|make this edit|create|allow|run)|would you like to (?:run|make|grant|allow)|allow (?:command|this)|requires approval/i;

export function seenOf(tile: Pick<Tile, "status" | "pendingClose" | "startFailed" | "question" | "menuInView" | "promptBoxIdle" | "ptyId">, screen: TileScreenNow | null): Seen {
  if (tile.pendingClose || tile.startFailed || (tile.status !== "running" && tile.status !== "pending")) return { at: "ended" };
  if (!tile.ptyId) return { at: "starting" };
  if (tile.question === "usageLimit") return { at: "limit" };
  if (tile.question === "trust") return { at: "asks", why: "trust" };
  // The words of a sign-in count only where the CLI's box isn't drawn: in a
  // conversation they mean nothing.
  if (screen && screen.boxDrawn !== true && SIGN_IN.test(screen.blockTail)) return { at: "asks", why: "signIn" };
  if (tile.question || tile.menuInView || screen?.decision) {
    return { at: "asks", why: screen && PERMISSION.test(screen.blockTail) ? "permission" : "question" };
  }
  // Nothing drawn yet. The screen reader calls all that isn't idle work.
  if (screen && screen.boxDrawn !== true && screen.working && !screen.tail.trim()) return { at: "starting" };
  if (screen?.working) return { at: "working" };
  if (screen?.draft) return { at: "text" };
  if (screen?.promptIdle || tile.promptBoxIdle) return { at: "prompt" };
  return { at: "starting" };
}

export const slotIn = (state: ConnectState, run: string, slot: string): RunSlot | null =>
  state.run?.id === run ? state.run.slots.find((s) => s.slot === slot) ?? null : null;

type Named = { ptyId: string | null; wantedPty?: string | null; label: string; labelSource?: "auto" | "user" };
/** What the person called the chats of these terminals. A title made from what
 *  was said in one is not a name. */
export const namesGiven = (tiles: readonly Named[]): [pty: string, name: string][] =>
  tiles.flatMap((t) => {
    const pty = t.ptyId ?? t.wantedPty;
    return pty && t.labelSource === "user" && t.label.trim() ? [[pty, t.label.trim()] as [string, string]] : [];
  });
/** With those names on the team's places, for whoever says them. */
export function withNames(state: ConnectState, names: readonly (readonly [string, string])[]): ConnectState {
  if (!state.run || !names.length) return state;
  const of = new Map(names);
  const ptyOf = (s: RunSlot) => s.pty ?? state.nodes.find((p) => p.id === s.chat)?.pty ?? "";
  return { ...state, run: { ...state.run, slots: state.run.slots.map((s) => { const called = of.get(ptyOf(s)); return called ? { ...s, called } : s; }) } };
}

/** With the places whose terminal has no tile marked, for every list. */
export function withHidden(state: ConnectState, hidden: readonly string[]): ConnectState {
  if (!state.run || !hidden.length) return state;
  return { ...state, run: { ...state.run, slots: state.run.slots.map((s) => (s.pty && hidden.includes(s.pty) ? { ...s, hidden: true } : s)) } };
}
