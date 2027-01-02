import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { OrchestratorSection } from "./Orchestrator";
import { TaskFactLines, TeamView } from "./Team";
import { CLOSED_CHAT, openProposals, SETUP_MESSAGE, teamShown } from "../../lib/connectTeam";
import { dropDraft, keepDraft, keepView, keptDraft, keptView } from "../../store/connectDrafts";
import { reported, unreadReports, useConnectReports } from "../../store/connectReports";
import { listeningInstructions, listeningWords, type TeamListening } from "../../lib/connectListening";
import type { NotStarted } from "./Listening";
import type { WakeHeld } from "./Waking";
import type { TeamActions } from "./Team";
import { inTeam, runNeeds, wokenOnly } from "../../lib/connectRunView";
import { WOKEN } from "../../lib/teamRunWords";
import { NextStep, type ReviewStart } from "./NextStep";
import { RuleEditor, WorkDetails, describeRule, validRules } from "./Prerequisites";
import { Icon } from "../ux/Icon";
import { linkPaused, type ConnectAction, type ConnectState } from "../../lib/connectIpc";
import { exchangeWaits, isOutstanding, outstanding, summarizeWaits, requestAge } from "../../lib/connectActivity";
import { WINDOWS_BY_HAND, WINDOWS_NO_NOTICES } from "../../lib/connectWindows";
import { isWindows, machineWords } from "../../lib/platform";
import { CopyButton } from "../CopyButton";
import { CBtn, CheckLine, Select, TextField } from "../ux";
import type { GraphNode, LinkPreview } from "./Graph";
import "../ux/connectPanel.css";
import { noCorrection } from "../../lib/noCorrection";

type Peer = ConnectState["nodes"][number];
type Edge = ConnectState["edges"][number];
type Item = ConnectState["items"][number];
type Pair = { from: string; to: string };

type Props = {
  ws?: string;
  /** It goes when its page does, and comes back as it was left. */
  keep?: boolean;
  shown?: boolean;
  teamSelection?: number;
  messageSelection?: number;
  reveal?: { request: string; n?: number } | null;
  now?: number;
  state: ConnectState;
  nodes: GraphNode[];
  selected: string | null;
  selectedEdge: string | null;
  draft: Pair | null;
  onPreview?: (preview: LinkPreview | null) => void;
  onSelect: (id: string) => void;
  onEdge: (id: string | null) => void;
  onDraft: (pair: Pair | null) => void;
  onFocus: (ids: string[]) => void;
  act: (action: ConnectAction) => Promise<boolean>;
  busy: boolean;
  onReview?: (proposal: string) => void;
  listening?: TeamListening;
  onListen?: () => Promise<NotStarted>;
  wakeHeld?: WakeHeld[];
} & TeamActions;

function name(nodes: GraphNode[], id: string) {
  const node = nodes.find(n => n.id === id);
  if (!node) return CLOSED_CHAT;
  return node.sessionNumber != null && nodes.some(n => n.id !== id && n.name === node.name)
    ? `#${node.sessionNumber} · ${node.name}` : node.name;
}

function connects(edge: Edge, from: string, to: string) {
  return (edge.from === from && edge.to === to) || (edge.both && edge.to === from && edge.from === to);
}

function affected(state: ConnectState, edge: Edge) {
  return state.items.filter(
    (item) =>
      isOutstanding(item) &&
      item.to.some(
        (to) => (item.from === edge.from && to === edge.to) || (item.from === edge.to && to === edge.from),
      ),
  );
}

// A member confirmed the exchanges they saw, not whatever happens to be
// open when the next snapshot arrives. Unrelated activity is immaterial.
function useCancellationConfirmation(edge: Edge | undefined, pending: Item[]) {
  const scope = JSON.stringify([edge?.id, ...pending.map((item) => item.id).sort()]);
  const [accepted, setAccepted] = useState<string | null>(null);
  if (accepted !== null && accepted !== scope) setAccepted(null);
  return [accepted === scope, (yes: boolean) => setAccepted(yes ? scope : null)] as const;
}

function listening(peer: Peer, state: ConnectState) {
  return !state.paused && !peer.paused && peer.ready && peer.capable &&
    (state.listening?.includes(peer.id) || state.standby?.[peer.id]?.waiting);
}

function peerStatus(peer: Peer | undefined, state: ConnectState, node?: GraphNode) {
  if (!peer) return "Session unavailable";
  const status = node?.attention || (node?.opening ? "Opening Claude" :
    peer.paused ? "Muted" : !peer.capable ? "Manual copy" :
    listening(peer, state) ? "Listening" : peer.ready ? "Tools ready" : "Set up in chat");
  return peer.trial ? `Trial · ${status}` : status;
}

function CodexListening({ peer, state, nodes, busy, act, now = Date.now(), onFocus }:
  Pick<Props, "state" | "nodes" | "busy" | "act" | "now" | "onFocus"> & { peer: Peer }) {
  if (peer.provider.toLowerCase() !== "codex" || !peer.ready || !peer.capable || peer.paused || state.paused) return null;
  const window = state.standby?.[peer.id];
  const senders = window?.sources ?? state.nodes.filter((p) => p.ready && p.capable && !p.paused &&
    state.edges.some((e) => !e.paused && connects(e, p.id, peer.id))).map((p) => p.id);
  if (!senders.length) return null;
  const status = !window ? "Timed listening" : window.waiting ? "Listening now"
    : window.started ? "Between calls" : "Start in Codex";
  return (
    <div className="ux-connect-manual-copy">
      <strong>{status}</strong>
      <p className="ux-connect-panel-hint">From {senders.map((id) => name(nodes, id)).join(", ")}</p>
      {window ? (
        <>
          <p className="ux-connect-panel-hint">
            {window.remaining} left · {Math.min(35, Math.max(0, Math.ceil((window.until - now) / 60000)))} min left
          </p>
          {!window.started && (
            <>
              <p className="ux-connect-panel-hint">
                Copy the instructions and send them once in this chat when free. Only Listening confirms a waiting call.
              </p>
              <CopyButton text={listeningInstructions} label="Copy instructions" announce="Listening instructions copied" />
            </>
          )}
          {window.started && !window.waiting && (
            <p className="ux-connect-panel-hint">No waiting call. Check the chat if listening does not resume.</p>
          )}
          <CBtn size="sm" onClick={() => onFocus([peer.id])}>Open {name(nodes, peer.id)}</CBtn>
        </>
      ) : (
        <p className="ux-connect-panel-hint">
          Ask Codex once to keep listening for up to 6 messages or 35 minutes. This uses your plan and keeps the turn open.
        </p>
      )}
      <CBtn disabled={busy || (!window && state.listening?.includes(peer.id))}
        onClick={() => void act({ op: "standby", id: peer.id, enabled: !window })}>
        {window ? "Stop timed listening" : "Prepare timed listening"}
      </CBtn>
    </div>
  );
}

/** A link is kept by its two conversations. A chat Plyloft doesn't know yet
 *  (one still to set up, or by copy and paste) has none to keep it by. */
function KeptLater({ pair }: { pair: readonly Peer[] }) {
  if (!pair.some((p) => p.identified === false || p.pending_resume)) return null;
  return (
    <p className="ux-connect-panel-hint">
      After a restart, Plyloft can offer this link again only if both chats have shown Tools ready.
    </p>
  );
}

function PairTitle({ nodes, edge }: { nodes: GraphNode[]; edge: Pair & { both?: boolean } }) {
  return (
    <span className="ux-connect-pair-title">
      <span title={name(nodes, edge.from)}>{name(nodes, edge.from)}</span>
      <span aria-label={edge.both ? "Both directions" : "To"}>{edge.both ? "↔" : "→"}</span>
      <span title={name(nodes, edge.to)}>{name(nodes, edge.to)}</span>
    </span>
  );
}

function sessionOptions(nodes: GraphNode[]) {
  return [{ value: "", label: "Choose a session" }, ...nodes.map((n) => ({
    value: n.id,
    label: n.sessionNumber == null ? n.name : `#${n.sessionNumber} · ${n.name}`,
  }))];
}
function PairPicker({ nodes, selected, onDraft, collapsed }: Pick<Props, "nodes" | "selected" | "onDraft"> & { collapsed: boolean }) {
  const id = useId();
  const [from, setFrom] = useState(selected || "");
  const [to, setTo] = useState("");
  const [expanded, setExpanded] = useState(!collapsed);
  const firstField = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (expanded && collapsed) firstField.current?.querySelector("select")?.focus();
  }, [expanded, collapsed]);
  if (!expanded) return (
    <CBtn className="ux-connect-add" onClick={() => setExpanded(true)}>+ New link</CBtn>
  );
  return (
    <div ref={firstField} className="ux-connect-panel-box">
      <div className="ux-connect-section-title">
        <h3>New link</h3>
        {collapsed && <CBtn tone="quiet" onClick={() => setExpanded(false)}>Cancel</CBtn>}
      </div>
      <label htmlFor={`${id}-from`}>From</label>
      <Select
        id={`${id}-from`}
        value={from}
        onChange={(v) => {
          setFrom(v);
          setTo("");
        }}
        options={sessionOptions(nodes)}
      />
      <label htmlFor={`${id}-to`}>To</label>
      <Select
        id={`${id}-to`}
        value={to}
        onChange={setTo}
        options={sessionOptions(nodes.filter((n) => n.id !== from))}
      />
      <CBtn disabled={!from || !to || from === to} onClick={() => onDraft({ from, to })}>
        Set connection rules <Icon name="opens" size="sm" />
      </CBtn>
    </div>
  );
}

