import { useEffect, useId, useRef, useState } from "react";
import type { ConnectAction, ConnectState } from "../../lib/connectIpc";
import { CLOSED_CHAT, approvalLimits, between, canJoinTeam, orchestrators, taskInstructions, tasksFrom } from "../../lib/connectTeam";
import { CopyButton } from "../CopyButton";
import { CBtn, CheckLine, TextField } from "../ux";
import type { GraphNode } from "./Graph";
import { StartTeam, WAIT } from "./StartTeam";

type Peer = ConnectState["nodes"][number];
type Props = {
  peer: Peer;
  state: ConnectState;
  nodes: GraphNode[];
  busy: boolean;
  act: (action: ConnectAction) => Promise<boolean>;
  onSelect: (id: string) => void;
  onFocus: (ids: string[]) => void;
};
/** Ticked: linked, and takes tasks. */
type Choice = boolean;

const LIMIT = 16;
const chatName = (nodes: GraphNode[], id: string) => {
  const node = nodes.find((n) => n.id === id);
  if (!node) return CLOSED_CHAT;
  return node.sessionNumber == null ? node.name : `#${node.sessionNumber} ${node.name}`;
};
const list = (names: string[]) => names.join(", ");

/** The one step that names an orchestrator, and later changes its chats.
 *  Nothing is ticked for the person, and links that exist are kept. */
function TeamStep({ peer, state, nodes, busy, act, onSelect, done, onCancel }: Omit<Props, "onFocus"> & { done: () => void; /** On the Wall: the sheet closes. */ onCancel?: () => void }) {
  const field = useId();
  const [topic, setTopic] = useState("Team work");
  const [topicOpen, setTopicOpen] = useState(false);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const rows = state.nodes.filter((p) => p.id !== peer.id && canJoinTeam(p)).map((p) => {
    const edge = state.edges.find((e) => between(e, peer.id, p.id));
    const before = edge?.tasksTo === p.id;
    const tasks = (choices[p.id] ?? before) && (!edge || edge.both);
    return { p, edge, before, tasks, link: !!edge || tasks };
  });
  const left = state.nodes.filter((p) => p.id !== peer.id && !canJoinTeam(p));
  const chosen = rows.filter((r) => r.link);
  const added = chosen.filter((r) => !r.edge).length;
  const stopped = rows.filter((r) => r.before && !r.tasks).map((r) => r.p.id);
  const cancelled = state.items.filter((i) => i.kind === "task" && i.from === peer.id && stopped.includes(i.to[0]) &&
    ["sent", "received", "accepted"].includes(i.status)).length;
  // A task route runs one way. Taking tasks from here ends the other one.
  const turned = rows.filter((r) => r.tasks && r.edge?.tasksTo === peer.id).map((r) => r.p.id);
  const turnedTasks = state.items.filter((i) => i.kind === "task" && i.to[0] === peer.id && turned.includes(i.from) &&
    ["sent", "received", "accepted"].includes(i.status)).length;
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>("input:not(:disabled), button:not(:disabled)")?.focus();
  }, []);
  const tooLong = new TextEncoder().encode(topic.trim()).length > 180;
  const change = (id: string, next: Choice) => setChoices((c) => ({ ...c, [id]: next }));
  const makes = added ? ` and create ${added} ${added === 1 ? "link" : "links"}` : "";
  return (
    <form ref={form} className="ux-connect-team" onSubmit={async (e) => {
      e.preventDefault();
      if (busy || !topic.trim() || tooLong || chosen.length > LIMIT) return;
      // It may be shown only because nothing is linked yet. Its links must not
      // take it, and the message to copy, off the panel.
      onSelect(peer.id);
      if (await act({
        op: "orchestrate", id: peer.id, topic: topic.trim(),
        links: chosen.map((r) => ({ id: r.p.id, tasks: r.tasks })),
      })) done();
    }}>
      <p className="ux-connect-panel-hint">
        Tick the chats that take tasks. Each gets a two-way link if it has none, and you still decide after reviews.
        A chat starts taking tasks only when you send it the message shown next.
      </p>
      <ul className="ux-connect-team-chats" aria-label="Chats that take tasks">
        {rows.map(({ p, edge, link, tasks }) => (
          <li key={p.id}>
            <CheckLine checked={tasks} disabled={edge ? !edge.both : !link && chosen.length >= LIMIT}
              hint={!edge ? p.provider : edge.both ? `${p.provider} · Already linked` : "One-way link. Make it two-way with Edit rules first."}
              onChange={(on) => change(p.id, on)}>
              {chatName(nodes, p.id)}
            </CheckLine>
          </li>
        ))}
      </ul>
      {!rows.length && <p className="ux-connect-panel-hint">No other chat has Connect tools yet. You can link chats later.</p>}
      {left.length > 0 && (
        <p className="ux-connect-panel-hint">Not available now: {list(left.map((p) => chatName(nodes, p.id)))}.</p>
      )}
      {added > 0 && (
        <details className="ux-connect-panel-help" open={topicOpen || tooLong || !topic.trim()}
          onToggle={(e) => setTopicOpen(e.currentTarget.open)}>
          <summary>Topic · {topic.trim() || "none yet"}</summary>
          <label htmlFor={field}>Topic of the new links</label>
          <TextField id={field} wide value={topic} maxLength={180} onChange={(next) => { setTopic(next); setTopicOpen(true); }} />
          {tooLong && <p role="alert">Shorten the topic to 180 bytes.</p>}
        </details>
      )}
      {chosen.length > LIMIT && <p className="ux-connect-panel-hint">One orchestrator can have up to {LIMIT} chats here. Disconnect one first.</p>}
      {cancelled > 0 && (
        <p className="ux-connect-panel-hint">
          Saving cancels {cancelled} open {cancelled === 1 ? "task" : "tasks"} for {list(stopped.map((id) => chatName(nodes, id)))}.
        </p>
      )}
      {turned.length > 0 && (
        <p className="ux-connect-panel-hint">
          {list(turned.map((id) => chatName(nodes, id)))} will no longer give tasks to this chat.
          {turnedTasks > 0 && ` ${turnedTasks} open ${turnedTasks === 1 ? "task is" : "tasks are"} cancelled.`}
        </p>
      )}
      <div className="ux-connect-actions">
        <CBtn type="button" onClick={onCancel ?? done}>Cancel</CBtn>
        <CBtn type="submit" tone="strong" disabled={busy || !topic.trim() || tooLong || chosen.length > LIMIT}>
          {peer.orchestrator ? `Save${makes}` : `${onCancel ? "Let it give tasks" : "Make orchestrator"}${makes}`}
        </CBtn>
      </div>
    </form>
  );
}

