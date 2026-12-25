import type { ConnectState, Item, TeamFacts } from "../../lib/connectIpc";
import { chatFactWords, sharedWords, taskFactWords, taskPlaceWords, useTeamFacts } from "../../lib/connectFacts";
import { requestAge } from "../../lib/connectActivity";
import { isListening, openTasksOf, orchestrators, takersOf, taskOpen, tasksFrom, teamOf } from "../../lib/connectTeam";
import { reported, reportedAt, useConnectReports } from "../../store/connectReports";
import { CBtn } from "../ux";
import type { GraphNode } from "./Graph";
import { StartTeam } from "./StartTeam";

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
};

const STAGE: Partial<Record<Item["status"], string>> = {
  sent: "Queued", received: "Received", accepted: "Working on it",
  completed: "Reported completed", blocked: "Reported blocked", declined: "Declined",
  cancelled: "Cancelled", expired: "Expired", uncertain: "Receipt uncertain",
};
const CHAT: Record<string, string> = { working: "Working", yourTurn: "At its prompt", usageLimit: "At its usage limit" };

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

function Member({ peer, state, nodes, facts, now, onFocus }: Omit<Props, "ws" | "shown" | "onOpen"> & {
  peer: ConnectState["nodes"][number]; facts: TeamFacts;
}) {
  const node = nodes.find((n) => n.id === peer.id);
  const name = (id: string) => nodeName(nodes, id);
  const open = openTasksOf(state, peer.id);
  // Newest first in the room, so this is the last one it closed.
  const task = open[0] ?? state.items.find((i) => i.kind === "task" && i.to[0] === peer.id);
  const at = task && since(task);
  const chat = node?.attention || (isListening(state, peer.id) ? "Listening" : CHAT[node?.chat ?? ""]);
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
      <CBtn size="sm" aria-label={`Open ${name(peer.id)}`} onClick={() => onFocus([peer.id])}>Open chat</CBtn>
    </li>
  );
}

const nodeName = (nodes: GraphNode[], id: string) => {
  const node = nodes.find((n) => n.id === id);
  if (!node) return "Former session";
  return node.sessionNumber == null ? node.name : `#${node.sessionNumber} ${node.name}`;
};

type Waiting = { key: string; who: string; what: string; button: string; open: () => void };

export function TeamView({ ws, shown = false, state, nodes, now, onFocus, onOpen }: Props) {
  const facts = useTeamFacts(ws, shown);
  const { seen, see } = useConnectReports();
  const name = (id: string) => nodeName(nodes, id);
  const team = teamOf(state);
  const leads = orchestrators(state);
  const reports = state.items.filter((i) => reported(i) && !seen.has(i.id));
  const waiting: Waiting[] = [
    ...team.flatMap((p) => {
      const words = nodes.find((n) => n.id === p.id)?.attention;
      return words ? [{ key: "ask-" + p.id, who: name(p.id), what: words, button: "Open chat", open: () => onFocus([p.id]) }] : [];
    }),
    ...state.items.filter((i) => i.status === "manual").map((i) => ({
      key: i.id, who: name(i.from), what: "Needs your decision", button: "Decide", open: () => onOpen(i.id),
    })),
    ...[...reports].sort((a, b) => Number(b.status !== "completed") - Number(a.status !== "completed") || reportedAt(a) - reportedAt(b))
      .map((i) => ({
        key: i.id, who: name(i.to[0]), what: `${STAGE[i.status]} · ${age(reportedAt(i), now)} ago`,
        button: "Read", open: () => onOpen(i.id),
      })),
    ...team.flatMap((p) => {
      const node = nodes.find((n) => n.id === p.id);
      const open = openTasksOf(state, p.id);
      if (!open.length || node?.attention || isListening(state, p.id)) return [];
      const queued = open.every((t) => t.status === "sent");
      if (!queued && node?.chat !== "yourTurn") return [];
      return [{
        key: "idle-" + p.id, who: name(p.id), button: "Open chat", open: () => onFocus([p.id]),
        what: queued ? "Has a task waiting and isn’t listening. Send it the tasks message" : "At its prompt with a task still open",
      }];
    }),
  ];
  const quiet = leads.some((l) => takersOf(state, l.id).some((w) => !isListening(state, w.id) && !openTasksOf(state, w.id).length));
  return (
    <>
      <section className="ux-connect-panel-list" aria-label="Waits for you">
        <div className="ux-connect-section-title">
          <h3>Waits for you{waiting.length > 0 && ` · ${waiting.length}`}</h3>
          {reports.length > 1 && <CBtn size="sm" onClick={() => see(reports.map((i) => i.id))}>Mark reports as read</CBtn>}
        </div>
        {waiting.length ? (
          <ul className="ux-connect-team-rows">
            {waiting.map((w) => (
              <li key={w.key} className="ux-connect-team-row">
                <span><b>{w.who}</b><small>{w.what}</small></span>
                <CBtn size="sm" aria-label={`${w.button}: ${w.who}`} onClick={w.open}>{w.button}</CBtn>
              </li>
            ))}
          </ul>
        ) : <p className="ux-connect-panel-hint">Nothing waits for you in this team.</p>}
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
      {leads.map((lead) => takersOf(state, lead.id).length > 0 && (
        <details key={lead.id} className="ux-connect-panel-help" open={quiet || undefined}>
          <summary>{leads.length > 1 ? `Start or restart the chats of ${name(lead.id)}` : "Start or restart the chats"}</summary>
          <StartTeam peer={lead} state={state} nodes={nodes} onFocus={onFocus} />
        </details>
      ))}
    </>
  );
}
