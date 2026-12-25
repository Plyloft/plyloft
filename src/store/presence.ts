/**
 * 1.186.0: when the person last used Plyloft, and what "While you were away"
 * shows on their return (`lib/whileAway.ts` holds the rules). The time of
 * the last use is the only thing saved (`ply.lastUse`, this window's own
 * storage); the summary itself lives in memory until it is dismissed.
 */
import { create } from "zustand";
import { activityFeed, kanbanLoad, type KanbanCard } from "../ipc";
import { cardIdOfSessionKey } from "../lib/buildBoth";
import {
  absenceAt,
  awayRows,
  eventsOfCards,
  eventsOfHistory,
  eventsOfSessions,
  historyCut,
  savedPresence,
  SAVE_EVERY_MS,
  TICK_MS,
  type Absence,
  type AwayEvent,
  type AwayRow,
  type AwaySession,
} from "../lib/whileAway";
import { mayTellBuilder, useUnsent } from "./unsentStore";
import { useKanban } from "./kanbanStore";
import { sessionStatesNow } from "./sessionStates";
import { useBuilder } from "./builderStore";
import { useTiles } from "./tileStore";
import { useWorkspaces } from "./workspaceStore";

export const LAST_USE_KEY = "ply.lastUse";
/** Read again after the return: GitHub's answers of those hours, and a
 *  screen read after sleep, arrive a little later. Each event carries its
 *  own time, so nothing that happened since the return gets in. */
export const LOOK_AGAIN_MS = [15_000, 90_000];

export type Away = Absence & { rows: AwayRow[]; more: boolean };
export const useWhileAway = create<{ away: Away | null }>(() => ({ away: null }));

let lastUse: number | null = null;
let tick: number | null = null;
let savedAt = 0;
let seen = false;
let current: Absence | null = null;
let timers: ReturnType<typeof setTimeout>[] = [];

/** The Inbox drew it: the next absence starts a summary of its own. */
export function awaySeen(): void {
  seen = true;
}

export function dismissAway(): void {
  current = null;
  timers.forEach(clearTimeout);
  timers = [];
  useWhileAway.setState({ away: null });
}

function save(now: number): void {
  savedAt = now;
  try {
    localStorage.setItem(LAST_USE_KEY, String(now));
  } catch {
    // Not saved: the next launch has no absence to tell of.
  }
}

/** The person used Plyloft now. */
export function personHere(now = Date.now()): void {
  const absence = absenceAt({ lastUse, tick }, now);
  lastUse = now;
  tick = now;
  if (absence || now - savedAt >= SAVE_EVERY_MS || now < savedAt) save(now);
  if (absence) startSummary(absence);
}

function startSummary(absence: Absence): void {
  const before = useWhileAway.getState().away;
  timers.forEach(clearTimeout);
  // One nobody looked at yet goes on: its hours are still news.
  current = before && !seen ? { since: before.since, back: absence.back } : absence;
  seen = false;
  const mine = current;
  const sessions = new Map<string, AwayEvent>();
  const look = () => void summarize(mine, sessions);
  timers = LOOK_AGAIN_MS.map((ms) => setTimeout(look, ms));
  look();
}

function sessionsNow(): AwaySession[] {
  const boards = useKanban.getState().byWorkspace;
  const tiles = useTiles.getState().byWorkspace;
  const out: AwaySession[] = [];
  for (const [id, state] of Object.entries(sessionStatesNow())) {
    if (id.startsWith("tile:")) {
      for (const [workspaceId, board] of Object.entries(tiles)) {
        const t = board?.tiles.find((x) => `tile:${x.id}` === id);
        if (!t) continue;
        // A name taken from the conversation can be the first message's words.
        const title = t.labelSource === "auto" ? (t.kind === "claude" ? "Claude session" : "Codex session") : t.label;
        out.push({ workspaceId, target: { kind: "tile", tileId: t.id }, title, state });
      }
      continue;
    }
    const key = id.slice("builder:".length);
    const cardId = cardIdOfSessionKey(key);
    const workspaceId = useBuilder.getState().byCard[key]?.workspaceId;
    const card = (workspaceId ? [boards[workspaceId]] : Object.values(boards)).flatMap((b) => b?.cards ?? []).find((c) => c.id === cardId);
    if (card) out.push({ workspaceId: card.workspaceId, target: { kind: "card", cardId }, title: card.title, state });
  }
  return out;
}

