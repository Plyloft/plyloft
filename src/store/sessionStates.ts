/**
 * 1.186.0: every session's state now, on screen or not (`lib/sessionState.ts`
 * says what each means). `sessionStatesNow` is the one read for a surface
 * that lists sessions; `seenBuilders` is the same truth in the shape of the
 * Builder runtimes, for the code that already reads those.
 *
 * A Builder's runtime follows its card's terminal, so with the card closed it
 * is frozen at that terminal's last scan. Here the backend's reading of the
 * screen (every 2 s, `pollSessionBlocks`) takes its place.
 */
import { create } from "zustand";
import type { KanbanCard } from "../ipc";
import { cardIdOfSessionKey } from "../lib/buildBoth";
import { liveBuilderSessionState } from "../lib/cardLifecycle";
import { liveSessionPty, tileTurnEpisode, type WaitingTileInput } from "../lib/needsYou";
import {
  hiddenBuilderState,
  turnSeenOver,
  runtimeAs,
  shownBuilderState,
  type ProvenTurn,
  type SessionFactsNow,
  type SessionState,
} from "../lib/sessionState";
import {
  builderScreenOf,
  builderScreens,
  builderScreensReadAt,
  builderScreensReadFailing,
  isBuilderObserved,
  useBuilder,
  useBuilderScreensRead,
  type BuilderRuntime,
} from "./builderStore";
import { useKanban } from "./kanbanStore";
import { onlyOpening, sessionQuitState } from "./quitGuardStore";
import { useTiles } from "./tileStore";
import { useTileSeen } from "./tileSeenStore";
import { askedInInboxAt } from "./askedInInbox";
import { turnOverAt } from "../lib/turnOver";

type Hidden = {
  ptyId: string;
  state: SessionState;
  runtime: BuilderRuntime | null;
  /** The last turn proven over, and the content it was read on: kept while
   *  nothing can be read, so a session read again is not news. */
  turn: ProvenTurn | null;
  mark: number | null;
};

/** The Builders no terminal of this window shows, by session key. */
export const useHiddenBuilders = create<{ byKey: Readonly<Record<string, Hidden>> }>(() => ({ byKey: {} }));

function cardOfSession(key: string, workspaceId?: string): KanbanCard | null {
  const boards = useKanban.getState().byWorkspace;
  const id = cardIdOfSessionKey(key);
  for (const board of workspaceId ? [boards[workspaceId]] : Object.values(boards)) {
    const card = board?.cards.find((c) => c.id === id);
    if (card) return card;
  }
  return null;
}

function factsOf(key: string, card: KanbanCard | null, ptyId: string): SessionFactsNow {
  const s = useBuilder.getState();
  const trust = s.trustAsking[key];
  const sentAt = s.sentAt[key] ?? null;
  return {
    sentAt,
    submittedAt: s.submittedAt[key] ?? null,
    asked: askedInInboxAt(ptyId),
    block: trust && !trust.intake ? "trust" : (s.sessionBlocks[key]?.kind ?? null),
    saved:
      card?.builder != null &&
      key === card.id &&
      liveBuilderSessionState(card, "asking-you", sentAt, s.doneAt[key] ?? null, true).id === "saved",
  };
}

/** The runtime of a session whose card was never opened in this window. */
function runtimeOf(key: string, vendor: string): BuilderRuntime | null {
  const card = cardOfSession(key);
  const ptyId = card && liveSessionPty(card, key);
  if (!card || !ptyId) return null;
  return {
    workspaceId: card.workspaceId,
    ptyId,
    vendor: vendor === "codex" ? "codex" : "claude",
    startedAt: card.builder?.startedAt ?? 0,
    pending: [],
  };
}

const same = (a: SessionState, b: SessionState) => a.kind === b.kind && a.since === b.since && a.question === b.question;

/** How long a reading of the screens stands. Past it nothing is known of a
 *  hidden session, whether the next reading failed, hangs or never left (the
 *  computer slept): judged by whoever asks, without waiting for an answer. */
