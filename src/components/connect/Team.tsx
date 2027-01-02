import { teamNameNow } from "../../store/teamNames";
import { useState } from "react";
import type { ConnectAction, ConnectState, Item, RunAction, RunSlot, TeamFacts, TeamRun } from "../../lib/connectIpc";
import { modelWords } from "../../lib/connectModels";
import { afterOf, unanswered, PART, inHand, placeName, placeWords, runNeeds, runReports, taskWords, wokenOnly, type NeedPress, type RunNeed } from "../../lib/connectRunView";
import { afterWords, asksChecksWords, NO_TOOLS_NEXT, SLOT_WAITS, WOKEN } from "../../lib/teamRunWords";
import { tileQuestionWords } from "../../lib/tileStatusLine";
import { ChecksSheet } from "./ChecksToAllow";
import { RunCopies } from "./RunCopies";
import { chatFactWords, sharedWords, taskFactWords, taskPlaceWords, useTeamFacts } from "../../lib/connectFacts";
import { requestAge } from "../../lib/connectActivity";
import { CLOSED_CHAT, isListening, openProposals, openTasksOf, orchestrators, proposer, proposes, takersOf, taskOpen, tasksFrom, teamOf } from "../../lib/connectTeam";
import { reported, reportedAt, unreadReports, useConnectReports } from "../../store/connectReports";
import { accountWords } from "../../lib/connectAccounts";
import { useClaudeAccountRows } from "../../store/claudeAccountsStore";
import { useModelCatalog } from "../../store/modelCatalogStore";
import { useTiles } from "../../store/tileStore";
import { CBtn } from "../ux";
import { clock, NOT_LISTENING, type TeamListening } from "../../lib/connectListening";
import { needsMessage, waitsForPerson, wakesItself } from "../../lib/connectWaking";
import type { GraphNode } from "./Graph";
import type { Call } from "../../lib/connectMapWords";
import { ListeningRow, type NotStarted } from "./Listening";
import { readiness, StartTeam } from "./StartTeam";
import { WakingRow, type WakeHeld } from "./Waking";

/** What a team that works to the end adds. Absent where there can't be one. */
export type TeamActions = {
  /** Null, or why not. */
  runAct?: (action: RunAction) => Promise<string | null>;
  onStartTeam?: () => void;
  /** Opens the chat of a place, also one that isn't in Connect yet. */
  onSlot?: (slot: RunSlot) => void;
  onOpenCopies?: () => void;
  /** Why the copy or chat of a place didn’t open, in the words it came with. */
  said?: Readonly<Record<string, string>>;
};
export type TeamProps = Props;
type Props = TeamActions & {
  ws?: string;
  /** The canvas is on screen: folders are read only then. */
  shown?: boolean;
  state: ConnectState;
  nodes: GraphNode[];
  now: number;
  onFocus: (ids: string[]) => void;
  /** Shows the exchange in Messages. */
  onOpen: (id: string) => void;
  /** Opens a proposal of cards. */
  onReview?: (id: string) => void;
  listening?: TeamListening;
  /** Every chat of the team listens again, or why one doesn't. */
  onListen?: () => Promise<NotStarted>;
  act?: (action: ConnectAction) => Promise<boolean>;
  busy?: boolean;
  /** Why a chat something waits for isn't woken now. */
  wakeHeld?: WakeHeld[];
};

export const STAGE: Partial<Record<Item["status"], string>> = {
  sent: "Queued", received: "Received", accepted: "Working on it",
  completed: "Reported completed", blocked: "Reported blocked", declined: "Declined",
  cancelled: "Cancelled", expired: "Expired", uncertain: "Receipt uncertain",
};
/** In a team that works to the end, the words of its page and of the map. */
const IN_TEAM = { sent: "Up next", received: "Working on it", accepted: "Working on it" };
export const CHAT: Record<string, string> = { working: "Working", yourTurn: "At its prompt", background: "At its prompt, with something still running", usageLimit: "At its usage limit" };

