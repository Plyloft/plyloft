import { create } from "zustand";
import { exchangeWaits, summarizeWaits } from "../lib/connectActivity";
import type { Item, LostProposal, Proposal, TeamRun } from "../lib/connectIpc";
import { placeName, runNeeds, runNews } from "../lib/connectRunView";
import { listeningWords, NOT_LISTENING, type TeamListening } from "../lib/connectListening";
import { CLOSED_CHAT, openProposals, proposer, proposes } from "../lib/connectTeam";
import type { WaitingSession } from "../lib/needsYou";
import { reported, reportedAt, unreadReports } from "./connectReports";

export const CONNECT_DELAY = 10 * 60_000;
type Row = WaitingSession & { connect: NonNullable<WaitingSession["connect"]> };
type PeerLabel = { tileId: string; label: string; provider: string };

/** The one row of a team that stops listening. */
export const LISTENING = "listening";

/** How the rows of a team that works by itself begin. They open the Team tab. */
export const RUN = "run:";

const REPORTS: Partial<Record<Item["status"], string>> = {
  completed: "Reported completed",
  blocked: "Reported blocked",
  declined: "Task declined",
};

// One row per exchange, even when several reviewers owe an answer.
// Keep message bodies, revisions, reviews and account details out of the store.
export function connectRows(ws: string, items: Item[], peers: Map<string, PeerLabel>, now: number,
  seen: ReadonlySet<string> = new Set(), proposals: Proposal[] = [],
  /** With the terminal each was in, when it is still there. */
  lost: { proposal: LostProposal; chat: PeerLabel }[] = [],
  listening: TeamListening = NOT_LISTENING, run: TeamRun | null = null): Row[] {
  const rows: Row[] = [];
  if (run) rows.push(...runRows(ws, run, peers, now));
  const waits = [...listening.stopped, ...listening.soon].filter((w) => peers.has(w.id));
  if (waits.length) {
    const first = peers.get(waits[0].id)!;
    rows.push({
      id: "connect:" + LISTENING,
      workspaceId: ws,
      agent: first.provider === "Claude" ? "Claude" : "Codex",
      where: waits.map((w) => peers.get(w.id)!.label).join(", "),
      since: Math.min(...waits.map((w) => w.at), now),
      target: { kind: "tile", tileId: first.tileId },
      connect: { request: LISTENING, label: listeningWords(listening), deadline: Number.MAX_SAFE_INTEGER },
    });
  }
  for (const { proposal: p, chat } of lost) {
    rows.push({
      id: "connect:" + p.id,
      workspaceId: ws,
      agent: chat.provider === "Claude" ? "Claude" : "Codex",
      where: chat.label,
      since: p.at,
      target: { kind: "tile", tileId: chat.tileId },
      connect: { request: p.id, label: p.cards === 1 ? "1 proposed card is gone" : `${p.cards} proposed cards are gone`, deadline: Number.MAX_SAFE_INTEGER },
    });
  }
  for (const p of openProposals({ proposals })) {
    // Decided on without its chat too: the row opens Connect, no terminal.
    const chat = peers.get(p.from) ?? (p.who && { tileId: "", label: proposer(p, () => ""), provider: p.who.provider });
    if (!chat) continue;
    rows.push({
      id: "connect:" + p.id,
      workspaceId: ws,
      agent: chat.provider === "Claude" ? "Claude" : "Codex",
      where: chat.label,
      since: p.at,
      target: { kind: "tile", tileId: chat.tileId },
      connect: { request: p.id, label: proposes(p), review: true, deadline: Number.MAX_SAFE_INTEGER },
    });
  }
  const unread = new Set(unreadReports(items, [...peers.keys()].map((id) => ({ id })), seen).map((i) => i.id));
  for (const item of items) {
    const sender = peers.get(item.from);
    if (reported(item)) {
      // A report waits until the person opens it. It has no deadline, and
      // either chat may be gone.
      const worker = peers.get(item.to[0]);
      const shown = worker ?? sender;
      if (!shown || !unread.has(item.id)) continue;
      rows.push({
        id: "connect:" + item.id,
        workspaceId: ws,
        agent: shown.provider === "Claude" ? "Claude" : "Codex",
        where: (worker?.label ?? CLOSED_CHAT) + " → " + (sender?.label ?? CLOSED_CHAT),
        since: reportedAt(item),
        target: { kind: "tile", tileId: shown.tileId },
        connect: { request: item.id, label: REPORTS[item.status]!, deadline: Number.MAX_SAFE_INTEGER },
      });
      continue;
    }
    // The note that takes a report to the orchestrator is that same report.
    if (item.report && unread.has(item.report.task)) continue;
    const deadline = item.deadline ?? item.created + 35 * 60_000;
    if (!sender || now < item.created || now >= deadline || item.to.some((p) => !peers.has(p))) continue;
    if (item.status !== "manual" && now - item.created < CONNECT_DELAY) continue;
    const waits = exchangeWaits(item).filter((w) => w.phase !== "work");
    const summary = summarizeWaits(waits, now);
    if (!summary) continue;
    const recipients = waits.map((w) => peers.get(w.to)!.label);
    rows.push({
      id: "connect:" + item.id,
      workspaceId: ws,
      agent: sender.provider === "Claude" ? "Claude" : "Codex",
      where: sender.label + " → " + recipients.join(", "),
      since: item.created,
      target: { kind: "tile", tileId: sender.tileId },
      connect: { request: item.id, label: summary.label, deadline },
    });
  }
  return rows;
}