async function summarize(a: Absence, sessions: Map<string, AwayEvent>): Promise<void> {
  // A session read once stays said, though the person has answered it since.
  for (const e of eventsOfSessions(sessionsNow(), a)) {
    sessions.set(`${e.target.kind === "tile" ? e.target.tileId : (e.target as { cardId: string }).cardId}:${e.what}`, e);
  }
  const feed = await activityFeed(null).catch(() => null);
  const unsent = useUnsent.getState().list;
  const events: AwayEvent[] = [...sessions.values(), ...eventsOfHistory(feed?.rows ?? [], a)];
  const open = useWorkspaces.getState().workspaces;
  for (const w of open) {
    const board = useKanban.getState().byWorkspace[w.id];
    let cards: readonly KanbanCard[];
    try {
      cards = board?.loaded ? board.cards : ((await kanbanLoad(w.id)) ?? []);
    } catch {
      continue; // Its Board says why when it is opened.
    }
    events.push(...eventsOfCards(cards, a));
    for (const m of unsent) {
      if (m.workspaceId !== w.id || m.at <= a.since || m.at > a.back) continue;
      const card = cards.find((c) => c.id === cardIdOfSessionKey(m.sessionKey));
      if (card && mayTellBuilder(card)) events.push({ workspaceId: w.id, target: { kind: "card", cardId: card.id }, title: card.title, what: m.tried === true || m.why === "failed" ? "unsentMaybe" : "unsent", at: m.at });
    }
  }
  if (current !== a) return;
  const known = new Set(open.map((w) => w.id));
  const rows = awayRows(events.filter((e) => known.has(e.workspaceId)));
  useWhileAway.setState({ away: rows.length > 0 ? { ...a, rows, more: historyCut(feed?.rows ?? [], feed?.tabTotals, a) } : null });
}

let stop: (() => void) | null = null;
/** Started once, at launch (`App.tsx`), once the workspaces are known. */
export function startPresence(): void {
  if (stop) return;
  try {
    lastUse = savedPresence(localStorage.getItem(LAST_USE_KEY), Date.now());
  } catch {
    lastUse = null;
  }
  const here = () => personHere();
  // The webview also says "moved" when the page moves under a still pointer.
  let spot = "";
  const moved = (e: PointerEvent) => {
    const at = `${e.screenX},${e.screenY}`;
    if (spot !== "" && at !== spot) here();
    spot = at;
  };
  const events = ["keydown", "pointerdown", "wheel"] as const;
  // On the way in: a terminal keeps its keys to itself.
  for (const e of events) window.addEventListener(e, here, { capture: true, passive: true });
  window.addEventListener("pointermove", moved, { capture: true, passive: true });
  window.addEventListener("focus", here);
  const timer = setInterval(() => {
    const now = Date.now();
    // A jump is left for the person's return to find (`absenceAt`).
    if (tick == null || now - tick < 2 * TICK_MS || now < tick) tick = now;
  }, TICK_MS);
  stop = () => {
    for (const e of events) window.removeEventListener(e, here, { capture: true });
    window.removeEventListener("pointermove", moved, { capture: true });
    window.removeEventListener("focus", here);
    clearInterval(timer);
  };
  // Opening Plyloft is using it.
  personHere();
}

export function resetPresenceForTests(): void {
  stop?.();
  stop = null;
  lastUse = null;
  tick = null;
  savedAt = 0;
  seen = false;
  dismissAway();
}
