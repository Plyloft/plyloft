/**
 * The Wall's one list: everything alive in every project, once each. It joins
 * the teams, the cards, the copies and the chats Plyloft already holds; it
 * reads nothing, saves nothing and says no words of its own.
 *
 * Who comes first keeps a thing: a team, then a card, then a copy, then a
 * chat. A terminal, a conversation, a run and a folder each lead to one of
 * them (`Owners`), so nothing is there twice. What is on the Wall at all is
 * decided in `ON_THE_WALL` alone.
 *
 * Pure: the same things in any order give the same list (`wallItems.test.tsx`).
 */
import type { BuildLane, KanbanCard, ReviewTipFacts, TerminalSession } from "../ipc";
import type { Tile } from "../store/tileStore";
import type { CardPresentation } from "./cardPresentation";
import type { ConnectState, Peer, RunSlot, TeamRun } from "./connectIpc";
import { exchangeWaits } from "./connectActivity";
import { mapName, runLine, runNeeds, runNews, runState, taskWords } from "./connectRunView";
import { openProposals, proposes } from "./connectTeam";
import type { CopyPr, CopyView } from "./copies";
import type { SessionQuestion, SessionState, SessionStateKind } from "./sessionState";
import { laneKey } from "./buildBoth";
import { cardLanded } from "./cardLifecycle";
import { MAIN_ACCOUNT_ID } from "./claudeAccountNames";
import { isWindows } from "./platform";
import type { NotSent } from "./notSent";
import { pathKey } from "./paths";
import { RUN_PAUSED } from "./teamRunWords";
import { reviewedWell } from "./teamTasks";
import { shownTitle } from "./terminalConversations";
import { ALONE, atLimit, REST, stateFrom } from "./wallOrder";

// ── What goes in ───────────────────────────────────────────────────────

/** A card, as the board has it or as `wall_read.rs` gives it. */
export type WallCard = Pick<KanbanCard, "id" | "title" | "columnId"> &
  Partial<Pick<KanbanCard, "archived" | "intakeStatus" | "shipStatus" | "reviewStatus" | "prUrl" | "worktreePath" | "linkedRunId" | "linkedSwarmId">> & {
    pr?: Pick<NonNullable<KanbanCard["pr"]>, "number" | "state"> | null;
    prReview?: Pick<NonNullable<KanbanCard["prReview"]>, "number" | "state"> | null;
    builder?: (Pick<NonNullable<KanbanCard["builder"]>, "vendor" | "startedAt" | "sessionLost"> &
      Partial<Pick<NonNullable<KanbanCard["builder"]>, "account" | "model" | "ptyId" | "claudeSessionId" | "lostOnRestart">>) | null;
    buildBoth?: {
      startedAt: number;
      outcome?: unknown;
      lanes: readonly Pick<BuildLane, "lane" | "vendor" | "model" | "ptyId" | "sessionLost" | "worktreePath">[];
    } | null;
    /** `wall_read.rs`, of a started card: the card itself, without its long
     *  texts, and its branch as git had it when it was read. */
    whole?: KanbanCard | null;
    tip?: ReviewTipFacts | null;
  };

/** A copy without a card, from `copy_list` or from `wall_read.rs`. */
export type WallCopy = Pick<CopyView, "id" | "name" | "path" | "state" | "createdAt"> & {
  cardId?: string | null;
  pr?: Pick<CopyPr, "number" | "state"> | null;
  present?: boolean;
  /** What `copy_list` counts. */
  changed?: Pick<CopyView["changed"], "count" | "unreadable">;
  saved?: number;
  /** The same as one answer (`wall_read.rs`); null: git couldn't say. */
  undelivered?: boolean | null;
};

/** What Connect knows of a project's team. The last two fields come with the
 *  accounts of a team's chats. */
export type WallTeam = Pick<ConnectState, "run" | "cardRun" | "paused"> & Partial<Pick<ConnectState, "enabled" | "items" | "before" | "proposals">> & { nodes?: readonly Peer[] };
type Slot = RunSlot & { account?: string | null; conversation?: string | null };

/** `group`: where `presentCard` puts it. `checked`: its checks passed, its last
 *  work was reviewed and approved, and nothing was added since. */
export type CardSaid = {
  group: CardPresentation["inbox"]["group"];
  /** Null: whether something was added since isn't known. */
  checked: boolean | null;
  /** Its state in the words of its page. */
  headline?: string;
  /** Since when it waits, where that is known. */
  since?: number | null;
  /** What it waits for, when its words alone don't tell: see `WallReason`. */
  why?: "done" | "ship";
  skipped?: Skipped;
  /** Its words are a question about an edit: shipping isn't what it waits for. */
  asks?: boolean;
  failed?: string;
  /** What it says is only its Builder's turn: what the Builder does says
   *  whether it is at work. Not so for checks, a review or a release. */
  buildersWork?: boolean;
};
/** One key for a card: two projects can both have a `gh-issue-7`. */
export const cardKey = (ws: string, cardId: string) => `${ws}:${cardId}`;