const until = (state: ConnectState, id: string) => {
  const at = state.waits?.[id]?.until;
  return at ? `Listening until ${clock(at)}` : "Listening";
};

/** To the minute: a task runs for long. */
const age = (at: number, now: number) => requestAge(at, now).replace(/ \d+s$/, "");

/** Since when a task is where it is. */
function since(item: Item): number | null {
  if (item.status === "sent") return item.created;
  if (item.status === "received") return item.receivedAt ?? null;
  if (item.status === "accepted" || reported(item)) return reportedAt(item);
  return null;
}

/** Beside a report: what the chat said, then what Plyloft read. Never mixed. */
export function TaskFactLines({ facts, ended, name }: {
  facts: Item["facts"]; ended: boolean; name: (id: string) => string;
}) {
  const shared = facts && sharedWords(facts, name);
  const place = taskPlaceWords(facts ?? undefined);
  return (
    <div className="ux-connect-team-facts">
      <span>Read by Plyloft · {taskFactWords(facts ?? undefined, ended)}</span>
      {place && <span>{place}</span>}
      {shared && <span>{shared}</span>}
    </div>
  );
}

function Member({ peer, call, state, nodes, facts, now, onFocus }: Omit<Props, keyof TeamActions | "ws" | "shown" | "onOpen" | "onReview" | "listening" | "onListen" | "act" | "busy" | "wakeHeld"> & {
  peer: ConnectState["nodes"][number]; facts: TeamFacts; call?: Call;
}) {
  const catalog = useModelCatalog();
  const accounts = useClaudeAccountRows();
  const node = nodes.find((n) => n.id === peer.id);
  const name = (id: string) => nodeName(nodes, id);
  const open = openTasksOf(state, peer.id);
  const place = state.run?.slots.find((s) => s.chat === peer.id);
  // Newest first in the room, so this is the last one it closed.
  const hand = state.run && place ? inHand(state.run, state, place.slot) : null;
  const task = state.items.find((i) => i.id === hand?.item) ?? open[0] ?? state.items.find((i) => i.kind === "task" && i.to[0] === peer.id);
  const others = open.filter((i) => i !== task).length;
  const at = task && since(task);
  const chat = node?.attention || (isListening(state, peer.id) ? until(state, peer.id) : CHAT[node?.chat ?? ""]);
  const folder = facts.chats[peer.id];
  const given = peer.orchestrator ? state.items.filter((i) => i.kind === "task" && i.from === peer.id) : [];
  const running = given.filter(taskOpen).length;
  const after = afterOf(state.run, task?.id);
  // What the person is needed for stands in the place of what it does.
  const held = !!call && !!task && taskOpen(task) && (!call.task || call.task === task.id || (!!after && afterOf(state.run, call.task) === after));
  // As on the map: stopped, unless it still ends its turn.
  const stands = state.run?.state === "paused" && !!place && place.part !== "lead" && !state.run.finishing.includes(peer.id) && !call;
  const stage = !task ? "" : held ? call.say : stands && taskOpen(task) ? "Paused" : unanswered(state.run, task.id) ? "No answer" : wokenOnly(state.items, task.id) ? WOKEN
    : (place && (place.part === "reviewer" ? { ...IN_TEAM, received: "Reviewing", accepted: "Reviewing" } : IN_TEAM)[task.status as "sent"]) || STAGE[task.status];
  const step = state.run && after ? stands && hand && !taskOpen(task!) ? "Paused" : afterWords(after, state.run, wokenOnly(state.items, task?.id, after)) : "";
  // The fix is this chat's own task: said once.
  const plyloft = step === stage || step === call?.say ? "" : step;
  const status = call && !held ? call.say : state.run?.finishing.includes(peer.id) ? "Finishing its turn"
    : place && place.state !== "on" && !stands ? placeWords(place) : chat;
  return (
    <li className="ux-connect-team-row">
      <div>
        <b>{name(peer.id)}</b>
        <small>{[place ? PART[place.part] : peer.orchestrator && "Orchestrator", place?.role ?? peer.role, place && accountWords(accounts, place), place && modelWords(catalog, place), place?.byLead && "Joined later", status].filter(Boolean).join(" · ")}</small>
        {peer.orchestrator && <p>{given.length ? `${running} of its tasks open` : "No task given yet"}</p>}
        {task ? (
          <>
            <p className="ux-connect-team-task">{task.text}</p>
            <p>
              {stage}{at != null && ` · ${age(at, now)}${reported(task) ? " ago" : ""}`}
              {others > 0 && ` · ${others} more open`}
            </p>
            {plyloft && <p>Plyloft · {plyloft}</p>}
            {(task.status === "received" || task.status === "accepted" || task.status === "completed" || task.status === "blocked") &&
              <TaskFactLines facts={task.facts ?? facts.tasks[task.id]} ended={reported(task)} name={name} />}
          </>
        ) : tasksFrom(state, peer.id).length > 0 && <p>No task yet</p>}
        {folder && (
          <div className="ux-connect-team-facts">
            <span title={folder.folder}>Folder now · {chatFactWords(folder)}</span>
            {!task?.facts && !facts.tasks[task?.id ?? ""] && sharedWords(folder, name) && <span>{sharedWords(folder, name)}</span>}
          </div>
        )}
      </div>
      <CBtn size="sm" aria-label={`Open chat: ${name(peer.id)}`} onClick={() => onFocus([peer.id])}>Open chat</CBtn>
    </li>
  );
}

