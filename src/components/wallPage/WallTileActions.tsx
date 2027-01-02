import type { MouseEvent, ReactNode } from "react";
import type { WallItem } from "../../lib/wallItems";
import { conversationTitle, RESUME_IN_PROJECT } from "../../lib/terminalConversations";
import { useDoctor } from "../../store/doctorStore";
import { usePaused, type PausedSession } from "../../store/pausedStore";
import { rowsInLine, useReopenAll } from "../../store/reopenAll";
import { allPaused, closeOnWall, notResumedOf, pausedOf, resumeTile, tileResume, useNotResumed } from "../../store/wallResume";
import { PUT_BACK, useWallPutBack } from "../../store/wallPlaces";
import { askWallLink } from "../../store/wallLink";
import { useTiles } from "../../store/tileStore";
import { Icon, MoreMenu, type MenuItem } from "../ux";
import { isOrchestrator, ORCHESTRATOR } from "../../lib/orchestrator";
import { useOrchestratorOf } from "../../store/orchestrator";
import { WallButton } from "../wall";
import { orchestratorItems } from "./Orchestrator";

/** The buttons of one tile: its paused chats' Resume. A card's
 *  Builder and a team go on from their own page, where a press on the tile
 *  leads. */
export function wallTileActions(item: WallItem): ReactNode {
  return <Actions item={item} />;
}

function Actions({ item }: { item: WallItem }) {
  const saved = usePaused((s) => s.byWorkspace[item.workspaceId]);
  const paused = pausedOf(item, saved);
  return paused.length ? <PausedActions item={item} paused={paused} /> : null;
}

/** The tile's ⋯, for the rest. */
export function wallTileMenu(item: WallItem): ReactNode {
  return <Menu item={item} />;
}

function Menu({ item }: { item: WallItem }) {
  const saved = usePaused((s) => s.byWorkspace[item.workspaceId]);
  const paused = pausedOf(item, saved);
  return paused.length ? <PausedMenu item={item} paused={paused} /> : <Others item={item} />;
}

/** The ⋯: what isn't the tile's one action. A tile moved by hand can go back
 *  with the others. */
function Others({ item, more = [] }: { item: WallItem; more?: MenuItem[] }) {
  const putBack = useWallPutBack(item);
  const its = isOrchestrator(useOrchestratorOf(item.workspaceId), item);
  const chat = item.kind === "chat" || item.kind === "copy" ? item.members.filter((m) => m.tileId) : [];
  const one = chat.length === 1 ? chat[0].tileId! : null;
  const links = useTiles((s) => s.byWorkspace[item.workspaceId]?.tiles.some((t) => t.id === one && (t.kind === "claude" || t.kind === "codex") && t.status === "running" && !!t.ptyId && !t.pendingClose) === true);
  const items = [
    ...more,
    ...(links && !its ? [{ label: "Link to another chat…", onSelect: () => askWallLink(item.workspaceId, one!) }] : []),
    ...(putBack ? [{ label: PUT_BACK, onSelect: putBack }] : []),
    ...(its ? orchestratorItems(item.workspaceId) : []),
  ];
  if (items.length === 0) return null;
  return (
    <MoreMenu
      items={items}
      trigger={({ ref, props, icon }) => (
        <WallButton look="quiet" ref={ref} aria-label={`More for ${its ? ORCHESTRATOR : item.name}`} {...props}>
          <Icon name={icon} />
        </WallButton>
      )}
    />
  );
}

/** The second click of a double one: what it was meant for is done. */
const again = (e: MouseEvent) => e.detail > 1;

const HINT = {
  again: (n: number) => (n > 1 ? "Opens these chats again where you left them, one at a time. Nothing is sent." : "Opens this chat again where you left it. Nothing is sent."),
  anyway: () => undefined,
  project: () => "Codex goes on with it in the project folder. Nothing is sent.",
  pick: () => "You choose which conversation it was. Nothing is sent.",
};

function useTileResume(item: WallItem, paused: readonly PausedSession[]) {
  const env = useDoctor((s) => s.env);
  const not = notResumedOf(paused, useNotResumed((s) => s.byRow), env);
  const run = useReopenAll((s) => s.run);
  const line = rowsInLine(run);
  const waiting = paused.some((r) => line.has(r.id));
  const alone = item.kind === "chat";
  const count = paused.length;
  const close = waiting ? null : {
    label: alone ? "Close" : count === 1 ? "Close the paused chat" : `Close ${count} paused chats`,
    title: alone ? "Takes it off the Wall. History still has it." : "Takes only what is paused off the Wall. History still has it.",
    onSelect: () => void closeOnWall(item.workspaceId, paused),
  };
  return { env, not, run, waiting, close, ...tileResume(paused, not) };
}

/** Where none can come back, closing is the tile's own button. */
function PausedMenu({ item, paused }: { item: WallItem; paused: readonly PausedSession[] }) {
  const { close, how } = useTileResume(item, paused);
  return <Others item={item} more={close && how !== "gone" ? [close] : []} />;
}

function PausedActions({ item, paused }: { item: WallItem; paused: readonly PausedSession[] }) {
  const { env, not, run, waiting, close, rows, how } = useTileResume(item, paused);
  const now = paused.some((r) => run?.now?.rowId === r.id);
  const count = paused.length;
  const words = now ? "Resuming…" : waiting ? "In line" : how === "pick" ? "Resume…" : how === "anyway" ? "Open it anyway" : how === "project" ? RESUME_IN_PROJECT : rows.length > 1 ? `Resume ${rows.length} chats` : "Resume";
  // Where the tile says something else, what is paused in it is said here.
  const failed = paused.find((r) => not[r.id]);
  const note = allPaused(item) ? null : failed ? `${conversationTitle(failed)}: ${not[failed.id].words}` : `${count} paused ${count === 1 ? "chat" : "chats"}`;
  return (
    <>
      {note && <p className="wall-tile-note" dir="auto">{note}</p>}
      {how !== "gone" && (
        <WallButton
          disabled={!env || run?.stopping === true}
          // Not `disabled`: the keyboard stays on it while it opens.
          aria-disabled={waiting || undefined}
          title={waiting ? undefined : HINT[how](rows.length)}
          onClick={(e) => {
            if (!waiting && !again(e)) resumeTile(item);
          }}
        >
          {words}
        </WallButton>
      )}
      {/* None can come back: closing is all there is to do. */}
      {close && how === "gone" && (
        <WallButton title={close.title} onClick={close.onSelect}>
          {close.label}
        </WallButton>
      )}
    </>
  );
}
