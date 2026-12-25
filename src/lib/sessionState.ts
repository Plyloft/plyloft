/**
 * 1.186.0: the one state of a session, the same whether its terminal is on
 * screen or not. Contract: `docs/ARCHITECTURE.md`, "The state of a session".
 *
 * - `working`: a turn runs, or its screen still moves after one.
 * - `asks`: it stopped on a question only the person answers; `question`
 *   says which kind.
 * - `yourTurn`: its turn ended, proven by its own screen.
 * - `idle`: at its prompt with nothing to look at: nothing was sent since it
 *   was opened or resumed, or Finish and check saved its work.
 * - `unknown`: Plyloft can't tell. Never shown as work or as your turn.
 *
 * Pure: no store and no clock of its own. The state carries no screen text.
 */
import { deriveTileAttention } from "./attention.ts";
import { offScreenState, type OffScreenSession } from "./builderScreenState.ts";
import { resumedWithoutTurn, typingAtPrompt, type LiveSession } from "./sessionActor.ts";

export type SessionStateKind = "working" | "asks" | "yourTurn" | "idle" | "unknown";

/** `trust`: the folder. `bypass`: Claude's warning about working without
 *  asking. `usageLimit`: nothing to answer until it resets. `choice`: an
 *  approval, or any other choice on its screen. */
export type SessionQuestion = "trust" | "bypass" | "usageLimit" | "choice";

export type SessionState = {
  kind: SessionStateKind;
  /** Since when (ms); null when not known. */
  since: number | null;
  question?: SessionQuestion;
};

export type SessionFactsNow = {
  sentAt?: number | null;
  submittedAt?: number | null;
  /** The backend reads it stopped at one of these (`builder_session_blocks`). */
  block?: Exclude<SessionQuestion, "choice"> | null;
  /** Finish and check saved its work and nothing was sent since. */
  saved?: boolean;
};

const settled = (state: SessionState, facts: SessionFactsNow): SessionState =>
  state.kind === "yourTurn" && facts.saved ? { ...state, kind: "idle" } : state;

/** A Builder whose terminal is on screen here, from that terminal's scans. */
export function shownBuilderState(live: LiveSession, facts: SessionFactsNow, now: number): SessionState {
  const last = live.lastOutputAt ?? live.startedAt;
  if (facts.block) return { kind: "asks", since: last, question: facts.block };
  const attention = deriveTileAttention({ ...live, kind: live.vendor, status: "running" }, now);
  const over: SessionState = { kind: "yourTurn", since: live.turnIdleAt ?? last };
  if (attention === "working") {
    if (typingAtPrompt(live, facts.sentAt, facts.submittedAt)) return settled(over, facts);
    if (resumedWithoutTurn(live, facts.sentAt, facts.submittedAt)) return { kind: "idle", since: live.resumedAt ?? null };
    return { kind: "working", since: Math.max(live.startedAt, facts.submittedAt ?? 0) };
  }
  if (attention === "asking-you") {
    if (live.questionInView !== true && live.turnIdle === true) {
      if (resumedWithoutTurn(live, facts.sentAt, facts.submittedAt)) return { kind: "idle", since: live.resumedAt ?? null };
      return settled(over, facts);
    }
    return { kind: "asks", since: last, question: "choice" };
  }
  return { kind: "unknown", since: last };
}

/** A Builder no terminal shows, from the backend's reading of its screen. */
export function hiddenBuilderState(
  screen: OffScreenSession | null,
  live: LiveSession | null,
  facts: SessionFactsNow,
  now: number,
): SessionState | null {
  if (screen?.exited) return null;
  if (facts.block) return { kind: "asks", since: screen?.lastOutputAt ?? null, question: facts.block };
  if (!screen) return { kind: "unknown", since: null };
  const seen = offScreenState(screen, now);
  if (!seen) return null;
  // A resumed session draws its old conversation: that is no work.
  if (seen.state !== "asks" && live && resumedWithoutTurn(live, facts.sentAt, facts.submittedAt)) {
    return { kind: "idle", since: live.resumedAt ?? null };
  }
  switch (seen.state) {
    case "asks":
      return { kind: "asks", since: seen.since, question: "choice" };
    case "yourTurn":
      // A message sent since that screen last changed has a turn to start.
      if ((facts.submittedAt ?? 0) > (seen.since ?? 0)) return { kind: "working", since: facts.submittedAt ?? null };
      return settled({ kind: "yourTurn", since: seen.since }, facts);
    case "working":
      return { kind: "working", since: Math.max(live?.startedAt ?? 0, facts.submittedAt ?? 0) || null };
    default:
      return { kind: "unknown", since: seen.since };
  }
}

/** The same session as its terminal would describe it, for the code that
 *  reads a Builder's runtime (the Inbox, the sidebar, the notifications).
 *  Null when nothing can be said: it is then nobody's work nor turn. */
export function runtimeAs<R extends LiveSession>(rt: R, state: SessionState, now: number): R | null {
  const base = { ...rt, promptBoxIdle: false, turnIdle: false, turnIdleSettled: false, questionInView: false };
  delete base.turnIdleAt;
  delete base.lastSettledScanAt;
  switch (state.kind) {
    case "working":
      return { ...base, lastOutputAt: now };
    case "asks":
      return { ...base, lastOutputAt: state.since ?? now, questionInView: true };
    case "yourTurn":
    case "idle": {
      const at = state.since ?? rt.startedAt;
      return { ...base, lastOutputAt: at, promptBoxIdle: true, turnIdle: true, turnIdleSettled: true, turnIdleAt: at, lastSettledScanAt: at };
    }
    default:
      return null;
  }
}