const nodeName = (nodes: GraphNode[], id: string) => {
  const node = nodes.find((n) => n.id === id);
  if (!node) return CLOSED_CHAT;
  return node.sessionNumber == null ? node.name : `#${node.sessionNumber} ${node.name}`;
};

/** What a place's chat is called everywhere else: also one that hasn't joined
 *  yet, once its terminal is there. */
export function chatOf(run: TeamRun, slot: RunSlot, nodes: GraphNode[], ws?: string): string {
  if (slot.chat && nodes.some((n) => n.id === slot.chat)) return nodeName(nodes, slot.chat);
  const tile = slot.pty && useTiles.getState().byWorkspace[ws ?? ""]?.tiles.find((t) => (t.ptyId ?? t.wantedPty) === slot.pty);
  if (!tile) return placeName(run, slot);
  const label = teamNameNow(tile) ?? tile.label;
  return tile.sessionNumber == null ? label : `#${tile.sessionNumber} ${label}`;
}

/** Open while a chat still needs its message. Then it is the person's: it
 *  never closes just as the next message is to be copied. */
function StartPart({ lead, several, state, nodes, onFocus }: Pick<Props, "state" | "nodes" | "onFocus"> & {
  lead: ConnectState["nodes"][number]; several: boolean;
}) {
  const [open, setOpen] = useState(() => [lead, ...takersOf(state, lead.id)].some((p) => {
    const node = nodes.find((n) => n.id === p.id);
    return node?.chat !== "working" && node?.chat !== "background" && readiness(state, node, p.id) === "Not listening";
  }));
  return (
    <details className="ux-connect-panel-help" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{several ? `Start or restart the chats of ${nodeName(nodes, lead.id)}` : "Start or restart the chats"}</summary>
      <StartTeam peer={lead} state={state} nodes={nodes} onFocus={onFocus} />
    </details>
  );
}

/** `item`: the task, where that isn't the chat's own. */
export type Waiting = {
  /** Whose row it is, and the same in a few words, for the map and beside its
   *  task. Null: of nobody here. `task`: what it is about. */
  chat: string | null; say: string; task?: string | null;
  /** For the Inbox, where nothing else puts it there. */
  inbox?: string;
  why?: string; key: string; item?: string; who: string; what: string; button: string; open: () => void; second?: { button: string; open: () => void } };

