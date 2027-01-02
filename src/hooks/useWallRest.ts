import { useEffect, useMemo, useState } from "react";
import { terminalSessionsHistoryAll, type KanbanCard, type TerminalHistorySession } from "../ipc";
import { pickerAreas } from "../lib/areaPicker";
import { presentCard } from "../lib/cardPresentation";
import { resumeAccountOf, shownAccountName, tileAccountWords } from "../lib/claudeAccountNames";
import { EMPTY_ARRAY } from "../lib/empties";
import { KIND_WORD, sessionHistoryRows, type SessionHistoryRow } from "../lib/terminalConversations";
import { conversationKey, type WallItem } from "../lib/wallItems";
import { closedChats, notStartedCount, type ClosedChat } from "../lib/wallRest";
import { useAreasView, useCurrentArea } from "../store/areaStore";
import { useBoard } from "../store/boardStore";
import { useClaudeAccountRows } from "../store/claudeAccountsStore";
import { useKanban } from "../store/kanbanStore";
import { useTiles } from "../store/tileStore";
import { dropDrafts } from "../store/wallDrafts";
import { useColleaguesCards } from "../store/wallShow";
import { cardLiveFrom, useCardLiveSources } from "./useCardLive";

/** The chats History has of a project, as last read: the Wall opened again
 *  starts from them. Titles and hours only, in memory. */
type Past = { sessions: readonly TerminalHistorySession[]; failed: boolean };
const read = new Map<string, Past>();
/** Several chats closed together are one reading. */
const SETTLE_MS = 500;
/** A disk that doesn't answer keeps nobody from starting a chat. */
const WAIT_MS = 1_000;

async function readPast(workspaceId: string): Promise<Past> {
  const before = read.get(workspaceId);
  const all = await terminalSessionsHistoryAll().catch(() => null);
  const past = {
    sessions: all?.sessions?.filter((s) => s.workspaceId === workspaceId) ?? before?.sessions ?? [],
    failed: !all?.sessions || (all.unreadable ?? []).includes(workspaceId),
  };
  read.set(workspaceId, past);
  if (all?.sessions) void dropDrafts(workspaceId, overIn(past.sessions));
  return past;
}

/** The conversations nobody can resume any more, in whatever row they are. A
 *  folder that is away can be back. */
function overIn(sessions: readonly TerminalHistorySession[]): TerminalHistorySession[] {
  const key = (s: TerminalHistorySession) => `${s.kind}:${s.cliSessionId}`;
  const there = new Set(sessions.filter((s) => s.live || s.resumable || s.gone === "folder").map(key));
  return sessions.filter((s) => s.cliSessionId && s.gone && !there.has(key(s)));
}

/** Read again as a chat of the project opens or ends, and as the person comes
 *  back to the window. */
function usePast(workspaceId: string): { past: Past | null; waited: boolean } {
  const [past, setPast] = useState(() => read.get(workspaceId) ?? null);
  const [waited, setWaited] = useState(past !== null);
  const chats = useTiles((s) => (s.byWorkspace[workspaceId]?.tiles ?? []).map((t) => `${t.id}${t.status}`).join());
  const [first] = useState({ done: false });
  useEffect(() => {
    let gone = false;
    const look = () => void readPast(workspaceId).then((p) => {
      if (gone) return;
      setPast(p);
      setWaited(true);
    });
    const timer = window.setTimeout(look, first.done ? SETTLE_MS : 0);
    first.done = true;
    window.addEventListener("focus", look);
    return () => {
      gone = true;
      window.removeEventListener("focus", look);
      window.clearTimeout(timer);
    };
  }, [workspaceId, chats, first]);
  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), WAIT_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return { past, waited };
}

export type WallRestRows = {
  /** Null: the cards couldn't be read. */
  notStarted: number | null;
  /** Not started, and of an area that isn't shown. */
  elsewhere: number;
  closed: readonly ClosedChat[];
  /** The closed chats couldn't be read: the ones there are of before. */
  chatsUnread: boolean;
  /** What each chat goes on with. */
  accountOf: (session: SessionHistoryRow) => string | null;
  /** Whether there is something isn't known yet. */
  reading: boolean;
};

/** What is under the Wall's tiles. `items`: all of the project's, those of
 *  another area too. */
export function useWallRest(workspaceId: string, items: readonly WallItem[], clock: number): WallRestRows {
  const board = useKanban((s) => s.byWorkspace[workspaceId]);
  const leaving = useBoard((s) => s.pendingRemoval);
  const sources = useCardLiveSources();
  const accounts = useClaudeAccountRows();
  const area = useCurrentArea(workspaceId);
  const view = useAreasView(workspaceId);
  const { login } = useColleaguesCards(workspaceId);
  const { past, waited } = usePast(workspaceId);
  // The hours said here have no seconds.
  const now = Math.floor(clock / 60_000) * 60_000;

  const there = useMemo(() => ({
    cards: new Set(items.flatMap((i) => i.cards.map((c) => c.id))),
    chats: new Set(items.flatMap((i) => i.members.flatMap((m) => (m.conversation ? [conversationKey(m.ai, m.conversation)] : [])))),
  }), [items]);
  const cards = useMemo(() => (board?.cards ?? (EMPTY_ARRAY as readonly KanbanCard[])).filter((c) => !leaving[c.id]), [board?.cards, leaving]);
  const areas = useMemo(() => pickerAreas(view), [view]);
  const hasTile = useMemo(() => (id: string) => there.cards.has(id), [there]);

  const counted = useMemo(() => {
    const with_ = (its: typeof area) => notStartedCount(cards, { hasTile, login, area: its, areas, column: (card) => presentCard(card, cardLiveFrom(sources, card, null, now)).column });
    const shown = with_(area);
    return { shown, elsewhere: area ? with_(null) - shown : 0 };
  }, [cards, hasTile, login, area, areas, sources, now]);

  const accountOf = useMemo(() => {
    const on = new Map(past?.sessions.map((s) => [`${s.workspaceId}:${s.id}`, resumeAccountOf(s)]));
    return (s: SessionHistoryRow) => (on.has(s.id) ? on.get(s.id)! : s.account);
  }, [past]);
  const closed = useMemo(() => {
    if (!past) return EMPTY_ARRAY as readonly ClosedChat[];
    return closedChats({
      cards, now,
      sessions: sessionHistoryRows(past.sessions, {}, now),
      isOpen: (kind, id) => there.chats.has(conversationKey(kind, id)),
      aiWords: (s) => {
        const name = s.kind === "claude" ? shownAccountName(accounts, accountOf(s)) : null;
        return name ? tileAccountWords(name) : KIND_WORD[s.kind];
      },
    });
  }, [past, cards, now, there, accounts, accountOf]);

  return {
    notStarted: board?.loadFailed ? null : counted.shown,
    elsewhere: board?.loadFailed ? 0 : counted.elsewhere,
    closed,
    chatsUnread: past?.failed === true,
    accountOf,
    reading: !waited,
  };
}

/** Tests: start again. */
export const resetWallRestForTest = () => read.clear();
