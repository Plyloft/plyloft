import { useEffect, useRef, useState, type FocusEvent } from "react";
import type { WallRestRows } from "../../hooks/useWallRest";
import { machineWords } from "../../lib/platform";
import { ALL_CHATS, BOARD_CARDS, CARDS_UNREAD, CHATS_UNREAD, CLOSED_CHATS, notStartedWords, OPEN_BOARD, OPEN_HISTORY, type ClosedChat } from "../../lib/wallRest";
import { FILE_GONE, ORCHESTRATOR_READ_ONLY, ROW_FOLDER_GONE } from "../../lib/terminalConversations";
import { useDoctor } from "../../store/doctorStore";
import { resumeConversation } from "../../store/resumeConversation";
import { focusActivePane, showNewTile, showTile } from "../../store/tileActions";
import { useTiles } from "../../store/tileStore";
import { goToCenterMode, openCenterMode, useUi } from "../../store/uiStore";
import { aiMissing } from "../../store/wallResume";
import { useWorkspaces } from "../../store/workspaceStore";
import { WallButton, WallPart, WallRow } from "../wall";

/** Its chats first, and only this project's, until History is opened again. */
export function openAllChats(workspaceId: string): void {
  openCenterMode(workspaceId, "activity");
  useUi.getState().setHistoryView({ tab: "sessions", workspaceId, text: "", fromSearch: true });
  focusActivePane(workspaceId);
}

function openBoard(workspaceId: string): void {
  goToCenterMode(workspaceId, "board");
  focusActivePane(workspaceId);
}

/** Under the Wall's tiles: the last chats that were closed, and how many cards
 *  wait on the Board. Each row has one button; only Resume opens a chat, that
 *  one, and sends it nothing. */
export function WallRest({ workspaceId, rest }: { workspaceId: string; rest: WallRestRows }) {
  const { notStarted, closed, chatsUnread } = rest;
  const keyboard = useKeyboardStays();
  return (
    <div {...keyboard}>
      {(closed.length > 0 || chatsUnread) && (
        <WallPart name={CLOSED_CHATS}>
          {closed.map((r) => <Chat key={r.key} workspaceId={workspaceId} row={r} account={rest.accountOf(r.session)} />)}
          {chatsUnread && <WallRow label={CHATS_UNREAD} />}
          <WallRow label={ALL_CHATS} action={<WallButton onClick={() => openAllChats(workspaceId)}>{OPEN_HISTORY}</WallButton>} />
        </WallPart>
      )}
      {notStarted !== 0 && (
        <WallPart name={BOARD_CARDS}>
          <WallRow label={notStarted === null ? CARDS_UNREAD : notStartedWords(notStarted)} action={<WallButton onClick={() => openBoard(workspaceId)}>{OPEN_BOARD}</WallButton>} />
        </WallPart>
      )}
    </div>
  );
}

/** One chat that was closed. Why it can't go on takes its button's place. */
function Chat({ workspaceId, row, account }: { workspaceId: string; row: ClosedChat; account: string | null }) {
  const env = useDoctor((s) => s.env);
  const [not, setNot] = useState<{ words: string; can: "again" | "anyway" | "gone" } | null>(null);
  const busy = useRef(false);
  const { session } = row;
  const missing = aiMissing(session.kind, env);
  // With none here the box has said it already.
  const why = env?.claudePath || env?.codexPath ? missing : null;
  const can = row.why || missing ? "gone" : (not?.can ?? "again");
  const resume = async () => {
    // Pressed twice.
    if (busy.current) return;
    busy.current = true;
    const out = await resumeConversation(
      { workspaceId, cwd: session.cwd, kind: session.kind, cliSessionId: session.cliSessionId!, title: session.title, titleSource: session.titleSource, account },
      env,
      { anyway: can === "anyway", show: false },
    ).catch(() => ({ kind: "failed" as const, message: "Plyloft couldn't check this conversation. Try again in a moment.", canOpenAnyway: false, folderGone: false, gone: false }));
    busy.current = false;
    // Gone to another page meanwhile: it opened, and nobody is taken back.
    if (out.kind !== "failed" && useUi.getState().centerMode[workspaceId] === "wall" && useWorkspaces.getState().activeId === workspaceId) {
      const tile = Object.values(useTiles.getState().byWorkspace).flatMap((w) => w.tiles).find((t) => t.id === out.tileId);
      if (tile) (out.kind === "opened" ? showNewTile(tile) : showTile(tile.workspaceId, tile.id));
    }
    setNot(out.kind !== "failed" ? null
      : out.folderGone ? { words: ROW_FOLDER_GONE, can: "gone" }
      : out.gone ? { words: out.message.startsWith("Its account") || out.message === ORCHESTRATOR_READ_ONLY ? out.message : FILE_GONE, can: "gone" }
      : { words: machineWords(out.message), can: out.canOpenAnyway ? "anyway" : "again" });
  };
  return (
    <WallRow
      label={row.title}
      note={row.why ?? why ?? not?.words}
      value={row.says}
      action={can !== "gone" && <WallButton disabled={!env} aria-label={`${can === "anyway" ? "Open it anyway" : "Resume"}: ${row.title}`} onClick={() => void resume()}>{can === "anyway" ? "Open it anyway" : "Resume"}</WallButton>}
    />
  );
}

/** A row that goes away under the keyboard hands it to the one that takes its
 *  place, or to the box after the last one: at the first tile the page would
 *  jump. */
function useKeyboardStays() {
  const ref = useRef<HTMLDivElement | null>(null);
  const at = useRef<{ el: Element; index: number } | null>(null);
  const all = () => [...(ref.current?.querySelectorAll<HTMLElement>("button") ?? [])];
  useEffect(() => {
    if (!at.current || at.current.el.isConnected) return;
    const { index } = at.current;
    at.current = null;
    const rows = all();
    if (document.activeElement !== document.body) return;
    (rows[Math.min(index, rows.length - 1)] ?? ref.current?.closest(".wall-page-tiles")?.querySelector<HTMLElement>(".wall-box-text"))?.focus();
  });
  return {
    ref,
    onFocus: (e: FocusEvent) => void (at.current = { el: e.target, index: all().indexOf(e.target as HTMLElement) }),
    onBlur: (e: FocusEvent) => void (e.target.isConnected && (at.current = null)),
  };
}