/** All a wake waits for the person with is "send it something, or clear it". */
export const WAITS = "Waits for you";
/** On the chat that plans, for a row whose own chat isn't on the map. */
const ELSEWHERE = "Something waits for you";
/** The first clause: what is the matter, without what to do. */
const short = (what: string) => what.split(/[.:](?: |$)| since /)[0];
/** A box on the map cuts longer words, and what is left has to say that the
 *  person is needed. The row has them in full. */
const brief = (words: string) => (words.length > 20 && !/^(Asks|Needs) /.test(words) ? WAITS : words);

/** The empty tab: the one press that makes a whole team. */
function NoTeam({ onStartTeam }: { onStartTeam: () => void }) {
  return (
    <section className="ux-connect-panel-list" aria-label="Start a team">
      <h3>No team here yet</h3>
      <div className="ux-connect-run-foot">
        <p className="ux-connect-panel-hint">Say what you want done. Plyloft opens the chats, passes the work along and stops at your limits.</p>
        <CBtn onClick={onStartTeam}>Start a team…</CBtn>
        <p className="ux-connect-panel-hint">Or make one from chats already open: in Links, select a chat and choose Make this the orchestrator.</p>
      </div>
    </section>
  );
}

/** Everything that goes on only with the person, once each and most urgent first. */
export function useTeamWaiting({ ws, state, nodes, now, onFocus, onOpen, onReview, listening = NOT_LISTENING, wakeHeld, runAct, onSlot, said }: Props) {
  const run = state.run ?? null;
  const [allowing, setAllowing] = useState(false);
  const [refused, setRefused] = useState("");
  const { seen, see } = useConnectReports();
  const name = (id: string) => nodeName(nodes, id);
  const team = teamOf(state);
  const leads = orchestrators(state);
  const forLead = new Set(runReports(run, state.items));
  const reports = unreadReports(state.items, state.nodes, seen).filter((i) => !forLead.has(i.id));
  // Plyloft follows the chats of a run itself: no message of the person's.
  const placeOf = (id: string) => run?.slots.find((s) => s.chat === id);
  const press = (need: RunNeed, what: NeedPress) => {
    const slot = run?.slots.find((s) => s.slot === need.slot);
    const send = async (action: RunAction) => setRefused((await runAct?.(action)) ?? "");
    if (what === "open" && slot) onSlot?.(slot);
    else if (what === "again" && slot) void send({ op: "slotState", slot: slot.slot, state: slot.chat ? "toMessage" : "toOpen" });
    else if (what === "bring" && slot) void send({ op: "bringBack", slot: slot.slot });
    else if (what === "skip" && slot) void send({ op: "slotState", slot: slot.slot, state: "gone", why: "skipped" });
    else if ((what === "runChecks" || what === "skipChecks") && need.task) void send({ op: "checksOk", task: need.task, ok: what === "runChecks" });
    else if (what === "seeChecks") setAllowing(true);
    else if (what === "read" && need.task) onOpen(need.task);
  };
  const signIns = useClaudeAccountRows();
  const needs = run ? runNeeds(run, signIns) : [];
  const needRows: Waiting[] = needs.map((need) => {
    const slot = run!.slots.find((s) => s.slot === need.slot);
    const who = slot ? chatOf(run!, slot, nodes, ws) : "Your team";
    // A task the person can't open here any more: its chat, if it is there.
    // It isn't free: first the chat, then Try again.
    const now = slot?.state === "held" && need.key.startsWith("place-") ? said?.[slot.slot] : undefined;
    const noTools = slot?.state === "held" && slot.why === "noTools";
    const offered: RunNeed["press"] = noTools && now && now !== NO_TOOLS_NEXT.fresh && now !== NO_TOOLS_NEXT.same ? [{ do: "open", label: "Open chat" }, ...need.press.filter((p) => p.do === "again")] : need.press;
    const presses = offered.flatMap((p) => p.do === "read" && !state.items.some((i) => i.id === need.task)
      ? (slot?.pty ? [{ do: "open" as const, label: "Open chat" }] : []) : p.do === "open" && !slot?.pty && !slot?.chat ? [] : [p]);
    const [first, second] = presses;
    const about = need.key.startsWith("look-") && need.task ? afterOf(run, need.task) : undefined;
    const words = need.key.startsWith("checks-") ? asksChecksWords(need.task ? afterOf(run!, need.task) : undefined)
      : need.key.startsWith("still-") ? WAITS
      : about ? taskWords(run!, about.task, state.items.find((i) => i.id === about.task)?.status, about).words : short(need.what);
    return {
      chat: slot?.chat ?? null, say: brief(words), task: need.task,
      key: need.key, why: slot?.state === "held" ? slot.why ?? undefined : need.key.startsWith("look-") ? need.key.split("-")[2] : undefined, who, what: [need.what, now].filter(Boolean).join(". "), button: first?.label ?? "", open: () => first && press(need, first.do),
      ...(second && { second: { button: second.label, open: () => press(need, second.do) } }),
    };
  });
  const member = (id: string) => team.some((p) => p.id === id);
  const placed = new Set(needs.map((x) => run!.slots.find((s) => s.slot === x.slot && s.state === "held")?.chat).filter(Boolean));
  // Only what a message or an Enter of the person's helps.
  const stuck = (wakeHeld ?? []).filter((h) => placeOf(h.to) && !placed.has(h.to) && (waitsForPerson(h.why) || h.why === "still") &&
    // What it asks has its own row.
    !(h.why === "unclear" && member(h.to) && nodes.find((n) => n.id === h.to)?.attention));
  // One line speaks for those that only stopped listening.
  const quiet = (id: string) => listening.stopped.some((s) => s.id === id);
  const told = listening.stopped.length + listening.soon.length > 0 ? 1 : 0;
  const waiting: Waiting[] = [
    ...needRows,
    ...stuck.map((h) => ({ chat: h.to, say: WAITS, task: null, inbox: short(h.why === "draft" ? SLOT_WAITS.text : h.why === "unclear" ? SLOT_WAITS.unclear : h.words), key: "wake-" + h.to, why: h.why === "draft" ? "text" : undefined, who: name(h.to), what: h.why === "draft" ? SLOT_WAITS.text : h.why === "still" ? h.words : `Something waits for it. ${h.why === "unclear" ? SLOT_WAITS.unclear : h.words}`, item: h.item, button: "Open chat", open: () => onFocus([h.to]) })),
    ...team.flatMap((p) => {
      if (placed.has(p.id)) return [];
      const words = nodes.find((n) => n.id === p.id)?.attention;
      // One question, one name: as a place that is held on it says it.
      const trust = words === tileQuestionWords(p.provider === "Codex" ? "codex" : "claude", "trust");
      return words ? [{ chat: p.id, say: words, key: "ask-" + p.id, why: trust ? "trust" : undefined, who: name(p.id), what: trust ? SLOT_WAITS.trust : words, button: "Open chat", open: () => onFocus([p.id]) }] : [];
    }),
    ...state.items.filter((i) => i.status === "manual" && [i.from, ...i.to].some(member)).map((i) => ({
      chat: i.from, say: "Needs your decision", task: i.id,
      key: i.id, who: name(i.from), what: "Needs your decision", button: "Decide", open: () => onOpen(i.id),
    })),
    ...openProposals(state).map((p) => ({
      chat: p.from, say: brief(proposes(p)),
      key: p.id, who: proposer(p, name), what: proposes(p), button: "Review", open: () => onReview?.(p.id),
    })),
    ...[...reports].sort((a, b) => Number(b.status !== "completed") - Number(a.status !== "completed") || reportedAt(a) - reportedAt(b))
      .map((i) => ({
        chat: i.to[0], say: STAGE[i.status] ?? WAITS, task: i.id,
        key: i.id, who: name(i.to[0]), what: `${STAGE[i.status]} · ${age(reportedAt(i), now)} ago`,
        button: "Read", open: () => onOpen(i.id),
      })),
    ...leads.flatMap((p) => {
      if (placeOf(p.id)) return [];
      const node = nodes.find((n) => n.id === p.id);
      const queued = state.items.filter((i) => i.report && i.status === "sent" && i.to[0] === p.id && !i.received.includes(p.id));
      if (!queued.length || wakesItself(state, wakeHeld ?? [], p.id, queued, now) || quiet(p.id) || node?.attention || node?.chat === "working" || isListening(state, p.id)) return [];
      return [{
        chat: p.id, say: "Has a report waiting",
        key: "report-" + p.id, who: name(p.id), button: "Open chat", open: () => onFocus([p.id]),
        what: "Has a report to pick up and isn’t listening. Send it the orchestrator message",
      }];
    }),
    ...team.flatMap((p) => {
      if (placeOf(p.id)) return [];
      const node = nodes.find((n) => n.id === p.id);
      const open = openTasksOf(state, p.id);
      if (!open.length || quiet(p.id) || node?.attention || isListening(state, p.id)) return [];
      // One it has already doesn't hide that a new one can't reach it.
      const queued = open.every((t) => t.status === "sent") ||
        (open.some((t) => t.status === "sent") && needsMessage(state, wakeHeld ?? [], p.id));
      // At work, a message would only wait behind it.
      if (queued ? node?.chat === "working" || wakesItself(state, wakeHeld ?? [], p.id, open, now) : node?.chat !== "yourTurn") return [];
      return [{
        chat: p.id, say: queued ? "Has a task waiting" : WAITS,
        key: "idle-" + p.id, who: name(p.id), button: "Open chat", open: () => onFocus([p.id]),
        what: queued ? "Has a task waiting and isn’t listening. Send it the tasks message" : "At its prompt with a task still open",
      }];
    }),
  ];
  // One for each chat that has a row, so that the map can't leave one out.
  const here = (id: string | null) => !!id && nodes.some((n) => n.id === id);
  const plans = run?.slots.find((s) => s.part === "lead")?.chat ?? null;
  const all: Call[] = [
    // What its terminal asks stands on its box before anything else.
    ...[...waiting].sort((a, b) => Number(b.key.startsWith("ask-")) - Number(a.key.startsWith("ask-"))).flatMap((w) => (here(w.chat) ? [{ chat: w.chat!, task: w.task ?? w.item ?? null, say: w.say }] : [])),
    ...listening.stopped.map((s) => ({ chat: s.id, task: null, say: "Stopped listening" })),
    ...listening.soon.map((s) => ({ chat: s.id, task: null, say: "Stops listening soon" })),
    ...waiting.flatMap((w) => (!here(w.chat) && plans ? [{ chat: plans, task: null, say: w.key === "allow" ? w.say : ELSEWHERE }] : [])),
  ];
  const calls = all.filter((c, i) => all.findIndex((x) => x.chat === c.chat) === i);
  return { waiting, calls, told, reports, see, refused, allowing, setAllowing };
}

