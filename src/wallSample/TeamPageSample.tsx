import { useEffect } from "react";
import type { GraphNode } from "../components/connect/Graph";
import { TeamPage } from "../components/wallPage/TeamPage";
import type { ConnectState, Item, Peer, RunAfter, RunSlot, TeamRun } from "../lib/connectIpc";
import { HELD } from "../lib/connectWaking";

const none = () => {};
const yes = async () => true;
const NOW = Date.now();

const slot = (id: string, extra: Partial<RunSlot> = {}): RunSlot => ({
  slot: id, provider: "Claude", part: "worker", role: null, byLead: false, copyId: null, place: "copies", state: "on", why: null, pty: `pty-${id}`, chat: id, ...extra,
});
const after = (task: string, extra: Partial<RunAfter> = {}): RunAfter => ({
  task, slot: "a", round: 0, stage: "done", now: null, base: "b", commit: "c", checks: "passed", notRun: [], checksOk: null, review: "approve", resumed: false, told: true, ...extra,
});
const task = (id: string, text: string, status: Item["status"], extra: Partial<Item> = {}): Item => ({
  id, from: "lead", to: ["a"], text, revision: "", kind: "task", status, reviews: [], received: [], created: 1, receivedAt: NOW - 125_000, delegated: false, ...extra,
});
const review = (status: Item["status"]) => task("rev", "", status, { to: ["r"], origin: "plyloft" as Item["origin"] });
const run = (extra: Partial<TeamRun> = {}): TeamRun => ({
  id: "run-1", state: "on", why: null, goal: "Help page for the notes app", startedAt: NOW - 1_500_000, until: NOW + 12_900_000, limits: { extra: 0, wakes: 20, hours: 4, rounds: 2 },
  used: { extra: 0, wakes: 4, ms: 1_500_000 }, place: "copies", checks: true, trials: {}, slots: [slot("lead", { part: "lead" }), slot("a"), slot("r", { part: "reviewer", provider: "Codex" })],
  todo: [], after: [], ready: false, look: [], finishing: [], spent: false, ...extra,
});
const HELP = "help.md", MENU = "menu.tsx";
type Case = { run: TeamRun | null; items: Item[]; held?: boolean; asks?: string };
const CASES: Record<string, Case> = {
  waits: { run: run({ after: [after("t1", { stage: "reviewing", now: "rev", checks: null, review: null })] }), items: [review("sent"), task("t2", MENU, "sent"), task("t1", HELP, "completed")], held: true },
  asks: { run: run({ after: [after("t1", { stage: "working", checks: null, review: null })] }), items: [task("t2", MENU, "sent"), task("t1", HELP, "accepted")], asks: "Asks for a permission" },
  works: { run: run({ after: [after("t1", { stage: "reviewing", now: "rev", checks: null, review: null })] }), items: [review("accepted"), task("t2", MENU, "sent"), task("t1", HELP, "completed")] },
  paused: { run: run({ state: "paused", why: "person", until: null, after: [after("t1", { stage: "working", checks: null, review: null })] }), items: [task("t2", MENU, "sent"), task("t1", HELP, "accepted")] },
  finished: { run: run({ ready: true, after: [after("t1"), after("t2")] }), items: [task("t2", MENU, "completed"), task("t1", HELP, "completed")] },
  findings: { run: run({ ready: true, look: [{ what: "findings", task: "t1", slot: "a" }], after: [after("t1", { round: 2, review: "changes" }), after("t2")] }), items: [task("t2", MENU, "completed"), task("t1", HELP, "completed")] },
  opening: { run: run({ slots: [slot("lead", { part: "lead" }), slot("a", { state: "toMessage" }), slot("r", { part: "reviewer", provider: "Codex", state: "opening", chat: null })] }), items: [] },
  many: { run: run({ after: [after("t1", { stage: "working", checks: null, review: null })] }), items: [
    ...[6, 5, 4, 3].map((n) => task(`t${n}`, `Write the part of the help page that explains how to print a note, how to share it and what the other person sees, part ${n}`, "sent")), task("t2", MENU, "sent"), task("t1", "Go through every page of the notes app and write down which words a new person would not understand", "accepted")] },
  hand: { run: null, items: [task("t2", MENU, "completed"), task("t1", HELP, "accepted")] },
};
const NAMES: Record<string, string> = { lead: "Plan", a: "Help page", r: "Second look" };

/** A team of one invented project, in one of its states: for screenshots. */
export function TeamPageSample({ now, details }: { now: string; details: boolean }) {
  const { run: team, items, held, asks } = CASES[now] ?? CASES.waits;
  useEffect(() => { if (details) document.querySelector<HTMLElement>(".wall-team [aria-expanded=false]")?.click(); }, [details]);
  const nodes = ["lead", "a", "r"].map((id): GraphNode => ({
    id, name: NAMES[id], provider: id === "r" ? "Codex" : "Claude", account: id === "r" ? "" : "Work", status: "", detail: "", paused: false, ready: true,
    chat: id === "a" && !team ? "working" : "yourTurn", attention: id === "a" ? asks : undefined,
  } as GraphNode));
  const state = {
    enabled: true, paused: false, version: 1, run: team, items,
    nodes: nodes.map((n) => ({ id: n.id, pty: `pty-${n.id}`, provider: n.provider, ready: true, capable: true, paused: false, orchestrator: n.id === "lead" }) as Peer),
    edges: ["a", "r"].map((to) => ({ id: to, from: "lead", to, both: true, topic: "Team", paused: false, delegate: null, tasksTo: to })),
  } as ConnectState;
  return (
    <div className="center-mode-host center-mode-wall" style={{ height: "100vh" }}>
      <TeamPage ws="w" state={state} run={team} nodes={nodes} now={NOW} wakeHeld={held ? [{ to: "r", lead: "lead", why: "unverified", item: "rev", words: HELD.unverified }] : []}
        listening={{ soon: [], stopped: [] }} onFocus={none} onOpen={none} onSlot={none} onReview={none} runAct={async () => null} act={yes} connect={yes} busy={false}
        onListen={async () => []} onEnd={none} onOpenCopies={none} onMap={none} onChats={none} onPauseAll={none} onTurnOff={none} />
    </div>
  );
}
