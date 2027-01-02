import { useEffect, useState } from "react";
import { LINKED_CHATS } from "../components/wallPage/LinkedChats";
import { mockIPC } from "@tauri-apps/api/mocks";
import { ConnectPanel } from "../components/connect/Panel";
import { mapName } from "../lib/connectRunView";
import { MapPagePlace } from "../components/wallPage/TeamMapPage";
import "../components/ux/connectPanel.css";
import { MAP_PAGE, showMapMessages, showMapPage, useWallMap } from "../store/wallMap";
import type { GraphNode } from "../components/connect/Graph";
import { ModeHeader } from "../components/ModeHeader";
import { WallSurface, WallTabs } from "../components/wall";
import { TeamMap } from "../components/wallPage/TeamMap";
import { TeamBriefs, TeamLine } from "../components/wallPage/TeamBriefs";
import { WallSide } from "../components/wallPage/WallSide";
import { briefsOf, useTeamBriefs } from "../store/teamBriefs";
import { sampleTiles } from "./WallPageSample";
import "../components/wallPage/wallPage.css";
import { useCopies } from "../store/copiesStore";
import { useKanban } from "../store/kanbanStore";
import type { ConnectState, Edge, Item, Peer, RunAfter, RunSlot, TeamRun } from "../lib/connectIpc";

const none = () => {};
const yes = async () => true;
const NOW = Date.now(), MIN = 60_000;
const slot = (id: string, provider: "Claude" | "Codex" = "Claude", part: RunSlot["part"] = "worker"): RunSlot => ({
  slot: id, provider, part, role: null, byLead: false, copyId: null, place: "copies", state: "on", why: null, pty: `pty-${id}`, chat: id,
});
const after = (task: string, at: string, extra: Partial<RunAfter> = {}): RunAfter => ({
  task, slot: at, round: 0, stage: "working", now: null, base: "b", commit: "c", checks: null, notRun: [], checksOk: null, review: null, resumed: false, told: true, ...extra,
});
const FINE = { stage: "done", checks: "passed", review: "approve" } as const;
let made = 0;
const task = (id: string, to: string, status: Item["status"], extra: Partial<Item> = {}): Item => ({
  id, from: "lead", to: [to], text: id, revision: "", kind: "task", status, reviews: [], received: [], created: NOW - 5 * MIN + ++made, receivedAt: NOW - 2 * MIN - 5000, delegated: false, ...extra,
});
const step = (id: string, to: string, text = "") => task(id, to, "accepted", { text, origin: "plyloft" as Item["origin"] });
const lead = slot("lead", "Claude", "lead"), checks = slot("r", "Codex", "reviewer");
type Case = {
  /** On the Board: the cards it proposed. */
  cards?: object[];
  /** A team made by hand: no run, its links only. */
  hand?: Partial<ConnectState>; changed?: boolean; slots: RunSlot[]; after: RunAfter[]; items: Item[]; asks?: Record<string, string>; edges?: Edge[]; others?: number; extra?: Partial<TeamRun>; goal?: string };
const LONG = "Show the first day of the week the way the computer’s own language and region settings have it, also in the printed month";
const five = [lead, slot("a"), slot("b", "Codex"), slot("c"), slot("d"), checks];
const busy = (first = "Dates"): Pick<Case, "after" | "items"> => ({
  after: [after(first, "a"), after("Week view", "b"), after("Holidays", "c", { stage: "fixing", now: "fix", round: 1, review: "changes" }), after("Themes", "d", { stage: "reviewing", now: "rev" }), after("Time zones", "d", FINE)],
  items: [task(first, "a", "accepted"), task("Reminders", "a", "sent"), task("Week view", "b", "accepted"), task("Holidays", "c", "completed"), task("Themes", "d", "completed"), task("Time zones", "d", "completed"), step("fix", "c", "A holiday on a Sunday is drawn twice."), step("rev", "r", "Read what changed for “Themes”.")],
});
const many = Array.from({ length: 10 }, (_, i) => slot(`w${i}`, i % 3 === 1 ? "Codex" : "Claude"));
const NAMES = ["Dates", "Menus", "Prices", "Buttons", "Help page", "Search", "Errors", "Sign-in", "Photos", "Sharing"];
const STUCK = { task: "Holidays", slot: "c", what: "findings" as const, round: 2, rounds: 2, commit: "c", can: ["again", "take"] as ("again" | "take")[], mark: "m",
  found: "src/calendar/month.ts, line 48: a holiday on a Sunday is still drawn twice when the week starts on Sunday.\n\ntest/month.test.ts: nothing tests a month that starts on a Sunday. Add one, or the next change brings it back." };