export function TeamView(props: Props) {
  const { ws, shown = false, state, nodes, now, onFocus, listening = NOT_LISTENING, onListen, act, busy, wakeHeld, onStartTeam, onSlot, onOpenCopies } = props;
  const run = state.run ?? null;
  const facts = useTeamFacts(ws, shown);
  const accounts = useClaudeAccountRows();
  const catalog = useModelCatalog();
  const name = (id: string) => nodeName(nodes, id);
  const team = teamOf(state);
  const leads = orchestrators(state);
  const placeOf = (id: string) => run?.slots.find((s) => s.chat === id);
  const { waiting, calls, told, reports, see, refused, allowing, setAllowing } = useTeamWaiting(props);
  const away = (run?.slots ?? []).filter((s) => !s.chat || !team.some((p) => p.id === s.chat));
  const byHand = leads.filter((lead) => !placeOf(lead.id) && takersOf(state, lead.id).length > 0);
  if (!run && !leads.length && onStartTeam) return <NoTeam onStartTeam={onStartTeam} />;
  return (
    <>
      <section className="ux-connect-panel-list" aria-label="Waits for you">
        <div className="ux-connect-section-title">
          <h3>Waits for you{waiting.length + told > 0 && ` · ${waiting.length + told}`}</h3>
          {reports.length > 1 && <CBtn size="sm" onClick={() => see(reports.map((i) => i.id))}>Mark reports as read</CBtn>}
        </div>
        <ul className="ux-connect-team-rows">
            {onListen && <ListeningRow listening={listening} name={name} onListen={onListen} />}
            {waiting.map((w) => (
              <li key={w.key} className="ux-connect-team-row" data-run-need={w.key} data-run-why={w.why}>
                <span><b>{w.who}</b><small>{w.what}</small></span>
                {(w.button || w.second) && <span className="ux-connect-earlier-actions">
                  {w.button && <CBtn size="sm" aria-label={`${w.button}: ${w.who}`} onClick={w.open}>{w.button}</CBtn>}
                  {w.second && <CBtn size="sm" aria-label={`${w.second.button}: ${w.who}`} onClick={w.second.open}>{w.second.button}</CBtn>}
                </span>}
              </li>
            ))}
        </ul>
        {refused && <p role="alert" className="ux-connect-panel-hint">{refused}</p>}
        {!waiting.length && !told && <p className="ux-connect-panel-hint">Nothing waits for you in this team.</p>}
      </section>
      <section className="ux-connect-panel-list" aria-label="Team">
        <h3>Team</h3>
        <ul className="ux-connect-team-rows">
          {team.map((p) => <Member key={p.id} peer={p} call={calls.find((c) => c.chat === p.id)} state={state} nodes={nodes} facts={facts} now={now} onFocus={onFocus} />)}
          {away.map((s) => (
            <li key={s.slot} className="ux-connect-team-row">
              <div>
                <b>{chatOf(run!, s, nodes, ws)}</b>
                <small>{[PART[s.part], s.role, accountWords(accounts, s), modelWords(catalog, s), s.byLead && "Joined later", run!.state === "finished" ? "Not open" : placeWords(s)].filter(Boolean).join(" · ")}</small>
              </div>
              {s.pty && s.state !== "gone" && onSlot && <CBtn size="sm" aria-label={`Open chat: ${chatOf(run!, s, nodes, ws)}`} onClick={() => onSlot(s)}>Open chat</CBtn>}
            </li>
          ))}
        </ul>
        <p className="ux-connect-panel-hint">
          States and reports are the chat’s own word. Plyloft reads the folder each chat was opened in, without the files git ignores. Neither says that the work is right.
        </p>
      </section>
      {run && onOpenCopies && (
        <section className="ux-connect-panel-list" aria-label="Where the work is">
          <h3>Where the work is</h3>
          <RunCopies ws={ws ?? ""} run={run} name={(s) => chatOf(run, s, nodes, ws)} onOpenCopies={onOpenCopies} />
        </section>
      )}
      {allowing && <ChecksSheet ws={ws ?? ""} onClose={() => setAllowing(false)} />}
      {act && byHand.length > 0 && (
        <section className="ux-connect-panel-list" aria-label="Wake stopped chats">
          <h3>Wake stopped chats</h3>
          <ul className="ux-connect-team-rows">
            {byHand.map((lead) => (
              <WakingRow key={lead.id} lead={lead.id} who={name(lead.id)} waking={state.waking?.[lead.id]} held={wakeHeld} name={name} act={act} busy={busy} />
            ))}
          </ul>
          <p className="ux-connect-panel-hint">
            When a task waits for a chat that stopped, or a report waits for the orchestrator, Plyloft types one fixed sentence there and sends it, only at an empty prompt. A task and its report count as one wake. Each can start a chat once, and that uses your plan. Ends when Plyloft quits.
          </p>
        </section>
      )}
      {byHand.map((lead) => (
        <StartPart key={lead.id} lead={lead} several={leads.length > 1} state={state} nodes={nodes} onFocus={onFocus} />
      ))}
    </>
  );
}
