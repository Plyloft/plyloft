import type { ConnectState } from "../../lib/connectIpc";
import { CLOSED_CHAT, isListening, openTasksOf, orchestratorInstructions, takersOf, taskInstructions } from "../../lib/connectTeam";
import { CopyButton } from "../CopyButton";
import { CBtn } from "../ux";
import type { GraphNode } from "./Graph";

type Peer = ConnectState["nodes"][number];
type Props = {
  peer: Peer;
  state: ConnectState;
  nodes: GraphNode[];
  onFocus: (ids: string[]) => void;
};

/** More side by side leave no room to read a terminal. */
const TOGETHER = 3;
export const WAIT = "After 35 minutes with nothing new a chat stops listening. Team says so before and after, and one press starts it again.";

/** One word on whether a chat still needs its message. */
export function readiness(state: ConnectState, node: GraphNode | undefined, id: string): string {
  if (node?.attention) return node.attention;
  if (openTasksOf(state, id).some((t) => t.status !== "sent")) return "Has a task";
  return isListening(state, id) ? "Listening" : "Not listening";
}

/** Starting a team in one place: one message for every chat that takes tasks,
 *  one for the orchestrator. Copying and sending stay the person's. */
export function StartTeam({ peer, state, nodes, onFocus }: Props) {
  const workers = takersOf(state, peer.id);
  const nodeOf = (id: string) => nodes.find((n) => n.id === id);
  const named = (id: string) => {
    const node = nodeOf(id);
    return node ? (node.sessionNumber == null ? node.name : `#${node.sessionNumber} ${node.name}`) : CLOSED_CHAT;
  };
  const row = (id: string) => (
    <li key={id} className="ux-connect-team-row">
      <span>
        <b>{named(id)}</b>
        <small>{readiness(state, nodeOf(id), id)}</small>
      </span>
      <CBtn size="sm" aria-label={`Open chat: ${named(id)}`} onClick={() => onFocus([id])}>Open chat</CBtn>
    </li>
  );
  const waiting = workers.filter((w) => readiness(state, nodeOf(w.id), w.id) === "Not listening").map((w) => w.id);
  const next = waiting.slice(0, TOGETHER);
  if (!workers.length) return null;
  return (
    <div className="ux-connect-team-start" role="group" aria-label="Start the team">
      <p>
        <b>1. The chats that take tasks.</b> The same message for all: send it once in each. It allows the chat to take tasks.
      </p>
      <div className="ux-connect-actions">
        <CopyButton size="sm" label="Copy tasks message" announce="Tasks message copied" text={taskInstructions} />
        {next.length > 1 && (
          <CBtn size="sm" onClick={() => onFocus(next)}>
            {next.length < waiting.length ? `Open the next ${next.length}` : `Open all ${next.length}`}
          </CBtn>
        )}
      </div>
      <ul className="ux-connect-team-rows" aria-label="Chats that take tasks">{workers.map((w) => row(w.id))}</ul>
      <p><b>2. The orchestrator.</b> Then its own message, and what you want done.</p>
      <div className="ux-connect-actions">
        <CopyButton size="sm" label="Copy orchestrator message" announce="Orchestrator message copied" text={orchestratorInstructions} />
      </div>
      <ul className="ux-connect-team-rows" aria-label="Orchestrator chat">{row(peer.id)}</ul>
      <p className="ux-connect-panel-hint">A chat waits in an open turn, which uses your plan. {WAIT} Its own permission prompts still apply.</p>
    </div>
  );
}

/** The same two messages beside the chats they are for, while those are open
 *  in Focus: no way back to the canvas in between. */
export function FocusMessages({ state, nodes, ids }: Pick<Props, "state" | "nodes"> & { ids: string[] }) {
  const takes = ids.filter((id) => state.nodes.some((p) => p.orchestrator && takersOf(state, p.id).some((w) => w.id === id)));
  const leads = state.nodes.some((p) => p.orchestrator && ids.includes(p.id) && takersOf(state, p.id).length > 0);
  if (!takes.length && !leads) return null;
  const heard = takes.filter((id) => ["Listening", "Has a task"].includes(readiness(state, nodes.find((n) => n.id === id), id))).length;
  return (
    <>
      {takes.length > 0 && <>
        <span className="ux-connect-focus-count" role="status">{heard} of {takes.length} listening or at work</span>
        <CopyButton size="sm" label="Copy tasks message" announce="Tasks message copied" text={taskInstructions} />
      </>}
      {leads && <CopyButton size="sm" label="Copy orchestrator message" announce="Orchestrator message copied" text={orchestratorInstructions} />}
    </>
  );
}