function SessionRole({ peer, act, busy }: { peer: Peer } & Pick<Props, "act" | "busy">) {
  const [role, setRole] = useState(peer.role ?? "");
  const field = useId();
  const value = role.trim();
  const tooLong = new TextEncoder().encode(value).length > 180;
  return (
    <details className="ux-connect-panel-help">
      <summary>{peer.role ? "Role · " + peer.role : "Set a role for this session"}</summary>
      <p className="ux-connect-panel-hint">
        Linked chats see your chosen name and role. These labels give no permissions.
      </p>
      <label htmlFor={field}>Session role</label>
      <TextField id={field} wide value={role} maxLength={180} placeholder="e.g. Security reviewer"
        onChange={setRole} />
      {tooLong && <p role="alert">Shorten the role to 180 bytes.</p>}
      <CBtn disabled={busy || tooLong || value === (peer.role ?? "")}
        onClick={() => void act({ op: "role", id: peer.id, role: value || null })}>
        {value ? "Save role" : "Clear role"}
      </CBtn>
    </details>
  );
}

function ManualSession({ peer, state, act, busy }: { peer: Peer } & Pick<Props, "state" | "act" | "busy">) {
  const [confirm, setConfirm] = useState(false);
  const version = peer.version;
  const optedIn = !!version && state.trials?.[peer.provider] === version;
  const eligible = !!version && peer.trialAvailable && !optedIn && !peer.launcher;
  return (
    <div className="ux-connect-manual-copy">
      <p className="ux-connect-panel-hint">
        {peer.launcher
          ? `This chat works by copy and paste.${peer.provider === "Claude" ? " It starts Claude through another program, so Plyloft can’t tell which version runs." : ""}`
          : <>This chat can only exchange messages manually. {optedIn
          ? "Open a new chat with New to use the trial. Keep this one open to preserve your work."
          : eligible
            ? `Connect has not been tested with ${peer.provider} ${peer.version}.`
            : peer.version
              ? `Connect tools are unavailable for this ${peer.provider} ${peer.version} chat. Open a supported chat with New while Connect is on.`
              : machineWords("This chat opened without Connect. Close it when ready, then choose New → Resume… to reopen it with Connect.")}</>}
      </p>
      {eligible && (confirm ? (
        <div className="ux-connect-trial-confirm">
          <strong>Try {peer.provider} {peer.version}?</strong>
          <p>Allow Connect tools for this exact version in new chats in this workspace until you turn Connect off or quit. The integration may fail. A positive review needs your approval. A negative review stops the request. Automatic wake notices are unavailable.</p>
          <div className="ux-connect-actions">
            <CBtn disabled={busy} onClick={() => setConfirm(false)}>Cancel</CBtn>
            <CBtn tone="strong" disabled={busy} onClick={async () => {
              if (await act({ op: "trial", id: peer.id, version })) setConfirm(false);
            }}>Confirm trial</CBtn>
          </div>
        </div>
      ) : <CBtn disabled={busy} onClick={() => setConfirm(true)}>Try this version…</CBtn>)}
    </div>
  );
}

function LinkEditor({
  state,
  nodes,
  draft,
  existing,
  act,
  busy,
  onDraft,
  onPreview,
}: Pick<Props, "state" | "nodes" | "act" | "busy" | "onDraft" | "onPreview"> & { draft: Pair; existing?: Edge }) {
  const id = useId();
  const [direction, setDirection] = useState(
    existing?.both || !existing ? "both" : existing.from === draft.from ? "out" : "in",
  );
  const [topic, setTopic] = useState(existing?.topic ?? "");
  const [rules, setRules] = useState(existing?.requirements ?? []);
  const [delegate, setDelegate] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [revision, setRevision] = useState("");
  const [reviewer, setReviewer] = useState("");
  const reversed = direction === "in" || (delegate && reviewer === draft.from);
  const from = reversed ? draft.to : draft.from;
  const to = reversed ? draft.from : draft.to;
  const both = direction === "both";
  const pending = existing ? affected(state, existing) : [];
  const [confirmed, setConfirmed] = useCancellationConfirmation(existing, pending);
  const editor = useRef<HTMLFormElement>(null);
  const peers = state.nodes.filter((peer) => peer.id === from || peer.id === to);
  const previewing = !existing && peers.length === 2 && from !== to;
  useLayoutEffect(() => {
    if (!previewing || !onPreview) return;
    onPreview({ from, to, both });
    return () => onPreview(null);
  }, [previewing, onPreview, from, to, both]);
  const trialPair = peers.some((peer) => peer.trial);
  const toolsReady = both && peers.length === 2 && peers.every((peer) => peer.capable && peer.ready);
  const canDelegate = toolsReady && !trialPair;
  const valid =
    state.enabled &&
    !state.paused &&
    peers.length === 2 &&
    peers.every((peer) => !peer.paused) &&
    from !== to &&
    topic.trim() !== "" &&
    (!rules.length || (toolsReady && validRules(rules))) &&
    (!delegate || (canDelegate && reviewer === to && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(revision.trim())));
  return (
    <form
      ref={editor}
      className="ux-connect-panel-box"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid || busy || (pending.length && !confirmed)) return;
        if (
          await act({
            op: "link",
            ...(rules.length ? { requirements: rules } : {}),
            from,
            to,
            both,
            topic: topic.trim(),
            delegate: delegate ? revision.trim() : null,
            ...(delegate && repeat ? { repeat: true } : {}),
          })
        ) {
          if (editor.current) onDraft(null);
        }
      }}
    >
      <h3>{existing ? "Replace link" : "New link"}</h3>
      <PairTitle nodes={nodes} edge={{ from, to, both }} />
      {peers.map((peer) => (
        <div key={peer.id} className="ux-connect-peer-summary">
          <b>{name(nodes, peer.id)}</b>
          <span>
            {peer.provider} · {peerStatus(peer, state)}
          </span>
          <small title={peer.cwd}>{peer.cwd}</small>
        </div>
      ))}
      <KeptLater pair={peers} />
      <label htmlFor={`${id}-direction`}>Direction</label>
      <Select
        id={`${id}-direction`}
        value={direction}
        onChange={(v) => {
          setDirection(v);
          setDelegate(false);
          setReviewer("");
          setRevision("");
          setRepeat(false);
        }}
        options={[
          { value: "both", label: "Both directions" },
          { value: "out", label: name(nodes, draft.from) + " → " + name(nodes, draft.to) },
          { value: "in", label: name(nodes, draft.to) + " → " + name(nodes, draft.from) },
        ]}
      />
      <label htmlFor={`${id}-topic`}>What should these sessions discuss?</label>
      <textarea
        {...noCorrection}
        id={`${id}-topic`}
        rows={3}
        value={topic}
        onChange={(e) => setTopic(e.target.value)}
        placeholder="e.g. Review the migration plan"
        maxLength={180}
        required
      />
      <div className="ux-connect-panel-hint">
        {both
          ? "Both sessions can exchange notes and request advisory reviews."
          : `${name(nodes, from)} can send notes to ${name(nodes, to)}.`}
      </div>
      <RuleEditor rules={rules} change={setRules} ready={toolsReady} />
      <h4>Who decides?</h4>
      {trialPair ? (
        <p className="ux-connect-panel-hint">You decide after reviews. Delegation and wake notices are unavailable for trial sessions.</p>
      ) : (
        <>
          <CheckLine
            checked={delegate}
            onChange={(on) => { setDelegate(on); setRepeat(false); setReviewer(""); setRevision(""); }}
            disabled={!canDelegate}
            hint={delegate ? undefined : "Ask me after the reviews"}
          >
            Delegate advisory decisions
          </CheckLine>
          {delegate ? (
            <>
              <label htmlFor={id + "-reviewer"}>Delegated reviewer</label>
              <Select
                id={id + "-reviewer"}
                value={reviewer}
                options={[
                  { value: "", label: "Choose who decides" },
                  ...[draft.to, draft.from].map(value => ({ value, label: name(nodes, value) })),
                ]}
                onChange={value => {
                  if (reviewer) {
                    setRevision("");
                    setRepeat(false);
                  }
                  setReviewer(value);
                }}
              />
              <CheckLine checked={repeat} onChange={setRepeat} hint={repeat ? "One shared deadline" : "One request only"}>
                Allow up to 3 requests in 35 minutes
              </CheckLine>
              <label htmlFor={`${id}-revision`}>Exact revision</label>
              <TextField
                wide
                id={`${id}-revision`}
                value={revision}
                onChange={setRevision}
                placeholder="Full commit ID"
                maxLength={128}
                required
              />
              <p className="ux-connect-panel-hint">
                {reviewer ? <>{name(nodes, to)} can approve {repeat ? "up to three requests" : "one request"} from {name(nodes, from)} within 35 minutes.</> : "Choose the reviewer above."}
                {" "}Use the exact link topic and the requester’s checked-out commit. The question can differ from the topic.
                An objection, cancellation or takeover ends the delegation. Group reviews need your decision.
                Terminal permissions still apply.
              </p>
            </>
          ) : (
            !canDelegate && (
              <p className="ux-connect-panel-hint">Delegation requires two ready sessions and a two-way link.</p>
            )
          )}
        </>
      )}
      {existing && (
        <p className="ux-connect-panel-hint">
          Replacing the link clears its old delegation and cancels outstanding exchanges.
          {existing.tasksTo && " It also stops tasks on this link until you choose the orchestrator’s chats again."}
        </p>
      )}
      {pending.length > 0 && (
        <CheckLine checked={confirmed} onChange={setConfirmed}>
          <span>
            Cancel {pending.length} outstanding {pending.length === 1 ? "exchange" : "exchanges"} on this
            link.
          </span>
        </CheckLine>
      )}
      <div className="ux-connect-actions">
        <CBtn onClick={() => onDraft(null)}>Cancel</CBtn>
        <CBtn type="submit" tone="accent" disabled={!valid || busy || (pending.length > 0 && !confirmed)}>
          {existing ? "Replace link" : "Create link"}
        </CBtn>
      </div>
    </form>
  );
}

