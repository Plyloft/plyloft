/**
 * When the person last looked at each thing on the Wall, kept across a
 * restart (`wall_seen.rs`, `projects/<ws>/wall_seen.json`). It is the Wall's
 * own mark: the one the Inbox and "needs you" go by (`tileSeenStore.ts`) takes
 * every terminal of a grid in view as seen, and neither writes the other.
 *
 * One for each chat, also of a team, a card or a copy, and one for the page of
 * a card and of a team. What counts as a look, and when, is `wallLook.ts`'s:
 * nothing else writes a mark. Here are the marks and what they answer.
 */
import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { aiOfTile, cardKey, conversationKey, type WallItem, type WallMember } from "../lib/wallItems";
import type { AwayEvent } from "../lib/whileAway";
import { useTileSeen } from "./tileSeenStore";
import type { Tile } from "./tileStore";

type Marks = Readonly<Record<string, number>>;
interface WallSeenState {
  /** By project, then `card:`, `run:`, `chat:` as `WallItem.id` has them, or
   *  `tile:<ws>:<tileId>`: a terminal, whose name is of this run alone. */
  byWorkspace: Readonly<Record<string, Marks>>;
}

export const useWallSeen = create<WallSeenState>(() => ({ byWorkspace: {} }));

/** A clock put right by less than this was not set back (as in `wall_seen.rs`). */
const SLACK_MS = 60_000;
/** While the person stays in one place with nothing new in it. */
export const WRITE_EVERY_MS = 5 * 60_000;

const passing = (key: string) => key.startsWith("tile:");

/** A chat's names: its terminal's, and its conversation's once that is known. */
export const chatKeys = (ws: string, t: Pick<Tile, "id" | "kind" | "cliSessionId">): string[] =>
  names(ws, t.id, aiOfTile(t.kind), t.cliSessionId);
const names = (ws: string, tileId: string | null, ai: WallMember["ai"], conversation: string | null | undefined): string[] => [
  ...(tileId ? [`tile:${ws}:${tileId}`] : []),
  ...(conversation ? [`chat:${ws}:${conversationKey(ai, conversation)}`] : []),
];

// ── What they answer ───────────────────────────────────────────────────

/** The last look under any of these names, or null: never, or longer ago than
 *  is kept. A time still to come, the clock having been set back, is none. */
export function lookAt({ byWorkspace }: WallSeenState, ws: string, keys: readonly string[], now: number): number | null {
  const all = keys.map((key) => byWorkspace[ws]?.[key]).filter((at) => at !== undefined && at <= now + SLACK_MS) as number[];
  return all.length ? Math.max(...all) : null;
}

/** What a chat has to say, and since when: the rest is no news. A turn the
 *  Inbox took as seen reads idle, and the person may not have been there. */
export const isNews = (state: { kind: string }, tileId: string | null): boolean =>
  state.kind === "asks" || state.kind === "yourTurn" || (state.kind === "idle" && tileId !== null && useTileSeen.getState().seen[tileId] !== undefined);

/**
 * Whether all its news was looked at since it came. A chat and a copy: each of
 * its chats, whenever, not all at once. A team and a card: their own page.
 * Null: nobody says when the news came (a team that ended, a card's checks);
 * who has that time asks `newSinceLooked`.
 */
export function wallItemSeen(state: WallSeenState, item: Pick<WallItem, "id" | "kind" | "workspaceId" | "state" | "members">, now: number): boolean | null {
  const ws = item.workspaceId;
  const own = item.kind === "team" || item.kind === "card";
  const news = own ? [{ state: item.state, tileId: null, keys: [item.id] }] : item.members.map((m) => ({ state: m.state, tileId: m.tileId, keys: names(ws, m.tileId, m.ai, m.conversation) }));
  const seen = news.filter((n) => isNews(n.state, n.tileId)).map((n) => (n.state.since === null ? null : (lookAt(state, ws, n.keys, now) ?? -1) >= n.state.since));
  return seen.includes(false) ? false : seen.includes(null) ? null : true;
}