/** Cards it proposed: one waits for the person, one is being built, the rest start after others. */
const board = (names: string[]) => names.map((title, i) => ({ id: `card-${i}`, workspaceId: "w", title, notes: "x", createdAt: i, updatedAt: i, columnId: i < 2 ? "in_progress" : "todo",
  ...(i < 2 ? { verifyStatus: i ? "running" : "failed" } : {}), blockedBy: i < 2 ? [] : i === 2 ? ["card-0"] : i === 3 ? ["card-2", "card-1"] : i % 3 === 1 ? [] : [`card-${i - 1}`] }));
const cards = (names: string[]): Partial<Case> => ({ cards: board(names), slots: [lead, slot("a"), slot("b", "Codex")], after: [], items: [task("Dates", "a", "accepted")], hand: { proposals: [{ id: "p", from: "lead", at: 1, stage: "decided", cleaned: false, cards: names.map((title, i) => ({ id: `card-${i}`, title, text: "", area: null, created: true })) }] } });
const CASES: Record<string, Case> = {
  cards3: cards(["Dark mode", "Export to PDF", "Print the month"]) as Case,
  cards10: cards(["Dark mode", "Export to PDF", "Print the month", "Share a calendar with the people of a project", "Search", "Repeating events", "Themes by project", "Week numbers", "Import a file", "Time zones"]) as Case,
  get cardscalm() { return { ...this.cards3, cards: this.cards3.cards!.map((c, i) => (i ? c : { ...c, verifyStatus: "running" })) }; },
  asks: { slots: five, ...busy(), asks: { a: "Asks for a permission" } },
  calm: { slots: five, ...busy(), edges: [{ id: "l", from: "a", to: "b", both: true, topic: "Which day comes first", paused: false, delegate: null }], others: 2 },
  link: { slots: five.filter((s) => s.slot !== "c"), after: [after("Dates", "a"), after("Week view", "b")], items: [task("Dates", "a", "accepted"), task("Week view", "b", "accepted"), task("q", "a", "waiting", { from: "b", kind: "ask", text: "Which day comes first when the week is set to Sunday?", created: NOW - 2 * MIN - 5000 })], edges: [{ id: "l", from: "a", to: "b", both: true, topic: "Which day comes first", paused: false, delegate: null }] },
  two: { slots: five, ...busy(), asks: { a: "Asks for a permission", b: "Asks you something" } },
  long: { slots: five, ...busy(LONG), goal: "Calendar in the notes app, with repeating events and every time zone" },
  twelve: { slots: [lead, ...many, checks], goal: "The notes app in ten languages", asks: { w0: "Asks for a permission" },
    after: NAMES.map((n, i) => after(n, `w${i}`, i === 1 ? { stage: "reviewing", now: "rev" } : i === 2 ? { stage: "fixing", now: "fix", round: 1, review: "changes" } : i > 6 ? FINE : {})),
    items: [...NAMES.map((n, i) => task(n, `w${i}`, i > 6 || i === 1 || i === 2 ? "completed" : "accepted")), task("Reminders", "w0", "sent"), step("rev", "r"), step("fix", "w2")] },
  one: { slots: [lead], after: [], items: [] },
  finished: { slots: five, after: NAMES.slice(0, 5).map((n, i) => after(n, ["a", "b", "c", "d"][i % 4], FINE)), items: NAMES.slice(0, 5).map((n, i) => task(n, ["a", "b", "c", "d"][i % 4], "completed")), extra: { ready: true } },
  closed: { changed: true, slots: five.map((s) => ({ ...s, copyId: `copy-${s.slot}`, chat: null, pty: null, state: "gone" as const, why: "closed" as const, closed: true })), after: NAMES.slice(0, 3).map((n, i) => after(n, ["a", "b", "c"][i], FINE)), items: NAMES.slice(0, 3).map((n, i) => task(n, ["a", "b", "c"][i], "completed")), extra: { ready: true } },
  stuck: { slots: five, ...(({ after: a, items }) => ({ after: a.map((x) => (x.task === "Holidays" ? after("Holidays", "c", { stage: "done", round: 2, checks: "passed", review: "changes" }) : x)), items }))(busy()), extra: { look: [{ what: "findings", task: "Holidays", slot: "c" }], blocks: [STUCK] } },
  over: { slots: five, after: NAMES.slice(0, 3).map((t, i) => after(t, ["a", "b", "c"][i], i === 1 ? { stage: "done", round: 2, checks: "passed", review: "changes" } : FINE)), items: NAMES.slice(0, 3).map((t, i) => task(t, ["a", "b", "c"][i], "completed")), extra: { ready: true, look: [{ what: "findings", task: "Menus", slot: "b" }], blocks: [{ ...STUCK, task: "Menus", slot: "b" }] } },
  taken: { slots: five, after: NAMES.slice(0, 3).map((t, i) => after(t, ["a", "b", "c"][i], i === 1 ? { stage: "done", round: 2, checks: "passed", review: "changes", taken: true } : FINE)), items: NAMES.slice(0, 3).map((t, i) => task(t, ["a", "b", "c"][i], "completed")), extra: { ready: true } },
  get moved() { return { ...this.stuck, extra: { ...this.stuck.extra, blocks: [{ ...STUCK, moved: true, mark: "m2" }] } }; },
  get much() { return { ...this.stuck, extra: { ...this.stuck.extra, blocks: [{ ...STUCK, moved: true, found: Array.from({ length: 14 }, () => STUCK.found).join("\n\n") }] } }; },
  get toolong() { return { ...this.stuck, extra: { ...this.stuck.extra, blocks: [{ ...STUCK, found: null, tooLong: true }] } }; },
  get lost() { return { ...this.stuck, extra: { ...this.stuck.extra, blocks: [{ ...STUCK, found: null }] } }; },
  get gone() { return { ...this.stuck, extra: { ...this.stuck.extra, blocks: [] } }; },
  get mixed() { return { ...this.taken, after: this.taken.after.map((a, i) => (i === 2 ? { ...a, checks: "notRun" as const, review: "notDone" as const } : a)) }; },
  hand: { slots: five.slice(0, 4), after: [], items: [task("Dates", "a", "accepted"), task("Week view", "b", "accepted")], hand: {} },
  pairs: { slots: [], after: [], items: [task("q", "x1", "waiting", { from: "x0", kind: "ask", text: "Are the winter prices final?", created: NOW - 2 * MIN })], others: 4, hand: { edges: [["x0", "x1", "Which prices go in the news"], ["x1", "x2", "When the shop is closed"], ["x2", "x3", "The photo of the entrance"]].map(([from, to, topic], i) => ({ id: `p${i}`, from, to, topic, both: true, paused: i === 2, delegate: null })) } },
  listens: { slots: five.slice(0, 4), after: [], items: [task("Dates", "a", "accepted"), task("Week view", "b", "accepted")], hand: { standby: { b: { until: NOW + 30 * MIN, remaining: 6, started: false, waiting: false, sources: ["lead"] } }, waking: { lead: { left: 2, of: 3, until: NOW + 40 * MIN, stopped: null } } } },
  paused: { slots: five, ...busy(), extra: { state: "paused", why: "pausedAll" } },
};

