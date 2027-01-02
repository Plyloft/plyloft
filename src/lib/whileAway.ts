/**
 * 1.186.0: "While you were away", the Inbox's short account of what happened
 * while nobody used Plyloft. Only what Plyloft already records, each with
 * the time it happened: nothing is derived from a missing record, and no
 * text of a message, an answer or a question is in it.
 *
 * Away (docs/ARCHITECTURE.md): no key, click, scroll or pointer movement in
 * Plyloft's window for `AWAY_MS` (a hidden window and a closed Plyloft get
 * none), or the computer slept in between.
 */
import type { ActivityRow, KanbanCard } from "../ipc";
import type { SessionState } from "./sessionState.ts";

export const AWAY_MS = 10 * 60_000;
/** Plyloft looks at the clock every `TICK_MS`; a jump this long is sleep. */
export const TICK_MS = 30_000;
export const SLEPT_MS = 2 * 60_000;
/** History's window: nothing older can be told of. */
export const HISTORY_MS = 28 * 24 * 60 * 60_000;
/** The last time is saved at most this often. */
export const SAVE_EVERY_MS = 15_000;

export type Presence = { lastUse: number | null; tick: number | null };
export type Absence = { since: number; back: number };

/** The person did something now: were they away until then? */
export function absenceAt(p: Presence, now: number): Absence | null {
  if (p.lastUse == null || p.lastUse >= now) return null;
  const slept = p.tick != null && now - p.tick >= SLEPT_MS;
  if (now - p.lastUse < AWAY_MS && !slept) return null;
  return { since: Math.max(p.lastUse, now - HISTORY_MS), back: now };
}

/** The saved time, or null for anything that isn't a time in the past. */
export function savedPresence(raw: string | null, now: number): number | null {
  if (!raw || !/^\d{1,15}$/.test(raw)) return null;
  const at = Number(raw);
  return at > 0 && at < now ? at : null;
}

export type AwayKind =
  | "asked"
  | "limit"
  | "unsent"
  | "unsentMaybe"
  | "checksFailed"
  | "reviewFailed"
  | "runFailed"
  | "changes"
  | "reviewIncomplete"
  | "finished"
  | "checksPassed"
  | "approved"
  | "merged"
  | "runDone";

/** What each says on its row, the ones to look at first. */
export const AWAY_WORDS: Record<AwayKind, string> = {
  asked: "Stopped on a question",
  limit: "Stopped at the usage limit",
  unsent: "A message wasn't sent",
  unsentMaybe: "A message may not have arrived",
  checksFailed: "Checks failed",
  reviewFailed: "The review didn't finish",
  runFailed: "The run failed",
  changes: "The Reviewer asked for changes",
  reviewIncomplete: "The Reviewer couldn't see the whole change",
  finished: "Finished its turn",
  checksPassed: "Checks passed",
  approved: "The Reviewer approved",
  merged: "Pull request merged",
  runDone: "The run finished",
};
const ORDER = Object.keys(AWAY_WORDS) as AwayKind[];
/** These ask to be looked at first. */
export const AWAY_FIRST: ReadonlySet<AwayKind> = new Set<AwayKind>(["asked", "limit", "unsent", "unsentMaybe", "checksFailed", "reviewFailed", "runFailed", "changes", "reviewIncomplete"]);

export type AwayTarget = { kind: "card"; cardId: string } | { kind: "tile"; tileId: string } | { kind: "run"; runId: string };
export type AwayEvent = { workspaceId: string; target: AwayTarget; title: string; what: AwayKind; at: number };
/** One place, with everything that happened there. */
export type AwayRow = { id: string; workspaceId: string; target: AwayTarget; title: string; words: string; at: number; first: boolean };

const within = (at: number | null | undefined, a: Absence): at is number => at != null && at > a.since && at <= a.back;

/** History's rows: a card's checks (its latest) and the agent runs. */
export function eventsOfHistory(rows: readonly ActivityRow[], a: Absence): AwayEvent[] {
  return rows.flatMap((r): AwayEvent[] => {
    if (!within(r.at, a) || r.cardDeleted) return [];
    const base = { workspaceId: r.workspaceId, title: r.title, at: r.at };
    if (r.kind === "verify" && r.cardId && (r.state === "passed" || r.state === "failed")) {
      return [{ ...base, target: { kind: "card", cardId: r.cardId }, what: r.state === "passed" ? "checksPassed" : "checksFailed" }];
    }
    if (r.kind === "run" && r.runId && (r.state === "done" || r.state === "failed")) {
      return [{ ...base, target: { kind: "run", runId: r.runId }, what: r.state === "done" ? "runDone" : "runFailed" }];
    }
    return [];
  });
}

