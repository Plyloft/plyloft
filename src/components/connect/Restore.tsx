import { useConnectRestores } from "../../store/connectRestore";
import type { Tile } from "../../store/tileStore";
import type { ConnectAction, ConnectState } from "../../lib/connectIpc";
import type { GraphNode } from "./Graph";
import { describeRule } from "./Prerequisites";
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
    const waiting = peer.pending_resume === true || !!target.attention || !!target.opening;
    return (
      <section key={offer.id} className="ux-connect-restore" aria-label="Previous links">
        <div className="ux-connect-restore-head">
          <strong>Restore previous links?</strong>
          <div className="ux-connect-restore-actions">
            <CBtn disabled={busy || waiting} onClick={async () => {
              if (await act({ op: "restoreLinks", id: offer.id, target: peer.id })) forget(tile.id);
            }}>Restore links</CBtn>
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
              {link.requirements?.map((rule,i) => <span className="ux-connect-restore-topic" key={i}>GitHub · {describeRule(rule)}</span>)}
            </li>;
          })}
        </ul>
        <span className="ux-connect-restore-note">The links start with manual decisions and no wake permission. Earlier requests and decisions remain closed.</span>
        {waiting && <span className="ux-connect-restore-note">Wait for Claude to finish opening the conversation, or ask it to list its Connect peers.</span>}
      </section>
    );
  });
}
