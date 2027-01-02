import { machineWords } from "../../lib/platform";
import { offeredNames } from "../../lib/connectTeam";
import { reopenButtonWords } from "../../lib/terminalConversations";
import { useConnectRestores } from "../../store/connectRestore";
import { useReopen } from "../../store/reopenStore";
import type { Tile } from "../../store/tileStore";
import type { ConnectAction, ConnectState, LostProposal } from "../../lib/connectIpc";
import type { GraphNode } from "./Graph";
import { describeRule } from "./Prerequisites";
import { SETUP_MESSAGE } from "../../lib/connectTeam";
import { CopyButton } from "../CopyButton";
import { CBtn } from "../ux";
import "../ux/connectRestore.css";

interface Props {
  ws: string;
  state: ConnectState;
  tiles: readonly Tile[];
  nodes: readonly GraphNode[];
  act: (action: ConnectAction) => Promise<boolean>;
  busy: boolean;
}

const CHAT_STATE = {
  open: "Open",
  unverified: "Open, not checked yet",
  missing: "Not open with Connect",
  twice: "Open twice",
  paused: "Muted",
} as const;

const LINK_STATE = {
  waiting: "Waits for a chat above",
  checks: "Not recreated: GitHub prerequisites",
  paused: "Not recreated: paused",
} as const;

/** The links saved before Plyloft last quit. One press makes fresh ones
 *  between the conversations that are open again, and nothing by itself. The
 *  press is the consent, so every link it makes is listed whole. */
/** Proposals nobody can press any more, said once. Only a press ends it. */
export function LostProposals({ state, nameOf, act, busy }: Pick<Props, "state" | "act" | "busy"> & { nameOf: (p: LostProposal) => string }) {
  return (state.lost ?? []).map((p) => {
    const them = p.cards === 1 ? "it" : "them";
    return (
      <section key={p.id} className="ux-connect-restore" role="status" aria-label="A proposal is gone">
        <div className="ux-connect-restore-head">
          <span>
            {p.unverified
              ? `Plyloft couldn’t verify the chat “${nameOf(p)}” any more before you decided on `
              : `The chat “${nameOf(p)}” ended or was continued as a new one before you decided on `}
            {p.cards === 1 ? "1 card it proposed. It wasn’t created. " : `${p.cards} cards it proposed. They weren’t created. `}
            Ask the orchestrator for {them} again.
          </span>
          <div className="ux-connect-restore-actions">
            <CBtn tone="quiet" disabled={busy} onClick={() => void act({ op: "dismissProposal", id: p.id })}>Dismiss</CBtn>
          </div>
        </div>
      </section>
    );
  });
}

