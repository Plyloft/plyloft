import { useEffect, useMemo, useRef } from "react";
import type { InboxFeed } from "../ipc";
import { inboxRowWords } from "../lib/inboxView";
import type { ReconciledEvent } from "../lib/inboxReconcile";
import { cardKey, type CardSaid } from "../lib/wallItems";
import type { WallProjectRead } from "../lib/wallIpc";
import type { ProjectReading } from "../lib/wallProjects";
import { readAgain, readClosed, useClosedProjects } from "../store/closedProjects";
import { useInbox } from "../store/inboxStore";
import { useKanban } from "../store/kanbanStore";
import { useWorkspaces } from "../store/workspaceStore";
import { usePageVisible } from "./usePageVisible";

/** Git runs up to three times for each copy with no card, so rarely. What
 *  waits comes from the Inbox, which is told of every change. */
export const READ_AGAIN_MS = 5 * 60_000;
/** The Inbox names a card that wasn't there. */
const MISSING_MS = 30_000;

/** What the feed had of each project, and since when it is so. */
const told = new Map<string, { rows: string; at: number }>();
/** Since when the Inbox says what it says of a project not opened: a reading
 *  older than that is behind it. */
function toldOf(feed: InboxFeed | null, ids: readonly string[]): Record<string, number> {
  const rows: Record<string, string> = {};
  for (const e of feed?.events ?? []) if (e.cardId) rows[e.workspaceId] = `${rows[e.workspaceId] ?? ""}${e.id} ${e.group} ${e.detail}\n`;
  return Object.fromEntries(ids.map((id) => {
    const was = told.get(id);
    const now = rows[id] ?? "";
    // The first one says what it always said.
    if (feed && was?.rows !== now) told.set(id, { rows: now, at: was ? Date.now() : 0 });
    return [id, told.get(id)?.at ?? 0];
  }));
}
export const forgetToldForTests = () => told.clear();

/** What the Inbox says of the cards of a project whose board isn't loaded. */
export function saidByInbox(feed: InboxFeed | null, closed: (workspaceId: string) => boolean): Record<string, CardSaid> {
  const said: Record<string, CardSaid> = {};
  for (const ev of (feed?.events ?? []) as readonly ReconciledEvent[]) {
    const { cardId, group, workspaceId } = ev;
    if (!cardId || (group !== "needs_you" && group !== "on_hold" && group !== "running") || !closed(workspaceId)) continue;
    const key = cardKey(workspaceId, cardId);
    if (said[key]?.group === "needs_you") continue;
    said[key] = { group, checked: null, headline: ev.presented?.detail ?? inboxRowWords(ev).detail ?? undefined, buildersWork: ev.kind === "card_running", ...(group === "needs_you" ? { since: ev.at } : {}), ...(ev.kind === "review_needed" && ev.detail == null ? { why: "ship" as const } : {}) };
  }
  return said;
}

/** The projects not opened since launch, while whoever asks is on screen:
 *  their cards and copies, what the Inbox says of those cards, and whether a
 *  project is known at all. */
export function useClosedCards(feed: InboxFeed | null): { closed: Readonly<Record<string, WallProjectRead>>; said: Readonly<Record<string, CardSaid>>; /** The projects whose reading the Inbox is ahead of. */ behind: string; reading: (workspaceId: string) => ProjectReading; retry: () => void } {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const boards = useKanban((s) => s.byWorkspace);
  const closed = useClosedProjects((s) => s.byWorkspace);
  const again = useClosedProjects((s) => s.again);
  const feedFailed = useInbox((s) => s.feed === null && s.error !== null);
  const visible = usePageVisible();
  const ids = workspaces.filter((w) => !boards[w.id]?.loaded).map((w) => w.id).join("\n");
  const said = useMemo(() => saidByInbox(feed, (id) => ids.split("\n").includes(id)), [feed, ids]);
  // As the backend told it: what a list makes of its rows is no news.
  const raw = useInbox((s) => s.feed);
  const since = useMemo(() => toldOf(raw, ids ? ids.split("\n") : []), [raw, ids]);
  const behind = Object.keys(since).filter((id) => closed[id] && since[id] > closed[id].at).join("\n");
  useEffect(() => {
    if (!behind || !visible) return;
    // Not at each change of a card at work: the Inbox's words are there meanwhile.
    const all = behind.split("\n");
    const oldest = Math.min(...all.map((id) => useClosedProjects.getState().byWorkspace[id]?.at ?? 0));
    const timer = window.setTimeout(() => void readClosed(all, 1_000), Math.max(0, oldest + MISSING_MS - Date.now()));
    return () => window.clearTimeout(timer);
  }, [behind, visible]);
  const latest = useRef(said);
  latest.current = said;
  useEffect(() => {
    if (!ids || !visible) return;
    // Where somebody waits first: git makes the others take their time.
    const waits = (id: string) => Number(Object.entries(latest.current).some(([key, x]) => x.group === "needs_you" && key.startsWith(`${id}:`)));
    const look = () => void readClosed(ids.split("\n").sort((a, b) => waits(b) - waits(a)), READ_AGAIN_MS);
    look();
    const timer = window.setInterval(look, READ_AGAIN_MS);
    return () => window.clearInterval(timer);
  }, [ids, visible]);
  const missing = ids.split("\n").filter((id) => closed[id]?.cards && Object.keys(said).some((key) => key.startsWith(`${id}:`) && !closed[id].cards!.some((c) => cardKey(id, c.id) === key))).join("\n");
  useEffect(() => {
    if (missing && visible) void readClosed(missing.split("\n"), MISSING_MS);
  }, [missing, visible]);
  const reading = (id: string): ProjectReading => {
    if (boards[id]?.loaded) return "read";
    if (again.has(id)) return "waiting";
    // Its copies may hold chats at work: without them nothing is said to be quiet.
    if ((closed[id] && (!closed[id].cards || !closed[id].copies)) || feedFailed) return "failed";
    return closed[id] && feed ? "read" : "waiting";
  };
  /** The ones that couldn't be read, by the person's press. */
  const retry = () => {
    if (feedFailed) void useInbox.getState().refresh();
    readAgain(ids.split("\n").filter((id) => reading(id) === "failed" && !(closed[id]?.cards && closed[id].copies)));
  };
  return { closed, said, behind, reading, retry };
}