function LinkDetails({
  edge,
  state,
  nodes,
  busy,
  act,
  onDraft,
  onFocus,
  onDecision,
  now = Date.now(),
}: Pick<Props, "state" | "nodes" | "busy" | "act" | "onDraft" | "onFocus" | "now"> & {
  edge: Edge;
  onDecision: (id: string) => void;
}) {
  const pending = affected(state, edge);
  const nextDecision = !linkPaused(state, edge) && outstanding(pending).find(decisionReady);
  const [removing, setRemoving] = useCancellationConfirmation(edge, pending);
  const pair = state.nodes.filter((p) => p.id === edge.from || p.id === edge.to);
  const claude = pair.find((p) => p.provider === "Claude");
  const trialPair = pair.some((p) => p.trial);
  const delegation = !trialPair && edge.delegate;
  const wakeReady = !isWindows() && !trialPair && edge.both && claude && pair.some((p) => p.provider === "Codex")
    && pair.every((p) => p.ready && p.capable);
  const armed = !!edge.wake;
  return (
    <section className="ux-connect-panel-box ux-connect-link-detail" aria-label="Link details">
      <div className="ux-connect-link-info">
        <header>
          <PairTitle nodes={nodes} edge={edge} />
          <h2>{edge.topic}</h2>
          <KeptLater pair={pair} />
          {trialPair && <p className="ux-connect-panel-hint">Trial session · You decide after reviews. Wake notices are unavailable.</p>}
        </header>
        <dl className="ux-connect-facts">
          <div><dt>Direction</dt><dd>{edge.both ? "Two-way" : "One-way"}</dd></div>
          <div><dt>Decision by</dt><dd>{delegation ? name(nodes, edge.to) : "You after reviews"}</dd></div>
          {edge.tasksTo && <div><dt>Takes tasks</dt><dd>{name(nodes, edge.tasksTo)}</dd></div>}
          <div><dt>Open exchanges</dt><dd>{pending.length}</dd></div>
        </dl>
        {nextDecision && (
          <div className="ux-connect-actions">
            <CBtn tone="strong" onClick={() => onDecision(nextDecision.id)}>
              Review pending request <Icon name="opens" size="sm" />
            </CBtn>
          </div>
        )}
        {edge.requirements?.map((r, i) => <p key={i} className="ux-connect-panel-hint">Required · {describeRule(r)}</p>)}
        {delegation && <p className="ux-connect-panel-hint">
          {`${edge.remaining ?? 1} left · ${Math.max(0, Math.ceil(((edge.until ?? now) - now) / 60000))} min left · Delegated to ${name(nodes, edge.to)} for revision ${delegation}`}
        </p>}
        <div className="ux-connect-actions">
          {delegation && <CBtn disabled={busy} onClick={() => void act({ op: "revoke", id: edge.id })}>
            End delegation
          </CBtn>}
          <CBtn onClick={() => onFocus([edge.from, edge.to])}>
            <Icon name="maximize" size="sm" /> Focus pair
          </CBtn>
          <CBtn disabled={busy} onClick={() => onDraft({ from: edge.from, to: edge.to })}>
            Edit rules
          </CBtn>
        </div>
      </div>
      {wakeReady && claude && (
        <section>
          <h3>Review notices</h3>
          <p>New Codex requests can start a turn in {name(nodes, claude.id)} and use your plan.
            Claude can ignore or decline a notice. A notice never approves a request.</p>
          <p className="ux-connect-panel-hint">Up to six notices in 35 minutes.</p>
          <CBtn disabled={busy || linkPaused(state, edge)} active={armed} aria-pressed={armed}
            onClick={() => void act({ op: "wake", id: edge.id, enabled: !armed })}>
            {armed ? `Stop wake notices (${edge.wake} left)` : "Wake Claude for reviews"}
          </CBtn>
        </section>
      )}
      {!edge.paused && linkPaused(state, edge) && (
        <p className="ux-connect-panel-alert">This link is on hold while Connect or a session is paused.</p>
      )}
      {edge.paused && (
        <p className="ux-connect-panel-alert">
          Link paused. Outstanding exchanges were cancelled and its delegation revoked. Resume to create new
          exchanges.
        </p>
      )}
      {edge.paused && <CBtn disabled={busy} onClick={() => void act({ op: "pause", id: edge.id, paused: false })}>
        Resume link
      </CBtn>}
      <details className="ux-connect-panel-help" onToggle={event => {
        if (!event.currentTarget.open) setRemoving(false);
      }}>
        <summary>{edge.paused ? "Disconnect sessions" : "Pause or disconnect"}</summary>
        <p>Pausing or disconnecting cancels outstanding exchanges and revokes this link’s delegation.
          Work already running in a terminal continues.</p>
        <div className="ux-connect-actions">
          {!edge.paused && <CBtn disabled={busy || removing} onClick={() => void act({ op: "pause", id: edge.id, paused: true })}>
            Pause link
          </CBtn>}
          <CBtn disabled={busy} onClick={() => setRemoving(!removing)}>Disconnect</CBtn>
        </div>
      {removing && (
        <div className="ux-connect-panel-alert">
          <p>
            Disconnect these sessions? This cancels {pending.length} outstanding{" "}
            {pending.length === 1 ? "exchange" : "exchanges"} and revokes the link's delegation.
          </p>
          {pending.map((item) => (
            <p key={item.id} className="ux-connect-message-text">
              {item.text}
            </p>
          ))}
          <div className="ux-connect-actions">
            <CBtn onClick={() => setRemoving(false)}>Keep link</CBtn>
            <CBtn tone="danger" disabled={busy} onClick={() => void act({ op: "unlink", id: edge.id })}>
              Confirm disconnect
            </CBtn>
          </div>
        </div>
      )}
      </details>
    </section>
  );
}

