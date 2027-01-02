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
import { offScreenState, readBuilderScreen, type OffScreenSession } from "./builderScreenState.ts";
import { resumedWithoutTurn, typingAtPrompt, type LiveSession } from "./sessionActor.ts";

export type SessionStateKind = "working" | "asks" | "yourTurn" | "idle" | "unknown";

/** `trust`: the folder. `bypass`: Claude's warning about working without
 *  asking. `account`: a conversation of another account. `usageLimit`: nothing to answer until it resets. `choice`: an
 *  approval, or any other choice on its screen. */
export type SessionQuestion = "trust" | "bypass" | "account" | "usageLimit" | "choice";

export type SessionState = {
  kind: SessionStateKind;
  /** Since when (ms); null when not known. */
  since: number | null;
  question?: SessionQuestion;
  /** Of `unknown`: its terminal is still opening, and nothing was sent. */
  opening?: true;
};

export type SessionFactsNow = {
  sentAt?: number | null;
  submittedAt?: number | null;
  /** The backend reads it stopped at one of these (`builder_session_blocks`). */
  block?: Exclude<SessionQuestion, "choice"> | null;
  /** Its own question waits in the Inbox since then: Claude handed it over
   *  before drawing it, so no screen shows it. */
  asked?: number | null;
  /** Finish and check saved its work and nothing was sent since. */
  saved?: boolean;
};

const settled = (state: SessionState, facts: SessionFactsNow): SessionState =>
  state.kind === "yourTurn" && facts.saved ? { ...state, kind: "idle" } : state;

/** A Builder whose terminal is on screen here, from that terminal's scans. */
export function shownBuilderState(live: LiveSession, facts: SessionFactsNow, now: number): SessionState {
  const last = live.lastOutputAt ?? live.startedAt;
  if (facts.asked != null) return { kind: "asks", since: facts.asked, question: "choice" };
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

/** The last thing a screen proved: the turn that ended `since`. It stands
 *  while the screen is still at its prompt, its content wasn't seen to change
 *  after and nothing was sent: a first reading, or one after the computer
 *  slept, is no news. */
export type ProvenTurn = {
  since: number;
  /** Judged off screen: `contentChangedAfter` then. Its own terminal's: absent. */
  mark?: number | null;
  /** Its own terminal's last look. */
  seenAt?: number;
};

/** The turn its terminal saw end before it closed. */
export function turnSeenOver(live: LiveSession | null): ProvenTurn | null {
  if (!live || live.turnIdle !== true || live.turnIdleSettled !== true || live.questionInView === true) return null;
  const since = live.turnIdleAt ?? live.lastOutputAt ?? live.startedAt;
  return { since, seenAt: Math.max(since, live.lastSettledScanAt ?? 0) };
}

const atPrompt = (screen: OffScreenSession) => readBuilderScreen(screen.vendor ?? "", screen.rows ?? []) === "idle";

function stillOver(turn: ProvenTurn | null, screen: OffScreenSession, facts: SessionFactsNow): turn is ProvenTurn {
  if (!turn || (facts.submittedAt ?? 0) >= turn.since || !atPrompt(screen)) return false;
  const changed = screen.contentChangedAfter ?? null;
  return turn.mark !== undefined ? turn.mark === changed : changed === null || changed < (turn.seenAt ?? turn.since);
}

/** A Builder no terminal shows, from the backend's reading of its screen.
 *  `turn`: the last one proven over; `notKnown`: the last reading of this same
 *  content told nothing. */
export function hiddenBuilderState(
  screen: OffScreenSession | null,
  live: LiveSession | null,
  facts: SessionFactsNow,
  now: number,
  turn: ProvenTurn | null = turnSeenOver(live),
  notKnown = false,
): SessionState | null {
  if (screen?.exited) return null;
  if (facts.asked != null) return { kind: "asks", since: facts.asked, question: "choice" };
  if (facts.block) return { kind: "asks", since: screen?.lastOutputAt ?? null, question: facts.block };
  if (!screen) return { kind: "unknown", since: null };
  const seen = offScreenState(screen, now);
  if (!seen) return null;
  // A resumed session draws its old conversation: that is no work.
  if (seen.state !== "asks" && live && resumedWithoutTurn(live, facts.sentAt, facts.submittedAt)) {
    return { kind: "idle", since: live.resumedAt ?? null };
  }
  if (stillOver(turn, screen, facts)) return settled({ kind: "yourTurn", since: turn.since }, facts);
  switch (seen.state) {
    case "asks":
      return { kind: "asks", since: seen.since, question: "choice" };
    case "yourTurn":
      // A message sent since that screen last changed has a turn to start.
      if ((facts.submittedAt ?? 0) > (seen.since ?? 0)) return { kind: "working", since: facts.submittedAt ?? null };
      return settled({ kind: "yourTurn", since: seen.since }, facts);
    case "working":
      if (notKnown && atPrompt(screen)) return { kind: "unknown", since: seen.since };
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
