import { isWindows } from "../../lib/platform";
import { connectRows, LISTENING, RUN, useConnectAttention } from "../../store/connectAttention";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Tile } from "../../store/tileStore";
import { useClaudeAccountRows } from "../../store/claudeAccountsStore";
import { accountName } from "../../lib/claudeAccountNames";
import { connectControl, linkPaused, type ConnectAction, type ConnectState, type Item, type LostProposal, type Proposal } from "../../lib/connectIpc";
import { setConnectWaits } from "../../lib/connectWaiting";
import { type ConnectTileBadge, activityDetail, directionLabel, exchangeWaits, isOutstanding, nextStep, outstanding, requestAge, summarizeWaits, useConnectClock } from "../../lib/connectActivity";
import { ConnectGraph, type GraphNode, type GraphEdge, type LinkPreview } from "./Graph";
import type { ClaudeChatReadiness } from "../../lib/claudeChatReadiness";
import { asksConnectTool } from "../../lib/questionText";
import { tileScreenNow } from "../../lib/tileScreen";
import { tileQuestionWords } from "../../lib/tileStatusLine";
import { useConnectRestores } from "../../store/connectRestore";
import { useContinueOn } from "../../store/continueOnActions";
import { ConnectRestore, LostProposals, TeamRestore } from "./Restore";
import { Earlier, ForgetWork, WorkTrouble } from "./Earlier";
import { CLOSED_CHAT, chatState, offeredNames, openProposals, proposer, teamShown } from "../../lib/connectTeam";
import { listeningOf, listeningWords, renewable, roleMessage } from "../../lib/connectListening";
import { sendRoleMessage, textInBox } from "../../store/connectSend";
import type { NotStarted } from "./Listening";
import { useWaking } from "./Waking";
import { useStill } from "../../lib/connectStill";
import { everyBeat } from "../../lib/connectTick";
import { useTitledTeam } from "../../store/connectTitles";
import { wakingOn } from "../../lib/connectWaking";
import { WINDOWS_BY_HAND, WINDOWS_NO_NOTICES, windowsTrial } from "../../lib/connectWindows";
import { reported, unreadReports, useConnectReports } from "../../store/connectReports";
import { useTeamRun } from "../../store/teamRunStore";
import { withHidden } from "../../lib/teamRun";
import type { RunAction, RunConsent, RunSlot, TeamRun } from "../../lib/connectIpc";
import { openTasks, runNeeds, runNews, runNewsShort, runReports } from "../../lib/connectRunView";
import { EndTeamSheet, RunAfterRestart, RunStatus } from "./RunStatus";
import { RunPage } from "./RunPage";
import { RunHere, RunSheet } from "./RunSheet";
import { FocusMessages } from "./StartTeam";
import { ProposalSheet } from "./Proposal";
import { CardRunRow } from "./CardRunRow";
import { ConnectPanel } from "./Panel";
import { CBtn } from "../ux";
import { Icon } from "../ux/Icon";
import "../ux/connectWorkspace.css";

const empty: ConnectState = { enabled: false, paused: false, version: 0, nodes: [], edges: [], items: [] };
// Automatic titles can contain part of the first prompt. Only expose the
// name chosen by the member, never a transcript or a generated fallback.
export function connectName(tile: Pick<Tile, "labelSource" | "label">) {
  const name = tile.label.trim();
  return tile.labelSource === "user" && name && !/[\x00-\x1f\x7f-\x9f]/.test(name) &&
    new TextEncoder().encode(name).length <= 256 ? name : null;
}

/** The person takes something back: it waits for nothing else going on. */
const takesBack = (action: ConnectAction) =>
  ["stopWaking", "pauseRun", "endRun", "pauseCards", "endCards"].includes(action.op) ||
  (action.op === "pause" && action.id === "*" && action.paused);

export function pending(item: Item) {
  return (
    item.status === "manual" ||
    item.status === "waiting" ||
    (item.status === "approved" && item.held === true)
  );
}