/** What is read of a card, on a board open here or not (`while_away.rs`). */
export type AwayCard = {
  workspaceId: string;
  id: string;
  title: string;
  review?: { status: string; verdict?: string | null; at: number } | null;
  mergedAt?: number | null;
};
export const awayCard = (c: KanbanCard): AwayCard => ({
  workspaceId: c.workspaceId,
  id: c.id,
  title: c.title,
  review: c.builder?.review,
  mergedAt: c.pr?.mergedAt,
});

/** A card's review and its pull request, as the card records them. */
export function eventsOfCards(cards: readonly AwayCard[], a: Absence): AwayEvent[] {
  const out: AwayEvent[] = [];
  for (const c of cards) {
    const base = { workspaceId: c.workspaceId, title: c.title, target: { kind: "card" as const, cardId: c.id } };
    const { review, mergedAt } = c;
    if (review && within(review.at, a)) {
      const what: AwayKind | null =
        review.status === "failed"
          ? "reviewFailed"
          : review.status !== "done"
            ? null
            : review.verdict === "approve"
              ? "approved"
              : review.verdict === "changes_requested"
                ? "changes"
                : review.verdict === "incomplete"
                  ? "reviewIncomplete"
                  : null;
      if (what) out.push({ ...base, what, at: review.at });
    }
    if (within(mergedAt, a)) out.push({ ...base, what: "merged", at: mergedAt });
  }
  return out;
}

export type AwaySession = { workspaceId: string; target: AwayTarget; title: string; state: SessionState };

/** The sessions as they stood when the person came back. */
export function eventsOfSessions(sessions: readonly AwaySession[], a: Absence): AwayEvent[] {
  return sessions.flatMap(({ state, ...s }) => {
    if (!within(state.since, a)) return [];
    const what: AwayKind | null =
      state.kind === "asks" ? (state.question === "usageLimit" ? "limit" : "asked") : state.kind === "yourTurn" ? "finished" : null;
    return what ? [{ ...s, what, at: state.since }] : [];
  });
}

const placeOf = (e: AwayEvent): string =>
  `${e.workspaceId}:${e.target.kind}:${e.target.kind === "card" ? e.target.cardId : e.target.kind === "tile" ? e.target.tileId : e.target.runId}`;

/** A row a place: what to look at first, then the latest. */
export function awayRows(events: readonly AwayEvent[]): AwayRow[] {
  const by = new Map<string, AwayEvent[]>();
  for (const e of events) by.set(placeOf(e), [...(by.get(placeOf(e)) ?? []), e]);
  return [...by]
    .map(([id, es]) => {
      const kinds = ORDER.filter((k) => es.some((e) => e.what === k));
      return {
        id,
        workspaceId: es[0].workspaceId,
        target: es[0].target,
        title: es[0].title,
        words: kinds.map((k) => AWAY_WORDS[k]).join(" · "),
        at: Math.max(...es.map((e) => e.at)),
        first: kinds.some((k) => AWAY_FIRST.has(k)),
      };
    })
    .sort((x, y) => Number(y.first) - Number(x.first) || y.at - x.at);
}

/** History keeps a limited number of rows: true when some of this absence
 *  may be past them, so the page says there is more. */
export function historyCut(rows: readonly ActivityRow[], tabTotals: Readonly<Record<string, number>> | undefined, a: Absence): boolean {
  const cut = (tab: string, kinds: readonly ActivityRow["kind"][]) => {
    const mine = rows.filter((r) => kinds.includes(r.kind));
    return mine.length > 0 && (tabTotals?.[tab] ?? 0) > mine.length && mine.every((r) => r.at > a.since);
  };
  return cut("checks", ["verify"]) || cut("runs", ["run", "swarm", "build"]);
}

/** "Since 14:05", with the day when it wasn't today. */
export function sinceWords(since: number, now: number, locale?: string): string {
  const d = new Date(since);
  const time = d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === new Date(now).toDateString()) return `Since ${time}`;
  return `Since ${d.toLocaleDateString(locale, { day: "numeric", month: "short" })}, ${time}`;
}