function Compose({
  state,
  nodes,
  selected,
  act,
  busy,
  start,
  onSent,
  keepIn,
}: Pick<Props, "state" | "nodes" | "selected" | "act" | "busy"> & { /** The project whose half written message this is. */ keepIn?: string; start?: ReviewStart; onSent?: () => void }) {
  const id = useId();
  const blank = () => ({ from: selected || "", to: [] as string[], ask: false, text: "", revision: "" });
  const [kept] = useState(() => {
    const draft = keepIn === undefined || start ? undefined : keptDraft(keepIn);
    if (!draft || (selected && draft.from && draft.from !== selected)) return undefined;
    // To nobody who can't get it any more: the words stay, the person chooses.
    const from = state.nodes.some((peer) => peer.id === draft.from) ? draft.from : "";
    return { ...draft, from, to: draft.to.filter((to) => state.edges.some((edge) => connects(edge, from, to) && (!draft.ask || edge.both))) };
  });
  const [form, setForm] = useState<ReturnType<typeof blank>>(() => start ?? kept ?? blank());
  // Another chat's message, kept while this one is blank, isn't this one's to
  // drop.
  const own = useRef(!!kept);
  useEffect(() => {
    if (keepIn === undefined) return;
    if (form.text || form.revision) {
      own.current = true;
      keepDraft(keepIn, form);
    } else if (own.current) dropDraft(keepIn);
  }, [keepIn, form]);
  const { from, to, ask, text, revision } = form;
  function edit(change: Partial<typeof form>) {
    setForm((current) => ({ ...current, ...change }));
  }
  const source = state.nodes.find((peer) => peer.id === from);
  const candidates = nodes.filter(
    (node) =>
      node.id !== from && state.edges.some((edge) => connects(edge, from, node.id) && (!ask || edge.both)),
  );
  const available = candidates.filter(
    (node) =>
      !state.nodes.find((peer) => peer.id === node.id)?.paused &&
      state.edges.some((edge) => connects(edge, from, node.id) && !edge.paused && (!ask || edge.both)),
  );
  const guarded = ask && state.edges.some((edge) =>
    edge.requirements?.length && to.some((id) => connects(edge, from, id)));
  const valid =
    state.enabled &&
    !state.paused &&
    !guarded &&
    !!source &&
    !source.paused &&
    to.length > 0 &&
    to.length <= 16 &&
    to.every((id) => available.some((node) => node.id === id)) &&
    text.trim() !== "" &&
    (!ask || revision.trim() !== "");
  return (
    <form
      className="ux-connect-panel-box"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid || busy) return;
        // On its way: a page that comes back meanwhile doesn't offer it again.
        if (keepIn !== undefined) dropDraft(keepIn);
        if (await act({ op: "post", from, to, text: text.trim(), revision: ask ? revision.trim() : "", ask })) {
          // Only reset the submitted draft if it is still the one on screen.
          setForm((current) => current === form ? blank() : current);
          onSent?.();
        } else if (keepIn !== undefined && !keptDraft(keepIn)) keepDraft(keepIn, form);
      }}
    >
      <h3>{ask ? "Request advisory reviews" : "Write a message"}</h3>
      <div className="ux-connect-tabs ux-connect-tabs-small">
        <CBtn
          active={!ask}
          aria-pressed={!ask}
          onClick={() => { if (ask) edit({ ask: false, to: [] }); }}
        >
          <Icon name="inbox" size="sm" /> Message
        </CBtn>
        <CBtn
          active={ask}
          aria-pressed={ask}
          onClick={() => { if (!ask) edit({ ask: true, to: [] }); }}
        >
          <Icon name="team" size="sm" /> Reviews
        </CBtn>
      </div>
      <label htmlFor={`${id}-from`}>From session</label>
      <Select
        id={`${id}-from`}
        value={from}
        onChange={(v) => edit({ from: v, to: [] })}
        options={sessionOptions(nodes)}
      />
      <fieldset className="ux-connect-recipients">
        <legend>{ask ? "Reviewers" : "Recipients"}</legend>
        {candidates.map((node) => {
          const peer = state.nodes.find(p => p.id === node.id);
          return <CheckLine
            key={node.id}
            checked={to.includes(node.id)}
            disabled={
              !to.includes(node.id) && (to.length >= 16 || !available.some((peer) => peer.id === node.id))
            }
            onChange={(checked) => edit({ to: checked ? [...to, node.id] : to.filter((id) => id !== node.id) })}
          >
            <span className="ux-connect-recipient">
              <strong>{node.name}</strong>
              <small>
                {node.sessionNumber != null && `${peer?.provider ?? node.provider} #${node.sessionNumber} · `}
                {available.some((peer) => peer.id === node.id)
                  ? peerStatus(peer, state)
                  : peer?.trial ? "Trial · Paused" : "Paused"}
              </small>
            </span>
          </CheckLine>;
        })}
        {candidates.length === 0 && (
          <p className="ux-connect-panel-hint">
            {ask ? "Add a two-way link to request a review." : "Add a link to choose a recipient."}
          </p>
        )}
      </fieldset>
      {ask && (
        <>
          <label htmlFor={`${id}-revision`}>Exact revision</label>
          <TextField
            wide
            id={`${id}-revision`}
            value={revision}
            onChange={(value) => edit({ revision: value })}
            required
            maxLength={128}
            placeholder="Commit ID or exact revision"
          />
        </>
      )}
      <label htmlFor={`${id}-text`}>{ask ? "What needs review?" : "Message"}</label>
      <textarea
        {...noCorrection}
        rows={4}
        id={`${id}-text`}
        value={text}
        onChange={(e) => edit({ text: e.target.value })}
        maxLength={4000}
        required
      />
      <p className="ux-connect-panel-hint">
        You are posting on behalf of the selected session.{" "}
        {ask
          ? "All requested reviews must arrive without objections before you can approve. An objection rejects the request. You relay the decision back to the requesting session yourself."
          : "Connected agents can pick this up with their Connect tools during a turn."}
      </p>
      {guarded && <p className="ux-connect-panel-alert">This link requires GitHub checks. Ask the requesting agent to use Connect with its full work commit.</p>}
      {state.paused || source?.paused ? <p className="ux-connect-panel-alert">Sending is paused.</p> : null}
      <CBtn type="submit" disabled={busy || !valid}>
        {ask ? "Request reviews" : "Post message"}
      </CBtn>
    </form>
  );
}

const STATUS: Record<Item["status"], string> = {
  waiting: "Waiting for reviews",
  manual: "Your decision",
  sent: "Queued for receipt",
  read: "Received",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
  expired: "Expired",
  uncertain: "Receipt uncertain",
  received: "Received",
  accepted: "Working on it",
  completed: "Reported completed",
  blocked: "Reported blocked",
  declined: "Declined",
};

function ManualReview({
  item,
  reviewer,
  busy,
  act,
  nodes,
}: Pick<Props, "act" | "busy" | "nodes"> & { item: Item; reviewer: string }) {
  const id = useId();
  const [show, setShow] = useState(false);
  const [review, setReview] = useState("");
  const [approve, setApprove] = useState(true);
  return (
    <div className="ux-connect-review">
      <div className="ux-connect-section-title"><strong>{name(nodes, reviewer)}</strong><span>Request not yet received</span></div>
      {!show ? (
        <CBtn size="sm" disabled={busy} onClick={() => setShow(true)}>
          Record manual review
        </CBtn>
      ) : (
        <>
          <p className="ux-connect-panel-hint">
            Record the response you received from this reviewer outside Connect.
          </p>
          <label htmlFor={`${id}-opinion`}>Opinion</label>
          <Select
            id={`${id}-opinion`}
            value={approve ? "yes" : "no"}
            onChange={(v) => setApprove(v === "yes")}
            options={[
              { value: "yes", label: "Favourable" },
              { value: "no", label: "Objection" },
            ]}
          />
          <label htmlFor={`${id}-review`}>Review text</label>
          <textarea
            {...noCorrection}
            id={`${id}-review`}
            rows={3}
            value={review}
            onChange={(e) => setReview(e.target.value)}
            maxLength={4000}
          />
          <div className="ux-connect-actions">
            <CBtn size="sm" onClick={() => setShow(false)}>
              Cancel
            </CBtn>
            <CBtn
              size="sm"
              disabled={busy || !review.trim()}
              onClick={async () => {
                if (await act({ op: "review", id: item.id, by: reviewer, approve, text: review.trim() }))
                  setShow(false);
              }}
            >
              Save opinion
            </CBtn>
          </div>
        </>
      )}
    </div>
  );
}

// scrollIntoView can move the entire terminal grid, especially in a short
// window. Only the inspector should scroll, leaving its tabs reachable.
function focusInPanel(target: HTMLElement | null) {
  if (!target) return;
  target.focus({ preventScroll: true });
  const inspector = target.closest<HTMLElement>(".ux-connect-inspector");
  if (!inspector) return;
  const bounds = inspector.getBoundingClientRect();
  const rect = target.getBoundingClientRect();
  const inset = parseFloat(getComputedStyle(inspector).scrollPaddingTop) || 0;
  if (rect.top < bounds.top + inset || rect.bottom > bounds.bottom) {
    inspector.scrollTop += rect.top - bounds.top - inset;
  }
}

// A review is bound to the exact request. Never select a replacement on a
// background refresh, even if it is the only one left in the queue.
function decisionReady(item: Item) {
  return item.kind === "ask" && item.status === "manual" && !item.delegated &&
    item.to.every(id => item.reviews.some(review => review.by === id && review.approve));
}