export const STALE_MS = 10_000;
const stale = (now: number) => now - builderScreensReadAt() >= STALE_MS;

/** Judge the hidden Builders again, on the screens read last. */
export function updateHiddenBuilders(now = Date.now()): void {
  const { byCard } = useBuilder.getState();
  const before = useHiddenBuilders.getState().byKey;
  const failing = builderScreensReadFailing();
  const old = stale(now);
  // One read that fails says nothing new: nobody is told twice of a turn.
  if (failing && !old) return;
  const next: Record<string, Hidden> = {};
  for (const key of new Set([...Object.keys(byCard), ...builderScreens().keys()])) {
    if (isBuilderObserved(key)) continue;
    const screen = old ? null : builderScreenOf(key);
    const rt = byCard[key] ?? runtimeOf(key, screen?.vendor ?? "");
    if (!rt) continue;
    const was = before[key]?.ptyId === rt.ptyId ? before[key] : undefined;
    const mark = screen ? (screen.contentChangedAfter ?? null) : (was?.mark ?? null);
    const proven = was ? was.turn : turnSeenOver(rt);
    const state = hiddenBuilderState(screen, rt, factsOf(key, cardOfSession(key, rt.workspaceId), rt.ptyId), now, proven, was?.state.kind === "unknown" && was.mark === mark);
    if (!state) continue;
    // Nothing read: the turn it last proved is still the last one.
    const turn = !screen ? proven : state.kind === "yourTurn" || (state.kind === "idle" && proven && state.since === proven.since) ? { since: state.since ?? now, mark } : null;
    const runtime = runtimeAs(rt, state, now);
    // The same object while nothing changed: a list of sessions doesn't redraw.
    next[key] = was && state.kind !== "working" && was.mark === mark && same(was.state, state) ? was : { ptyId: rt.ptyId, state, runtime, turn, mark };
  }
  const keys = Object.keys(next);
  if (keys.length === Object.keys(before).length && keys.every((k) => before[k] === next[k])) return;
  useHiddenBuilders.setState({ byKey: next });
}

/** The Builder runtimes with each hidden one as its screen says it is; one
 *  Plyloft can't tell anything of is left out. `byCard` itself when every
 *  session is on screen. */
export function seenBuilders(
  byCard: Record<string, BuilderRuntime>,
  hidden: Readonly<Record<string, Hidden>>,
  now = Date.now(),
): Record<string, BuilderRuntime> {
  const keys = Object.keys(hidden);
  if (keys.length === 0) return byCard;
  const out = { ...byCard };
  const old = stale(now);
  for (const key of keys) {
    const { runtime, ptyId } = hidden[key];
    // 1.187.0: a question that waits in the Inbox is known without a screen.
    const askedAt = askedInInboxAt(ptyId);
    if (runtime && (!old || askedAt != null)) {
      out[key] = { ...runtime, pending: byCard[key]?.pending ?? runtime.pending, ...(askedAt != null ? { askedInInboxAt: askedAt } : {}) };
    }
    else delete out[key];
  }
  return out;
}

export function seenBuildersNow(now = Date.now()): Record<string, BuilderRuntime> {
  return seenBuilders(useBuilder.getState().byCard, useHiddenBuilders.getState().byKey, now);
}

/** For the notifications alone: `seenBuildersNow`, with a session nothing can
 *  be read of still at the turn it last proved over. It stays the same news,
 *  not a new one when the readings come back. */
export function buildersForNews(now = Date.now()): Record<string, BuilderRuntime> {
  const { byCard } = useBuilder.getState();
  const out = { ...seenBuildersNow(now) };
  for (const [key, { turn, ptyId }] of Object.entries(useHiddenBuilders.getState().byKey)) {
    const rt = byCard[key] ?? runtimeOf(key, "");
    if (out[key] || !turn || rt?.ptyId !== ptyId) continue;
    const as = runtimeAs(rt, { kind: "yourTurn", since: turn.since }, now);
    if (as) out[key] = as;
  }
  return out;
}

