import { useState, type ReactNode } from "react";
import type { ConnectAction, ConnectState, Peer } from "../../lib/connectIpc";
import { clock, listeningInstructions } from "../../lib/connectListening";
import { STOPPED } from "../../lib/connectWaking";
import { listensTo } from "../../lib/wallLinks";
import type { GraphNode } from "../connect/Graph";
import { OrchestratorSection } from "../connect/Orchestrator";
import { CopyButton } from "../CopyButton";
import { Select } from "../ux";
import { WallButton, WallSheet } from "../wall";
import { Alert, Asked } from "./LineSheets";
import { Mapped } from "./useTeamPage";

// What the ⋯ of a tile and of a team made by hand open on the Map. The
// permissions are Connect's own, in the same words and with the same limits.

interface ChatProps {
  state: ConnectState;
  name: (chat: string) => string;
  act: (action: ConnectAction) => Promise<boolean>;
  error?: ReactNode;
  busy: boolean;
  onClose: () => void;
}

const ROLE_MAX = 180;

export function RoleSheet({ peer, name, act, error, busy, onClose }: ChatProps & { peer: Peer }) {
  const [role, setRole] = useState(peer.role ?? "");
  const value = role.trim();
  const tooLong = new TextEncoder().encode(value).length > ROLE_MAX;
  const can = !busy && !tooLong && value !== (peer.role ?? "");
  const save = async () => { if (can && await act({ op: "role", id: peer.id, role: value || null })) onClose(); };
  return (
    <WallSheet size="confirm" title={`Role of “${name(peer.id)}”`} canDismiss={!busy} onClose={onClose} actions={<>
      <WallButton disabled={busy} onClick={onClose}>Cancel</WallButton>
      <WallButton look="main" disabled={!can} onClick={() => void save()}>Save</WallButton>
    </>}>
      <Asked question="What is it here for?" autoFocus value={role} maxLength={ROLE_MAX} placeholder="Security reviewer" onChange={setRole} onEnter={() => void save()} />
      <p>The chats linked to it see this. It gives no permission.</p>
      {tooLong && <p role="alert">This role is too long. Shorten it.</p>}
      <Alert error={error} />
    </WallSheet>
  );
}

/** Codex waits for messages in one open turn. First the press that allows it,
 *  then the message the person sends in that chat. */
export function ListenSheet({ peer, state, name, act, error, busy, onClose, onFocus }: ChatProps & { peer: Peer; onFocus: (chats: string[]) => void }) {
  const window = state.standby?.[peer.id];
  const from = (window?.sources ?? listensTo(state, peer.id)).map((id) => `“${name(id)}”`).join(", ");
  const already = !window && !!state.listening?.includes(peer.id);
  const set = (enabled: boolean) => void act({ op: "standby", id: peer.id, enabled });
  return (
    <WallSheet size="confirm" title={`“${name(peer.id)}” listens for a while`} canDismiss={!busy} onClose={onClose} actions={window ? <>
      <WallButton look="quiet" disabled={busy} onClick={() => set(false)}>Stop listening</WallButton>
      <WallButton onClick={() => { onClose(); onFocus([peer.id]); }}>Open the chat</WallButton>
    </> : <>
      <WallButton disabled={busy} onClick={onClose}>Cancel</WallButton>
      <WallButton look="main" disabled={busy || already || !from} onClick={() => set(true)}>Let it listen</WallButton>
    </>}>
      {!window ? <>
        <p>It waits for messages from {from || "the chats linked to it"}: up to 6, for 35 minutes. This keeps its turn open and uses your plan. Then you send it one message to start.</p>
        {already && <p role="alert">It is listening already.</p>}
      </> : <>
        {!window.started ? <>
          <p>Copy this message and send it in the chat when it is free. It starts listening then.</p>
          <div><CopyButton text={listeningInstructions} label="Copy the message" announce="Message copied" /></div>
        </> : <p>{window.waiting ? "It is listening now." : "It isn’t listening at this moment. If it doesn’t start again, open the chat."}</p>}
        <p>From {from}. {window.remaining} of 6 left, until {clock(window.until)}.</p>
      </>}
      <Alert error={error} />
    </WallSheet>
  );
}

