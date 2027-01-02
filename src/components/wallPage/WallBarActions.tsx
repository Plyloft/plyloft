import { useLayoutEffect, useMemo, useRef } from "react";
import { useNeedsYou } from "../../hooks/useNeedsYou";
import { barSlot, goWords } from "../../lib/wallGo";
import type { WallItem } from "../../lib/wallItems";
import { forYouRows } from "../../lib/wallNoChat";
import { useDoctor } from "../../store/doctorStore";
import { usePaused } from "../../store/pausedStore";
import { stopReopening, useReopenAll } from "../../store/reopenAll";
import { chatsNow } from "../../store/wallGo";
import { useWallOpen } from "../../store/wallOpen";
import { notResumedOf, resumable, resumePaused, useNotResumed } from "../../store/wallResume";
import { WallButton } from "../wall";
import { useReplayOffered, WallReplay } from "./WallReplay";
import { useWallWaits } from "../../store/wallWaits";
import { useWaitingUnseen, WallWaiting } from "./WallWaiting";

/** What stands in the Wall's bar: one quiet thing (`barSlot`), and Resume all.
 *  `out`: the ones this Wall doesn't show (`useWallShown`).
 *  `waits`: something of this Wall is marked as waiting for the person. */
export function WallBarActions({ workspaceId, items, out, waits, now }: { workspaceId: string; items: readonly WallItem[]; out: ReadonlySet<string>; waits: boolean; now: number }) {
  // Beside a chat its name needs the room, and "Resuming…" is a sentence too.
  const chat = useWallOpen((s) => (s.byWorkspace[workspaceId]?.length ?? 0) > 0);
  const resuming = useReopenAll((s) => s.run?.queue.includes(workspaceId) === true);
  const shown = useMemo(() => items.filter((i) => !out.has(i.viewKey)), [items, out]);
  const replay = useReplayOffered(workspaceId, shown);
  const slot = barSlot(useWaitingUnseen(workspaceId), replay === "offered" && resuming ? null : replay);
  return (
    <div className="wall-bar-acts">
      {slot === "waiting" && <WallWaiting workspaceId={workspaceId} />}
      {slot === "replay" && <WallReplay workspaceId={workspaceId} items={shown} />}
      {slot === "calm" && !waits && !chat && !resuming && <NothingWaits now={now} />}
      <ResumeAll workspaceId={workspaceId} items={items} />
    </div>
  );
}

/** Not read out as it changes: chats start and end all day. */
function NothingWaits({ now }: { now: number }) {
  const { total, feed } = useNeedsYou(now);
  // *For you* keeps some that were read, and the Inbox no longer counts.
  // Of a project that can't be read, not even the Inbox knows all.
  const unread = useWallWaits((s) => s.unread);
  const needs = unread ? null : feed && Math.max(total, forYouRows(feed).length);
  const words = goWords(needs, chatsNow(now));
  return words && <span className="wall-bar-note" title={words}>{words}</span>;
}

/** Resume all while more than one chat is paused, and its Stop while they
 *  open, one at a time. */
function ResumeAll({ workspaceId, items }: { workspaceId: string; items: readonly WallItem[] }) {
  const env = useDoctor((s) => s.env);
  const saved = usePaused((s) => s.byWorkspace[workspaceId]);
  const not = notResumedOf(saved ?? [], useNotResumed((s) => s.byRow), env);
  const run = useReopenAll((s) => s.run);
  const rows = resumable(items, saved, not);
  const on = run?.queue.includes(workspaceId) === true;
  const there = on || rows.length > 1;

  // It goes with the keyboard on it: that goes to the first tile, or on a
  // team's Map, where the tiles are away, to its tab. A button that is taken
  // away says nothing as it leaves.
  const page = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (there || !page.current) return;
    const tile = page.current.querySelector<HTMLElement>(".wall-tile-open");
    const to = page.current.querySelector(".wall-map-place") ? page.current.querySelector<HTMLElement>('.wall-page-bar [role="tab"][aria-selected="true"]') : tile;
    page.current = null;
    if (document.activeElement === document.body) to?.focus();
  }, [there]);

  return (
    <>
      <span className="wall-bar-note" role="status">
        {on && run ? (run.now ? `Resuming ${Math.min(run.done + 1, run.total)} of ${run.total}: ${run.now.title}` : "Resuming…") : ""}
      </span>
      {there && (
        // One button: the keyboard stays on it. The second click of a double
        // one, or Enter held down, doesn't stop what the first began.
        <WallButton
          disabled={!env}
          aria-disabled={run?.stopping || undefined}
          title={on ? "The one that is starting finishes; the others stay paused" : "Opens your paused chats, one at a time. Nothing is sent. Cards and teams go on from their own pages."}
          onFocus={(e) => { page.current = e.currentTarget.closest(".wall"); }}
          onBlur={() => { page.current = null; }}
          onKeyDown={(e) => { if (e.repeat) e.preventDefault(); }}
          onClick={(e) => {
            if (e.detail > 1 || run?.stopping) return;
            if (on) stopReopening();
            else resumePaused(workspaceId, rows);
          }}
        >
          {!on ? "Resume all" : run?.stopping ? "Stopping…" : "Stop"}
        </WallButton>
      )}
    </>
  );
}

/** Over the tiles, whole: it is off after a restart, and a chat opened before
 *  it is on has none of its tools. */
export const CONNECT_WAS_ON = "Connect linked these chats last time. To link them again, turn it on before you resume them.";
