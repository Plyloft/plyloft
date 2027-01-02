import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { linkPaused, type ConnectAction, type ConnectState, type Edge, type Peer } from "../../lib/connectIpc";
import { WINDOWS_BY_HAND, WINDOWS_NO_NOTICES, windowsTrial } from "../../lib/connectWindows";
import { canJoinTeam, SETUP_MESSAGE } from "../../lib/connectTeam";
import { lineTitle } from "../../lib/cardRun";
import { isWindows } from "../../lib/platform";
import { ago, linkWire, wireWords } from "../../lib/wallMap";
import { cantLink, linkTargets, listensTo, madeByHand } from "../../lib/wallLinks";
import { useKanban } from "../../store/kanbanStore";
import { askWallLink } from "../../store/wallLink";
import { ListeningRow } from "../connect/Listening";
import { CopyButton } from "../CopyButton";
import { Icon, MoreMenu, type MenuItem } from "../ux";
import { WallButton, WallRow, WallRows, WallSheet } from "../wall";
import { LeadSheet, ListenSheet, RoleSheet, StopChatSheet } from "./ChatSheets";
import { Alert, LineNow, NewLinkSheet, useLines, usePressed } from "./LineSheets";
import type { TeamMapProps } from "./TeamMap";
import { Mapped } from "./useTeamPage";

// The chats the person linked with no team (5.9): a pair a row, and the same
// line behind it as on the Map. And the way to the first link, from a chat on
// the Wall.

type Act = (action: ConnectAction) => Promise<boolean>;

/** What a chat still needs before its line works by itself. */
function ChatNeeds({ peer, state, name, act, busy, onOpen }: { peer: Peer; state: ConnectState; name: string; act: Act; busy: boolean; onOpen: () => void }) {
  const [trying, setTrying] = useState(false);
  const who = `“${name}”`;
  if (peer.paused && !state.paused) return (
    <div>
      <p>You stopped the messages of {who}.</p>
      <div><WallButton disabled={busy} onClick={() => void act({ op: "pause", id: peer.id, paused: false })}>Resume its messages</WallButton></div>
    </div>
  );
  if (peer.paused || state.paused || (peer.capable && peer.ready)) return null;
  if (peer.capable) return (
    <div>
      <p>{who} still has to check Connect. Copy this message and send it there when it is free.</p>
      <div className="wall-map-acts">
        <CopyButton label="Copy the message" announce="Message copied"
          text={SETUP_MESSAGE} />
        <WallButton look="quiet" onClick={onOpen}>Open the chat</WallButton>
      </div>
    </div>
  );
  const tried = !!peer.version && state.trials?.[peer.provider] === peer.version;
  const canTry = !!peer.version && !!peer.trialAvailable && !tried && !peer.launcher;
  const why = peer.launcher ? (peer.provider === "Claude" ? "It starts Claude through another program, so Plyloft can’t tell which version runs." : "")
    : tried ? "A chat you open now can use the trial. To use it here, close this one when it is done and resume it, then link it again: closing it ends this link."
      : canTry ? `Connect has not been tested with ${peer.provider} ${peer.version}.`
        : peer.version ? `Connect has no tools for ${peer.provider} ${peer.version}.`
          : "It was opened without Connect. Close it when it is done and resume it, then link it again: closing it ends this link.";
  return (
    <div>
      <p>{who} works by copy and paste. {why}</p>
      {canTry && (trying ? <>
        <p>Allow Connect tools for this exact version in new chats in this project until you turn Connect off or quit. The integration may fail. A positive review needs your approval. A negative review stops the request. Automatic wake notices are unavailable.</p>
        <div className="wall-map-acts">
          <WallButton disabled={busy} onClick={() => setTrying(false)}>Cancel</WallButton>
          <WallButton disabled={busy} onClick={() => void act({ op: "trial", id: peer.id, version: peer.version! }).then((ok) => ok && setTrying(false))}>Try this version</WallButton>
        </div>
      </> : <div><WallButton disabled={busy} onClick={() => setTrying(true)}>Try this version…</WallButton></div>)}
    </div>
  );
}