/** A chat's part in the team, in its panel. On Mac and Windows, like the tools. */
export function OrchestratorSection({ peer, state, nodes, busy, act, onSelect, onFocus, onCancel }: Props & { /** Asked for already, in a sheet of its own. */ onCancel?: () => void }) {
  const [editing, setEditing] = useState(!!onCancel && !peer.orchestrator);
  const [stopping, setStopping] = useState(false);
  // The step closes under the focus. Give it back to what opened it.
  const opener = useRef<HTMLDivElement>(null);
  const summary = useRef<HTMLElement>(null);
  const giveBack = useRef(false);
  useEffect(() => {
    if (editing || !giveBack.current) return;
    giveBack.current = false;
    (summary.current ?? opener.current?.querySelector<HTMLElement>("button:last-of-type"))?.focus();
  }, [editing]);
  if (state.paused || !canJoinTeam(peer)) return null;
  const limits = approvalLimits(state, peer.id, Date.now());
  const done = () => { giveBack.current = true; setEditing(false); };
  const step = <TeamStep peer={peer} state={state} nodes={nodes} busy={busy} act={act} onSelect={onSelect} done={done} onCancel={peer.orchestrator ? undefined : onCancel} />;
  const givers = tasksFrom(state, peer.id);
  // An orchestrator can take tasks from another one. Each part has its message.
  const taking = givers.length > 0 && (
    <section className="ux-connect-team" aria-label="Tasks for this chat">
      <strong>Takes tasks from {list(givers.map((p) => chatName(nodes, p.id)))}</strong>
      <p className="ux-connect-panel-hint">
        Send this message once in the chat to allow it. It is the same for every chat that takes tasks. The chat waits for tasks in an open turn, which uses your plan. {WAIT} Its own permission prompts still apply.
      </p>
      <div className="ux-connect-actions">
        <CopyButton size="sm" label="Copy tasks message" announce="Tasks message copied" text={taskInstructions} />
        <CBtn size="sm" onClick={() => onFocus([peer.id])}>Open chat</CBtn>
      </div>
    </section>
  );
  if (peer.orchestrator) {
    const linked = state.edges.filter((e) => e.from === peer.id || e.to === peer.id)
      .map((e) => ({ edge: e, id: e.from === peer.id ? e.to : e.from }));
    const workers = linked.filter(({ edge, id }) => edge.tasksTo === id);
    const others = state.nodes.filter((p) => p.id !== peer.id && canJoinTeam(p) && !linked.some((l) => l.id === p.id));
    const open = state.items.filter((i) => i.kind === "task" && i.from === peer.id &&
      ["sent", "received", "accepted"].includes(i.status)).length;
    return (<>
      <section className="ux-connect-team" aria-label="Orchestrator">
        <strong>Orchestrator</strong>
        <p className="ux-connect-panel-hint">
          {workers.length
            ? `Takes tasks: ${list(workers.map((w) => chatName(nodes, w.id)))}.`
            : "No linked chat takes tasks yet."}
          {" "}It sees who is working or waiting. {limits}
        </p>
        {editing ? step : (
          <>
            {others.length > 0 && (
              <p className="ux-connect-panel-hint">Not linked: {list(others.map((p) => chatName(nodes, p.id)))}.</p>
            )}
            <div className="ux-connect-actions" ref={opener}>
              <CBtn size="sm" onClick={() => { setStopping(false); setEditing(true); }}>Choose chats…</CBtn>
            </div>
            <StartTeam peer={peer} state={state} nodes={nodes} onFocus={onFocus} />
            {stopping ? (
              <div className="ux-connect-actions" role="group" aria-label="Stop orchestrating">
                <span className="ux-connect-panel-hint">
                  The links stay. {open > 0 ? `${open} open ${open === 1 ? "task is" : "tasks are"} cancelled.` : "It can’t assign tasks any more."}
                </span>
                <CBtn size="sm" onClick={() => setStopping(false)}>Keep</CBtn>
                <CBtn size="sm" tone="danger" disabled={busy} onClick={async () => {
                  if (await act({ op: "stopOrchestrating", id: peer.id })) setStopping(false);
                }}>Stop orchestrating</CBtn>
              </div>
            ) : (
              <div className="ux-connect-actions">
                <CBtn size="sm" onClick={() => setStopping(true)}>Stop being the orchestrator…</CBtn>
              </div>
            )}
          </>
        )}
      </section>
      {taking}
    </>);
  }
  const leads = orchestrators(state);
  const says = leads.length
    ? `${list(leads.map((p) => chatName(nodes, p.id)))} already has this role. One orchestrator is usually enough.`
    : `It gives tasks to the chats you choose and collects their reports. ${limits}`;
  if (onCancel) return <>
    {taking}
    <p className="ux-connect-panel-hint">{leads.length ? `${list(leads.map((p) => chatName(nodes, p.id)))} gives tasks already. One is usually enough.` : says}</p>
    {step}
  </>;
  const unlinked = leads.filter((p) => canJoinTeam(p) && !state.edges.some((e) => between(e, p.id, peer.id)));
  return (
    <>
      {taking}
      {unlinked.map((p) => (
        <p key={p.id} className="ux-connect-panel-hint ux-connect-team-offer">
          <span>Not linked to the orchestrator, {chatName(nodes, p.id)}.</span>
          <CBtn size="sm" onClick={() => onSelect(p.id)}>Choose chats to link</CBtn>
        </p>
      ))}
      <details className="ux-connect-panel-help" open={editing} onToggle={(e) => setEditing(e.currentTarget.open)}>
        <summary ref={summary}>{leads.length ? "Make this another orchestrator" : "Make this the orchestrator"}</summary>
        <p>{says}</p>
        {editing && step}
      </details>
    </>
  );
}