type ByProject<T> = Readonly<Record<string, T | null | undefined>>;
export type WallInput = {
  projects: readonly { id: string; cwd: string }[];
  /** `useTiles().byWorkspace`. */
  tiles: ByProject<{ tiles: readonly Tile[] }>;
  /** `sessionStatesNow()`. */
  states: Readonly<Record<string, SessionState>>;
  /** By tile: a message it didn't get (`store/notSent.ts`). */
  notSent?: Readonly<Record<string, NotSent>>;
  /** By the same keys, the terminal a Builder's state is of: they carry no
   *  project. */
  statePty?: Readonly<Record<string, string>>;
  /** The paused chats (`usePaused().byWorkspace`). */
  saved: ByProject<readonly TerminalSession[]>;
  /** Null or absent: not known, so no copy is taken for a card's that went. */
  cards: ByProject<readonly WallCard[]>;
  copies: ByProject<readonly WallCopy[]>;
  teams: ByProject<WallTeam>;
  /** By `cardKey`: what its page says. Absent for a board not opened. */
  said?: Readonly<Record<string, CardSaid>>;
  /** By `cardKey`: there although it wouldn't be on the Wall (its open page). */
  show?: string;
};

// ── What comes out ─────────────────────────────────────────────────────

/** A session's own, and: `open`, a shell (Plyloft doesn't say what it does);
 *  `starting`, a chat that is opening, or one of a team still to open; `paused`, it stopped with
 *  Plyloft or with its team and can go on; `ended`. */
export type WallStateKind = SessionStateKind | "open" | "starting" | "paused" | "ended";
export type WallState = { kind: WallStateKind; since: number | null; question?: SessionQuestion | "notSent"; /** With `"notSent"`: a message its chat didn't get. */ notSent?: NotSent };

/** Never guessed: Main is said only where it is known (`id` is then `main`). */
export type WallAccount = { known: true; id: string } | { known: false };
/** The project's folder, a copy of it, or a folder elsewhere. */
export type WallPlace = "project" | "copy" | "other";

/** Why a team or a card waits: for the person, or paused. `words` are Connect's
 *  or the card's own; null where they have none for it. */
export type WallReason = {
  /** `card`: what `words` say of `cardId`. `done`: its Builder ended its turn,
   *  and nothing cut it off. `ship`: it can ship. `place`: a chat of the team
   *  (`member`) can't go on, or ended. `checks`: a task changed the checks, or
   *  they need an OK. `look`: something finished to look at. `message`: one
   *  between its chats waits for a decision. `proposal`: cards it proposes.
   *  `waits`: all it has waits for the person. `finished`, `paused`: the team. */
  why: "card" | "done" | "ship" | "place" | "checks" | "look" | "message" | "proposal" | "waits" | "finished" | "paused";
  words: string | null;
  member: string | null;
  cardId: string | null;
  /** How many other things wait beside this one. */
  more: number;
  /** `message`, `proposal`, of a chat in no team: which, for Connect. */
  request?: string;
  /** `ship`, not checked: what was skipped, or that it changed since. */
  skipped?: Skipped;
  /** `finished`: every task was approved by its review (`reviewedWell`). */
  reviewed?: true;
  /** `card`, its checks failed: what did (`failedCheckLine`). */
  failed?: string;
};
/** `noChecks`: approved, in a project with no checks set up. */
export type Skipped = "checks" | "review" | "both" | "later" | "noChecks";

/** One chat, or one shell. */
export type WallMember = {
  /** Its own inside this tile, not across tiles or projects: a chat alone goes
   *  by its terminal, a paused one by its record, one of a team by its place
   *  there, a Builder by its card (and build). So it is another one when the
   *  chat joins a team, a card or a copy. */
  id: string;
  role: "lead" | "worker" | "reviewer" | "builder" | "planner" | "try" | "run" | "chat";
  /** Null: not known. */
  ai: "claude" | "codex" | "shell" | null;
  /** Null for a shell: it has none. */
  account: WallAccount | null;
  model: string | null;
  name: string | null;
  place: WallPlace;
  state: WallState;
  /** Its terminal in the grid, and the only key for drawing that terminal: it
   *  stays while the chat moves to another tile. */
  tileId: string | null;
  ptyId: string | null;
  conversation: string | null;
  /** The card it works on, in a card's tile or in a team's. */
  cardId: string | null;
};

export type WallItem = {
  /** `run:`, `card:`, `copy:`, `chat:`, or `tile:` until its conversation is
   *  known, then the project. What to remember it by. */
  id: string;
  /** What to draw the tile by: a chat's doesn't change when its conversation
   *  does. It does when the chat joins a team, a card or a copy, so a live
   *  terminal is never put under it: that one goes by `tileId`. */
  viewKey: string;
  kind: "team" | "card" | "copy" | "chat";
  workspaceId: string;
  /** The team's goal, the card's title, the copy's or the chat's name. */
  name: string;
  startedAt: number;
  place: WallPlace | "mixed";
  /** `by`: the member that decided it, when one did. */
  state: WallState & { by: string | null };
  /** Null while nothing waits, and for a copy or a chat: `state` says it. */
  reason: WallReason | null;
  members: readonly WallMember[];
  /** The card itself, or the ones a team works on. */
  cards: readonly { id: string; title: string }[];
  /** Its open pull request. */
  pr: number | null;
  /** Its work was checked and is fine: more than an AI at the end of its turn.
   *  Null where Plyloft can't say, or there is no work of its own to check. As
   *  it was read a moment ago: what ships it reads the tip again first. */
  checked: boolean | null;
};