/** One line, opened by itself: what passes on it, what its chats still need,
 *  and its buttons. */
export function LineSheet({ edge, state, now, name, lines, act, error, busy, more, onOpen, onFocus, onClose }: {
  edge: Edge; state: ConnectState; now: number; name: (chat: string) => string; lines: ReturnType<typeof useLines>; act: Act; error?: ReactNode; busy: boolean;
  /** What is of its two chats, where no tile has it. */
  more?: MenuItem[]; onOpen: (request: string) => void; onFocus: (chats: string[]) => void; onClose: () => void;
}) {
  const own = usePressed({ act, error });
  const wire = linkWire(state, edge, edge.from);
  return (
    <WallSheet size="confirm" title={`“${name(edge.from)}” and “${name(edge.to)}”`} onClose={onClose} actions={<WallButton onClick={onClose}>Close</WallButton>}>
      <LineNow state={state} edge={edge} now={now} name={name} />
      {state.nodes.filter((p) => p.id === edge.from || p.id === edge.to).map((p) => (
        <ChatNeeds key={p.id} peer={p} state={state} name={name(p.id)} act={own.act} busy={busy} onOpen={() => { onClose(); onFocus([p.id]); }} />
      ))}
      <div className="wall-map-acts">
        {!state.paused && lines.acts(edge, onClose)}
        {!state.paused && !!more?.length && <MoreMenu items={more} trigger={({ ref, props: its, icon }) => <WallButton look="quiet" ref={ref} aria-label="More for these chats" {...its}><Icon name={icon} /></WallButton>} />}
      </div>
      {wire.item && <div className="wall-line-more"><WallButton look="quiet" onClick={() => { onClose(); onOpen(wire.item!); }}>See it in all messages</WallButton></div>}
      <Alert error={own.error} />
    </WallSheet>
  );
}

/** What a pair's row says on the right. */
function pairSays(state: ConnectState, edge: Edge, name: (chat: string) => string, now: number): string {
  if (linkPaused(state, edge)) return "Paused";
  const wire = linkWire(state, edge, edge.from);
  if (wire.stopped) return "Waits for you";
  if (wire.say === "question") return ["Waiting for an answer", ago(wire.since, now)].filter(Boolean).join(" · ");
  if (wire.item) return wireWords(wire, name(edge.from), name(edge.to), now).replace(/\.$/, "");
  const ends = state.nodes.filter((p) => p.id === edge.from || p.id === edge.to);
  return ends.some((p) => !p.capable) ? "By copy and paste" : ends.some((p) => !p.ready) ? "Not ready yet" : "";
}

export const LINKED_CHATS = "Linked chats";

