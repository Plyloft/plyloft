import { useState } from "react";
import type { ConnectAction, ConnectState, Item, TeamFacts } from "../../lib/connectIpc";
import { chatFactWords, sharedWords, taskFactWords, taskPlaceWords, useTeamFacts } from "../../lib/connectFacts";
import { requestAge } from "../../lib/connectActivity";
import { CLOSED_CHAT, isListening, openProposals, openTasksOf, orchestrators, proposer, proposes, takersOf, taskOpen, tasksFrom, teamOf } from "../../lib/connectTeam";
import { reported, reportedAt, unreadReports, useConnectReports } from "../../store/connectReports";
import { CBtn } from "../ux";
import { clock, NOT_LISTENING, type TeamListening } from "../../lib/connectListening";
import { needsMessage, wakesItself } from "../../lib/connectWaking";
import type { GraphNode } from "./Graph";
import { ListeningRow, type NotStarted } from "./Listening";
import { readiness, StartTeam } from "./StartTeam";
import { WINDOWS_NO_WAKING } from "../../lib/connectWindows";
import { isWindows } from "../../lib/platform";
import { WakingRow, type WakeHeld } from "./Waking";

type Props = {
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

const STAGE: Partial<Record<Item["status"], string>> = {
  sent: "Queued", received: "Received", accepted: "Working on it",
  completed: "Reported completed", blocked: "Reported blocked", declined: "Declined",
  cancelled: "Cancelled", expired: "Expired", uncertain: "Receipt uncertain",
};
const CHAT: Record<string, string> = { working: "Working", yourTurn: "At its prompt", usageLimit: "At its usage limit" };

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

function Member({ peer, state, nodes, facts, now, onFocus }: Omit<Props, "ws" | "shown" | "onOpen" | "onReview" | "listening" | "onListen" | "act" | "busy" | "wakeHeld"> & {
  peer: ConnectState["nodes"][number]; facts: TeamFacts;
}) {
  const node = nodes.find((n) => n.id === peer.id);
  const name = (id: string) => nodeName(nodes, id);
  const open = openTasksOf(state, peer.id);
  // Newest first in the room, so this is the last one it closed.
  const task = open[0] ?? state.items.find((i) => i.kind === "task" && i.to[0] === peer.id);
  const at = task && since(task);
  const chat = node?.attention || (isListening(state, peer.id) ? until(state, peer.id) : CHAT[node?.chat ?? ""]);
  const folder = facts.chats[peer.id];
  const given = peer.orchestrator ? state.items.filter((i) => i.kind === "task" && i.from === peer.id) : [];
  const running = given.filter(taskOpen).length;
  return (
    <li className="ux-connect-team-row">
      <div>
        <b>{name(peer.id)}</b>
        <small>{[peer.orchestrator && "Orchestrator", peer.role, chat].filter(Boolean).join(" · ")}</small>
        {peer.orchestrator && <p>{given.length ? `${running} of its tasks open` : "No task given yet"}</p>}
        {task ? (
          <>
            <p className="ux-connect-team-task">{task.text}</p>
            <p>
              {STAGE[task.status]}{at != null && ` · ${age(at, now)}${reported(task) ? " ago" : ""}`}
              {open.length > 1 && ` · ${open.length - 1} more open`}
            </p>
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

/** Open while a chat still needs its message. Then it is the person's: it
 *  never closes just as the next message is to be copied. */
function StartPart({ lead, several, state, nodes, onFocus }: Pick<Props, "state" | "nodes" | "onFocus"> & {
  lead: ConnectState["nodes"][number]; several: boolean;
}) {
  const [open, setOpen] = useState(() => [lead, ...takersOf(state, lead.id)].some((p) => {
    const node = nodes.find((n) => n.id === p.id);
    return node?.chat !== "working" && readiness(state, node, p.id) === "Not listening";
  }));
  return (
    <details className="ux-connect-panel-help" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{several ? `Start or restart the chats of ${nodeName(nodes, lead.id)}` : "Start or restart the chats"}</summary>
      <StartTeam peer={lead} state={state} nodes={nodes} onFocus={onFocus} />
    </details>
  );
}

type Waiting = { key: string; who: string; what: string; button: string; open: () => void };

export function TeamView({ ws, shown = false, state, nodes, now, onFocus, onOpen, onReview, listening = NOT_LISTENING, onListen, act, busy, wakeHeld }: Props) {
  const facts = useTeamFacts(ws, shown);
  const { seen, see } = useConnectReports();
  const name = (id: string) => nodeName(nodes, id);
  const team = teamOf(state);
  const leads = orchestrators(state);
  const reports = unreadReports(state.items, state.nodes, seen);
  // One line speaks for those that only stopped listening.
  const quiet = (id: string) => listening.stopped.some((s) => s.id === id);
  const told = listening.stopped.length + listening.soon.length > 0 ? 1 : 0;
  const member = (id: string) => team.some((p) => p.id === id);
  const waiting: Waiting[] = [
    ...team.flatMap((p) => {
      const words = nodes.find((n) => n.id === p.id)?.attention;
      return words ? [{ key: "ask-" + p.id, who: name(p.id), what: words, button: "Open chat", open: () => onFocus([p.id]) }] : [];
    }),
    ...state.items.filter((i) => i.status === "manual" && [i.from, ...i.to].some(member)).map((i) => ({
      key: i.id, who: name(i.from), what: "Needs your decision", button: "Decide", open: () => onOpen(i.id),
    })),
    ...openProposals(state).map((p) => ({
      key: p.id, who: proposer(p, name), what: proposes(p), button: "Review", open: () => onReview?.(p.id),
    })),
    ...[...reports].sort((a, b) => Number(b.status !== "completed") - Number(a.status !== "completed") || reportedAt(a) - reportedAt(b))
      .map((i) => ({
        key: i.id, who: name(i.to[0]), what: `${STAGE[i.status]} · ${age(reportedAt(i), now)} ago`,
        button: "Read", open: () => onOpen(i.id),
      })),
    ...leads.flatMap((p) => {
      const node = nodes.find((n) => n.id === p.id);
      const queued = state.items.filter((i) => i.report && i.status === "sent" && i.to[0] === p.id && !i.received.includes(p.id));
      if (!queued.length || wakesItself(state, wakeHeld ?? [], p.id, queued, now) || quiet(p.id) || node?.attention || node?.chat === "working" || isListening(state, p.id)) return [];
      return [{
        key: "report-" + p.id, who: name(p.id), button: "Open chat", open: () => onFocus([p.id]),
        what: "Has a report to pick up and isn’t listening. Send it the orchestrator message",
      }];
    }),
    ...team.flatMap((p) => {
      const node = nodes.find((n) => n.id === p.id);
      const open = openTasksOf(state, p.id);
      if (!open.length || quiet(p.id) || node?.attention || isListening(state, p.id)) return [];
      // One it has already doesn't hide that a new one can't reach it.
      const queued = open.every((t) => t.status === "sent") ||
        (open.some((t) => t.status === "sent") && needsMessage(state, wakeHeld ?? [], p.id));
      // At work, a message would only wait behind it.
      if (queued ? node?.chat === "working" || wakesItself(state, wakeHeld ?? [], p.id, open, now) : node?.chat !== "yourTurn") return [];
      return [{
        key: "idle-" + p.id, who: name(p.id), button: "Open chat", open: () => onFocus([p.id]),
        what: queued ? "Has a task waiting and isn’t listening. Send it the tasks message" : "At its prompt with a task still open",
      }];
    }),
  ];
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
              <li key={w.key} className="ux-connect-team-row">
                <span><b>{w.who}</b><small>{w.what}</small></span>
                <CBtn size="sm" aria-label={`${w.button}: ${w.who}`} onClick={w.open}>{w.button}</CBtn>
              </li>
            ))}
        </ul>
        {!waiting.length && !told && <p className="ux-connect-panel-hint">Nothing waits for you in this team.</p>}
      </section>
      <section className="ux-connect-panel-list" aria-label="Team">
        <h3>Team</h3>
        <ul className="ux-connect-team-rows">
          {team.map((p) => <Member key={p.id} peer={p} state={state} nodes={nodes} facts={facts} now={now} onFocus={onFocus} />)}
        </ul>
        <p className="ux-connect-panel-hint">
          States and reports are the chat’s own word. Plyloft reads the folder each chat was opened in, without the files git ignores. Neither says that the work is right.
        </p>
      </section>
      {act && leads.some((lead) => takersOf(state, lead.id).length > 0) && (
        <section className="ux-connect-panel-list" aria-label="Wake stopped chats">
          <h3>Wake stopped chats</h3>
          {isWindows() ? <p className="ux-connect-panel-hint">{WINDOWS_NO_WAKING} When a task or a report waits, open that chat and ask it to use Connect.</p> : (<>
          <ul className="ux-connect-team-rows">
            {leads.map((lead) => takersOf(state, lead.id).length > 0 && (
              <WakingRow key={lead.id} lead={lead.id} who={name(lead.id)} waking={state.waking?.[lead.id]} held={wakeHeld} name={name} act={act} busy={busy} />
            ))}
          </ul>
          <p className="ux-connect-panel-hint">
            When a task waits for a chat that stopped, or a report waits for the orchestrator, Plyloft types one fixed sentence there and sends it, only at an empty prompt. A task and its report count as one wake. Each can start a chat once, and that uses your plan. Ends when Plyloft quits.
          </p>
          </>)}
        </section>
      )}
      {leads.map((lead) => takersOf(state, lead.id).length > 0 && (
        <StartPart key={lead.id} lead={lead} several={leads.length > 1} state={state} nodes={nodes} onFocus={onFocus} />
      ))}
    </>
  );
}