// ── What is on the Wall (the owner's decisions, 2026-12-31) ────────────

const prOpen = (copy: WallCopy) => copy.pr != null && copy.pr.state !== "merged" && copy.pr.state !== "closed";

export const ON_THE_WALL = {
  /** A card nobody started stays in the Board, one whose work arrived is
   *  over. Either is here while a chat is open on it. */
  card: (card: WallCard): boolean =>
    card.intakeStatus === "active" ||
    (card.columnId !== "todo" && !cardLanded(delivery(card)) && card.prReview?.state !== "merged" && card.prReview?.state !== "closed" &&
      Boolean(card.builder || card.buildBoth || card.worktreePath || card.linkedRunId || card.linkedSwarmId || card.prReview)),
  /** After a restart only the chats open when Plyloft stopped, until they go
   *  on or are closed (`terminal_sessions/paused.rs`); the others are in
   *  History. A crash leaves no time it stopped at. */
  savedChat: (row: TerminalSession): boolean => !row.live,
  /** Without a chat: only with undelivered work or an open pull request. One
   *  git can't read counts as work: nobody else would say it is there. */
  copyAlone: (copy: WallCopy): boolean => {
    if (prOpen(copy)) return true;
    if (copy.present === false || copy.pr?.state === "merged") return false;
    if (copy.undelivered !== undefined) return copy.undelivered !== false;
    return copy.changed?.unreadable === true || (copy.changed?.count ?? 0) > 0 || (copy.saved ?? 0) > 0;
  },
};

/** Work in it that nobody checked. Git not able to say isn't that. */
const hasWork = (copy: WallCopy) => copy.undelivered === true || (copy.changed?.count ?? 0) > 0 || (copy.saved ?? 0) > 0;

const delivery = (card: WallCard) =>
  ({ shipStatus: card.shipStatus, reviewStatus: card.reviewStatus, prUrl: card.prUrl, pr: card.pr }) as Parameters<typeof cardLanded>[0];

// ── Small things ───────────────────────────────────────────────────────

const NOT_KNOWN: WallAccount = { known: false };
const UNKNOWN: WallState = { kind: "unknown", since: null };

/** `raw`: null is Main where a record says so, absent is "not said". Codex
 *  has one account; with more, this line goes. */
function accountOf(ai: WallMember["ai"], raw: string | null | undefined): WallAccount | null {
  if (ai === "shell") return null;
  if (raw) return { known: true, id: raw };
  if (ai === "codex" || (ai === "claude" && raw === null)) return { known: true, id: MAIN_ACCOUNT_ID };
  return NOT_KNOWN;
}

export const aiOfTile = (kind: Tile["kind"]): WallMember["ai"] =>
  kind === "claude" || kind === "shell" ? kind : kind === "agent-run" ? null : "codex";
const isLive = (t: Tile) => t.status === "running" || t.status === "pending";

/** A message that didn't leave waits for the person whatever the chat does,
 *  but for its own question: that comes first. */
function stateOfTile(t: Tile, states: WallInput["states"], notSent: NotSent | undefined): WallState {
  const its = stateByItself(t, states);
  return notSent && (its.kind !== "asks" || its.question === "usageLimit") ? { kind: "asks", since: notSent.since, question: "notSent", notSent } : its;
}
function stateByItself(t: Tile, states: WallInput["states"]): WallState {
  if (!isLive(t)) return { kind: "ended", since: null };
  if (t.kind === "shell") return { kind: "open", since: t.startedAt };
  if (t.kind === "agent-run") return { kind: "working", since: t.startedAt };
  const its = states[`tile:${t.id}`];
  // With no terminal yet, or nothing read of it: resumed a moment ago.
  const opens = its?.opening || ((!its || its.kind === "unknown") && !t.ptyId && t.submittedAt === undefined);
  return opens ? { kind: "starting", since: null } : known(its);
}

/** The time of an unknown one moves with every line it prints. */
const known = (s: SessionState | undefined): WallState => (!s || s.kind === "unknown" ? UNKNOWN : s);

/** One key for a folder, whatever its separators; on Windows also its case. */
function folderKey(path: string): string {
  const key = pathKey(path).replace(/\/+$/, "");
  return isWindows() ? key.replace(/\\/g, "/").replace(/\/+$/, "") : key;
}

