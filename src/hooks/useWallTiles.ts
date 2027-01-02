import { useEffect, useMemo, useRef, useState } from "react";
import type { WallStateInput, WallTileProps } from "../components/wall";
import { compareTileAnswer, type CompareAnswer } from "../lib/compareIpc";
import { permissionAsked } from "../lib/questionText";
import { tileScreenNow } from "../lib/tileScreen";
import type { WallItem, WallMember } from "../lib/wallItems";
import { answerSays, answersOf, chatSaid, wallSpoken, wallTileProps, type Answered, type SpeakerFacts } from "../lib/wallSentence";
import { pausedChats } from "../lib/wallOrder";
import { useInboxQuestions } from "../store/askedInInbox";
import { builderScreenOf, isBuilderObserved, useBuilder } from "../store/builderStore";
import { useClaudeAccountRows } from "../store/claudeAccountsStore";
import { useDoctor } from "../store/doctorStore";
import { questionTextOf } from "../store/questionReaders";
import { conversationTitle } from "../lib/terminalConversations";
import { useTiles } from "../store/tileStore";
import { allPaused, notResumedOf, useNotResumed } from "../store/wallResume";

/** The CLI can write its file a moment after its screen says it is over. */
const AGAIN_MS = [1_000, 3_000];

/** The page and the watch (`WallWatch`) ask at the same moment: one read. A
 *  read that hangs holds up nobody who asks later. */
const asking = new Map<string, { at: number; its: Promise<CompareAnswer | null> }>();
const SAME_MOMENT_MS = 500;
function lastAnswer(pty: string): Promise<CompareAnswer | null> {
  const now = asking.get(pty);
  if (now && Date.now() - now.at < SAME_MOMENT_MS) return now.its;
  const one = { at: Date.now(), its: compareTileAnswer(pty, true).catch(() => null) };
  asking.set(pty, one);
  void one.its.then(() => { if (asking.get(pty) === one) asking.delete(pty); });
  return one.its;
}

/** One turn that ended: `says` absent while its answer is being read. `since`:
 *  an answer that was finished before it is of another turn. */
type Turn = { sentAt: number; since: number; says?: Answered | null };

/** Read already, for a Wall opened again: by terminal, and only while its turn
 *  is the same one, by what was sent and by when it ended. In memory. */
const known = new Map<string, { sentAt: number; ended: number | null; says: Answered | null }>();
const KNOWN_MAX = 200;
function remember(pty: string, one: { sentAt: number; ended: number | null; says: Answered | null }): void {
  known.delete(pty);
  known.set(pty, one);
  if (known.size > KNOWN_MAX) known.delete(known.keys().next().value!);
}
const knownOf = (m: WallMember, sentAt: number) => {
  const one = known.get(m.ptyId!);
  return one && one.sentAt === sentAt && one.ended !== null && one.ended === m.state.since ? one : undefined;
};
export const forgetAnswersForTests = () => { known.clear(); asking.clear(); };

const builderKey = (m: WallMember) => (m.id.startsWith("builder:") ? m.id.slice("builder:".length) : null);

/** When something was last sent to it: a card's Builder keeps it by its card. */
function sentAtOf(m: WallMember): number | undefined {
  const tile = useTiles.getState().getTileByPtyId(m.ptyId!)?.submittedAt;
  const key = builderKey(m);
  if (tile !== undefined || !key) return tile;
  const { submittedAt, sentAt, byCard } = useBuilder.getState();
  const of = [submittedAt[key], sentAt[key], byCard[key]?.ptyId === m.ptyId ? byCard[key].startedAt : undefined].filter((x) => x !== undefined);
  return of.length ? Math.max(...of) : undefined;
}

/**
 * How the last answers read, by terminal. Each is read once when its turn
 * ends, one at a time, and let go when the chat works again. Only the
 * sentence is held, in memory, with nothing in the log.
 */
function useLastAnswers(items: readonly WallItem[], now: number): ReadonlyMap<string, Turn> {
  const turns = useRef(new Map<string, Turn>());
  /** When each was last seen at rest. A turn that begins with nothing sent
   *  began after that, and so ended after it too. */
  const rested = useRef(new Map<string, number>());
  const timers = useRef(new Set<number>());
  const queue = useRef(Promise.resolve());
  const [shown, setShown] = useState<ReadonlyMap<string, Turn>>(() => new Map());

  useEffect(() => {
    const held = turns.current;
    const read = (pty: string, { ai, state }: WallMember, turn: Turn, tries: number) => {
      queue.current = queue.current.then(async () => {
        if (held.get(pty) !== turn) return;
        const answer = await lastAnswer(pty);
        // The last try goes by the last message sent alone: what the screen
        // showed at rest may have been this turn's.
        const says = answer && answerSays(answer, ai, tries < AGAIN_MS.length ? turn.since : turn.sentAt);
        // One that has no conversation to read has none in a moment either.
        if (!says && answer?.fromEarlierTurn !== true && answer?.conversation !== "none" && tries < AGAIN_MS.length) {
          const timer = window.setTimeout(() => {
            timers.current.delete(timer);
            read(pty, { ai, state } as WallMember, turn, tries + 1);
          }, AGAIN_MS[tries]);
          timers.current.add(timer);
          return;
        }
        // Its own turn's: one that comes late changes nothing shown.
        turn.says = says;
        remember(pty, { sentAt: turn.sentAt, ended: state.since, says });
        setShown(new Map(held));
      });
    };
    const over = new Set<string>();
    for (const m of items.flatMap(answersOf)) {
      const sentAt = sentAtOf(m);
      if (sentAt === undefined) continue;
      const pty = m.ptyId!;
      over.add(pty);
      if (held.get(pty)?.sentAt !== sentAt) {
        const turn: Turn = { sentAt, since: Math.max(sentAt, held.has(pty) ? 0 : (rested.current.get(pty) ?? 0)) };
        held.set(pty, turn);
        const before = knownOf(m, sentAt);
        if (before) turn.says = before.says;
        else read(pty, m, turn, 0);
      }
      rested.current.set(pty, now);
    }
    const gone = [...held.keys()].filter((pty) => !over.has(pty));
    gone.forEach((pty) => held.delete(pty));
    // Forgotten as it works, not once the next turn is over.
    gone.forEach((pty) => known.delete(pty));
    if (gone.length) setShown(new Map(held));
    const there = new Set(items.flatMap((i) => i.members.map((m) => m.ptyId)));
    for (const pty of [...rested.current.keys()]) if (!there.has(pty)) rested.current.delete(pty);
  }, [items, now]);

  useEffect(() => {
    const [held, waits] = [turns.current, timers.current];
    return () => {
      held.clear();
      waits.forEach((t) => window.clearTimeout(t));
      waits.clear();
    };
  }, []);
  return shown;
}