/** Of what happened (`whileAway.ts`), what came after the last look at its
 *  place. `tiles`: the project's, for a chat's names. A run has no page of its
 *  own on the Wall, so it is always there. */
export function newSinceLooked(state: WallSeenState, events: readonly AwayEvent[], tiles: (ws: string) => readonly Tile[], now: number): AwayEvent[] {
  return events.filter(({ workspaceId: ws, target, at }) => {
    if (target.kind === "run") return true;
    const tile = target.kind === "tile" ? tiles(ws).find((t) => t.id === target.tileId) : undefined;
    const keys = target.kind === "card" ? [`card:${cardKey(ws, target.cardId)}`] : tile ? chatKeys(ws, tile) : names(ws, target.tileId, null, null);
    return (lookAt(state, ws, keys, now) ?? -1) < at;
  });
}

// ── Noting ─────────────────────────────────────────────────────────────

/** A look at `at` under all of these names. An older one says nothing. */
export function noteLook(ws: string, keys: readonly string[], at: number, now: number): void {
  const marks = useWallSeen.getState().byWorkspace[ws];
  const news = keys.filter((key) => (lookAt(useWallSeen.getState(), ws, [key], now) ?? -1) < at);
  if (!news.length) return;
  const its = Object.fromEntries(news.map((key) => [key, at]));
  useWallSeen.setState(({ byWorkspace }) => ({ byWorkspace: { ...byWorkspace, [ws]: { ...marks, ...its } } }));
  const lasting = Object.entries(its).filter(([key]) => !passing(key));
  if (lasting.length) wait(ws, Object.fromEntries(lasting));
}

/** A chat's conversation comes after its terminal, and is another one after a
 *  `/clear`: the look is the terminal's too, and passes to the one it has now. */
export function carryLooks(ws: string, tiles: readonly Tile[], now: number): void {
  for (const tile of tiles) {
    const keys = chatKeys(ws, tile);
    const at = keys.length > 1 ? lookAt(useWallSeen.getState(), ws, keys, now) : null;
    if (at !== null) noteLook(ws, keys, at, now);
  }
}

// ── On disk ────────────────────────────────────────────────────────────

/** Not written yet, by project; the ones a write failed for, which go with the
 *  next look; and the clocks of the projects with something to write. */
const waiting = new Map<string, Marks>();
const owed = new Map<string, Marks>();
const clocks = new Map<string, ReturnType<typeof setTimeout>>();
const refused = new Set<string>();

function wait(ws: string, marks: Marks): void {
  waiting.set(ws, { ...owed.get(ws), ...waiting.get(ws), ...marks });
  owed.delete(ws);
  if (!clocks.has(ws)) clocks.set(ws, setTimeout(() => writeLooks(ws), WRITE_EVERY_MS));
}

/** Now: the person saw something new, or went elsewhere. One that is lost
 *  only shows something once more. */
export function writeLooks(ws: string): void {
  clearTimeout(clocks.get(ws));
  clocks.delete(ws);
  const marks = waiting.get(ws);
  if (!marks) return;
  waiting.delete(ws);
  invoke("wall_seen_mark", { workspaceId: ws, marks }).catch((e) => {
    owed.set(ws, { ...owed.get(ws), ...marks });
    if (!refused.has(ws)) console.warn("wall seen: not kept:", e);
    refused.add(ws);
  });
}
export const writeAllLooks = (): void => [...waiting.keys()].forEach(writeLooks);

/** App start: what was seen before. A look noted meanwhile is later. */
export async function startWallSeen(): Promise<void> {
  const saved = await invoke<Record<string, Marks> | null>("wall_seen_load").catch(() => null);
  if (!saved) return;
  useWallSeen.setState(({ byWorkspace }) => {
    const all = { ...byWorkspace };
    for (const [ws, marks] of Object.entries(saved)) all[ws] = { ...marks, ...all[ws] };
    return { byWorkspace: all };
  });
}

/** Tests: as after a restart. */
export function resetWallSeenForTest(): void {
  clocks.forEach(clearTimeout);
  for (const all of [waiting, owed, clocks, refused]) all.clear();
  useWallSeen.setState({ byWorkspace: {} }, true);
}
