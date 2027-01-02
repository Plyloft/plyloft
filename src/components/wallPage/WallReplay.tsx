import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { durationWords } from "../../lib/terminalConversations";
import { visibleModalOpen } from "../../lib/visibleModal";
import type { Replay } from "../../lib/wallGo";
import type { WallItem } from "../../lib/wallItems";
import type { AwayEvent } from "../../lib/whileAway";
import { listOf, momentWords, replaySteps, tileOfEvent, toSee, workedHere } from "../../lib/wallReplay";
import { awayThere, openAway } from "../../store/openAway";
import { useWhileAway } from "../../store/presence";
import { useTiles } from "../../store/tileStore";
import { useWallOpen } from "../../store/wallOpen";
import { showWallMap } from "../../store/wallMap";
import { absenceKey, replaySeen, startReplay, stopReplay, useReplay } from "../../store/wallReplay";
import { newSinceLooked, useWallSeen } from "../../store/wallSeen";
import { WallButton, WallRow, WallRows, WallSheet } from "../wall";

/** What happened in this project while the person was away. */
function useItsAway(workspaceId: string) {
  const away = useWhileAway((s) => s.away);
  return useMemo(() => away && { since: away.since, back: away.back, events: away.events.filter((e) => e.workspaceId === workspaceId) }, [away, workspaceId]);
}

/** Whether the bar has the replay to show. It goes by itself: once seen to its
 *  end, once its news was looked at, or after some work in this project. One
 *  thing alone needs no replay. Its open list is "playing" too: it stays while
 *  it is read. */
export function useReplayOffered(workspaceId: string, items: readonly WallItem[]): Replay {
  const away = useItsAway(workspaceId);
  const seen = useWallSeen();
  const tiles = useTiles((s) => s.byWorkspace[workspaceId]?.tiles);
  const playing = useReplay((s) => s.run?.workspaceId === workspaceId);
  const listed = useReplay((s) => s.list?.workspaceId === workspaceId);
  const played = useReplay((s) => s.seen[workspaceId]);
  const chat = useWallOpen((s) => (s.byWorkspace[workspaceId]?.length ?? 0) > 0);
  if (listed) return "playing";
  // Its tiles are behind an open chat.
  if (chat) return null;
  if (playing) return "playing";
  if (!away || away.events.length < 2 || played === absenceKey(away) || workedHere(seen.byWorkspace[workspaceId], away.back)) return null;
  const left = new Set(newSinceLooked(seen, away.events, () => tiles ?? [], Date.now()));
  return toSee(away.events, left, items, away.back) ? "offered" : null;
}

const lessMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The replay's one button, or its clock and its Stop. Whether it is there is
 *  the bar's to say (`WallBarActions`): gone from there, it stops. */
export function WallReplay({ workspaceId, items }: { workspaceId: string; items: readonly WallItem[] }) {
  const away = useItsAway(workspaceId);
  const run = useReplay((s) => (s.run?.workspaceId === workspaceId ? s.run : null));
  const list = useReplay((s) => (s.list?.workspaceId === workspaceId ? s.list : null));
  const button = useRef<HTMLButtonElement | null>(null);
  const on = run !== null;

  // It goes with the keyboard on it: that goes to the first tile.
  useLayoutEffect(() => {
    const its = button.current;
    return () => {
      if (its && document.activeElement === its) its.closest(".wall")?.querySelector<HTMLElement>(".wall-tile-open")?.focus();
      stopReplay();
      useReplay.setState({ list: null });
    };
  }, []);

  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || visibleModalOpen() || (e.target instanceof Element && e.target.closest('[role="menu"]'))) return;
      // Esc is this one's alone: it would also lead to Projects.
      e.preventDefault();
      e.stopPropagation();
      stopReplay();
    };
    const hidden = () => { if (document.hidden) stopReplay(); };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [on]);

  // Closed: only after the sheet has given the keyboard back to the button,
  // which may go now, does the list end. One of its rows opened isn't the
  // whole of it read: the others can still be asked for.
  const [closed, setClosed] = useState<{ open?: AwayEvent } | null>(null);
  useEffect(() => {
    if (!closed || !list) return;
    if (!closed.open) replaySeen(workspaceId, absenceKey(list));
    useReplay.setState({ list: null });
    setClosed(null);
    if (closed.open) openAway(closed.open);
  }, [closed, list, workspaceId]);

  const now = Date.now();
  const step = run?.steps[run.i];
  const since = momentWords(run?.since ?? list?.since ?? away?.since ?? now, now);
  const start = () => {
    if (!away) return;
    if (lessMotion()) return useReplay.setState({ list: { workspaceId, ...away } });
    const teams = new Set(items.filter((i) => i.kind === "team").map((i) => i.viewKey));
    // It plays on the tiles, not on a team's Map.
    showWallMap(workspaceId, false);
    startReplay(workspaceId, away, replaySteps(away.events, (e) => tileOfEvent(items, e), teams));
  };
  const elsewhere = step?.elsewhere;
  return (
    <>
      {run && elsewhere && <span className="wall-bar-note" title={elsewhere.words}>{elsewhere.more ? `${elsewhere.words}, and ${elsewhere.more} more` : elsewhere.words}</span>}
      {run && <span className="wall-replay-clock">{momentWords(step?.at ?? run.since, now)}</span>}
      <WallButton ref={button} look="quiet" onKeyDown={(e) => { if (e.repeat) e.preventDefault(); }} onClick={(e) => { if (e.detail < 2) (on ? stopReplay : start)(); }}>
        {on ? "Stop" : `See what happened since ${since}`}
      </WallButton>
      {list && !closed && (
        <WallSheet
          title={`Since ${since}`}
          size="confirm"
          onClose={() => setClosed({})}
          actions={<WallButton look="main" onClick={() => setClosed({})}>Close</WallButton>}
        >
          <WallRows label="What happened">
            {listOf(list.events, list.since, now).map((r, i) =>
              "nothingFor" in r ? (
                <li key={i} className="wall-replay-nothing">{`${durationWords(r.nothingFor)} with nothing`}</li>
              ) : (
                <Fragment key={i}>
                  {r.day && <li className="wall-replay-day">{r.day}</li>}
                  {/* Gone: plain text, without a title that looks like one to press. */}
                  {awayThere(r.event) ? (
                    <WallRow time={momentWords(r.at, r.at)} label={r.title} detail={r.words} onPress={() => setClosed({ open: r.event })} />
                  ) : (
                    <WallRow time={momentWords(r.at, r.at)} label={`${r.title}: ${r.words}`} />
                  )}
                </Fragment>
              ),
            )}
          </WallRows>
        </WallSheet>
      )}
    </>
  );
}