/** The nearest folder of `of` that `path` is at or under. */
function nearest<T>(of: ReadonlyMap<string, T>, path: string | null | undefined): T | undefined {
  if (!path || of.size === 0) return undefined;
  for (let at = folderKey(path); at; at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) {
    const found = of.get(at);
    if (found !== undefined) return found;
  }
  return undefined;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const sorted = <T>(all: readonly T[], at: (x: T) => number, id: (x: T) => string) =>
  [...all].sort((a, b) => at(a) - at(b) || byText(id(a), id(b)));
export const conversationKey = (ai: WallMember["ai"], id: string) => `${ai}:${id}`;

// ── Who has what ───────────────────────────────────────────────────────

type Draft = {
  item: Omit<WallItem, "place" | "state" | "reason" | "members">;
  members: WallMember[];
  /** 0 team, 1 card, 2 copy. */
  rank: number;
  shown: boolean;
  says: (members: readonly WallMember[]) => Says;
};
type Says = Pick<WallItem, "state" | "reason">;
/** `member`: the chat this key is of. `vacant`: a chat of the team whose
 *  conversation isn't known, in this folder. */
type Seat = { draft: Draft; member: WallMember | null; cardId: string | null; role?: WallMember["role"]; vacant?: WallMember };

/** What leads to a tile of the Wall. Written in the order of who comes first:
 *  the first one keeps it. */
class Owners {
  private by = new Map<string, Seat>();
  private folders = new Map<string, Map<string, Seat>>();
  private filled = new Set<WallMember>();

  put(key: string | null | undefined, seat: Seat): void {
    if (key && !this.by.has(key)) this.by.set(key, seat);
  }
  folder(ws: string, path: string | null | undefined, seat: Seat): void {
    if (!path) return;
    const all = this.folders.get(ws) ?? new Map<string, Seat>();
    this.folders.set(ws, all);
    const key = folderKey(path);
    if (key && !all.has(key)) all.set(key, seat);
  }
  find(ws: string, keys: readonly (string | null | undefined)[], cwd: string): Seat | null {
    const found = [...keys.map((k) => (k ? this.by.get(k) : undefined)), nearest(this.folders.get(ws) ?? new Map<string, Seat>(), cwd)];
    return found.reduce<Seat | null>((best, s) => (s && (!best || s.draft.rank < best.draft.rank) ? s : best), null);
  }
  /** The place waiting for this chat takes it; a second one is beside it. */
  add(seat: Seat, member: WallMember): void {
    seat.draft.shown = true;
    // Its conversation is at work there already.
    if (member.state.kind === "paused" && seat.member?.ptyId) return;
    const place = seat.member ?? (member.state.kind === "paused" && seat.vacant?.ai === member.ai ? seat.vacant : null);
    // A plain terminal in the Builder's conversation isn't the Builder's.
    const another = place?.role === "builder" && !!place.ptyId && !!member.ptyId && place.ptyId !== member.ptyId;
    if (!place || another || this.filled.has(place)) {
      seat.draft.members.push({ ...member, cardId: seat.cardId, role: seat.role ?? member.role });
      return;
    }
    this.filled.add(place);
    Object.assign(place, {
      ...member,
      id: place.id,
      role: place.role,
      cardId: place.cardId,
      // A team’s keeps the name its Map has.
      name: place.name ?? member.name,
      model: place.model,
      // A Builder is in its copy, a team’s lead in the project’s folder.
      place: place.place,
      conversation: member.conversation ?? place.conversation,
      account: member.account?.known ? member.account : place.account,
      state: place.state.kind === "asks" ? place.state : member.state.kind === "unknown" ? place.state : member.state,
    });
  }
}

const nobody = (kind: WallStateKind): WallItem["state"] => ({ kind, since: null, by: null });
const because = (why: WallReason["why"], words: string | null, over: Partial<WallReason> = {}): WallReason => ({ why, words, member: null, cardId: null, more: 0, ...over });

function placeOf(members: readonly WallMember[], none: WallPlace): WallItem["place"] {
  const first = members[0]?.place ?? none;
  return members.every((m) => m.place === first) ? first : "mixed";
}

// ── The list ───────────────────────────────────────────────────────────

export function wallItems(input: WallInput): WallItem[] {
  const { states } = input;
  const projects = sorted(input.projects, () => 0, (p) => p.id);
  const owners = new Owners();
  const drafts: Draft[] = [];
  // Every copy there is, also a card's: two projects can be on one folder.
  const copyFolders = new Map<string, true>();
  for (const { id } of projects) {
    for (const c of input.cards[id] ?? []) {
      for (const path of [c.worktreePath, ...(c.buildBoth?.lanes.map((l) => l.worktreePath) ?? [])]) if (path) copyFolders.set(folderKey(path), true);
    }
    for (const c of input.copies[id] ?? []) if (c.path) copyFolders.set(folderKey(c.path), true);
  }

  for (const { id: ws } of projects) {
    const cards = sorted((input.cards[ws] ?? []).filter((c) => !c.archived), () => 0, (c) => c.id);
    const copies = sorted((input.copies[ws] ?? []).filter((c) => c.state === "active"), (c) => c.createdAt, (c) => c.id);
    const team = teamOf(ws, input.teams[ws], copies, owners);
    if (team) drafts.push(team.draft);
    const drawn = new Map<string, Seat>();
    for (const card of cards) {
      const said = input.said?.[cardKey(ws, card.id)] ?? null;
      const inTeam = team && (team.cards.has(card.id) || team.has(card)) ? team.draft : null;
      const draft = inTeam ?? cardDraft(ws, card, said);
      if (input.show === cardKey(ws, card.id)) draft.shown = true;
      if (inTeam) {
        inTeam.item.cards = [...inTeam.item.cards, { id: card.id, title: card.title }];
        if (said?.group === "needs_you" && said.checked === false) team!.waits.set(card.id, said.headline ?? null);
        // On hold, as one that only stopped with Plyloft: it asks nothing.
        else if (said?.group === "on_hold") team!.waits.delete(card.id);
      } else drafts.push(draft);
      const seat: Seat = { draft, member: null, cardId: card.id };
      drawn.set(card.id, seat);
      for (const m of builders(card, input)) {
        // A chat of the team can be the card's Builder: it is there once.
        if (m.ptyId && draft.members.some((x) => x.ptyId === m.ptyId)) continue;
        draft.members.push(m);
        const its = { ...seat, member: m };
        owners.put(m.ptyId && `pty:${m.ptyId}`, its);
        owners.put(m.conversation && `chat:${conversationKey(m.ai, m.conversation)}`, its);
      }
      if (draft.members.some((m) => m.cardId === card.id && m.ptyId)) draft.shown = true;
      owners.put(card.linkedRunId && `run:${card.linkedRunId}`, { ...seat, role: "run" });
      owners.put(`try:${cardKey(ws, card.id)}`, { ...seat, role: "try" });
      owners.folder(ws, card.worktreePath, seat);
      for (const lane of card.buildBoth?.lanes ?? []) owners.folder(ws, lane.worktreePath, seat);
    }
    for (const copy of copies) {
      const card = copy.cardId ? drawn.get(copy.cardId) : undefined;
      if (card) {
        owners.folder(ws, copy.path, card);
        continue;
      }
      // Its card is archived, or the board isn't known.
      if (copy.cardId && (!input.cards[ws] || input.cards[ws]!.some((c) => c.id === copy.cardId))) continue;
      if (team?.copies.has(copy.id)) continue;
      const draft = copyDraft(ws, copy);
      drafts.push(draft);
      owners.folder(ws, copy.path, { draft, member: null, cardId: null });
    }
  }

  const chats: WallItem[] = [];
  const alone = (ws: string, id: string, viewKey: string, startedAt: number, m: WallMember) => {
    const reason = m.state.kind === "asks" ? null : decisionFor(input.teams[ws], m.ptyId);
    chats.push({
      id, viewKey, kind: "chat", workspaceId: ws, name: m.name ?? "", startedAt, place: m.place,
      state: reason ? nobody("yourTurn") : stateFrom([m], ALONE) ?? { ...m.state, by: m.id }, reason, members: [m], cards: [], pr: null, checked: null,
    });
  };
  // The conversations met so far. In every project: one can be saved in a
  // project and open in another on the same folder.
  const met = new Set<string>();
  const folderOf = new Map(projects.map((p) => [p.id, new Map([[folderKey(p.cwd), true as const]])]));
  const place = (ws: string, cwd: string): WallPlace => {
    // A copy is often inside the project's folder: it is asked first.
    if (nearest(copyFolders, cwd)) return "copy";
    return nearest(folderOf.get(ws) ?? new Map(), cwd) ? "project" : "other";
  };
  const peers = new Map(projects.flatMap((p) => (input.teams[p.id]?.nodes ?? []).map((n) => [n.pty, n])));
  const tiles = projects.flatMap((p) => (input.tiles[p.id]?.tiles ?? []).filter((t) => !t.pendingClose).map((t) => ({ ws: p.id, t })));
  // The running ones first: an ended one gives way to the same conversation.
  for (const { ws, t } of [...sorted(tiles, (x) => x.t.startedAt, (x) => x.t.id)].sort((a, b) => Number(isLive(b.t)) - Number(isLive(a.t)))) {
    const ai = aiOfTile(t.kind);
    const pty = t.ptyId ?? t.wantedPty ?? null;
    const talk = t.cliSessionId ? conversationKey(ai, t.cliSessionId) : null;
    const again = !!talk && met.has(talk);
    if (again && !isLive(t)) continue;
    if (talk) met.add(talk);
    const member: WallMember = {
      id: t.id, role: t.kind === "agent-run" ? "run" : "chat", ai,
      account: accountOf(ai, t.account !== undefined ? t.account : pty ? peers.get(pty)?.account : undefined),
      model: null, name: (t.labelSource !== "user" && t.teamName) || t.label, place: place(ws, t.cwd), state: stateOfTile(t, states, input.notSent?.[t.id]),
      tileId: t.id, ptyId: pty, conversation: t.cliSessionId ?? null, cardId: null,
    };
    const seat = owners.find(ws, [pty && `pty:${pty}`, t.tryOf && `try:${cardKey(ws, t.tryOf.cardId)}`, t.runId && `run:${t.runId}`, talk && `chat:${talk}`], t.cwd);
    if (seat) owners.add(seat, member);
    // Two terminals in one conversation are both there, under two names.
    else alone(ws, talk && !again ? `chat:${ws}:${talk}` : `tile:${ws}:${t.id}`, `tile:${ws}:${t.id}`, t.beganAt ?? t.startedAt, member);
  }
  // The newest record of a conversation is the one it went on in.
  const rows = projects.flatMap((p) => (input.saved[p.id] ?? []).filter(ON_THE_WALL.savedChat).map((row) => ({ ws: p.id, row })));
  for (const { ws, row } of sorted(rows, (r) => -r.row.startedAt, (r) => r.row.id)) {
    const talk = row.cliSessionId && conversationKey(row.kind, row.cliSessionId);
    if (talk && met.has(talk)) continue;
    if (talk) met.add(talk);
    const account = row.resumeAccount !== undefined ? row.resumeAccount : (row.account ?? null);
    const member: WallMember = {
      id: row.id, role: "chat", ai: row.kind, account: accountOf(row.kind, account), model: null, name: shownTitle(row) ?? null,
      place: place(ws, row.cwd), state: { kind: "paused", since: row.endedAt ?? null }, tileId: null, ptyId: null,
      conversation: row.cliSessionId ?? null, cardId: null,
    };
    const seat = owners.find(ws, [talk && `chat:${talk}`], row.cwd);
    if (seat) owners.add(seat, member);
    else {
      const id = `chat:${ws}:${talk || `row:${row.id}`}`;
      alone(ws, id, id, row.startedAt, member);
    }
  }

  const joined = drafts.filter((d) => d.shown).map((d): WallItem => ({
    ...d.item, checked: stillChecked(d.item.checked, d.members), members: d.members, place: placeOf(d.members, "copy"), ...d.says(d.members),
  }));
  return sorted([...joined, ...chats], (x) => x.startedAt, (x) => x.viewKey);
}

/** What Connect holds of a chat until the person decides, whatever the chat
 *  does meanwhile: a message it wants to send, or cards it proposes. */
function decisionFor(team: WallTeam | null | undefined, pty: string | null): WallReason | null {
  const id = pty && team?.nodes?.find((p) => p.pty === pty)?.id;
  if (!team || !id) return null;
  const items = (team.items ?? []).filter((i) => i.from === id && exchangeWaits(i).some((w) => w.phase === "decision"));
  const proposals = openProposals(team).filter((p) => p.from === id);
  const more = items.length + proposals.length - 1;
  if (items.length) return because("message", MESSAGE_WAITS, { more, request: items[0].id });
  return proposals.length ? because("proposal", proposes(proposals[0]), { more, request: proposals[0].id }) : null;
}
export const MESSAGE_WAITS = "Its request to another chat waits for your decision";

// ── A team ─────────────────────────────────────────────────────────────

type TeamDraft = {
  draft: Draft;
  /** The cards it works on. */
  cards: ReadonlySet<string>;
  copies: ReadonlySet<string>;
  /** Its cards that wait for the person, and their words. */
  waits: Map<string, string | null>;
  has: (card: WallCard) => boolean;
};

/** Over, with something left to look at, or a task whose checks didn't pass:
 *  not checked. Otherwise not known, never true: a worker can be asked for one
 *  more change after the end, and nothing here says that its copy is still at
 *  the commit that was checked (`after.commit`). */
const teamChecked = (run: TeamRun): false | null =>
  run.look.length === 0 && run.after.length > 0 && run.after.every((a) => a.checks === "passed" && !a.notRun.length && taskWords(run, a.task, undefined, a).tone === "ok") ? null : false;
/** What was checked is still what is there: not while a chat of it works, or
 *  is stopped in the middle of its turn. Null while one can't be told. */
function stillChecked(checked: boolean | null, members: readonly WallMember[]): boolean | null {
  if (checked !== true) return checked;
  if (members.some((m) => m.state.kind === "working" || m.state.kind === "asks")) return false;
  return members.some((m) => m.state.kind === "unknown" && m.ptyId) ? null : true;
}

function teamOf(ws: string, team: WallTeam | null | undefined, copies: readonly WallCopy[], owners: Owners): TeamDraft | null {
  const run = team?.run;
  if (!team || !run) return null;
  const paused = team.paused || run.state === "paused";
  const peers = team.nodes ?? [];
  const members: WallMember[] = [];
  const waits = new Map<string, string | null>();
  const cards = new Set<string>();
  // Over, it lets its cards go: each says for itself what is left to do.
  if (!run.ready) {
    for (const c of team.cardRun?.cards ?? []) {
      if (c.step === "waiting" || c.step === "merged") continue;
      cards.add(c.id);
      if (c.step === "needsYou") waits.set(c.id, null);
    }
  }
  const slots = run.slots as readonly Slot[];
  const held = new Set(slots.flatMap((s) => (s.copyId ? [s.copyId] : [])));
  const ptys = new Set(slots.flatMap((s) => (s.pty ? [s.pty] : [])));
  const draft: Draft = {
    item: { id: `run:${ws}:${run.id}`, viewKey: `run:${ws}:${run.id}`, kind: "team", workspaceId: ws, name: run.goal.trim().split("\n", 1)[0], startedAt: run.startedAt, cards: [], pr: null, checked: run.ready ? teamChecked(run) : null },
    members, rank: 0, shown: true,
    says: (all) => {
      const chats = new Set(slots.flatMap((s) => (s.chat ? [s.chat] : [])));
      const needs = runNeeds(run);
      const place = (id: string | null) => needs.find((x) => x.slot !== null && x.slot === id && !x.task);
      const asks = stateFrom(all, ["asks"]);
      if (asks) {
        const its = place(asks.by);
        return { state: asks, reason: its ? because("place", its.what, { member: asks.by, more: needs.length - 1 }) : null };
      }
      const person = (reason: WallReason): Says => ({ state: nobody("yourTurn"), reason });
      const news = runNews(run);
      if (news) {
        const why = run.state === "paused" ? "paused" : run.look.length ? "look" : "finished";
        return person(because(why, news, why === "finished" && !needs.length && reviewedWell(run, team) ? { reviewed: true } : {}));
      }
      const [card] = waits;
      if (card) return person(because("card", card[1], { cardId: card[0], more: waits.size - 1 }));
      if (paused) return { state: nobody("paused"), reason: because("paused", run.state === "paused" && run.why ? RUN_PAUSED[run.why] : null) };
      const messages = (team.items ?? []).filter((i) => (chats.has(i.from) || i.to.some((to) => chats.has(to))) && exchangeWaits(i).some((w) => w.phase === "decision"));
      const proposals = openProposals(team).filter((p) => chats.has(p.from));
      const count = needs.length + messages.length + proposals.length;
      if (needs.length) {
        const [first] = needs;
        const why = first.key.startsWith("look-") ? "look" : first.key.startsWith("checks-") || first.key === "allow" ? "checks" : "place";
        return person(because(why, first.what, { member: first.slot, more: count - 1 }));
      }
      if (messages.length) return person(because("message", null, { more: count - 1 }));
      if (proposals.length) return person(because("proposal", proposes(proposals[0]), { more: count - 1 }));
      const now = {
        asks: slots.flatMap((s) => {
          const kind = all.find((m) => m.id === s.slot)?.state.kind;
          return s.chat ? [{ id: s.chat, chat: kind === "yourTurn" || kind === "idle" ? "yourTurn" : kind === "working" ? "working" : "unknown" }] : [];
        }),
        items: team.items ?? [], before: team.before,
      };
      if (runState(run, now) === "waits") return person(because("waits", runLine(run, now).head));
      // A chat at its prompt waits for its team, not for the person.
      const rest = all.map((m) => (m.state.kind === "yourTurn" ? { ...m, state: { ...m.state, kind: "idle" as const } } : m));
      return { state: stateFrom(rest, ["working", ...REST]) ?? nobody("unknown"), reason: null };
    },
  };
  for (const slot of slots) {
    const peer = peers.find((p) => (slot.chat && p.id === slot.chat) || (slot.pty && p.pty === slot.pty));
    const ai = slot.provider === "Claude" ? "claude" : "codex";
    const pty = slot.pty ?? peer?.pty ?? null;
    const member: WallMember = {
      id: slot.slot, role: slot.part, ai,
      account: accountOf(ai, peer ? peer.account : (slot.account ?? undefined)),
      model: slot.model ?? null, name: mapName(run, slot),
      place: slot.copyId || (slot.place === "copies" && slot.part !== "lead") ? "copy" : "project",
      state:
        // Its copy being set up, or a turn to end first: nobody is asked.
        slot.state === "held" && !paused ? { kind: !slot.why || slot.why === "settingUp" || slot.why === "busy" ? "starting" : "asks", since: null }
          : slot.closed || slot.state === "gone" ? { kind: slot.closed || !paused ? "ended" : "paused", since: null }
          : pty ? UNKNOWN
          : { kind: paused ? "paused" : run.state === "finished" ? "ended" : "starting", since: null },
      tileId: null, ptyId: pty, conversation: slot.conversation ?? null, cardId: null,
    };
    members.push(member);
    const seat: Seat = { draft, member, cardId: null };
    owners.put(pty && `pty:${pty}`, seat);
    owners.put(slot.conversation && `chat:${conversationKey(ai, slot.conversation)}`, seat);
    owners.folder(ws, copies.find((c) => c.id === slot.copyId)?.path, { draft, member: null, cardId: null, ...(pty || slot.conversation ? {} : { vacant: member }) });
  }
  return {
    draft, cards, copies: held, waits,
    has: (card) => {
      const its = [card.builder?.ptyId, ...(card.buildBoth?.lanes.map((l) => l.ptyId) ?? [])];
      // One chat is in one tile, also when the team is over.
      return its.some((p) => !!p && ptys.has(p)) || (!run.ready && copies.some((c) => held.has(c.id) && c.cardId === card.id));
    },
  };
}

// ── A card, a copy ─────────────────────────────────────────────────────

const bothOpen = (card: WallCard) => !!card.buildBoth && !card.buildBoth.outcome;

/** Its Builder, or the two builds until one is picked. */
function builders(card: WallCard, { states, statePty }: Pick<WallInput, "states" | "statePty">): WallMember[] {
  // Another project's card can have the same id: the terminal tells them apart.
  const stateOf = (key: string, pty: string) => (statePty && statePty[key] !== pty ? UNKNOWN : known(states[key]));
  const one = (id: string, key: string, s: { vendor: "claude" | "codex"; model?: string | null; ptyId?: string | null }, account: string | null | undefined, conversation: string | null, paused: boolean): WallMember => ({
    id, role: "builder", ai: s.vendor, account: accountOf(s.vendor, account), model: s.model ?? null, name: null, place: "copy",
    state: s.ptyId ? stateOf(`builder:${key}`, s.ptyId) : { kind: paused ? "paused" : "ended", since: null },
    tileId: null, ptyId: s.ptyId ?? null, conversation, cardId: card.id,
  });
  const planner: WallMember[] = card.intakeStatus === "active"
    ? [{ id: `planner:${card.id}`, role: "planner", ai: null, account: NOT_KNOWN, model: null, name: null, place: "project", state: UNKNOWN, tileId: null, ptyId: null, conversation: null, cardId: card.id }]
    : [];
  if (bothOpen(card)) {
    // A build doesn't record its account.
    return [...planner, ...card.buildBoth!.lanes.map((l) => one(`builder:${laneKey(card.id, l.lane)}`, laneKey(card.id, l.lane), l, undefined, null, !!l.sessionLost))];
  }
  const b = card.builder;
  return b ? [...planner, one(`builder:${card.id}`, card.id, b, b.account ?? null, b.claudeSessionId ?? null, b.lostOnRestart === true)] : planner;
}

function cardDraft(ws: string, card: WallCard, said: CardSaid | null): Draft {
  const group = said?.group ?? null;
  return {
    item: {
      id: `card:${cardKey(ws, card.id)}`, viewKey: `card:${cardKey(ws, card.id)}`, kind: "card", workspaceId: ws, name: card.title,
      startedAt: card.buildBoth && bothOpen(card) ? card.buildBoth.startedAt : (card.builder?.startedAt ?? 0),
      cards: [{ id: card.id, title: card.title }],
      pr: card.prUrl && card.pr?.state === "open" ? card.pr.number : null,
      checked: said?.checked ?? null,
    },
    members: [], rank: 1, shown: ON_THE_WALL.card(card),
    says: (all) => {
      const asks = stateFrom(all, ["asks"]);
      if (asks) return { state: asks, reason: null };
      // Asking nothing and with no chat to speak for it, it still has its page's words.
      const alone = group === null && !!said?.headline && all.length === 0;
      const reason = group === "needs_you" || group === "on_hold" || alone ? because(said?.why ?? "card", said?.headline ?? null, { cardId: card.id, ...(said?.skipped ? { skipped: said.skipped } : {}), ...(said?.failed ? { failed: said.failed } : {}) }) : null;
      // The card knows more than its chats: its checks, its review, its ship.
      // But a Builder at its limit is all there is to say of its work.
      const kind = said?.buildersWork && all.some(atLimit) ? null : group === "needs_you" ? "yourTurn" : group === "running" && !said?.buildersWork ? "working" : null;
      return { state: (kind && (stateFrom(all, [kind]) ?? { ...nobody(kind), since: said?.since ?? null })) ?? stateFrom(all, ALONE) ?? nobody("unknown"), reason };
    },
  };
}

function copyDraft(ws: string, copy: WallCopy): Draft {
  return {
    item: {
      id: `copy:${ws}:${copy.id}`, viewKey: `copy:${ws}:${copy.id}`, kind: "copy", workspaceId: ws, name: copy.name, startedAt: copy.createdAt,
      cards: [], pr: prOpen(copy) ? copy.pr!.number : null, checked: hasWork(copy) ? false : null,
    },
    members: [], rank: 2, shown: ON_THE_WALL.copyAlone(copy),
    says: (all) => ({ state: stateFrom(all, ALONE) ?? nobody("ended"), reason: null }),
  };
}

// ── The same objects while nothing changed ─────────────────────────────

function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((k) => k in y && same(x[k], y[k]));
}

/** `next` with every tile that says what it said before kept as the same
 *  object, and the whole list too: what didn't change isn't drawn again. */
export function keepSame(prev: readonly WallItem[], next: readonly WallItem[]): readonly WallItem[] {
  const before = new Map(prev.map((x) => [x.viewKey, x]));
  const out = next.map((x) => {
    const was = before.get(x.viewKey);
    return was && same(was, x) ? was : x;
  });
  return out.length === prev.length && out.every((x, i) => x === prev[i]) ? prev : out;
}