const COPIES = ["a", "b", "c"].map((s, i) => ({ id: `copy-${s}`, workspaceId: "w", name: `calendar-${s}`, branch: `plyloft/copy-calendar-${s}`, path: `/notes/${s}`, baseBranch: "main", baseCommit: "b", state: "active", createdAt: NOW - 20 * MIN, lastActiveAt: NOW - MIN, changed: { count: [4, 1, 0][i], files: ["src/calendar/month.ts", "src/calendar/week.ts"].slice(0, [2, 1, 0][i]) }, saved: 0, terminals: 1, present: true, restorable: false }) as never);

/** The Map of an invented team, in one of its states: for screenshots. */
export function TeamMapSample({ now, beside }: { now: string; /** As it is beside an open chat. */ beside?: boolean }) {
  // `&refuse=moved` or `gone`: an answer is turned down, and that is how it is now.
  const refuse = new URLSearchParams(location.search).get("refuse");
  const [turned, turnDown] = useState(false);
  useEffect(() => {
    if (!refuse) return;
    const press = (words: string, at: number) => setTimeout(() => [...document.querySelectorAll("button")].find((b) => b.textContent === words)?.click(), at);
    press("Decide…", 50);
    press("Take it as it is", 150);
    mockIPC((cmd) => { if (cmd !== "connect_run_unblock") return null; turnDown(true); throw refuse === "gone" ? "This is already settled." : "This changed since you looked at it. Look again, then choose."; }, { shouldMockEvents: true });
  }, [refuse]);
  const its = CASES[(turned && refuse) || now] ?? CASES.asks;
  useState(() => its.cards && useKanban.setState({ byWorkspace: { w: { cards: its.cards } } } as never));
  const run: TeamRun = { id: "run-1", state: "on", why: null, goal: "Calendar in the notes app", startedAt: NOW, until: null, limits: { extra: 0, wakes: 40, hours: 4, rounds: 2 }, used: { extra: 0, wakes: 9, ms: MIN },
    place: "copies", checks: true, trials: {}, slots: its.slots, todo: [], after: its.after, ready: false, look: [], finishing: [], spent: false, ...(its.goal && { goal: its.goal }), ...its.extra };
  const peers = its.slots.map((s) => ({ id: s.chat, pty: s.pty, provider: s.provider, ready: true, capable: true, paused: false, orchestrator: s.part === "lead" }) as Peer);
  const nodes = [...peers.map((p) => p.id), ...Array.from({ length: its.others ?? 0 }, (_, i) => `x${i}`)].map((id, i) => ({
    id, name: i < its.slots.length ? mapName(run, its.slots[i]) : ["Prices page", "News", "Opening hours", "Photos"][i - its.slots.length] ?? `Chat ${i}`, provider: peers.find((p) => p.id === id)?.provider ?? "Claude", account: peers.find((p) => p.id === id)?.provider === "Codex" ? "" : i % 3 === 1 ? "Personal" : "Work",
    status: "", detail: "", paused: false, ready: true, chat: "working", attention: its.asks?.[id],
  }) as GraphNode);
  const state = { enabled: true, paused: run.why === "pausedAll", version: 1, run, items: [...its.items].reverse(), nodes: [...peers, ...Array.from({ length: its.others ?? 0 }, (_, i) => ({ id: `x${i}`, pty: "", provider: "Claude", ready: true, capable: true, paused: false }) as Peer)],
    edges: [...peers.filter((p) => !p.orchestrator).map((p) => ({ id: p.id, from: "lead", to: p.id, both: true, topic: "", paused: false, delegate: null, tasksTo: p.id })), ...(its.edges ?? [])], ...(its.hand && { run: null, ...its.hand }) } as ConnectState;
  // `&page=`: what opens in its place. `messages:q` on one of them.
  const page = useWallMap((s) => s.page.w ?? null);
  const [[peer, edge], choose] = useState<[string | null, string | null]>([null, null]);
  useEffect(() => {
    const [at, which] = (new URLSearchParams(location.search).get("page") ?? "").split(":");
    if (!at) return;
    const files = ["src/calendar/month.ts", "src/calendar/week.ts", "src/settings/first-day.ts", "test/month.test.ts"].map((path, i) => ({ path, kind: i === 2 ? "added" : "modified" }));
    mockIPC((cmd) => (cmd === "chat_changes" ? { base: "b", count: 4, files, undated: ["src/calendar/old-month.ts"], before: [], since: NOW, whole: true }
      : cmd === "copy_list" ? COPIES : cmd === "chat_change_file" ? { kind: "lines", file: { path: files[0].path, status: "modified", binary: false, truncated: false, hunks: [{ header: "@@ -1,3 +1,3 @@", lines: [{ kind: "context", oldLine: 1, newLine: 1, text: "export function firstDay() {" }, { kind: "del", oldLine: 2, newLine: null, text: "  return 1;" }, { kind: "add", oldLine: null, newLine: 2, text: "  return settings.weekStart;" }] }] } } : null), { shouldMockEvents: true });
    useCopies.setState({ byWorkspace: { w: COPIES } });
    if (at === "messages") showMapMessages("w", which);
    else showMapPage("w", at === "changes" ? { at, copy: "copy-a", from: null } : { at: at as "details" | "copies" });
  }, []);
  useEffect(() => {
    if (its.changed && !new URLSearchParams(location.search).has("page")) useCopies.setState({ byWorkspace: { w: [{ id: "copy-a", workspaceId: "w", state: "active", changed: { count: 3 }, saved: 0 } as never] } });
  }, [its]);
  const its2 = {
    ws: "w", state, run: its.hand ? null : run, nodes, now: NOW, wakeHeld: [], listening: { soon: [], stopped: [] }, onFocus: none, onOpen: none, onSlot: none, onReview: none,
    asked: (chat: string) => (its.asks?.[chat] ? "Asks to run npm run test -- --watch=false in the folder of the calendar" : null), runAct: async () => null, act: yes, connect: yes, busy: false, onListen: async () => [],
    onEnd: none, onOpenCopies: none, onMap: none, onDetails: none, onChats: none, onPauseAll: none, onTurnOff: none,
  };
  const briefs = useTeamBriefs(briefsOf("w"));
  if (beside) return (
    <div className="center-stage" style={{ height: "100vh", position: "relative" }}>
      <div className="center-mode-host center-mode-wall"><WallSurface>
        <TeamBriefs {...its2} tileOf={(chat, slot) => chat ?? slot ?? null} />
        <div className="wall-page-bar"><ModeHeader mode="wall" workspaceId="w" title={null} onModeCrumb={none} belowMode /></div>
        <div className="wall-page wall-page--chat">
          <WallSide workspaceId="w" tiles={sampleTiles(3).map(({ item, tile }) => ({ item, spoken: item, tile }))} out={new Set()} current={[]} team={briefs[0] ?? null} front={["a"]} onOpen={none} />
          <TeamLine ws="w" tiles={["a"]} />
        </div>
      </WallSurface></div>
      <div className="terminals-on-wall" style={{ display: "grid", placeItems: "center" }}>the open chat</div>
    </div>
  );
  return (
    <WallSurface>
      <div className="wall-page-bar">
        <ModeHeader mode="wall" workspaceId="w" title={null} trail={page ? [run.goal, MAP_PAGE[page.at]] : [its.slots.length ? run.goal : LINKED_CHATS]} onModeCrumb={none} />
        {!page && <WallTabs label="View" tabs={[{ id: "wall", label: "Wall" }, { id: "map", label: "Map" }]} value="map" onChange={none} />}
      </div>
      <div className="wall-map-place">
        <TeamMap {...its2} />
        {page?.at === "messages" && (
          <MapPagePlace at="messages">
            <ConnectPanel ws="w" shown messageSelection={page.request ? page.n : 0} reveal={page.request ? { request: page.request } : null} now={NOW} state={state} nodes={nodes} selected={peer} selectedEdge={edge} draft={null}
              onSelect={(id) => choose([id, null])} onEdge={(id) => choose([null, id])} onDraft={none} onFocus={none} act={yes} busy={false} onReview={none} listening={{ soon: [], stopped: [] }} onListen={async () => []} wakeHeld={[]} runAct={async () => null} onSlot={none} onOpenCopies={none} />
          </MapPagePlace>
        )}
      </div>
    </WallSurface>
  );
}