/** The Wall's tiles: each item with what it says now, and `spoken`, the item
 *  as said (`wallSpoken`), new each time. `reading`: the first answer of one
 *  that is over is still on its way. `now` is the caller's
 *  clock (`useNow`). The questions are read again from their screens each
 *  time, never kept. */
export function useWallTiles(items: readonly WallItem[], now: number): readonly { item: WallItem; spoken: WallItem; tile: WallTileProps; reading: boolean; chats: ReadonlyMap<string, WallStateInput> }[] {
  const accounts = useClaudeAccountRows();
  const inbox = useInboxQuestions((s) => s.waiting);
  const answers = useLastAnswers(items, now);
  const byRow = useNotResumed((s) => s.byRow);
  const env = useDoctor((s) => s.env);
  const atWork = useRef(new Map<string, WallTileProps>());
  return useMemo(() => {
    const of = (m: WallMember): SpeakerFacts => {
      if (m.state.kind === "asks" || m.state.question) {
        const tile = m.ptyId ? useTiles.getState().getTileByPtyId(m.ptyId) : undefined;
        const key = builderKey(m);
        const screen = m.tileId ? tileScreenNow(m.tileId)?.blockTail : undefined;
        // A Builder shown on its card has no rows to read here.
        const rows = screen?.split("\n") ?? (key && !isBuilderObserved(key) ? builderScreenOf(key)?.rows : null);
        const questions = inbox.find((q) => q.ptyId === m.ptyId)?.questions;
        return {
          waiting: questions?.[0]?.question,
          questions: questions?.length,
          question: (m.tileId ? questionTextOf(`tile:${m.tileId}`) : null) ?? (key && questionTextOf(m.id)),
          permission: m.ai && rows ? permissionAsked(m.ai, rows) : null,
          screen,
          ...(tile?.questionResetsAt
            ? { resetsAt: tile.questionResetsAt, limitSeenAt: tile.questionSeenAt }
            : key ? { resetsAt: useBuilder.getState().sessionBlocks[key]?.resetsAt, limitSeenAt: useBuilder.getState().blockSeenAt[key] } : {}),
        };
      }
      const sentAt = m.ptyId ? sentAtOf(m) : undefined;
      if (sentAt === undefined) return { answer: null };
      const turn = answers.get(m.ptyId!);
      return { answer: (turn?.sentAt === sentAt ? turn : knownOf(m, sentAt))?.says };
    };
    const before = atWork.current;
    atWork.current = new Map();
    const notResumed = notResumedOf(items.flatMap((i) => pausedChats(i).flatMap((m) => (m.ai === "claude" || m.ai === "codex" ? [{ id: m.id, kind: m.ai }] : []))), byRow, env);
    return items.map((item) => {
      let tile = wallTileProps(item, { now, accounts, of, last: before.get(item.viewKey) });
      if (tile.state === "working") atWork.current.set(item.viewKey, tile);
      // Why Resume opened nothing, in the place of "Paused".
      const failed = allPaused(item) ? item.members.find((m) => !m.tileId && notResumed[m.id]) : undefined;
      if (failed) tile = { state: "quiet", stateWords: "Paused", alone: true, name: tile.name, ai: tile.ai, account: tile.account, say: (item.members.length > 1 ? `${conversationTitle({ kind: failed.ai === "codex" ? "codex" : "claude", title: failed.name })}: ` : "") + notResumed[failed.id].words };
      const reading = answersOf(item).some((m) => of(m).answer === undefined);
      // Each open chat's own header says the same (`wallSaid.ts`).
      const chats = new Map(item.members.flatMap((m) => (m.tileId ? [[m.tileId, item.members.length === 1 ? tile : chatSaid(item, m, { now, accounts, of })] as const] : [])));
      return { item, spoken: wallSpoken(item, { of }), tile, reading, chats };
    });
  }, [items, now, accounts, inbox, answers, byRow, env]);
}