function LinkActivity({ state, edge }: { state: ConnectState; edge: Edge }) {
  if (linkPaused(state, edge)) return <span>Paused</span>;
  const pending = affected(state, edge);
  if (!pending.length) return null;
  return <span>{pending.some(decisionReady) ? "Your decision" : `${pending.length} open`}</span>;
}

function ItemCard({
  item,
  detail = false,
  openDecision,
  back,
  reveal,
  state,
  nodes,
  busy,
  act,
  onFocus,
  now = Date.now(),
  ws,
}: Pick<Props, "ws" | "state" | "nodes" | "busy" | "act" | "onFocus" | "now" | "reveal"> & {
  item: Item;
  detail?: boolean;
  openDecision?: () => void;
  back?: () => void;
}) {
  const card = useRef<HTMLElement>(null);
  // Asked for again while it is there: the keyboard goes to it again.
  const asked = reveal?.request === item.id ? reveal.n : undefined;
  useLayoutEffect(() => {
    if ((!detail && reveal?.request !== item.id) || !(isOutstanding(item) || reported(item))) return;
    focusInPanel(card.current);
  }, [detail, reveal?.request, item.id, asked]);
  const [cancelling, setCancelling] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const rejectButton = useRef<HTMLButtonElement>(null);
  const restoreRejectFocus = useRef(false);
  useLayoutEffect(() => {
    if (!rejecting && restoreRejectFocus.current) {
      restoreRejectFocus.current = false;
      rejectButton.current?.focus();
    }
  }, [rejecting]);
  const [reason, setReason] = useState("");
  const reasonId = useId();
  const tooLong = new TextEncoder().encode(reason.trim()).length > 1000;
  const pending = isOutstanding(item);
  const ask = item.kind === "ask";
  const task = item.kind === "task";
  const complete = item.to.every((id) => item.reviews.some((review) => review.by === id));
  const veto = item.reviews.some((review) => !review.approve);
  const paused =
    state.paused ||
    state.nodes.some((peer) => (peer.id === item.from || item.to.includes(peer.id)) && peer.paused) ||
    state.edges.some((edge) => edge.paused && item.to.some((to) => connects(edge, item.from, to)));
  const manualTargets = item.to.filter((id) => {
    const peer = state.nodes.find((peer) => peer.id === id);
    return peer && !item.received.includes(id) && !item.reviews.some((r) => r.by === id);
  });
  const source = state.nodes.find((peer) => peer.id === item.from);
  const manualDecision =
    ask &&
    !item.held &&
    (item.status === "approved" || item.status === "rejected") &&
    source &&
    item.origin === "member" &&
    item.relayable === true &&
    item.to.every((to) =>
      state.edges.some((edge) => connects(edge, item.from, to) && edge.both && !edge.paused),
    );
  const awaitingDecisionReceipt = item.held && item.status === "approved";
  const activity = summarizeWaits(exchangeWaits(item, inTeam(state.run, item)), now);
  const canApprove = !paused && item.status === "manual" && complete && !veto && !item.delegated
    && !item.evidence?.some((e) => e.state !== "verified");
  const consequence = useId();
  const questionId = useId();
  const requester = name(nodes, item.from);
  const reviewNames = item.to.map((id) => name(nodes, id)).join(", ");
  if (!detail && openDecision && decisionReady(item)) {
    return (
      <article className="ux-connect-decision-row">
        <CBtn type="button" data-request={item.id} onClick={openDecision}>
          <span>
            <span className="ux-connect-item-status" data-status="manual">Your decision</span>
            <span>{requestAge(item.created, now)} old</span>
          </span>
          <strong className="ux-connect-message-text">{item.text}</strong>
          <span>{requester} · {item.topic || reviewNames}</span>
          <Icon name="opens" size="sm" />
        </CBtn>
      </article>
    );
  }
  return (
    <article ref={card} tabIndex={-1} className="ux-connect-panel-box ux-connect-exchange"
      data-detail={detail || undefined} aria-labelledby={detail ? questionId : undefined}>
      {detail ? (
        <>
          <div className="ux-connect-detail-bar">
            <CBtn tone="quiet" onClick={back}><Icon name="back" size="sm" /> Messages</CBtn>
            <span aria-live="polite">{outstanding(state.items).length} open</span>
          </div>
          <div className="ux-connect-request">
            <header className="ux-connect-detail-heading">
              <div className="ux-connect-section-title">
                <strong>{item.topic && item.topic !== item.text ? item.topic : "Review request"}</strong>
                <span>{requestAge(item.created, now)} old</span>
              </div>
              <h2 id={questionId}>{item.text}</h2>
              <span className="ux-connect-item-status" data-status="manual">Your decision</span>
            </header>
            <dl className="ux-connect-facts">
              <div><dt>Requested by</dt><dd>{item.origin === "member" ? "You for " : ""}{requester}</dd></div>
              {item.revision && <div><dt>Revision</dt><dd><code>{item.revision}</code></dd></div>}
            </dl>
          </div>
        </>
      ) : (
        <>
      <div className="ux-connect-item-top">
        <span className="ux-connect-item-status" data-status={item.status}>
          {awaitingDecisionReceipt ? "Approved · awaiting receipt" : item.status === "waiting" ? activity?.label ?? STATUS[item.status] : task && wokenOnly([item], item.id) ? WOKEN : STATUS[item.status]}
        </span>
        {pending && <span className="ux-connect-age" data-long={activity?.long || undefined} title="Time since exchange was posted">{requestAge(item.created, now)} old</span>}
        <span>
          {(item.origin as string) === "plyloft" ? "Plyloft, for your team · " : item.origin === "member" ? "Posted by you · " : item.origin === "agent" ? "Agent · " : ""}
          {ask ? "Review request" : task ? "Task" : item.report ? "Task report" : "Message"}
        </span>
      </div>
      <strong className="ux-connect-pair-title">
        {(item.origin as string) !== "plyloft" && <>
          <span title={name(nodes, item.from)}>{name(nodes, item.from)}</span>
          <Icon name="opens" size="sm" label="To" />
        </>}
        <span title={item.to.map((id) => name(nodes, id)).join(", ")}>{item.to.map((id) => name(nodes, id)).join(", ")}</span>
      </strong>
      {item.topic && item.topic !== item.text && (
        <p className="ux-connect-panel-hint">Topic · {item.topic}</p>
      )}
      <p className="ux-connect-message-text">{item.text}</p>
      {item.status === "rejected" && item.reason && (
        <p className="ux-connect-message-text">Reason for rejection · {item.reason}</p>
      )}
      {item.revision && (
        <div className="ux-connect-revision">
          Revision <code>{item.revision}</code>
        </div>
      )}
        </>
      )}
      <WorkDetails item={item} />
      {/* What it asks there is answered in its own chat. */}
      {task && (item.status === "blocked" || item.status === "declined") && nodes.some((n) => n.id === item.to[0]) && (
        <div className="ux-connect-actions">
          <CBtn aria-label={`Open the chat: ${name(nodes, item.to[0])}`} onClick={() => onFocus([item.to[0]])}>Open the chat</CBtn>
        </div>
      )}
      {item.facts && <TaskFactLines facts={item.facts} ended name={(id) => name(nodes, id)} />}
      {task && item.status === "completed" && (
        <NextStep ws={ws} state={state} item={item} review={(start, close) =>
          <Compose state={state} nodes={nodes} selected={start.from} act={act} busy={busy} start={start} onSent={close} />} />
      )}
      {pending && item.to.map((id) => !item.received.includes(id) && item.notices?.[id] &&
        !item.reviews.some((r) => r.by === id) && (
        <p key={id} className="ux-connect-panel-hint">
          {name(nodes, id)} · {item.notices[id] === "sent"
            ? "Wake notice sent. Waiting for pickup."
            : "Wake notice unavailable. Ask Claude to receive the request."}
        </p>
      ))}
      {pending && !paused && manualTargets.map((id) => {
        const peer = state.nodes.find((p) => p.id === id);
        const window = state.standby?.[id];
        if (task || !peer?.capable || peer.provider.toLowerCase() !== "codex" || state.listening?.includes(id)
          || (window?.waiting && window.sources.includes(item.from))) return null;
        return (
          <div className="ux-connect-panel-hint" key={id}>
            <p>{window ? !window.sources.includes(item.from)
              ? "This sender is outside timed listening. The message remains queued."
              : "No waiting call. Check timed listening in Links."
              : "Codex is not listening. When the chat is free, ask it to use Connect’s receive tool for the next message."}</p>
            <CBtn size="sm" onClick={() => onFocus([id])}>Open {name(nodes, id)}</CBtn>
          </div>
        );
      })}
      {pending && paused && <p className="ux-connect-panel-alert">Exchange paused.</p>}
      {ask && (
        <>
          <div className="ux-connect-reviews">
            {detail ? <h3 className="ux-connect-review-title">{item.to.length === 1 ? "Review" : "Reviews"}</h3> : (
            <div className="ux-connect-panel-hint">
              {item.reviews.length} of {item.to.length} {item.to.length === 1 ? "opinion" : "opinions"}
              {item.delegated && " · Delegated advisory decision"}
            </div>
            )}
            {item.to.map((id) => {
              const review = item.reviews.find((vote) => vote.by === id);
              if (review)
                return (
                  <div className="ux-connect-review" key={id}>
                    <div className="ux-connect-section-title">
                      <b>
                        {name(nodes, id)}
                        {review.origin === "member" ? " · recorded by you" : ""}
                      </b>
                      <span className={review.approve ? "ux-connect-positive" : "ux-connect-negative"}>
                        {review.approve ? "Favourable" : "Objection"}
                      </span>
                    </div>
                    <p className="ux-connect-message-text">{review.text}</p>
                  </div>
                );
              if (pending && !paused && item.status === "waiting" && manualTargets.includes(id))
                return <ManualReview key={id} item={item} reviewer={id} nodes={nodes} busy={busy} act={act} />;
              return (
                <div className="ux-connect-review ux-connect-section-title" key={id}>
                  <b>{name(nodes, id)}</b>
                  <span>{pending ? item.received.includes(id) ? "Received · awaiting review" : "Request not yet received" : "No opinion recorded"}</span>
                </div>
              );
            })}
          </div>
          {veto && <p className="ux-connect-panel-alert">An objection blocks approval.</p>}
          {detail && (
            <div className="ux-connect-outcome">
              <h3>{rejecting ? "Reject this request?" : "Who gets your decision"}</h3>
              <p id={consequence}>{item.held
                ? `Connect will queue your decision for ${requester}.`
                : `Share the decision with ${requester} yourself.`} Terminal permissions stay unchanged.</p>
            </div>
          )}
          {pending && !detail && (canApprove || rejecting) && (
            <p id={consequence} className="ux-connect-consequence">
              {item.held
                ? `Connect will queue your decision for ${name(nodes, item.from)}.`
                : `Share the decision with ${name(nodes, item.from)} yourself.`} Terminal permissions stay unchanged.
            </p>
          )}
          {detail && !rejecting && !cancelling && (
            <div className="ux-connect-actions ux-connect-secondary">
              <CBtn tone="quiet" onClick={() => onFocus([item.from, ...item.to])}>
                <Icon name="maximize" size="sm" /> Focus sessions
              </CBtn>
              <CBtn tone="quiet" disabled={busy || rejecting} onClick={() => setCancelling(!cancelling)}>
                Cancel exchange
              </CBtn>
            </div>
          )}
          {pending && !cancelling && <footer className="ux-connect-decision-footer">
          {rejecting && (
            <div className="ux-connect-panel-box ux-connect-rejection">
              <label htmlFor={reasonId}>Reason for {name(nodes, item.from)} (optional)</label>
              <textarea {...noCorrection} id={reasonId} autoFocus rows={3} value={reason} maxLength={1000}
                aria-invalid={tooLong || undefined} aria-describedby={tooLong ? reasonId + "-error" : consequence}
                onChange={event => setReason(event.target.value)} />
              {tooLong && <p id={reasonId + "-error"} role="alert">Shorten the reason to 1000 bytes.</p>}
              <div className="ux-connect-actions">
                <CBtn disabled={busy} onClick={() => {
                  restoreRejectFocus.current = true;
                  setReason("");
                  setRejecting(false);
                }}>Back</CBtn>
                <CBtn tone="strong" aria-describedby={consequence} disabled={busy || tooLong}
                  onClick={() => void act({ op: "decide", id: item.id, approve: false,
                    ...(reason.trim() ? { reason: reason.trim() } : {}) })}>Confirm rejection</CBtn>
              </div>
            </div>
          )}
          {!rejecting && (
            <div className="ux-connect-actions">
              {(item.delegated || awaitingDecisionReceipt) && (
                <CBtn tone="strong" disabled={busy} onClick={() => void act({ op: "takeover", id: item.id })}>
                  {item.delegated ? "Take over decision" : "Reopen decision"}
                </CBtn>
              )}
              <CBtn
                tone={canApprove ? "strong" : undefined}
                aria-describedby={canApprove ? consequence : undefined}
                disabled={busy || !canApprove}
                onClick={() => void act({ op: "decide", id: item.id, approve: true })}
              >
                Approve
              </CBtn>
              <CBtn ref={rejectButton} disabled={busy} aria-describedby={detail ? consequence : undefined}
                onClick={() => { setCancelling(false); setRejecting(true); }}>
                Reject
              </CBtn>
            </div>
          )}
          </footer>}
        </>
      )}
      {task && item.status === "sent" && !paused && !manualTargets.some((id) => state.listening?.includes(id) || state.standby?.[id]?.waiting) && (
        <p className="ux-connect-panel-hint">
          {name(nodes, item.to[0])} is not listening. Its details have the message that makes it wait for tasks.
        </p>
      )}
      {!ask && !task && (
        <p className="ux-connect-panel-hint">
          {item.received.length} of {item.to.length} recipients received this through their terminal
          connection.
          {pending && <span> Awaiting receipt from {item.to.filter((id) => !item.received.includes(id)).map((id) => name(nodes, id)).join(", ")}.</span>}
        </p>
      )}
      {pending && !task && !paused && manualTargets.length > 0 && (
        <div className="ux-connect-manual-copy">
          <p className="ux-connect-panel-hint">
            Copy for {manualTargets.map((id) => name(nodes, id)).join(", ")}. Paste as a message when the
            terminal is ready. Manual copy has no receipt. The original stays queued until reviewed or
            cancelled.
          </p>
          <CopyButton
            size="sm"
            text={
              ask
                ? `${item.text}\nRevision: ${item.revision}\nPlease provide an advisory opinion.`
                : item.text
            }
            label="Copy message"
            announce="Message copied"
          />
        </div>
      )}
      {manualDecision && !paused && (
        <div className="ux-connect-manual-copy">
          <p className="ux-connect-panel-hint">
            Relay the recorded decision to {name(nodes, item.from)} manually. This advisory result applies to
            the revision shown.
          </p>
          <CopyButton
            size="sm"
            text={async () => {
              if (!(await act({ op: "checkRelay", id: item.id }))) {
                throw new Error("The decision changed. Check Connect before sharing it.");
              }
              return `Connect advisory decision: ${item.status}.\nScope: Coordination only. Terminal permissions still apply.\nRevision: ${item.revision}\nRequest: ${item.text}\n${item.reason ? "Reason for rejection: " + item.reason + "\n" : ""}${item.reviews.map((review) => `${name(nodes, review.by)}: ${review.approve ? "Favourable" : "Objection"}\n${review.text}`).join("\n")}`;
            }}
            label="Copy decision"
            announce="Decision copied"
          />
        </div>
      )}
      {!detail && <div className="ux-connect-actions ux-connect-secondary">
        <CBtn size="sm" tone="quiet" onClick={() => onFocus([item.from, ...item.to])}>
          <Icon name="maximize" size="sm" /> Focus sessions
        </CBtn>
        {pending && (
          <CBtn size="sm" tone="quiet" disabled={busy || rejecting} onClick={() => setCancelling(!cancelling)}>
            {task ? "Cancel task" : "Cancel exchange"}
          </CBtn>
        )}
      </div>}
      {pending && cancelling && (
        <div className="ux-connect-panel-alert">
          <p>{task ? item.status === "sent"
            ? "Cancel this task before it is received?"
            : "Cancel this task? The chat is told to stop at its next report. Stop it in its terminal if it is working now."
            : "Cancel this exchange and discard its outstanding delivery?"}</p>
          <div className="ux-connect-actions">
            <CBtn onClick={() => setCancelling(false)}>{task ? "Keep task" : "Keep exchange"}</CBtn>
            <CBtn tone="danger" disabled={busy} onClick={() => void act({ op: "cancel", id: item.id })}>
              Confirm cancel
            </CBtn>
          </div>
        </div>
      )}
    </article>
  );
}