/** In the place of the Map: every pair the person linked. */
export function LinkedChats({ choose, ...props }: TeamMapProps & { choose?: ReactNode }) {
  const { ws, state, nodes, now, connect, error, busy, notices, toRead = 0, onFocus, onOpen } = props;
  const [opened, setOpened] = useState<string | null>(null);
  const name = (id: string) => nodes.find((n) => n.id === id)?.name ?? "a closed chat";
  const pairs = madeByHand(state.edges);
  const lines = useLines({ ws, links: pairs, state, now, name, act: connect, error, busy: !!busy });
  const edge = pairs.find((e) => e.id === opened);
  const board = useKanban((s) => s.byWorkspace[ws]?.cards);
  // No chat is here any more, but its cards go on or wait.
  const cards = state.paused || pairs.length ? null : lineTitle(state.cardRun, now, board);
  const press = usePressed({ act: connect, error });
  const [asking, setAsking] = useState<{ what: "role" | "listen" | "lead" | "stop"; chat: string } | null>(null);
  const asked = asking && state.nodes.find((p) => p.id === asking.chat);
  const ask = (what: "role" | "listen" | "lead" | "stop", chat: string) => () => { press.fresh(); setOpened(null); setAsking({ what, chat }); };
  const ofChat = { state, name, act: press.act, error: press.error, busy: !!busy, onClose: () => setAsking(null) };
  const more = (e: Edge): MenuItem[] => [{ label: "Open both chats", onSelect: () => { setOpened(null); onFocus([e.from, e.to]); } }, ...state.nodes.filter((p) => !p.paused && (p.id === e.from || p.id === e.to)).flatMap((p): MenuItem[] => [
    "divider",
    { label: `Role of “${name(p.id)}”…`, hint: p.role ?? undefined, onSelect: ask("role", p.id) },
    ...(state.standby?.[p.id] || listensTo(state, p.id).length ? [{ label: `“${name(p.id)}” listens for a while…`, onSelect: ask("listen", p.id) }] : []),
    ...(!props.run && canJoinTeam(p) ? [{ label: `Let “${name(p.id)}” give tasks…`, onSelect: ask("lead", p.id) }] : []),
    { label: `Stop the messages of “${name(p.id)}”…`, onSelect: ask("stop", p.id) },
  ])];
  const menu: MenuItem[] = [
    { label: "All links and messages", onSelect: props.onMap },
    ...(state.paused || !state.enabled ? [] : [{ label: "Pause all links…", onSelect: props.onPauseAll }]),
    ...(state.enabled ? [{ label: "Turn off Connect…", onSelect: props.onTurnOff }] : []),
  ];
  return (
    <section className="wall-map" aria-label={LINKED_CHATS}>
      <div className="wall-map-top">
        <div>
          {choose}
          <div role="status"><h2>{state.paused ? "All links are paused." : pairs.length ? `${pairs.length === 1 ? "1 pair of chats is" : `${pairs.length} pairs of chats are`} linked.` : cards?.head ?? "No chats are linked now."}</h2></div>
          {cards?.sub && <p>{cards.sub}</p>}
          {error && <p role="alert">{error}</p>}
        </div>
        {state.paused ? <WallButton look="main" disabled={busy} onClick={() => void connect({ op: "pause", id: "*", paused: false })}>Resume links</WallButton>
          : nodes.length > 1 && <WallButton onClick={() => askWallLink(ws)}>Link two chats…</WallButton>}
        <MoreMenu items={menu} trigger={({ ref, props: its, icon }) => <WallButton look="quiet" ref={ref} aria-label="More for the linked chats" {...its}><Icon name={icon} /></WallButton>} />
      </div>
      {(toRead > 0 || state.before?.some((t) => t.state === "toResume")) && <div className="wall-map-pairs"><Mapped>{notices}</Mapped></div>}
      {props.listening && props.onListen && !state.paused && props.listening.soon.length + props.listening.stopped.length > 0 && <div className="wall-map-pairs"><Mapped><ul className="wall-team-list" aria-label="Listening"><ListeningRow listening={props.listening} name={name} onListen={props.onListen} busy={busy} again="press its pair below and choose it in the menu there" /></ul></Mapped></div>}
      {pairs.length > 0 && (
        <div className="wall-map-pairs"><WallRows label={LINKED_CHATS}>
          {pairs.map((e) => <WallRow key={e.id} label={`“${name(e.from)}” and “${name(e.to)}”`} detail={e.topic} title={e.topic} value={pairSays(state, e, name, now)} onPress={() => setOpened(e.id)} />)}
        </WallRows></div>
      )}
      {edge && <LineSheet edge={edge} state={state} now={now} name={name} lines={lines} act={connect} error={error} busy={!!busy} more={more(edge)} onOpen={onOpen} onFocus={onFocus} onClose={() => setOpened(null)} />}
      {!edge && lines.sheet}
      {asking && asked && (asking.what === "role" ? <RoleSheet {...ofChat} peer={asked} /> : asking.what === "listen" ? <ListenSheet {...ofChat} peer={asked} onFocus={onFocus} />
        : asking.what === "lead" ? <LeadSheet {...ofChat} peer={asked} nodes={nodes} onFocus={onFocus} />
        : <StopChatSheet called={name(asked.id)} after="Nothing reaches it until you resume them." onStop={() => void connect({ op: "pause", id: asked.id, paused: true })} onClose={() => setAsking(null)} />)}
    </section>
  );
}

