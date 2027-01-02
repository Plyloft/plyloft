/**
 * With the Wall on, the number of the Inbox, of the menu bar and of the Dock
 * counts what stands still until the person acts: the orange tiles, and what
 * waits with no tile to say it (a plan, a message that wasn't sent, a project
 * that can't be read). What only ended its turn, or can ship, is grey and
 * isn't counted. The Inbox says of each what its tile says.
 *
 * Pure: `wallWaits.test.ts`.
 */
import type { WallTileProps } from "../components/wall/WallTile.tsx";
import { wallSentence, wallStateLine, type WallState } from "../components/wall/wallState.ts";
import type { InboxEvent, InboxFeed } from "../ipc.ts";
import type { ReconciledEvent } from "./inboxReconcile.ts";
import type { InboxPageGroup } from "./inboxView.ts";
import { countedFeedRow, ofNoWorkspace, type AttentionCounts, type WaitingSession } from "./needsYou.ts";
import type { WallItem } from "./wallItems.ts";
import { forYouRows } from "./wallNoChat.ts";

/** `by` of a tile that speaks of what Connect asks. */
const CONNECT = "connect";

/** What a tile says now. */
export type WallSaid = {
  key: string;
  workspaceId: string;
  kind: WallItem["kind"];
  name: string;
  state: WallState;
  say: string;
  /** Its chats and its cards: how a row of the Inbox finds it. */
  tiles: readonly string[];
  cards: readonly string[];
  /** The one it speaks for. */
  by: string | null;
  item: WallItem;
};

export function wallSaid(item: WallItem, tile: WallTileProps): WallSaid {
  const speaks = item.members.find((m) => m.id === item.state.by);
  const has = (ids: readonly (string | null | undefined)[]) => [...new Set(ids.filter((x): x is string => !!x))];
  return {
    key: item.viewKey, workspaceId: item.workspaceId, kind: item.kind, name: tile.name, state: tile.state, say: wallSentence(tile) ?? wallStateLine(tile),
    tiles: has(item.members.map((m) => m.tileId)), cards: has([...item.cards.map((c) => c.id), ...item.members.map((m) => m.cardId)]),
    by: item.reason?.why === "message" || item.reason?.why === "proposal" ? CONNECT : item.reason?.cardId ?? speaks?.tileId ?? speaks?.cardId ?? null, item,
  };
}

/** The same list while nothing in it says anything else. */
export function sameSaid(was: readonly WallSaid[] | null, next: readonly WallSaid[]): readonly WallSaid[] {
  return was && was.length === next.length && next.every((x, i) => JSON.stringify(x) === JSON.stringify(was[i])) ? was : next;
}

/** What a row of the Inbox is about: a chat, a card, or what Connect asks;
 *  `forYou`, one of that tile's. `waits`: something stands still until the
 *  person acts, and the row says so when no tile does. `untold`: only when
 *  nothing on the Wall speaks of its card. `line`: the cards of a Create and
 *  start, never the row that stands for the tile of the one they wait for. */
export type RowAbout = { workspaceId: string; tileId?: string; cardId?: string; team?: boolean; forYou?: boolean; line?: boolean; waits?: true | "untold" };

const STANDS_STILL: ReadonlySet<WaitingSession["question"]> = new Set<WaitingSession["question"]>(["trust", "bypass", "account", "plan", "intake-stopped", "unsent"]);
/** Not a turn that is only over: the tile has read how it ended. */
function sessionWaits({ muted, connect, lost, question, target, session, episode }: WaitingSession): boolean {
  if (muted) return false;
  if (connect) return connect.decision === true;
  if (lost || question) return !!lost || STANDS_STILL.has(question);
  return target.kind === "card" ? session === "question" : episode == null;
}
/** No tile says that a message wasn't sent. */
export function aboutSession(s: WaitingSession): RowAbout {
  const { workspaceId, target, connect } = s;
  const waits = sessionWaits(s) ? { waits: true as const } : {};
  // No chat's and no team's; its card, when it has a tile, says it already.
  if (connect?.cards) return { workspaceId, ...(connect.cards.card ? { cardId: connect.cards.card } : {}), line: true, ...waits };
  if (s.lost || s.question === "unsent") return { workspaceId, ...waits };
  const its = target.kind === "card" ? { cardId: target.cardId } : target.tileId ? { tileId: target.tileId } : {};
  return { workspaceId, ...its, ...(connect ? { team: true } : {}), ...waits };
}

/** Over, or ready: it can stay as it is. */
const READY: ReadonlySet<InboxEvent["kind"]> = new Set<InboxEvent["kind"]>(["pr_ready_to_merge", "bring_up_to_date"]);
const onlyReady = (e: ReconciledEvent) => READY.has(e.kind) || (e.kind === "review_needed" && e.detail === null && (!e.presented || e.presented.ship === true));
/** `first`: the rows of *For you*. */
export function aboutEvent(e: ReconciledEvent, first: ReadonlySet<string>): RowAbout | undefined {
  if (!e.cardId) return first.has(e.id) ? { workspaceId: e.workspaceId, forYou: true } : undefined;
  return { workspaceId: e.workspaceId, cardId: e.cardId, ...(countedFeedRow(e) && !onlyReady(e) ? { waits: "untold" as const } : {}) };
}