/** One row for the team itself, and one for each thing no terminal's own row
 *  says already. The goal and the texts of its tasks stay out. */
function runRows(ws: string, run: TeamRun, peers: Map<string, PeerLabel>, now: number): Row[] {
  const lead = run.slots.find((s) => s.part === "lead");
  const row = (id: string, label: string, slot = lead): Row => {
    const chat = slot?.chat ? peers.get(slot.chat) : undefined;
    return {
      id: "connect:" + RUN + id,
      workspaceId: ws,
      agent: slot?.provider ?? "Claude",
      where: chat?.label ?? (slot ? placeName(run, slot) : "Your team"),
      since: now,
      target: { kind: "tile", tileId: chat?.tileId ?? "" },
      connect: { request: RUN + id, label, deadline: Number.MAX_SAFE_INTEGER },
    };
  };
  const news = runNews(run);
  // What is left to look at is counted in the team's own row.
  const needs = runNeeds(run).filter((x) => !x.inTerminal && !x.key.startsWith("look-"));
  return [
    ...(news ? [row("team", news)] : []),
    ...needs.map((x) => row(x.key, x.what.split(/[.:] /)[0], run.slots.find((s) => s.slot === x.slot))),
  ];
}

type Attention = {
  publishedAt: number;
  byWorkspace: Record<string, Row[]>;
  publish: (ws: string, rows: Row[]) => void;
  target: { ws: string; request: string } | null;
};

export const useConnectAttention = create<Attention>((set) => ({
  publishedAt: 0,
  byWorkspace: {},
  target: null,
  publish: (ws, rows) => set((s) => {
    const before = s.byWorkspace[ws];
    if (!before && !rows.length) return s;
    if (before && before.length === rows.length && rows.every((r, i) =>
      r.id === before[i].id && r.where === before[i].where && r.connect.label === before[i].connect.label
    )) return s;
    const byWorkspace = { ...s.byWorkspace };
    if (rows.length) byWorkspace[ws] = rows;
    else delete byWorkspace[ws];
    return { byWorkspace, publishedAt: Date.now(), target: s.target?.ws === ws && !rows.some((r) => r.connect.request === s.target?.request)
      ? null : s.target };
  }),
}));

export function currentConnectRows(byWorkspace: Attention["byWorkspace"], now: number) {
  return Object.values(byWorkspace).flat().filter((s) => now >= s.since && now < s.connect.deadline);
}

// Record the threshold crossing even if notifications are off or the person
// is present. Changing settings or switching away should never replay a burst.
export function connectReminders() {
  let seen = new Set<string>();
  return (rows: Row[], now: number, onScreen: string | null) => {
    const next = new Set<string>();
    const away = new Map<string, number>();
    for (const s of rows) {
      if (now - s.since < CONNECT_DELAY || now >= s.connect.deadline) continue;
      const key = s.workspaceId + ":" + s.id;
      if (!seen.has(key) && s.workspaceId !== onScreen)
        away.set(s.workspaceId, (away.get(s.workspaceId) ?? 0) + 1);
      next.add(key);
    }
    seen = next;
    return away;
  };
}