/** Who gives the tasks of a team made by hand, and to whom: Connect's own
 *  step, with what it says before each press. */
export function LeadSheet({ peer, state, nodes, name, act, error, busy, onClose, onFocus }: ChatProps & { peer: Peer; nodes: GraphNode[]; onFocus: (chats: string[]) => void }) {
  return (
    <WallSheet title={peer.orchestrator ? `The team of “${name(peer.id)}”` : `“${name(peer.id)}” gives tasks`} canDismiss={!busy} onClose={onClose} actions={peer.orchestrator ? <WallButton onClick={onClose}>Close</WallButton> : undefined}>
      <Mapped><OrchestratorSection peer={peer} state={state} nodes={nodes} busy={busy} act={act} onSelect={() => {}} onFocus={(ids) => { onClose(); onFocus(ids); }} onCancel={onClose} /></Mapped>
      <Alert error={error} />
    </WallSheet>
  );
}

/** Nothing goes in or out of one chat; the chat itself goes on. */
export function StopChatSheet({ called, after, onStop, onClose }: { called: string; after: string; onStop: () => void; onClose: () => void }) {
  return (
    <WallSheet size="confirm" title={`Stop the messages of “${called}”?`} onClose={onClose} actions={<>
      <WallButton onClick={onClose}>Cancel</WallButton>
      <WallButton onClick={() => { onStop(); onClose(); }}>Stop its messages</WallButton>
    </>}>
      <p>The chat itself keeps working. Its open tasks and messages are cancelled, and resuming doesn’t bring them back. Any permission to answer for you is taken back too. {after}</p>
    </WallSheet>
  );
}

const options = (values: number[], word: string) => values.map((n) => ({ value: String(n), label: `${n} ${word}${n === 1 ? "" : "s"}` }));

/** The person lets Plyloft start the stopped chats of a team made by hand. */
export function WakeSheet({ lead, state, name, act, error, busy, onClose }: ChatProps & { lead: string }) {
  const [wakes, setWakes] = useState("3");
  const [hours, setHours] = useState("1");
  const waking = state.waking?.[lead];
  const on = !!waking && !waking.stopped;
  const press = (action: ConnectAction) => void act(action).then((ok) => ok && onClose());
  return (
    <WallSheet size="confirm" title="Wake stopped chats" canDismiss={!busy} onClose={onClose} actions={<>
      <WallButton disabled={busy} onClick={onClose}>{on ? "Close" : "Cancel"}</WallButton>
      {on ? <WallButton onClick={() => press({ op: "stopWaking", id: lead })}>Stop waking them</WallButton>
        : <WallButton look="main" disabled={busy} onClick={() => press({ op: "allowWaking", id: lead, wakes: Number(wakes), hours: Number(hours) })}>Allow</WallButton>}
    </>}>
      {on ? <p>On until {clock(waking.until)}, {waking.left} of {waking.of} {waking.of === 1 ? "wake" : "wakes"} left.</p> : <>
        <p>When a task waits for a chat of this team that stopped, or a report waits for “{name(lead)}”, Plyloft can start it again.</p>
        <div className="wall-map-acts">
          <Select aria-label="How many times" value={wakes} onChange={setWakes} options={options([3, 6, 12], "wake")} />
          <Select aria-label="For how long" value={hours} onChange={setHours} options={options([1, 4, 8], "hour")} />
        </div>
      </>}
      <p>It types one fixed sentence there and sends it, only at an empty prompt. A task and its report to “{name(lead)}” count as one wake. Each can start a chat once, and that uses your plan. It ends when Plyloft quits.</p>
      {waking?.stopped && waking.stopped !== "person" && <p>{STOPPED[waking.stopped]}.</p>}
      <Alert error={error} />
    </WallSheet>
  );
}