export function useConnect(ws: string, tiles: readonly Tile[], showGrid: (expandedId?: string) => void,
  readiness?: ReadonlyMap<string, ClaudeChatReadiness>, showCopies?: () => void) {
  const [raw, setState] = useState(empty);
  const titled = useTitledTeam(ws, raw);
  const { act: sendRun, said, hidden } = useTeamRun(ws, titled, tiles);
  const state = useMemo(() => withHidden(titled, hidden), [titled, hidden]);
  const [mode, setMode] = useState<"grid" | "map" | "focus">("grid");
  const [focus, setFocus] = useState<string[]>([]);
  const [selected, select] = useState<string | null>(null);
  const [edge, chooseEdge] = useState<string | null>(null);
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [draft, onDraft] = useState<{ from: string; to: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"pause" | "disable" | null>(null);
  const [panel, setPanel] = useState(true);
  const lock = useRef(false);
  const rows = useClaudeAccountRows();
  const latest = useRef(state.version);
  latest.current = state.version;
  const refresh = useCallback(async () => {
    try {
      const next = await connectControl(ws, { op: "view" }, latest.current);
      if (!next) return;
      setState((s) => (next.version > s.version ? next : s));
    } catch {
      setError("Could not check Connect. Open it again before sending.");
    }
  }, [ws]);
  // Links saved before the last quit, read once and without a word if it
  // fails. Connect stays off until the person turns it on. A team or a line
  // of cards that went on while the window was loaded again is followed.
  const [later, setLater] = useState(false);
  useEffect(() => {
    let live = true;
    connectControl(ws, { op: "view" }, null)
      .then((next) => { if (live && next && (!next.enabled || next.run || next.cardRun)) setState((s) => (next.version >= s.version ? next : s)); })
      .catch(() => {});
    return () => { live = false; };
  }, [ws]);
  const act = async (action: ConnectAction) => {
    const stop = takesBack(action);
    if (lock.current && !stop) return false;
    if (!stop) {
      lock.current = true;
      setBusy(true);
    }
    setError("");
    try {
      const next = await connectControl(ws, action, state.version);
      setState((s) => (next.version >= s.version ? next : s));
      return true;
    } catch (e) {
      setError(
        typeof e === "string" ? e : "Connect could not confirm the change. Check the latest messages.",
      );
      await refresh();
      return false;
    } finally {
      if (!stop) {
        setBusy(false);
        lock.current = false;
      }
    }
  };
  /** Null, or why not. None of these waits for another action. */
  const runAct = async (action: RunAction): Promise<string | null> => {
    setError("");
    try {
      const next = await sendRun(action);
      setState((s) => (next.version >= s.version ? next : s));
      return null;
    } catch (e) {
      const words = typeof e === "string" ? e : "Connect could not confirm the change. Check the latest messages.";
      setError(words);
      await refresh();
      return words;
    }
  };
  const actRun = async (action: RunAction) => (await runAct(action)) === null;
  // Off, nothing polls: chats opened since then have moved the version on.
  const pressOff = async (action: ConnectAction) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const at = await connectControl(ws, { op: "view" }, null);
      setState(await connectControl(ws, action, at?.version ?? null));
    } catch (e) {
      setError(typeof e === "string" ? e : "Connect could not confirm the change. Check the latest messages.");
      setMode("map");
    } finally {
      setBusy(false);
      lock.current = false;
    }
  };
  const visible = mode === "map";
  const run = state.run ?? null;
  const held = (state.before ?? []).length + openProposals(state).length;
  const keptLine = !!state.team || (held > 0 && !state.hushed);
  const enabled = state.enabled;
  const grid = useCallback(() => {
    setMode("grid");
    setConfirm(null);
  }, []);
  const open = () => {
    setMode("map");
    setError("");
    void refresh();
  };
  const signature = tiles.map((t) => [t.id, t.ptyId, t.newConversation, t.connectResumePty, t.pendingClose].join(":")).join("|");
  useEffect(() => {
    if (!enabled) return;
    void refresh();
    let running = false;
    return everyBeat(1500, async () => {
      if (running || lock.current) return;
      running = true;
      try {
        await refresh();
      } finally {
        running = false;
      }
    });
  }, [enabled, ws, signature, refresh]);

  // The Compare detector can see Codex return to its start screen before
  // the next verified tool call. Remove the old launch from display now.
  // Never identify a new conversation from a prompt or an open file.
  const changedChats = tiles.filter((t) =>
    t.kind === "codex" && t.ptyId && (t.newConversation || t.connectResumePty === t.ptyId) &&
    !t.pendingClose && t.status === "running");
  const retired = state.nodes.find((peer) =>
    peer.provider === "Codex" && changedChats.some((t) => t.ptyId === peer.pty));
  useEffect(() => {
    if (!enabled || !retired) return;
    let disposed = false;
    const revoke = async () => {
      try {
        const next = await connectControl(ws, { op: "retireCodex", id: retired.id, pty: retired.pty }, state.version);
        if (!disposed) setState((s) => next.version > s.version ? next : s);
      } catch {
        // A newer projection retries only if the same launch is still present.
        if (!disposed) {
          await refresh();
          if (!disposed) timer = setTimeout(revoke, 1500);
        }
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    void revoke();
    return () => { disposed = true; clearTimeout(timer); };
  }, [enabled, ws, retired, state.version, refresh]);

  const switches = useContinueOn((s) => s.byTile);
  const live = new Map(
    tiles.filter((t) => t.ptyId && !t.pendingClose && t.status === "running" && !changedChats.includes(t) && switches[t.id]?.closeFailed !== "detached").map((t) => [t.ptyId, t]),
  );
  const peers = state.nodes.filter((n) => live.has(n.pty));
  // One opened without Connect stays without it until it is opened again.
  const openAlready = [...live.values()].some((t) => t.kind === "claude" || t.kind === "codex");
  const firstOn = (chats: string) => openAlready
    ? "Turn it on, then close and reopen the chats already open."
    : `Turn it on before you reopen ${chats}.`;
  const names = new Map<string, string | null>();
  for (const peer of peers) {
    if (peer.paused) continue;
    const label = connectName(live.get(peer.pty)!);
    if ((peer.name ?? null) !== label) names.set(peer.id, label);
  }
  // One versioned update for all renamed launches. A stale write never
  // addresses a replacement by PTY, and the next projection retries it.
  const nameChanges = names.size ? JSON.stringify(Object.fromEntries(names)) : "";
  useEffect(() => {
    if (!enabled || state.paused || !nameChanges || busy) return;
    let disposed = false;
    const sync = async () => {
      try {
        const next = await connectControl(ws, { op: "names", names: JSON.parse(nameChanges) }, state.version);
        if (!disposed) setState(s => next.version > s.version ? next : s);
      } catch {
        if (!disposed) await refresh();
      }
    };
    void sync();
    return () => { disposed = true; };
  }, [ws, enabled, state.paused, state.version, nameChanges, busy, refresh]);
  const ids = new Set(peers.map((p) => p.id));
  const liveEdges = state.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
  const items = state.items.filter(
    (i) => !isOutstanding(i) || (ids.has(i.from) && i.to.every((id) => ids.has(id))),
  );
  const queue = outstanding(items);
  const pendingItems = queue.filter(pending);
  const waits = items.flatMap(exchangeWaits);
  const waitsFor = (id: string) => waits.filter((w) =>
    w.from === id || (w.to === id && (w.phase === "pickup" || w.phase === "review" || w.phase === "message" || w.phase === "task" || w.phase === "work")),
  );
  const peerName = (id: string) => live.get(peers.find((p) => p.id === id)?.pty ?? "")?.label ?? CLOSED_CHAT;
  const now = useConnectClock(enabled && (liveEdges.some((e) => e.delegate) || Object.keys(state.standby ?? {}).length > 0 ||
    items.some(isOutstanding)));
  const seen = useConnectReports((s) => s.seen);
  const beat = useConnectClock(enabled && Object.keys(state.waits ?? {}).length > 0, 10_000);
  const listening = listeningOf({ ...state, nodes: peers, edges: liveEdges }, (id) => {
    const tile = live.get(peers.find((p) => p.id === id)?.pty ?? "");
    return tile && chatState(tile, readiness?.get(tile.id), Date.now());
  }, Math.max(now, beat), seen);
  // Which terminal each chat was in, for one that left: Continue on puts
  // another chat in the same terminal. One the person closed is not said.
  const places = useRef(new Map<string, { tileId: string; label: string; provider: string }>()).current;
  for (const p of peers) places.set(p.id, { tileId: live.get(p.pty)!.id, label: peerName(p.id), provider: p.provider });
  const lostName = (p: LostProposal) => places.get(p.from)?.label ?? p.name ?? p.provider;
  // A report of the run is for its orchestrator, and shown beside its task.
  const forLead = run ? runReports(run, items).join(" ") : "";
  useLayoutEffect(() => { if (forLead) useConnectReports.getState().see(forLead.split(" ")); }, [forLead]);
  const needs = run ? runNeeds(run) : [];
  const news = run ? runNews(run) : null;
  useEffect(() => () => useConnectAttention.getState().publish(ws, []), [ws]);
  useEffect(() => {
    const store = useConnectAttention.getState();
    if (!enabled || state.paused || !(items.length || state.proposals?.length || state.lost?.length || listening.stopped.length || listening.soon.length || needs.length || news)) {
      store.publish(ws, []);
      return;
    }
    const labels = new Map(peers.map((p) => [p.id, {
      tileId: live.get(p.pty)!.id, label: peerName(p.id), provider: p.provider,
    }]));
    store.publish(ws, connectRows(ws, items, labels, now, seen, state.proposals,
      (state.lost ?? []).flatMap((proposal) => {
        const chat = places.get(proposal.from);
        return chat && tiles.some((t) => t.id === chat.tileId && !t.pendingClose) ? [{ proposal, chat }] : [];
      }), listening, run));
  }, [ws, state, tiles, switches, now, seen, beat]);
  const waitingIds = peers
    .filter((p) => state.standby?.[p.id]?.waiting || pendingItems.some((x) => x.from === p.id))
    .map((p) => live.get(p.pty)!.id)
    .join("|");
  // With the words, not a moment after them: a quit in between read the state
  // before.
  useLayoutEffect(() => {
    setConnectWaits(ws, waitingIds ? waitingIds.split("|") : []);
    return () => setConnectWaits(ws, []);
  }, [ws, waitingIds]);
  const focusTiles = focus
    .map((id) => live.get(peers.find((n) => n.id === id)?.pty ?? "")?.id)
    .filter((x): x is string => !!x);
  const focusing = mode === "focus" && focusTiles.length === focus.length && focus.length > 0;
  useEffect(() => {
    if (mode === "focus" && !focusing) grid();
  }, [mode, focusing, grid]);

  const badges = new Map<string, ConnectTileBadge>();
  const terminals = new Map<string, string>();
  // Only an orchestrator asks for these words. Before there is one only a
  // Codex chat's are told: what is sent to it then, the setup message first,
  // still has to say which conversation it is in. The backend forgets each
  // after 20 seconds.
  const states = useRef<() => string>(() => "");
  states.current = () => {
    if (!enabled || state.paused) return "";
    const asked = peers.some((p) => p.orchestrator) ? peers : peers.filter((p) => p.provider === "Codex" && p.capable);
    if (!asked.length) return "";
    const at = Date.now();
    return JSON.stringify(Object.fromEntries(asked.map((p) => {
      const tile = live.get(p.pty)!;
      return [p.id, chatState(tile, readiness?.get(tile.id), at)];
    })));
  };
  // Read only at a beat: it looks at the drawn screens.
  const drafts = useRef<(seen: Record<string, string>) => string[]>(() => []);
  drafts.current = (seen) => peers.filter((p) => seen[p.id] === "yourTurn" && textInBox(p.pty)).map((p) => p.id);
  const stateKey = states.current();
  const told = !!stateKey;
  useEffect(() => {
    if (!told) return;
    const tell = () => {
      const now = states.current();
      if (!now) return;
      const seen = JSON.parse(now);
      const typed = drafts.current(seen);
      void connectControl(ws, { op: "states", states: seen, ...(typed.length ? { drafts: typed } : {}) }, null).catch(() => {});
    };
    tell();
    return everyBeat(5000, tell);
  }, [ws, told, stateKey]);
  const nodes: GraphNode[] = peers.map((p) => {
    const tile = live.get(p.pty)!;
    const stage = readiness?.get(tile.id);
    // Its first screen can be the folder question: that is the one to name.
    const needsPerson = stage === "setup" && tile.question !== "trust" ? "Finish Claude setup"
      : tile.kind === "claude" && tile.question === "decision" && asksConnectTool(tileScreenNow(tile.id)?.blockTail.split("\n") ?? []) ? "Asks to use Plyloft’s tools"
      : tile.question ? tileQuestionWords(tile.kind, tile.question, tile.questionResetsAt)
      : tile.menuInView ? "Check terminal menu" : "";
    if (needsPerson) terminals.set(p.id, needsPerson);
    const request = pendingItems.find((i) => i.from === p.id);
    const nodeWaits = waitsFor(p.id);
    const activity = summarizeWaits(nodeWaits, now);
    const direction = directionLabel(nodeWaits, p.id);
    const activityHint = activityDetail(nodeWaits, peerName, now);
    const inbox = items.filter(
      (x) => x.to.includes(p.id) && !x.received.includes(p.id) && x.status === "sent",
    );
    const incoming = inbox.length;
    const paused = state.paused || p.paused;
    const links = liveEdges.filter((e) => e.from === p.id || e.to === p.id);
    const active = links.filter((e) => !linkPaused(state, e));
    const linksPaused = links.length > 0 && active.length === 0;
    const linked = active.length;
    const window = state.standby?.[p.id];
    const listening = p.ready && p.capable && (state.listening?.includes(p.id) || window?.waiting);
    const status = paused
      ? "Paused"
      : needsPerson ? needsPerson
      : activity
        ? activity.label
        : incoming
          ? incoming + " incoming"
          : linksPaused
            ? "Links paused"
            : listening ? "Listening"
            : window ? window.started ? "Between calls" : "Start in Codex"
            : stage === "starting" && !p.ready && p.capable ? "Opening Claude"
            : p.ready
              ? linked ? "Connected" : "Ready to link"
              : p.capable
                ? "Set up in chat"
                : "Manual copy";
    const trialLabel = p.trial ? "Trial · " : "";
    if (enabled && activity && !paused) {
      // Keep the oldest wait visible even when multiple phases share a tile.
      const summary = activity.phases.length === 1
        ? activity.shortLabel
        : activity.phases.includes("decision")
          ? "Your decision"
          : `${activity.count} open`;
      badges.set(tile.id, {
        label: `${trialLabel}${direction} · ${summary}`,
        age: activity.compactAge,
        detail: `${trialLabel}${direction} · ${activity.shortLabel} · ${activity.age}`,
        long: activity.long,
      });
    } else if (enabled && (paused || incoming || links.length || listening || p.trial)) {
      badges.set(tile.id, {
        label: trialLabel + (paused || incoming || linksPaused || listening || window || !linked
          ? status
          : linked + (linked === 1 ? " link" : " links")),
      });
    }
    const activeRequest = nodeWaits[0];
    const detail = (needsPerson || undefined) ??
      request?.text ??
      items.find((i) => i.id === activeRequest?.requestId)?.text ??
      inbox[0]?.text ??
      active[0]?.topic ??
      (paused || linksPaused ? "" : p.ready ? "Drag + to another chat" : !p.capable ? "Select for options" : stage === "starting" ? "Wait for the prompt" : "Select for instructions");
    return {
      id: p.id,
      name: tile.label,
      sessionNumber: tile.sessionNumber,
      provider: p.trial ? `${p.provider} (Trial)` : p.provider,
      account: p.provider === "Claude" ? (accountName(rows, p.account) ?? "") : "",
      paused,
      ready: p.ready && !linksPaused && !needsPerson,
      status,
      attention: needsPerson,
      opening: stage === "starting" && !p.ready && p.capable,
      activity: paused ? undefined : activity,
      direction,
      activityHint,
      detail,
      orchestrator: p.orchestrator === true,
      chat: chatState(tile, stage, Date.now()),
    };
  });
  const edges: GraphEdge[] = liveEdges.map((e) => {
    const matches = (x: Item) =>
      (x.from === e.from && x.to.includes(e.to)) || (x.from === e.to && x.to.includes(e.from));
    const paused = linkPaused(state, e);
    const edgeWaits = paused ? [] : waits.filter((w) =>
      (w.from === e.from && w.to === e.to) || (w.from === e.to && w.to === e.from),
    );
    const activity = summarizeWaits(edgeWaits, now);
    const last = state.items.find(matches);
    // A group reply belongs only on the wire to that reviewer.
    const recipient = last?.from === e.from ? e.to : e.from;
    const reply = last?.reviews.find((r) => r.by === recipient);
    const directions = new Set(edgeWaits.map((w) => w.from));
    return {
      ...e,
      paused,
      waits: edgeWaits,
      activity,
      activityHint: activityDetail(edgeWaits, peerName, now),
      lastFrom: directions.size > 1 ? undefined : edgeWaits[0]?.from ?? reply?.by ?? last?.from,
    };
  });
  const onSelect = (id: string) => {
    select(id);
    chooseEdge(null);
    onDraft(null);
    setPanel(true);
  };
  const onEdge = (id: string | null) => {
    chooseEdge(id);
    if (id === null) select(null);
    onDraft(null);
    setPanel(true);
  };
  const onFocus = (targets: string[]) => {
    if (targets.some((id) => !ids.has(id))) return;
    showGrid();
    setFocus(targets);
    setMode("focus");
  };
  const attention = items.filter((i) => i.status === "manual").length;
  // The note that carries a report is that report, counted there.
  const unread = unreadReports(items, peers, seen);
  const counted = queue.filter((i) => !i.report || !unread.some((r) => r.id === i.report!.task));
  const count = counted.length;
  const firstOpen = counted[0];
  const nextLabel = firstOpen && nextStep(firstOpen, (id) => {
    const node = nodes.find(n => n.id === id);
    return node?.sessionNumber == null ? peerName(id) : `#${node.sessionNumber} ${node.name}`;
  });
  const selectedNode = nodes.some((n) => n.id === selected) ? selected : (liveEdges.length ? null : nodes[0]?.id ?? null);
  const [messageSelection, showMessages] = useState(0);
  const [reveal, setReveal] = useState<{ request: string } | null>(null);
  // Only a deliberate jump may focus a card. Polling, tab changes and
  // returning to a workspace must not move focus away from a draft.
  const showFirst = () => {
    setMapOpen(true);
    setPanel(true);
    if (firstOpen) setReveal({ request: firstOpen.id });
    showMessages((n) => n + 1);
  };
  useEffect(() => { if (reveal) setReveal(null); }, [reveal]);
  // Only a press opens a proposal. Kept as it was then: the sheet outlives
  // the chat that proposed it, with what the person wrote.
  const [review, setReview] = useState<{ proposal: Proposal; who: string } | null>(null);
  const proposals = openProposals(state);
  const onReview = (id: string) => {
    const proposal = proposals.find((p) => p.id === id);
    const at = state.team?.proposers?.[id];
    const listed = state.team && at != null ? offeredNames(state.team, nodes)[at] : null;
    if (proposal) setReview({ proposal, who: listed ?? proposer(proposal, peerName) });
  };
  // Opened is read, shown where it is kept.
  const openReport = (id: string) => {
    setMapOpen(true);
    useConnectReports.getState().see([id]);
    setPanel(true);
    setReveal({ request: id });
    showMessages((n) => n + 1);
  };
  const room = useRef(state);
  room.current = state;
  const wakeHeld = useStill(useWaking(ws, state, () => room.current), state);
  // One press for the whole team. A chat still waiting begins its wait again
  // with nothing typed. Another gets the message the person sent it before,
  // and only at an empty prompt. One that isn't free is left alone and named.
  const listenAgain = async (): Promise<NotStarted> => {
    const team = { ...state, nodes: peers, edges: liveEdges };
    const at = Date.now();
    const again = renewable(team, at);
    const left: NotStarted = [];
    if (again.length && !(await act({ op: "keepListening", ids: again }))) return left;
    for (const { id } of listening.stopped) {
      const peer = peers.find((p) => p.id === id);
      if (!peer) continue;
      if (state.items.some((i) => i.kind === "ask" && (isOutstanding(i) || i.relayable) && (i.from === id || i.to.includes(id)))) {
        left.push({ id, words: "It has a review open. Finish that first." });
        continue;
      }
      const words = await sendRoleMessage(peer.pty, roleMessage(team, id), () => {
        const now = room.current;
        const same = now.nodes.find((p) => p.id === id);
        return now.enabled && !now.paused && same && !same.paused && same.pty === peer.pty && roleMessage(now, id) === roleMessage(team, id)
          ? null : "Connect changed meanwhile.";
      });
      if (words) left.push({ id, words });
    }
    return left;
  };
  const [teamSelection, showTeam] = useState(0);
  const [starting, setStarting] = useState(false);
  // A team shows its tasks first, and the map on a press.
  const [mapOpen, setMapOpen] = useState(false);
  const teamFirst = !!run && !mapOpen;
  // Kept as it was: the list of copies outlives the team it was of.
  const [ending, setEnding] = useState<TeamRun | null>(null);
  const openRun = () => {
    setMapOpen(false);
    setPanel(true);
    showTeam((n) => n + 1);
    open();
  };
  const onStart = async (consent: RunConsent) => {
    const failed = await runAct({ op: "startRun", consent });
    if (!failed) openRun();
    return failed;
  };
  /** Its chat side by side with others, or its terminal while it isn't one yet. */
  const onSlot = (slot: RunSlot) => {
    if (slot.chat && ids.has(slot.chat)) return onFocus([slot.chat]);
    const tile = slot.pty && tiles.find((t) => t.ptyId === slot.pty && !t.pendingClose);
    if (!tile) return;
    grid();
    showGrid(tile.id);
  };
  const onOpenCopies = () => { grid(); showCopies?.(); };
  const target = useConnectAttention((s) => s.target?.ws === ws ? s.target : null);
  useEffect(() => {
    if (!target || useConnectAttention.getState().target !== target) return;
    useConnectAttention.setState({ target: null });
    if (proposals.some((p) => p.id === target.request)) {
      onReview(target.request);
      return;
    }
    if (state.lost?.some((p) => p.id === target.request)) {
      open();
      return;
    }
    if (target.request === LISTENING || target.request.startsWith(RUN)) {
      setMapOpen(false);
      setPanel(true);
      showTeam((n) => n + 1);
      open();
      return;
    }
    const item = enabled && items.find((item) => item.id === target.request);
    if (!item || !(pending(item) || item.status === "sent" || reported(item))) return;
    showGrid();
    if (reported(item)) openReport(item.id);
    else {
      setMapOpen(true);
      setPanel(true);
      setReveal(target);
      showMessages((n) => n + 1);
    }
    open();
  }, [target]);
  const selectTile = (tileId: string) => {
    setReveal(null);
    const peer = peers.find((p) => live.get(p.pty)?.id === tileId);
    if (peer) {
      onSelect(peer.id);
      // Open an exchange counted by this badge, even in a busy workspace.
      // A member decision takes priority, then the longest wait.
      const first = waitsFor(peer.id).sort((a, b) =>
        Number(b.phase === "decision") - Number(a.phase === "decision") || a.created - b.created,
      )[0];
      if (first) {
        setReveal({ request: first.requestId });
        showMessages((n) => n + 1);
      }
    }
    open();
  };
  // The ages in the team view, which has nothing else that ticks.
  const slow = useConnectClock(enabled && visible && (panel || teamFirst) && peers.some((p) => p.orchestrator), 10_000);
  const overdue = items.filter((item) => (pending(item) || item.status === "sent") && now - item.created >= 600_000).length;
  const associations = useConnectRestores((s) => s.byTile);
  const hasOffer = state.restores?.some((offer) => {
    const peer = peers.find((p) => p.id === offer.target?.id);
    const tile = peer && live.get(peer.pty);
    const association = tile && associations[tile.id];
    return association?.workspaceId === ws && association.offerId === offer.id;
  });
  const recover = enabled ? tiles.filter((tile) => {
    const change = switches[tile.id];
    return !tile.pendingClose && (change?.failed || (change?.closeFailed && !peers.some((p) => p.pty === tile.ptyId)));
  }) : [];
  // Claude's, as the backend saw it leave.
  const leftChats = tiles.filter((t) => t.kind === "claude" && t.ptyId && state.left?.includes(t.ptyId) &&
    !t.pendingClose && t.status === "running" && !recover.includes(t));
  const outside = enabled ? [...changedChats, ...leftChats] : [];
  const excluded = outside.length;
  const outsideKind = !leftChats.length ? "Codex " : !changedChats.length ? "Claude " : "";
  const resumable = (state.before ?? []).filter((t) => t.state === "toResume" && !t.needs).length;
  const summary = [
    recover.length ? "Account switch failed" : "",
    attention ? `${attention} for you` : "",
    enabled && run ? runNewsShort(run) : "",
    enabled && needs.some((x) => !x.inTerminal && !x.key.startsWith("look-")) ? "Team needs you" : "",
    enabled && terminals.size ? `${terminals.size} in terminal` : "",
    enabled && proposals.length ? `${proposals.length} ${proposals.length === 1 ? "proposal" : "proposals"}` : "",
    overdue ? `${overdue} over 10m` : "",
    enabled && unread.length ? `${unread.length} ${unread.length === 1 ? "report" : "reports"}` : "",
    listeningWords(listening),
    excluded ? `${excluded} outside Connect` : "",
    hasOffer ? "Restore links" : "",
    enabled && !state.paused && state.team?.links.some((l) => l.state === "ready") ? "Recreate links" : "",
    enabled && !state.paused && resumable ? `${resumable} to resume` : "",
  ].filter(Boolean);
  const button = (
    <CBtn
      tone="quiet"
      active={visible}
      aria-pressed={visible}
      onClick={
        visible
          ? grid
          : () => {
              if (attention || overdue) showFirst();
              else if (run) setMapOpen(false);
              else if ((proposals.length || unread.length || listening.stopped.length || listening.soon.length) && teamShown(state)) { setPanel(true); showTeam((n) => n + 1); }
              else if (unread.length) openReport(unread[0].id);
              open();
            }
      }
      title="Coordinate terminal sessions in this workspace"
      aria-label={summary.length ? [`Connect${count ? ` (${count})` : ""}${state.paused ? " · Paused" : ""}`, ...summary].join(" · ") : undefined}
    >
      <Icon name="blockedBy" />
      Connect{count > 0 && !attention ? ` (${count})` : enabled && state.paused ? " · Paused" : ""}
      {summary.length > 0 && (
        <span className="ux-connect-summary" data-calm={(summary.length === 1 && !!run?.ready && !run.look.length && summary[0] === runNewsShort(run)) || undefined} title={summary.join(" · ")}>
          {summary.slice(0, 2).join(" · ")}
          {summary.length > 2 && <>
            <span className="ux-connect-summary-more"> …</span>
            <span className="ux-connect-summary-rest"> · {summary.slice(2).join(" · ")}</span>
          </>}
        </span>
      )}
    </CBtn>
  );
  const sheet = review && (
    <ProposalSheet key={review.proposal.id} ws={ws} first={review.proposal} who={review.who}
      live={state.proposals?.find((p) => p.id === review.proposal.id)} act={act} onClose={() => {
        setReview(null);
        // It said so itself.
        if (state.lost?.some((p) => p.id === review.proposal.id)) void act({ op: "dismissProposal", id: review.proposal.id });
      }} />
  );
  // Keyed: the same sheet, with what was typed, when the last chat closes.
  const sheets = (sheet || starting || ending) && (
    <Fragment key="connect-sheets">
      {sheet}
      {starting && <RunSheet ws={ws} onStart={onStart} onClose={() => setStarting(false)} />}
      {ending && <EndTeamSheet ws={ws} run={run?.id === ending.id ? run : ending} act={actRun}
        open={openTasks(run?.id === ending.id ? run : ending, state)}
        onClose={() => setEnding(null)} onOpenCopies={() => { setEnding(null); onOpenCopies(); }} />}
    </Fragment>
  );
  const canvas =
    enabled || visible ? (
      <div className="ux-connect-workspace" hidden={!visible} inert={!visible}>
        <div className="ux-connect-strip">
          <strong>{teamFirst ? "Your team" : "Connect"}</strong>
          <span className="ux-connect-caption" role="status">
            {teamFirst ? "" : !enabled ? "Setup" : state.paused
              ? "Paused"
              : `${nodes.length} ${nodes.length === 1 ? "session" : "sessions"} · ${edges.length} ${edges.length === 1 ? "link" : "links"}`}
          </span>
          {run && <CBtn tone="quiet" data-run="map" onClick={() => setMapOpen(teamFirst)}>{teamFirst ? "Show the map" : "Back to the team"}</CBtn>}
          {enabled && !teamFirst && (
            <>
              {!run && <CBtn onClick={() => setStarting(true)}>Start a team…</CBtn>}
              <CBtn tone="quiet" onClick={() => setPanel(!panel)}>
                {panel ? "Hide details" : "Links and messages"}
              </CBtn>
              <CBtn
                tone="quiet"
                disabled={busy && state.paused}
                onClick={() =>
                  state.paused ? void act({ op: "pause", id: "*", paused: false }) : setConfirm("pause")
                }
              >
                {state.paused ? "Resume links" : "Pause all"}
              </CBtn>
              <CBtn tone="quiet" disabled={busy} onClick={() => setConfirm("disable")}>
                Turn off
              </CBtn>
            </>
          )}
          <CBtn onClick={grid}>Back to grid</CBtn>
        </div>
        {run && !teamFirst && <RunStatus key={run.id} run={run} now={{ asks: nodes, items: state.items, before: state.before, held: wakeHeld }} act={actRun} onOpenChats={(chats) => onFocus(chats.filter((id) => ids.has(id)))} onEnd={() => setEnding(run)} />}
        {enabled && !teamFirst && (terminals.size > 0 || count > 0) && (
          <div className="ux-connect-strip ux-connect-attention" aria-label="Needs attention" role="group">
            {firstOpen && (
              <CBtn className="ux-connect-next" data-decision={attention > 0} title={nextLabel} onClick={showFirst}>
                <span>{nextLabel}</span>
                <small>{requestAge(firstOpen.created, now)} · {count} open</small>
                <Icon name="opens" size="sm" />
              </CBtn>
            )}
            {nodes.filter((node) => terminals.has(node.id)).map((node) => (
              <CBtn key={node.id} className="ux-connect-question" tone="quiet" onClick={() => onFocus([node.id])}
                aria-label={`${terminals.get(node.id)} · ${node.name}${node.sessionNumber == null ? "" : ` · #${node.sessionNumber}`}`}
                title={`Open ${node.name} in Focus`}>
                <span>{node.sessionNumber != null && `#${node.sessionNumber} · `}{terminals.get(node.id)} · {node.name}</span>
              </CBtn>
            ))}
          </div>
        )}
        {excluded > 0 && !teamFirst && (
          <details className="ux-connect-excluded">
            <summary>
              <strong>{excluded} {outsideKind}{excluded === 1 ? "session" : "sessions"} outside Connect</strong>
              <span>{outside.map((t) => t.sessionNumber == null ? t.label : `#${t.sessionNumber} ${t.label}`).join(" · ")}</span>
            </summary>
            {outside.map((tile) => (
              <div key={tile.id} className="ux-connect-excluded-row">
                <span>
                  {tile.kind === "claude" ? <>
                    {`Claude changed conversations in ${tile.label}. The previous links are closed. `}
                    To reconnect, close this terminal when ready, then choose New → Resume… and create new links. If
                    nothing was said in the new conversation yet, open another chat with New.
                  </> : <>
                  {tile.connectResumePty === tile.ptyId
                    ? `Codex resume selected in ${tile.label}. `
                    : `Codex changed conversations in ${tile.label}. `}
                  {tile.cliSessionId
                    ? "The conversation is identified. Previous links are closed. "
                    : tile.connectResumePty === tile.ptyId
                      ? isWindows()
                        ? "The previous links are closed. Reopen may ask you to choose this chat. "
                        : "The previous links are closed. Type /status in this terminal. If tabs appear, open Session with the right arrow. "
                      : "The previous links are closed. Send a first message in the new conversation, so that it can be resumed. "}
                  To reconnect, close this terminal when ready, then choose New → Resume… and create new links.
                  </>}
                </span>
                <CBtn size="sm" aria-label={`Show terminal${tile.sessionNumber != null ? ` #${tile.sessionNumber}` : ""} · ${tile.label}`}
                  onClick={() => { grid(); showGrid(tile.id); }}>
                  Show terminal{tile.sessionNumber != null && ` #${tile.sessionNumber}`}
                </CBtn>
              </div>
            ))}
          </details>
        )}
        {recover.map((tile) => (
          <div className="ux-connect-warning" key={tile.id} role="status">
            {tile.status === "running"
              ? `${tile.label} is outside Connect after the account switch failed. Return to the grid. When ready, exit Claude in its terminal, choose Continue, then create new links.`
              : `${tile.label}: the account switch failed. Return to the grid for the account recovery options, then create new links.`}
          </div>
        ))}
        <div className="ux-connect-notices">
        <ConnectRestore ws={ws} state={state} tiles={tiles} nodes={nodes} act={act} busy={busy} />
        {enabled && <LostProposals state={state} nameOf={lostName} act={act} busy={busy} />}
        <WorkTrouble state={state} act={act} busy={busy} />
        <CardRunRow ws={ws} state={state} act={act} busy={busy} />
        {!run && <TeamRestore ws={ws} state={state} nodes={nodes} act={act} busy={busy} />}
        {enabled && !state.paused && !teamFirst && <Earlier state={state} nodes={nodes} act={act} busy={busy} onReview={onReview} />}
        </div>
        {error && (
          <div role="alert" className="ux-connect-warning">
            {error}{" "}
            <CBtn
              onClick={() => {
                setError("");
                void refresh();
              }}
            >
              Refresh
            </CBtn>
          </div>
        )}
        {confirm && (
          <div className="ux-connect-warning" role="alert">
            {confirm === "disable" ? "Clear links and messages for this workspace?" : "Pause all links?"}{" "}
            {confirm === "pause" && run
              ? "Your team pauses too and keeps its tasks: Resume team goes on with them. Other exchanges will be cancelled and delegations revoked. A chat in the middle of a turn finishes it."
              : "Pending exchanges will be cancelled and delegations revoked. Terminal work continues."}
            {confirm === "disable" && run && " Your team ends. Its copies stay in Terminals › Copies."}
            {confirm === "disable" && " These links and their tasks won’t be offered after a restart."}
            {confirm === "pause" && wakingOn(state) && " Plyloft also stops waking chats, until you allow it again."}
            <CBtn onClick={() => setConfirm(null)}>Keep working</CBtn>
            <CBtn
              tone="danger"
              disabled={busy && confirm === "disable"}
              onClick={async () => {
                const off = confirm === "disable";
                if (
                  await act(off ? { op: "enable", enabled: false } : { op: "pause", id: "*", paused: true })
                ) {
                  setConfirm(null);
                  if (off) {
                    onDraft(null);
                    chooseEdge(null);
                    select(null);
                    grid();
                  }
                }
              }}
            >
              {confirm === "disable" ? "Clear and turn off" : "Confirm pause"}
            </CBtn>
          </div>
        )}
        {run && teamFirst && (
          <RunPage key={run.id} ws={ws} run={run} now={Math.max(now, slow)} state={{ ...state, nodes: peers, items, edges: liveEdges }} nodes={nodes}
            onFocus={onFocus} onOpen={(id) => {
              const chat = state.items.find((i) => i.id === id)?.to[0];
              if (chat && ids.has(chat)) onFocus([chat]);
              else openReport(id);
            }}
            onReview={onReview} listening={listening} wakeHeld={wakeHeld} runAct={runAct} said={said} onSlot={onSlot}
            act={actRun} onEnd={() => setEnding(run)} onOpenCopies={onOpenCopies} />
        )}
        {!enabled ? (
          <div className="ux-connect-intro" hidden={teamFirst}>
            <div className="ux-connect-intro-body">
              {!run && <RunHere ws={ws} onStart={onStart} />}
              <details className="ux-connect-panel-help ux-connect-intro-other" open={!!run || undefined}>
              <summary>Link chats yourself</summary>
              <p>Let chats exchange updates and ask each other for reviews in this workspace.</p>
              <ol>
                <li><strong>Open two chats</strong> with New after enabling Connect. Chats already open stay in manual mode.</li>
                <li><strong>Select each chat</strong> on the canvas. Follow its setup instructions until both show Tools ready.</li>
                <li><strong>Drag + to the other chat.</strong> Choose a topic, direction and who can approve. Save the link.</li>
              </ol>
              <p className="ux-connect-intro-note">
                Agents follow your waiting instructions. A link never grants command permissions.
                Connect forgets messages when you turn it off or quit. Each assistant may keep its own history.
                {" After a restart it can offer the same links again, and tasks to resume. For that, the texts of tasks, reports and proposed cards, and the goal of a team, stay on this computer for up to 30 days."}
              </p>
              {(held > 0 || !!run || !!state.proposals?.length || !!state.trouble?.file || !!state.runTrouble?.file) && <ForgetWork busy={busy} onForget={() => pressOff({ op: "forgetWork" })} />}
              {isWindows() && (
                <p className="ux-connect-intro-note">
                  <strong>On Windows.</strong> {windowsTrial(state.asksTrial)}{WINDOWS_BY_HAND} {WINDOWS_NO_NOTICES}
                </p>
              )}
              <CBtn disabled={busy} onClick={() => void act({ op: "enable", enabled: true })}>
                Enable Connect here
              </CBtn>
              <p className="ux-connect-intro-note">{`Connect tools need a compatible version of Claude Code or Codex${isWindows() ? "" : " on Mac"}. Select a manual chat on the canvas to see its version and options.`}</p>
              <p className="ux-connect-one-off"><strong>Sharing one answer?</strong> Use Compare to select or edit a reply before passing it between Claude and Codex. No link needed.</p>
              </details>
            </div>
          </div>
        ) : (
          <div className="ux-connect-body" hidden={teamFirst}>
            <div className="ux-connect-map">
              <ConnectGraph
                preview={preview}
                nodes={nodes}
                outside={excluded}
                edges={edges}
                selected={selectedNode}
                selectedEdge={edge}
                onSelect={onSelect}
                onEdge={onEdge}
                onLink={(from, to) => {
                  onSelect(from);
                  onDraft({ from, to });
                }}
                onFocus={onFocus}
              />
            </div>
            <div className="ux-connect-inspector" hidden={!panel}>
              <ConnectPanel
                ws={ws}
                shown={visible && panel}
                teamSelection={teamSelection}
                messageSelection={messageSelection}
                reveal={reveal}
                now={Math.max(now, slow)}
                state={{ ...state, nodes: peers, items, edges: liveEdges }}
                nodes={nodes}
                selected={selectedNode}
                selectedEdge={edge}
                draft={draft}
                onSelect={onSelect}
                onEdge={onEdge}
                onDraft={onDraft}
                onPreview={setPreview}
                onFocus={onFocus}
                act={act}
                busy={busy}
                onReview={onReview}
                listening={listening}
                onListen={listenAgain}
                wakeHeld={wakeHeld}
                runAct={runAct}
                onStartTeam={() => setStarting(true)}
                onSlot={onSlot}
                said={said}
                onOpenCopies={onOpenCopies}
              />
            </div>
          </div>
        )}
      </div>
    ) : null;
  // Also one the person had stopped before they quit: nothing else names it.
  const again = run?.state === "paused" && (run.why === "quit" || !run.slots.some((s) => s.chat || s.pty)) ? run : null;
  return {
    button,
    enabled,
    overlay: canvas,
    /** Drawn apart from the tiles: it outlives the last of them. */
    sheet: sheets,
    visible,
    grid,
    open,
    focusTiles: focusing ? focusTiles : [],
    badges,
    selectTile,
    /** Chats that Resume team opens again, while that is offered. */
    toResume: again && !later && !visible ? again.slots.filter((s) => s.why !== "closed" && s.why !== "skipped").length : 0,
    // Chats reopened before Connect is on come back without its tools.
    teamLine: !visible && (state.trouble || state.runTrouble || (again && !later) || (!enabled && !later && keptLine)) ? (<>
      <WorkTrouble state={state} act={act} busy={busy} />
      {again && !later && <RunAfterRestart run={again} onLater={() => setLater(true)}
        tasks={openTasks(again, state)}
        act={async (action) => {
          const done = await actRun(action);
          if (!done) setMode("map");
          return done;
        }} />}
      {!again && !enabled && !later && keptLine && <div className="ux-connect-restore" role="region" aria-label="Connect links from last time">
        <div className="ux-connect-restore-head">
          <span>{state.team
            ? `Connect linked ${state.team.chats.length} chats here last time. ${firstOn("them")}`
            : `Connect kept ${held} ${held === 1 ? "task or proposal" : "tasks and proposals"} from last time. ${firstOn("the chats")}`}</span>
          <div className="ux-connect-restore-actions">
            <CBtn size="sm" disabled={busy} onClick={() => void pressOff({ op: "enable", enabled: true })}>Turn on Connect</CBtn>
            {!state.team && <ForgetWork busy={busy} onForget={() => pressOff({ op: "forgetWork" })} />}
            <CBtn size="sm" tone="quiet" onClick={() => { setLater(true); if (held > 0 && !state.hushed) void pressOff({ op: "hushWork" }); }}>Not now</CBtn>
          </div>
        </div>
      </div>}
    </>) : null,
    focusBar: focusing ? (
      <div className="ux-connect-strip">
        <strong>Focus</strong>
        <span className="ux-connect-caption">
          {focus.map((id) => nodes.find((n) => n.id === id)?.name).join("  /  ")}
        </span>
        <FocusMessages state={{ ...state, nodes: peers, edges: liveEdges }} nodes={nodes} ids={focus} />
        <CBtn onClick={open}>{run && !mapOpen ? "Back to the team" : "Back to canvas"}</CBtn>
        <CBtn onClick={grid}>Show all terminals</CBtn>
      </div>
    ) : null,
  };
}
