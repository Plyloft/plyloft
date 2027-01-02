import type { ConnectState, TeamRun } from "./connectIpc";
import { mapName } from "./connectRunView";
import type { WallMap } from "./wallMap";
import type { WallState } from "../components/wall/wallState";
import { durationWords } from "./terminalConversations";

// A team in few words, for beside an open chat and under it: the Map's own
// lanes and sentence, never words of its own.

export interface BriefRow {
  id: string;
  name: string;
  say: string;
  mark: WallState;
  /** Its chat's tile. Null: it has none to open. */
  tile: string | null;
  /** Starts after the one above it. */
  after: boolean;
  /** Who plans and who reviews: at the sides of the tasks. */
  side: boolean;
  /** Of a team that ended: a chat, no longer a task. */
  left?: true;
}
export interface TeamBrief {
  key: string;
  name: string;
  head: string;
  mark: WallState;
  /** When something last passed between its chats. Null: it isn't said. */
  news: number | null;
  rows: BriefRow[];
  /** All its chats, by tile. */
  tiles: string[];
}

/** When its chats last told each other something. Null once it doesn't work. */
export function lastNews(state: ConnectState, run: TeamRun | null): number | null {
  if (run && (run.state !== "on" || run.ready)) return null;
  const chats = new Set(run ? run.slots.map((s) => s.chat ?? "") : state.nodes.map((p) => p.id));
  chats.delete("");
  const times = state.items.filter((i) => chats.has(i.from) || i.to.some((id) => chats.has(id)))
    .flatMap((i) => [i.created, i.receivedAt ?? 0, ...(i.progress ?? []).map((p) => p.at)]);
  return times.length ? Math.max(...times) : null;
}

export function teamBrief({ key, name, head, run, state, map, tileOf, called = () => null }: {
  key: string; name: string; head: string; run: TeamRun | null; state: ConnectState; map: WallMap; tileOf: (chat: string | null, slot?: string) => string | null;
  /** What a chat is called since its team ended, as its header has it. */
  called?: (tile: string) => string | null;
}): TeamBrief {
  const row = (r: { id: string; name: string; say: string; mark: WallState; chat: string | null; slot?: string; after?: string | null }, side: boolean): BriefRow =>
    ({ id: r.id, name: r.name, say: r.say, mark: r.mark, tile: tileOf(r.chat, side ? r.id : r.slot), after: !!r.after, side });
  const found = [
    ...(map.lead ? [row(map.lead, true)] : []),
    ...map.lanes.map((l) => row(l, false)),
    ...(map.done.length ? [{ id: "done", name: `${map.done.length} tasks done`, say: "", mark: "ready" as const, tile: null, after: false, side: false }] : []),
    ...map.checks.map((c) => row(c, true)),
  ];
  // All that one did is among the tasks done: the way to it stays.
  for (const l of map.done) {
    const tile = tileOf(l.chat, l.slot), slot = run?.slots.find((s) => s.slot === l.slot);
    if (tile && !found.some((r) => r.tile === tile)) found.push({ id: `chat-${l.slot ?? l.id}`, name: run && slot ? mapName(run, slot) : l.name, say: "", mark: "ready", tile, after: false, side: false });
  }
  const rows = run ? found : eachOnce(found, called);
  const all = [...map.lanes, ...map.done];
  const goes = run ? run.state === "on" && !run.ready : true;
  const mark = rows.some((r) => r.mark === "needs-you") ? "needs-you"
    : goes && rows.some((r) => r.mark === "working") ? "working"
    : run?.ready && all.length > 0 && all.every((l) => l.mark === "ready") ? "ready" : "quiet";
  const tiles = [...new Set([...(run ? run.slots.map((s) => tileOf(s.chat, s.slot)) : state.nodes.map((p) => tileOf(p.id))), ...rows.map((r) => r.tile)].flatMap((id) => id ?? []))];
  return { key, name, head, mark, news: lastNews(state, run), rows, tiles };
}

/** The chats of a team that ended, each once and by its name, with what says
 *  the most of it. */
function eachOnce(rows: readonly BriefRow[], called: (tile: string) => string | null): BriefRow[] {
  const weight = (r: BriefRow) => (r.mark === "needs-you" ? 2 : r.mark === "working" ? 1 : 0);
  const out: BriefRow[] = [];
  for (const r of rows) {
    const name = r.tile && called(r.tile);
    if (!name) { out.push(r); continue; }
    const at = out.findIndex((x) => x.left && x.tile === r.tile);
    const own: BriefRow = { ...r, name, after: false, left: true };
    if (at < 0) out.push(own);
    else if (weight(own) > weight(out[at])) out[at] = { ...own, id: out[at].id, side: out[at].side };
  }
  return out;
}

/** "Last news 4 min ago", so that one that is quiet isn't taken for stopped. */
export const newsWords = (since: number, now: number): string => (now - since < 60_000 ? "Last news just now" : `Last news ${durationWords(now - since)} ago`);

/** The one that is said while these chats are open: theirs, else one that
 *  waits for the person, else the first. */
export const briefFor = (all: readonly TeamBrief[], tiles: readonly string[]): TeamBrief | null =>
  all.find((b) => tiles.some((id) => b.tiles.includes(id))) ?? all.find((b) => b.mark === "needs-you") ?? all[0] ?? null;