/** The hidden sessions that aren't at work, as one stable string: a card says
 *  "working" of none of them. */
export function hiddenNotWorkingKey(s: { byKey: Readonly<Record<string, Hidden>> }): string {
  return Object.keys(s.byKey).filter((key) => s.byKey[key].state.kind !== "working").sort().join("\n");
}

/** Chats opened together, on a busy computer, take longer than one alone. */
const OPENING_MS = 60_000;

/** A new chat on a model the person chose is one with nothing sent, too. Not
 *  for a quit: what waits for it to open would be lost (`wallBox.ts`). */
const withoutModel = (args?: string[]) => (args?.length === 2 && (args[0] === "--model" || args[0] === "-m") ? [] : args);

/** A tile's state; null for a shell and for one that isn't running. */
export function tileState(t: WaitingTileInput & { sessionTurnStartedAt?: number; args?: string[]; openedAt?: number }, seen: string | undefined, now: number): SessionState | null {
  if (t.status !== "running" || (t.kind !== "claude" && t.kind !== "codex" && t.kind !== "codex-chat")) return null;
  const last = t.sessionIdleSince ?? t.lastOutputAt ?? t.startedAt;
  const busy = sessionQuitState(t, now);
  if (busy === "waiting") {
    const q = t.question;
    return { kind: "asks", since: t.askedInInboxAt ?? last, question: q === "trust" || q === "bypass" || q === "account" || q === "usageLimit" ? q : "choice" };
  }
  // Drawing its old conversation is no work, and nothing was asked of it yet.
  if ((busy === "working" || (t.kind !== "codex-chat" && !t.readiness)) && onlyOpening({ ...t, args: withoutModel(t.args) }, now, OPENING_MS)) return { kind: "unknown", since: null, opening: true };
  const turn = tileTurnEpisode(t, now);
  if (busy === "working" && turn === null) return { kind: "working", since: t.sessionTurnStartedAt ?? t.submittedAt ?? t.startedAt };
  if (turn != null) return { kind: turn === seen ? "idle" : "yourTurn", since: turnOverAt(t) ?? last };
  if (t.kind !== "codex-chat" && !t.readiness) return { kind: "unknown", since: last };
  return { kind: "idle", since: last };
}

/** Every live session's state: `builder:<session key>` and `tile:<id>`, the
 *  ids the Inbox uses. */
export function sessionStatesNow(now = Date.now()): Record<string, SessionState> {
  const out: Record<string, SessionState> = {};
  const old = stale(now);
  for (const [key, { state, ptyId }] of Object.entries(useHiddenBuilders.getState().byKey)) {
    out[`builder:${key}`] = old && state.kind !== "unknown" && askedInInboxAt(ptyId) == null ? { kind: "unknown", since: null } : state;
  }
  for (const [key, rt] of Object.entries(useBuilder.getState().byCard)) {
    if (isBuilderObserved(key)) out[`builder:${key}`] = shownBuilderState(rt, factsOf(key, cardOfSession(key, rt.workspaceId), rt.ptyId), now);
  }
  const seen = useTileSeen.getState().seen;
  for (const board of Object.values(useTiles.getState().byWorkspace)) {
    for (const t of board?.tiles ?? []) {
      const state = tileState(t, seen[t.id], now);
      if (state) out[`tile:${t.id}`] = state;
    }
  }
  return out;
}

let started = false;
/** Started once, at launch (`App.tsx`). */
export function startSessionStates(): void {
  if (started) return;
  started = true;
  useBuilderScreensRead.subscribe(() => updateHiddenBuilders());
  // What was read last stops being true by itself.
  setInterval(() => {
    const now = Date.now();
    if (stale(now) && Object.values(useHiddenBuilders.getState().byKey).some((h) => h.state.kind !== "unknown")) updateHiddenBuilders(now);
  }, 2_000);
}