export function ConnectPanel(props: Props) {
  const { state, nodes, selected, selectedEdge, draft, onSelect, onEdge, onDraft, act, busy } = props;
  const [view, setView] = useState<"links" | "messages" | "team">(() => (props.keep && keptView(props.ws!)) || "links");
  useEffect(() => { if (props.keep) keepView(props.ws!, view); }, [props.keep, props.ws, view]);
  const [decision, setDecision] = useState<string | null>(null);
  const pending = outstanding(state.items);
  const onlyDecision = pending.length === 1 && decisionReady(pending[0]) ? pending[0].id : null;
  const active = view === "messages" && state.enabled && !state.paused
    ? pending.find(item => item.id === decision && decisionReady(item)) : undefined;
  const returnLink = useRef<string | null>(null);
  const returnTo = useRef<string | null>(null);
  const [lastMessage, setLastMessage] = useState(0);
  const [lastSelection, setLastSelection] = useState({ selected, selectedEdge, draft });
  if (
    selected !== lastSelection.selected ||
    selectedEdge !== lastSelection.selectedEdge ||
    draft?.from !== lastSelection.draft?.from ||
    draft?.to !== lastSelection.draft?.to
  ) {
    setLastSelection({ selected, selectedEdge, draft });
    setView("links");
    setDecision(null);
  }
  if (props.messageSelection && lastMessage !== props.messageSelection) {
    setLastMessage(props.messageSelection);
    setDecision(props.reveal?.request ?? onlyDecision);
    setView("messages");
  }
  const [lastTeam, setLastTeam] = useState(0);
  if (props.teamSelection && lastTeam !== props.teamSelection) {
    setLastTeam(props.teamSelection);
    setDecision(null);
    setView("team");
  }
  const hasTeam = teamShown(state) || (state.enabled && (!!state.run || (!state.paused && !!props.onStartTeam)));
  if (view === "team" && !hasTeam) setView("links");
  const unread = useConnectReports((s) => unreadReports(state.items, state.nodes, s.seen).length);
  const quiet = props.listening ? listeningWords(props.listening) : "";
  const proposed = openProposals(state).length;
  const forRun = state.run ? runNeeds(state.run).length : 0;
  const teamWaits = [
    forRun && `${forRun} for you`,
    proposed && `${proposed} ${proposed === 1 ? "proposal" : "proposals"}`,
    unread && `${unread} ${unread === 1 ? "report" : "reports"}`,
    quiet,
  ].filter(Boolean);
  // A report opened from the team is read, and shown where it is kept.
  const [opened, setOpened] = useState<{ request: string } | null>(null);
  const openExchange = (id: string) => {
    if (state.items.some((i) => i.id === id && reported(i))) useConnectReports.getState().see([id]);
    setDecision(id);
    setOpened({ request: id });
    setView("messages");
  };
  useLayoutEffect(() => { if (opened) setOpened(null); }, [opened]);
  const edge = state.edges.find((edge) => edge.id === selectedEdge);
  const peer = state.nodes.find((peer) => peer.id === selected);
  const selectedNode = nodes.find((n) => n.id === selected);
  const existing =
    draft &&
    state.edges.find(
      (edge) =>
        (edge.from === draft.from && edge.to === draft.to) ||
        (edge.to === draft.from && edge.from === draft.to),
    );
  const composer = useRef<HTMLDivElement>(null);
  const [writing, setWriting] = useState(() => !!props.keep && !!keptDraft(props.ws!));
  const composerId = useId();
  const focusComposer = useRef(false);
  useLayoutEffect(() => {
    if (focusComposer.current) {
      focusComposer.current = false;
      focusInPanel(composer.current);
    }
  }, [writing]);
  const panel = useRef<HTMLElement>(null);
  // A tab or a new selection must not inherit the previous panel's scroll
  // offset. Leave explicit Inbox and canvas jumps to the target card.
  useLayoutEffect(() => {
    if (!props.reveal && panel.current?.parentElement?.classList.contains("ux-connect-inspector")) {
      panel.current.parentElement.scrollTop = 0;
    }
  }, [view, selected, selectedEdge, draft?.from, draft?.to, active?.id]);
  useLayoutEffect(() => {
    if (!active && returnTo.current) {
      const row = Array.from(panel.current?.querySelectorAll<HTMLButtonElement>("[data-request]") ?? [])
        .find(button => button.dataset.request === returnTo.current);
      returnTo.current = null;
      focusInPanel(row ?? null);
    }
  }, [active]);
  useLayoutEffect(() => {
    if (!edge && returnLink.current) {
      const row = Array.from(panel.current?.querySelectorAll<HTMLButtonElement>("[data-link-row]") ?? [])
        .find(button => button.dataset.linkRow === returnLink.current);
      returnLink.current = null;
      focusInPanel(row ?? null);
    }
  }, [edge]);
  if (decision && !active) setDecision(null);
  const history = state.items.filter((item) => !isOutstanding(item));
  const identities = state.nodes.map((peer) => `${peer.id}:${peer.pty}`).join("|");
  const readyCount = state.nodes.filter((n) => n.capable && n.ready && !n.paused).length;
  const listeners = state.nodes.filter((n) => listening(n, state));
  // A shortcut is safe only when the target is unambiguous. Other pairs
  // remain available through the canvas and the manual pair picker.
  const available = state.nodes.filter((p) => {
    const node = nodes.find(n => n.id === p.id);
    return p.capable && !p.paused && node && !node.opening && !node.attention;
  });
  const others = available.filter(p => p.id !== selected);
  const unready = others.filter(p => !p.ready);
  const ready = others.filter(p => p.ready);
  const next = ready.length === 1 ? ready[0] : ready.length === 0 && unready.length === 1 ? unready[0] : null;
  const firstLink = !state.edges.length && !state.paused && peer?.ready && available.includes(peer);
  const nextNode = nodes.find(n => n.id === next?.id);
  return (
    <aside ref={panel} data-decision={!!active || undefined} className="ux-connect-side-panel" aria-label="Connect coordination">
      {view === "messages" && active ? (
        <ItemCard key={active.id} {...props} item={active} detail back={() => {
          returnTo.current = active.id;
          setDecision(null);
        }} />
      ) : null}
      <div hidden={!!active} className="ux-connect-browse">
      <div className="ux-connect-tabs" role="group" aria-label="Connect panels">
        <CBtn active={view === "links"} aria-pressed={view === "links"} onClick={() => setView("links")}>
          Links <span>{state.edges.length}</span>
        </CBtn>
        <CBtn
          active={view === "messages"}
          aria-pressed={view === "messages"}
          onClick={() => { setView("messages"); setDecision(onlyDecision); }}
        >
          Messages <span data-pending={pending.length > 0 || undefined}>{pending.length}</span>
        </CBtn>
        {hasTeam && (
          <CBtn active={view === "team"} aria-pressed={view === "team"} onClick={() => setView("team")}>
            Team {teamWaits.length > 0 && <span data-pending aria-label={teamWaits.join(", ")}>{forRun + unread + proposed + (quiet ? 1 : 0)}</span>}
          </CBtn>
        )}
      </div>
      {!state.enabled ? (
        <p className="ux-connect-panel-hint">Turn on Connect to coordinate this workspace.</p>
      ) : (
        <>
          {state.paused && (
            <p className="ux-connect-panel-alert">
              {state.run ? "All links are paused. Your team keeps its tasks: Resume team goes on with them."
                : "Workspace paused. Outstanding exchanges were cancelled and delegations revoked. Running terminal work continues."}
            </p>
          )}
          {view === "team" ? (
            <TeamView ws={props.ws} shown={props.shown} state={state} nodes={nodes} now={props.now ?? Date.now()}
              onFocus={props.onFocus} onOpen={openExchange} onReview={props.onReview} listening={props.listening} onListen={props.onListen}
              act={props.act} busy={props.busy} wakeHeld={props.wakeHeld} runAct={props.runAct}
              onStartTeam={props.onStartTeam} onSlot={props.onSlot} said={props.said} onOpenCopies={props.onOpenCopies} />
          ) : view === "links" ? (
            <>
              {nodes.length < 2 && (
                <p className="ux-connect-panel-hint">
                  Open at least two Claude or Codex terminal sessions to create a connection.
                </p>
              )}
              {draft ? (
                <LinkEditor
                  key={`${draft.from}:${draft.to}:${identities}:${state.nodes.some(p => p.trial && (p.id === draft.from || p.id === draft.to))}`}
                  {...props}
                  draft={draft}
                  existing={existing || undefined}
                />
              ) : (
                <>
                  {(edge || peer) && state.edges.length > 0 && (
                    <div className="ux-connect-link-nav">
                      <CBtn tone="quiet" onClick={() => {
                        returnLink.current = edge?.id ?? null;
                        onEdge(null);
                      }}>
                        <Icon name="back" size="sm" /> All links
                      </CBtn>
                      {nodes.length > 1 && <PairPicker collapsed key={`${edge?.id}:${selected}:${identities}`}
                        nodes={nodes} selected={selected} onDraft={onDraft} />}
                    </div>
                  )}
                  {edge ? (
                    <LinkDetails key={edge.id} {...props} edge={edge} onDecision={(id) => {
                      setView("messages");
                      setDecision(id);
                    }} />
                  ) : (
                    peer && (
                      <div className="ux-connect-panel-box">
                        <div className="ux-connect-section-title">
                          <h3>{name(nodes, peer.id)}</h3>
                          <span>{peerStatus(peer, state, selectedNode)}</span>
                        </div>
                        <p className="ux-connect-peer-summary">
                          <span>
                            {peer.provider}{peer.version && ` ${peer.version}`}
                            {selectedNode?.sessionNumber != null && ` #${selectedNode.sessionNumber}`}
                            {peer.account
                              ? ` · ${selectedNode?.account || peer.account}`
                              : ""}
                          </span>
                          <small title={peer.cwd}>{peer.cwd}</small>
                        </p>
                        {!state.paused && !peer.paused && (
                          <SessionRole key={"role-" + peer.id} peer={peer} act={act} busy={busy} />
                        )}
                        <OrchestratorSection key={"team-" + peer.id + !!peer.orchestrator} peer={peer} state={state} nodes={nodes}
                          busy={busy} act={act} onSelect={onSelect} onFocus={props.onFocus} />
                        {!state.paused && !peer.paused && !peer.capable && (
                          <ManualSession key={`${peer.id}:${peer.version}:${!!peer.trialAvailable}:${!!peer.launcher}`} peer={peer} state={state} act={act} busy={busy} />
                        )}
                        {!state.paused && !peer.paused && peer.capable && !peer.ready && !selectedNode?.opening && !selectedNode?.attention && (
                          <div className="ux-connect-setup">
                            <strong>Make this chat available</strong>
                            <p>Copy the message, open this chat and send it at an empty prompt. Return here when the chat replies.</p>
                            <div className="ux-connect-actions">
                              <CopyButton size="sm" label="Copy setup message" announce="Setup message copied"
                                text={SETUP_MESSAGE} />
                              <CBtn size="sm" onClick={() => props.onFocus([peer.id])}>Open chat</CBtn>
                            </div>
                          </div>
                        )}
                        {firstLink && next && nextNode && (
                          <div className="ux-connect-setup">
                            <strong>{next.ready ? "Create your first link" : "One more chat to set up"}</strong>
                            <p>{next.ready ? "Choose a topic and direction before saving." : "Check the tools in the other chat, then link the two."}</p>
                            <CBtn size="sm" disabled={busy} onClick={() => {
                              if (next.ready) onDraft({ from: peer.id, to: next.id });
                              else onSelect(next.id);
                            }}>
                              {next.ready ? "Link with " : "Set up "}{nextNode.name}
                              {nextNode.sessionNumber != null && ` · #${nextNode.sessionNumber}`}
                            </CBtn>
                          </div>
                        )}
                        {firstLink && !next && (
                          <p className="ux-connect-panel-hint">{ready.length > 1
                            ? "Drag + to a ready chat, or choose a recipient below."
                            : others.length ? "Select another chat to set up its tools." : "Open another supported chat with New, or check the other chats on the canvas."}</p>
                        )}
                        <CodexListening {...props} peer={peer} />
                        {peer.paused ? (
                          <CBtn disabled={busy} onClick={() => void act({ op: "pause", id: peer.id, paused: false })}>
                            Unmute session
                          </CBtn>
                        ) : (
                          <details key={peer.id} className="ux-connect-panel-help">
                            <summary>Mute session</summary>
                            <p>Muting cancels this session's outstanding exchanges and revokes its delegations. Work already running in its terminal continues.</p>
                            <CBtn tone="quiet" disabled={busy} onClick={() => void act({ op: "pause", id: peer.id, paused: true })}>
                              Mute this session
                            </CBtn>
                          </details>
                        )}
                      </div>
                    )
                  )}
                  {!edge && !state.edges.length && nodes.length > 1 && (
                    <PairPicker
                      collapsed={false}
                      key={`${selected}:${selectedEdge}:${identities}`}
                      nodes={nodes}
                      selected={selected}
                      onDraft={onDraft}
                    />
                  )}
                </>
              )}
              {!edge && !draft && (!peer || !state.edges.length) && <>
              <section className="ux-connect-panel-list" aria-label="Links">
                <div className="ux-connect-section-title">
                  <h3>Connections</h3>
                  {state.edges.length > 0 && nodes.length > 1 && (
                    <PairPicker collapsed key={identities} nodes={nodes} selected={selected} onDraft={onDraft} />
                  )}
                </div>
                {state.edges.map((edge) => (
                  <CBtn
                    className="ux-connect-list-row"
                    data-link-row={edge.id}
                    key={edge.id}
                    onClick={() => {
                      onDraft(null);
                      onEdge(edge.id);
                    }}
                  >
                    <span className="ux-connect-link-label">
                      <PairTitle nodes={nodes} edge={edge} />
                      <span className="ux-connect-link-summary">
                        {edge.topic}
                        <LinkActivity state={state} edge={edge} />
                      </span>
                    </span>
                    <Icon name="opens" size="sm" />
                  </CBtn>
                ))}
                {state.edges.length === 0 && (
                  <p className="ux-connect-panel-hint">
                    Drag + from one chat to another. Choose a topic and save the link.
                  </p>
                )}
              </section>
              <section className="ux-connect-panel-list" aria-label="Sessions">
                <h3>Sessions</h3>
                {nodes.map((node) => (
                  <CBtn
                    className="ux-connect-list-row"
                    active={selected === node.id && !selectedEdge}
                    key={node.id}
                    onClick={() => {
                      onDraft(null);
                      onSelect(node.id);
                    }}
                  >
                    <span className="ux-connect-session-name">
                      <span
                        className="ux-connect-peer-dot"
                        data-state={node.paused ? "paused" : node.ready ? "ready" : "manual"}
                      />
                      {node.sessionNumber != null && `#${node.sessionNumber} · `}{node.name}
                    </span>
                    <small>{node.orchestrator && "Orchestrator · "}{peerStatus(state.nodes.find((peer) => peer.id === node.id), state, node)}</small>
                  </CBtn>
                ))}
              </section>
              <details className="ux-connect-panel-help" open={state.edges.length === 0 || undefined}>
                <summary>How sessions receive messages</summary>
                <p>
                  Listening means a chat is waiting for a message. Other chats may need a new turn.
                  Ask the agent to receive messages during a turn. For older chats, copy messages manually.
                  {isWindows()
                    ? ` ${WINDOWS_BY_HAND} ${WINDOWS_NO_NOTICES} `
                    : " On a verified two-way Codex and Claude link, Wake Claude for reviews can send a local notice for a new review request. "}
                  Pausing or disconnecting does not undo work in a terminal.
                </p>
              </details>
              </>}
            </>
          ) : (
            <>
              <section className="ux-connect-panel-list" aria-label="Outstanding exchanges">
                {pending.length ? (
                  <>
                    <div className="ux-connect-section-title">
                      <h3>Outstanding · {pending.length}</h3>
                      <CBtn size="sm" aria-controls={composerId} aria-expanded={writing} onClick={() => {
                        if (writing) focusInPanel(composer.current);
                        else { focusComposer.current = true; setWriting(true); }
                      }}>New message</CBtn>
                    </div>
                    {pending.filter(item => item.id !== active?.id).map((item) => <ItemCard key={item.id} {...props} item={item}
                      openDecision={() => setDecision(item.id)} />)}
                  </>
                ) : (
                  <p className="ux-connect-panel-hint">No outstanding exchanges.</p>
                )}
              </section>
              <div ref={composer} id={composerId} hidden={pending.length > 0 && !writing}
                onFocus={() => setWriting(true)} tabIndex={-1} role="group" aria-label="Compose a message or review request">
                <Compose
                  key={`${selected}:${identities}`}
                  {...props}
                  keepIn={props.keep ? props.ws : undefined}
                />
              </div>
              {history.length > 0 && (
                <section className="ux-connect-panel-list" aria-label="Recent exchanges">
                  <h3>Recent exchanges</h3>
                  {history.map((item) => (
                    <ItemCard key={item.id} {...props} reveal={opened ?? props.reveal} item={item} />
                  ))}
                </section>
              )}
            </>
          )}
        </>
      )}
      {state.enabled && !state.paused && (
        <footer className="ux-connect-session-status" aria-label="Session status">
          <span>{!state.nodes.length ? "No sessions" : `Tools ready · ${readyCount}/${state.nodes.length}`}</span>
          {readyCount > 0 && (
            <span title={listeners.length ? listeners.map(n => name(nodes, n.id)).join(", ") : "No chat is waiting for a message"}>
              Listening · {listeners.length}
            </span>
          )}
        </footer>
      )}
      </div>
    </aside>
  );
}