/** Its terminal's tile before its project's team. */
export function saidOf(all: readonly WallSaid[], { workspaceId, tileId, cardId, team }: RowAbout): WallSaid | null {
  const here = all.filter((x) => x.workspaceId === workspaceId);
  return here.find((x) => (tileId && x.tiles.includes(tileId)) || (cardId && x.cards.includes(cardId))) ?? (team ? here.find((x) => x.kind === "team") : null) ?? null;
}
/** The tile speaks of what this row is about. A chat that waits for its own
 *  question says nothing of a message of its that waits too. */
const speaksOf = (said: WallSaid, about: RowAbout) => !about.team || said.kind === "team" || said.by === CONNECT;

export type Asked<T> = {
  /** The one that stands for each orange tile, by its key: the one about what
   *  the tile speaks for, or else the first. */
  lead: Map<string, T>;
  /** Those that wait for the person and no tile says so, one for a card. */
  alone: ReadonlySet<T>;
};
/** The one rule for the number, the Inbox and the next one waiting. */
export function askedOf<T extends { about?: RowAbout }>(all: readonly WallSaid[], rows: readonly T[]): Asked<T> {
  const lead = new Map<string, T>();
  const alone = new Set<T>();
  const sure = new Set<string>();
  const cards = new Set<string>();
  for (const row of rows) {
    const { about } = row;
    if (!about || about.forYou) continue;
    const said = saidOf(all, about);
    if (said?.state === "needs-you" && speaksOf(said, about)) {
      if (about.line) continue;
      const its = said.by !== null && (about.team ? said.by === CONNECT : about.tileId === said.by || about.cardId === said.by);
      if (!sure.has(said.key) && (its || !lead.has(said.key))) lead.set(said.key, row);
      if (its) sure.add(said.key);
      continue;
    }
    if (!about.waits || (about.waits === "untold" && said)) continue;
    const card = about.cardId && `${about.workspaceId}:${about.cardId}`;
    if (card && cards.has(card)) continue;
    if (card) cards.add(card);
    alone.add(row);
  }
  return { lead, alone };
}

/** The orange tiles, what waits with no tile to say it, and the rows of *For
 *  you*, each of which asks for something: that tile itself says how many. */
export function wallCounts(all: readonly WallSaid[], feed: InboxFeed | null, sessions: readonly WaitingSession[]): AttentionCounts {
  const byWorkspace: Record<string, number> = {};
  let needs = 0;
  const add = (ws: string | null) => {
    needs += 1;
    if (ws) byWorkspace[ws] = (byWorkspace[ws] ?? 0) + 1;
  };
  for (const x of all) if (x.state === "needs-you") add(x.workspaceId);
  for (const e of forYouRows(feed)) add(ofNoWorkspace(e) ? null : e.workspaceId);
  const none: ReadonlySet<string> = new Set();
  const rows = [...sessions.map((s) => ({ about: aboutSession(s) })), ...(feed?.events ?? []).filter((e) => e.group === "needs_you").map((e) => ({ about: aboutEvent(e, none) }))];
  for (const row of askedOf(all, rows).alone) add(row.about!.workspaceId);
  return { byWorkspace, total: needs, needs };
}

export type WallPageGroup = InboxPageGroup | "look";

/**
 * The Inbox's rows as the Wall has them. *Needs you* is one row for each
 * orange tile, what waits with no tile to say it, and *For you*'s; `look`,
 * under it, is what is over or can wait. `says`: the row in the words of its
 * tile; `asks`: one that waits by itself; `make`: an orange tile no row is
 * about.
 */
export function wallGroups<T extends { about?: RowAbout }>(
  groups: Record<InboxPageGroup, T[]>,
  all: readonly WallSaid[],
  { says, asks, make }: { says: (row: T, said: WallSaid) => T; asks: (row: T) => T; make: (said: WallSaid) => T },
): Record<WallPageGroup, T[]> {
  const out: Record<WallPageGroup, T[]> = { ...groups, needs_you: [], look: [], running: [], on_hold: [] };
  const rows = (["needs_you", "running", "on_hold"] as const).flatMap((group) => groups[group].map((row) => ({ group, row })));
  const { lead, alone } = askedOf(all, rows.map((r) => r.row));
  for (const { group, row } of rows) {
    const { about } = row;
    const said = about && !about.forYou ? saidOf(all, about) : null;
    if (alone.has(row)) out.needs_you.push(asks(row));
    else if (said && lead.get(said.key) === row) out.needs_you.push(says(row, said));
    // Something else of a tile that is there already, or of Connect's.
    else if (!said || said.state === "needs-you" || said.kind === "team" || about!.team) out[group === "needs_you" && !about?.forYou ? "look" : group].push(row);
    else out[said.state === "working" ? "running" : group === "on_hold" ? "on_hold" : "look"].push(says(row, said));
  }
  for (const said of all) if (said.state === "needs-you" && !lead.has(said.key)) out.needs_you.push(make(said));
  return out;
}
