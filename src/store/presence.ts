/**
 * 1.186.0: when the person last used Plyloft, and what "While you were away"
 * shows on their return (`lib/whileAway.ts` holds the rules). The time of
 * the last use is the only thing saved (`ply.lastUse`, this window's own
 * storage); the summary itself lives in memory until it is dismissed.
 */
import { create } from "zustand";
import { activityFeed } from "../ipc";
import { cardIdOfSessionKey } from "../lib/buildBoth";
import {
  absenceAt,
  awayCard,
  awayRows,
  eventsOfCards,
  eventsOfHistory,
  eventsOfSessions,
  historyCut,
  savedPresence,
  SAVE_EVERY_MS,
  SLEPT_MS,
  TICK_MS,
  type Absence,
  type AwayEvent,
  type AwayRow,
  type AwaySession,
} from "../lib/whileAway";
import { whileAwayCards } from "../lib/whileAwayIpc";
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
/** At launch the first look comes this much later, after the launch's own work. */
export const LAUNCH_WAIT_MS = 5_000;

/** `events`: the same, one by one and not put together (the Wall's replay). */
export type Away = Absence & { rows: AwayRow[]; more: boolean; events: readonly AwayEvent[] };
export const useWhileAway = create<{ away: Away | null }>(() => ({ away: null }));

let lastUse: number | null = null;
let tick: number | null = null;
let savedAt = 0;
let seen = false;
/** The re-readings aren't over: this absence still counts from its start,
 *  also after a new one, or a quit. */
let reading = false;
let current: Absence | null = null;
let timers: ReturnType<typeof setTimeout>[] = [];

/** The Inbox drew it: the next absence starts a summary of its own. */
export function awaySeen(): void {
  seen = true;
}

export function dismissAway(): void {
  current = null;
  reading = false;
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

let lastInput: number | null = null;
/** The last key, click, scroll or real mouse move in Plyloft, null: none since
 *  it came in front. Opening Plyloft or going back to its window is using it
 *  (`personHere`), but nobody needs to be there for that. */
export const lastInputAt = (): number | null => lastInput;
/** What comes after needs an input of its own (`wallLook.ts`). */
export function forgetInput(): void {
  lastInput = null;
}

/** The person used Plyloft now. */
export function personHere(now = Date.now(), atLaunch = false): void {
  const absence = absenceAt({ lastUse, tick }, now);
  lastUse = now;
  tick = now;
  if (absence) startSummary(absence, atLaunch);
  if (!reading && (now - savedAt >= SAVE_EVERY_MS || now < savedAt)) save(now);
}

function startSummary(absence: Absence, atLaunch: boolean): void {
  const before = reading ? current : seen ? null : useWhileAway.getState().away;
  timers.forEach(clearTimeout);
  // One nobody looked at yet, or still being read, goes on: its hours are
  // still news.
  current = before ? { since: before.since, back: absence.back } : absence;
  seen = false;
  reading = true;
  const mine = current;
  const sessions = new Map<string, AwayEvent>();
  const look = () => void summarize(mine, sessions);
  timers = LOOK_AGAIN_MS.map((ms, i) =>
    setTimeout(() => {
      if (i === LOOK_AGAIN_MS.length - 1) {
        reading = false;
        if (lastUse != null) save(lastUse);
      }
      look();
    }, ms),
  );
  if (atLaunch) timers.push(setTimeout(look, LAUNCH_WAIT_MS));
  else look();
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
  const boards = useKanban.getState().byWorkspace;
  const cold: string[] = [];
  for (const { id } of open) {
    const board = boards[id];
    if (!board?.loaded) {
      cold.push(id);
      continue;
    }
    events.push(...eventsOfCards(board.cards.filter((c) => !c.archived).map(awayCard), a));
    // A project with an unsent message has its board read at launch.
    for (const m of unsent) {
      if (m.workspaceId !== id || m.at <= a.since || m.at > a.back) continue;
      const card = board.cards.find((c) => c.id === cardIdOfSessionKey(m.sessionKey));
      if (!card || !mayTellBuilder(card)) continue;
      const what = m.tried === true || m.why === "failed" ? "unsentMaybe" : "unsent";
      events.push({ workspaceId: id, target: { kind: "card", cardId: card.id }, title: card.title, what, at: m.at });
    }
  }
  if (cold.length > 0) events.push(...eventsOfCards((await whileAwayCards(cold, a.since).catch(() => null)) ?? [], a));
  if (current !== a) return;
  const known = new Set(open.map((w) => w.id));
  const its = events.filter((e) => known.has(e.workspaceId));
  const rows = awayRows(its);
  useWhileAway.setState({ away: rows.length > 0 ? { ...a, rows, events: its, more: historyCut(feed?.rows ?? [], feed?.tabTotals, a) } : null });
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
  const input = () => {
    lastInput = Date.now();
    here();
  };
  // The webview also says "moved" when the page moves under a still pointer.
  let spot = "";
  const moved = (e: PointerEvent) => {
    const at = `${e.screenX},${e.screenY}`;
    if (spot !== "" && at !== spot) input();
    spot = at;
  };
  const events = ["keydown", "pointerdown", "wheel"] as const;
  // On the way in: a terminal keeps its keys to itself.
  for (const e of events) window.addEventListener(e, input, { capture: true, passive: true });
  window.addEventListener("pointermove", moved, { capture: true, passive: true });
  window.addEventListener("focus", here);
  const timer = setInterval(() => {
    const now = Date.now();
    // A jump is left for the person's return to find (`absenceAt`).
    if (tick == null || now - tick < SLEPT_MS || now < tick) tick = now;
  }, TICK_MS);
  stop = () => {
    for (const e of events) window.removeEventListener(e, input, { capture: true });
    window.removeEventListener("pointermove", moved, { capture: true });
    window.removeEventListener("focus", here);
    clearInterval(timer);
  };
  // Opening Plyloft is using it.
  personHere(Date.now(), true);
}

export function resetPresenceForTests(): void {
  stop?.();
  stop = null;
  lastInput = null;
  lastUse = null;
  tick = null;
  savedAt = 0;
  seen = false;
  dismissAway();
}
