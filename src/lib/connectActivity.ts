import { useEffect, useState } from "react";
import type { Item } from "./connectIpc";
import { formatElapsed } from "./playfulStatus";
import { WOKEN } from "./teamRunWords";

export type ReviewPhase = "pickup" | "review" | "decision" | "receipt" | "check";
export type ExchangePhase = ReviewPhase | "message" | "task" | "woken" | "work";

export type ExchangeWait = {
  requestId: string;
  from: string;
  to: string;
  phase: ExchangePhase;
  created: number;
  /** Between the chats of a team, which passes it on: never late. */
  calm?: boolean;
};

// A receipt confirms pickup. The reviewer may be doing work or may simply
// owe an opinion; receipt alone does not establish that the CLI is busy.
export function reviewPhase(item: Item, recipient: string): ReviewPhase | null {
  if (item.kind !== "ask" || !item.to.includes(recipient)) return null;
  if (item.status === "waiting" && item.reviews.length === item.to.length && item.evidence?.some((e) => e.state !== "verified")) return "check";
  if (item.status === "manual") return "decision";
  if (item.status === "approved" && item.held) return "receipt";
  if (item.status !== "waiting" || item.reviews.some((r) => r.by === recipient))
    return null;
  return item.received.includes(recipient) ? "review" : "pickup";
}

// Work on a task takes as long as it takes. It is shown, never chased.
function taskPhase(item: Item): ExchangePhase | null {
  if (item.status === "sent") return item.woken ? "woken" : "task";
  return item.status === "received" || item.status === "accepted" ? "work" : null;
}

export const working = (item: Item) => item.status === "received" || item.status === "accepted";

export function exchangeWaits(item: Item, calm = false): ExchangeWait[] {
  return item.to.flatMap((to) => {
    const phase = item.kind === "task" ? taskPhase(item) :
      item.kind === "note" &&
      item.status === "sent" &&
      !item.received.includes(to)
        ? "message"
        : reviewPhase(item, to);
    return phase
      ? [
          {
            requestId: item.id,
            from: item.from,
            to,
            phase,
            created: item.created,
            ...(calm && { calm }),
          },
        ]
      : [];
  });
}

export function isOutstanding(item: Item) {
  return item.status === "manual" || item.status === "waiting" || item.status === "sent" || working(item) ||
    (item.status === "approved" && item.held === true);
}

// The canvas and Messages must agree on which exchange to open. Never
// change the backend order of the history or count a group more than once.
export function outstanding(items: Item[]) {
  return items.filter(isOutstanding).sort((a, b) =>
    Number(b.status === "manual") - Number(a.status === "manual") || Number(working(a)) - Number(working(b)) || a.created - b.created,
  );
}

export function nextStep(item: Item, name: (id: string) => string) {
  const waits = exchangeWaits(item);
  const first = waits[0];
  const from = name(item.from);
  if (!first) return `View exchange from ${from}`;
  if (first.phase === "decision") return `Your decision for ${from}`;
  if (first.phase === "check") return `GitHub checks for ${from}`;
  if (first.phase === "receipt") return `Decision queued for ${from}`;
  const target = name(first.to) + (waits.length > 1 ? ` + ${waits.length - 1}` : "");
  if (first.phase === "task") return `Task queued for ${target}`;
  if (first.phase === "woken") return `${target} was woken, not started yet`;
  if (first.phase === "work") return `${target} has a task from ${from}`;
  if (first.phase === "message") return `Message queued for ${target}`;
  if (waits.length > 1) return `${from} needs reviews from ${target}`;
  return first.phase === "review" ? `${from} awaits ${target}’s review` : `Request queued for ${target}`;
}

const LABELS: Record<ExchangePhase, string> = {
  check: "Waiting for GitHub",
  pickup: "Review request queued",
  review: "Awaiting review",
  decision: "Your decision",
  receipt: "Decision not yet received",
  message: "Message queued",
  task: "Task queued",
  woken: WOKEN,
  work: "Task in progress",
};
const SHORT: Record<ExchangePhase, string> = {
  check: "check",
  pickup: "queued request",
  review: "review",
  decision: "decision",
  receipt: "undelivered decision",
  message: "message",
  task: "queued task",
  woken: "unstarted task",
  work: "task",
};

export type ConnectTileBadge = {
  label: string;
  detail?: string;
  age?: string;
  long?: boolean;
};

export function requestAge(created: number, now: number) {
  return formatElapsed(now - created);
}

export function summarizeWaits(waits: ExchangeWait[], now: number) {
  if (!waits.length) return undefined;
  const phases = [...new Set(waits.map((w) => w.phase))];
  const count = new Set(waits.map((w) => w.requestId)).size;
  const stages = phases.map((phase) => {
    const matching = waits.filter((w) => w.phase === phase);
    // One human decision/receipt per request, but pickup and review are owed
    // by each individual recipient (including within a multi-party request).
    const count =
      phase === "decision" || phase === "receipt" || phase === "check"
        ? new Set(matching.map((w) => w.requestId)).size
        : matching.length;
    return { phase, count };
  });
  const detail = stages
    .map(({ phase, count }) => `${count} ${SHORT[phase]}${count === 1 ? "" : "s"}`)
    .join(" · ");
  const simple = stages.length === 1 && stages[0].count === 1;
  const label = simple ? LABELS[phases[0]] : detail;
  const chased = waits.filter((w) => w.phase !== "work");
  const oldest = Math.min(...(chased.length ? chased : waits).map((w) => w.created));
  const elapsed = requestAge(oldest, now);
  const age = `${count > 1 ? "oldest " : ""}${elapsed}`;
  const shortLabel = simple
    ? phases[0] === "decision"
      ? "Your decision"
      : SHORT[phases[0]]
    : detail;
  return {
    label,
    shortLabel,
    detail,
    compactAge: elapsed.split(" ")[0],
    age,
    count,
    phases,
    long: chased.some((w) => !w.calm && now - w.created >= 10 * 60 * 1000),
  };
}

// State updates are versioned, so polling Connect alone cannot advance the
// clock on an unchanged request. Sample the wall clock while any is open.
export function useConnectClock(active: boolean, every = 1000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [active, every]);
  return now;
}

// Session and link summaries can combine exchanges in both directions. Keep
// those directions visible even when the same session owes and awaits work.
export function directionLabel(waits: ExchangeWait[], id: string) {
  const outgoing = waits.some((w) => w.from === id);
  const incoming = waits.some((w) => w.to === id);
  return outgoing && incoming ? "In/Out" : incoming ? "In" : "Out";
}

export function activityDetail(
  waits: ExchangeWait[],
  name: (id: string) => string,
  now: number,
) {
  return waits
    .map((w) => {
      const action = {
        pickup: `${name(w.to)} to receive the request`,
        review: `${name(w.to)} to return opinion`,
        check: "Waiting for GitHub",
        decision: "Your decision",
        receipt: `${name(w.from)} awaiting decision receipt`,
        message: `${name(w.to)} to receive message`,
        task: `${name(w.to)} to receive the task`,
        woken: `${name(w.to)} was woken for the task`,
        work: `${name(w.to)} has the task`,
      }[w.phase];
      return `${name(w.from)} → ${name(w.to)} · ${action} · ${requestAge(w.created, now)} old`;
    })
    .join(" / ");
}