export function TeamRestore({ ws, state, nodes, act, busy, onWall }: Omit<Props, "ws" | "tiles"> & { ws?: string; /** No grid and no canvas there. */ onWall?: boolean }) {
  // What the grid offers now, until the first session is opened.
  const closed = useReopen((s) => (ws ? s.byWorkspace[ws]?.length ?? 0 : 0));
  const team = state.team;
  if (!team || state.paused) return null;
  const has = (word: keyof typeof CHAT_STATE) => team.chats.some((c) => c.state === word);
  const names = offeredNames(team, nodes);
  const count = (word: string) => team.links.filter((l) => l.state === word).length;
  const ready = count("ready");
  const total = ready + count("waiting");
  const kept = (n: number, one: string, many: string) => n > 0 && (
    <span className="ux-connect-restore-note">
      {n === 1 ? one : `${n} ${many}`} Create {n === 1 ? "it" : "them"} again yourself.
    </span>
  );
  return (
    <section className="ux-connect-restore" aria-label="Links from last time">
      <div className="ux-connect-restore-head">
        <strong>{state.enabled ? "Recreate the links from last time?" : "Connect linked these chats last time"}</strong>
        <div className="ux-connect-restore-actions">
          {state.enabled && total > 0 && (
            <CBtn disabled={busy || !ready} onClick={() => void act({ op: "restoreTeam" })}>
              {ready && ready < total ? `Recreate ${ready} of ${total} links` : `Recreate ${total} ${total === 1 ? "link" : "links"}`}
            </CBtn>
          )}
          <CBtn tone="quiet" disabled={busy} onClick={() => void act({ op: "dismissTeam" })}>Dismiss</CBtn>
        </div>
      </div>
      {/* What to do comes before the lists, so a long one never hides it. */}
      <span className="ux-connect-restore-note">Until you recreate them, these chats don’t talk. Earlier messages and delegations don’t come back.{state.before?.some((t) => t.state === "toResume") && " Tasks wait for you to resume them."}</span>
      {!state.enabled && <span className="ux-connect-restore-note">Enable Connect first, then {closed > 0 ? `go back to the grid and choose ${reopenButtonWords(closed)}.` : machineWords("close each of these chats if it is open and choose New → Resume… to reopen it.")}</span>}
      {state.enabled && has("missing") && (
        <span className="ux-connect-restore-note">{onWall ? "Resume a missing chat from its tile on the Wall." : closed > 0 ? `Go back to the grid and choose ${reopenButtonWords(closed)}.` : "Choose New → Resume… to reopen a missing conversation."} If it is open without Connect, close it first.</span>
      )}
      {state.enabled && has("unverified") && onWall && (
        <span className="ux-connect-restore-note">For each chat not checked yet: copy this message and send it in the chat. Connect can then check its conversation. <CopyButton size="sm" label="Copy the message" announce="Message copied" text={SETUP_MESSAGE} /></span>
      )}
      {state.enabled && has("unverified") && !onWall && (
        <span className="ux-connect-restore-note">For each chat not checked yet: select it on the canvas, choose Copy setup message and send it in the chat. Connect can then check its conversation.</span>
      )}
      {has("twice") && <span className="ux-connect-restore-note">Close one of the chats that show the same conversation.</span>}
      {kept(count("checks"), "1 link had GitHub prerequisites.", "links had GitHub prerequisites.")}
      {kept(count("paused"), "1 link was paused.", "links were paused.")}
      <ul className="ux-connect-restore-links" aria-label="Chats">
        {team.chats.map((chat, i) => (
          <li key={i}>
            <span>{[names[i], chat.orchestrator && "Orchestrator", chat.role].filter(Boolean).join(" · ")}</span>
            <span className="ux-connect-restore-state">{CHAT_STATE[chat.state]}</span>
          </li>
        ))}
      </ul>
      <ul className="ux-connect-restore-links" aria-label="Links">
        {team.links.map((link, i) => (
          <li key={i}>
            <span>{names[link.from]} {link.both ? "↔" : "→"} {names[link.to]}</span>
            <span className="ux-connect-restore-topic">{[
              link.topic,
              link.tasksTo != null && `${names[link.tasksTo]} takes tasks from ${names[link.tasksTo === link.from ? link.to : link.from]}`,
              link.state !== "ready" && LINK_STATE[link.state],
            ].filter(Boolean).join(" · ")}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const sessionName = (node: GraphNode) => [node.name, node.account].filter(Boolean).join(" · ");

/** A versioned preview of fresh links for the exact tile opened by Continue on. */
export function ConnectRestore({ ws, state, tiles, nodes, act, busy }: Props) {
  const { byTile, forget } = useConnectRestores();
  if (!state.enabled || state.paused) return null;
  return (state.restores ?? []).map((offer) => {
    const tile = tiles.find((t) => {
      const association = byTile[t.id];
      return association?.workspaceId === ws && association.offerId === offer.id &&
        t.status === "running" && !t.pendingClose && !!t.ptyId;
    });
    if (!tile || !offer.target || !offer.links.length) return null;
    const association = byTile[tile.id];
    const peer = state.nodes.find((p) => p.id === offer.target?.id && p.pty === tile.ptyId);
    const target = nodes.find((n) => n.id === peer?.id);
    if (!peer || !target || !peer.capable || peer.paused || target.paused || peer.account !== association.account) return null;
    // The preview must show every link the backend could create. A tile
    // disappearing before the next room refresh hides this offer meanwhile.
    const preview = offer.links.map((link) => ({ link, counterpart: nodes.find((n) => n.id === link.counterpart) }));
    if (preview.some(({ counterpart }) => !counterpart || counterpart.paused)) return null;
    const team = offer.orchestrator || offer.role || offer.links.some((l) => l.tasks);
    const waiting = peer.pending_resume === true || !!target.attention || !!target.opening;
    return (
      <section key={offer.id} className="ux-connect-restore" aria-label="Previous links">
        <div className="ux-connect-restore-head">
          <strong>Restore previous links?</strong>
          <div className="ux-connect-restore-actions">
            {team && <CBtn tone="strong" disabled={busy || waiting} onClick={async () => {
              if (await act({ op: "restoreLinks", id: offer.id, target: peer.id, team: true })) forget(tile.id);
            }}>Restore links, role and tasks</CBtn>}
            <CBtn disabled={busy || waiting} onClick={async () => {
              if (await act({ op: "restoreLinks", id: offer.id, target: peer.id })) forget(tile.id);
            }}>{team ? "Links only" : "Restore links"}</CBtn>
            <CBtn tone="quiet" disabled={busy} onClick={async () => {
              if (await act({ op: "dismissRestore", id: offer.id })) forget(tile.id);
            }}>Dismiss</CBtn>
          </div>
        </div>
        <ul className="ux-connect-restore-links">
          {preview.map(({ link, counterpart }) => {
            const first = sessionName(link.outgoing ? target : counterpart!);
            const second = sessionName(link.outgoing ? counterpart! : target);
            return <li key={link.id}>
              <span>{first} {link.both ? "↔" : "→"} {second}</span>
              <span className="ux-connect-restore-topic">{link.topic}</span>
              {link.tasks && <span className="ux-connect-restore-topic">{link.tasks === "chat"
                ? `${sessionName(target)} takes tasks from ${sessionName(counterpart!)}`
                : `${sessionName(counterpart!)} takes tasks from ${sessionName(target)}`}</span>}
              {link.requirements?.map((rule,i) => <span className="ux-connect-restore-topic" key={i}>GitHub · {describeRule(rule)}</span>)}
            </li>;
          })}
        </ul>
        <span className="ux-connect-restore-note">The links start with manual decisions and no wake permission. Earlier requests and decisions remain closed.</span>
        {team && <span className="ux-connect-restore-note">
          {[offer.orchestrator && "Orchestrator", offer.role && `Role: ${offer.role}`].filter(Boolean).map((w) => `${w}. `)}
          Who takes tasks and the role come back only with that press. Earlier tasks stay closed. Send the chat its message again to go on.
        </span>}
        {waiting && <span className="ux-connect-restore-note">Wait for Claude to finish opening the conversation, or ask it to list its Connect peers.</span>}
      </section>
    );
  });
}