/** From a chat on the Wall: Connect on, then the other chat, then the one
 *  question. Over the page, from wherever Connect is drawn. */
export function LinkFromWall({ from, called, state, nodes, act, turnOn, forget, error, busy, onClose, onMade }: {
  /** Null: not with Connect. Empty: chosen here. */
  from: string | null; called: string; state: ConnectState; nodes: readonly { id: string; name: string }[];
  act: Act; turnOn: () => void; /** To delete what is kept of last time. */ forget?: ReactNode; error?: ReactNode; busy: boolean; onClose: () => void; onMade: () => void;
}) {
  const own = usePressed({ act, error });
  const [first, setFirst] = useState(from || null);
  const [other, setOther] = useState<string | null>(null);
  const [turning, setTurning] = useState(false);
  const name = (id: string) => nodes.find((n) => n.id === id)?.name ?? "a closed chat";
  const start = from || first;
  const title = start ? `Link “${name(start)}” to which chat?` : from === "" ? "Link which chat?" : `Link “${called}” to another chat`;
  const sheet = (actions: ReactNode, body: ReactNode, wide = false) => (
    <WallSheet size={wide ? undefined : "confirm"} title={title} canDismiss={!busy} onClose={onClose} actions={<><WallButton disabled={busy} onClick={onClose}>Cancel</WallButton>{actions}</>}>
      {body}
      <Alert error={turning || !state.enabled ? error : own.error} />
    </WallSheet>
  );
  const hints = (id: string) => { const p = state.nodes.find((x) => x.id === id); return !p?.capable ? "By copy and paste" : !p.ready ? "Not ready yet" : ""; };
  const drawn = !state.enabled ? sheet(
    <WallButton look="main" disabled={busy} onClick={() => { setTurning(true); turnOn(); }}>Turn on Connect</WallButton>, <>
      <p>Linked chats exchange updates and ask each other for reviews. This needs Connect, in this project.</p>
      <p>Chats already open work by copy and paste until you close and resume them. A link never gives permission to run commands.</p>
      <p>Connect forgets messages when you turn it off or quit. Each assistant may keep its own history. After a restart it can offer the same links again, and tasks to resume. For that, the texts of tasks, reports and proposed cards, and the goal of a team, stay on this computer for up to 30 days.</p>
      {forget && <Mapped>{forget}</Mapped>}
      {isWindows() && <p>{windowsTrial(state.asksTrial)}{WINDOWS_BY_HAND} {WINDOWS_NO_NOTICES}</p>}
    </>, true)
    : state.paused ? sheet(<WallButton look="main" disabled={busy} onClick={() => void own.act({ op: "pause", id: "*", paused: false })}>Resume links</WallButton>, <p>All links are paused.</p>)
      : start && other ? <NewLinkSheet state={state} from={start} to={other} name={name} act={async (a) => { const ok = await own.act(a); if (ok) onMade(); return ok; }} error={own.error} busy={busy} onClose={onClose} />
        : !start && from === null ? sheet(null, <p>This chat isn’t with Connect. Close it when it is done and resume it, then link it.</p>)
          : start && cantLink(state, start) ? sheet(null, <p>{cantLink(state, start)}.</p>)
            : nodes.length < 2 ? sheet(null, <p>Open another Claude or Codex chat first.</p>)
              : sheet(null, (
                <WallRows label="Chats">
                  {start ? linkTargets(state, start, nodes.map((n) => n.id)).map((t) => <WallRow key={t.id} label={name(t.id)} value={t.why ?? hints(t.id)} onPress={t.why ? undefined : () => setOther(t.id)} />)
                    : nodes.map((n) => { const why = cantLink(state, n.id); return <WallRow key={n.id} label={n.name} value={why ?? hints(n.id)} onPress={why ? undefined : () => setFirst(n.id)} />; })}
                </WallRows>
              ));
  return createPortal(drawn, document.body);
}
