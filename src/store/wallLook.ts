/**
 * When a look counts, with the Wall on. A look needs a person: this computer
 * is often left open with nobody there. So what is in front
 * (`lookedAt.ts::wallFrontNow`) is seen up to the last key, click, scroll or
 * mouse move in Plyloft, never up to now, and only for `PERSON_MS` after it.
 *
 * What comes back in front by itself (after sleep, the lock, a dark display or
 * another app) waits for an input of its own.
 */
import { wallOn } from "../lib/settingsShape";
import { wallFrontNow } from "./lookedAt";
import { forgetInput, lastInputAt } from "./presence";
import { sessionStatesNow } from "./sessionStates";
import { useSettings } from "./settingsStore";
import { useTiles, type Tile } from "./tileStore";
import { carryLooks, chatKeys, isNews, lookAt, noteLook, startWallSeen, useWallSeen, writeAllLooks, writeLooks } from "./wallSeen";

export const PERSON_MS = 2 * 60_000;
export const BEAT_MS = 1_000;
/** A beat this late: the computer slept. */
const SLEPT_MS = 10_000;

const PRESSES = ["keydown", "pointerdown"] as const;
const NONE: readonly Tile[] = [];
let beatAt: number | null = null;
let carried: readonly unknown[] = [];
/** Where the last look was: gone from there, it is written. */
let place: { ws: string; at: string } | null = null;
/** Since when it is in front: the key that led here was for what was before. */
let since = 0;

function goTo(to: typeof place, now = 0): void {
  if (place?.ws === to?.ws && place?.at === to?.at) return;
  if (place) writeLooks(place.ws);
  place = to;
  since = now;
}

/** At a key or a click before anything answers it: it may take away what the
 *  person was reading, with their hands still. */
const look = (): void => beat(Date.now());

function beat(pressed: number | null = null): void {
  const now = Date.now();
  const slept = beatAt !== null && Math.abs(now - beatAt) >= SLEPT_MS;
  // The key that wakes the computer, too: nothing was on the screen yet.
  if (slept) forgetInput();
  const input = slept ? null : pressed ?? lastInputAt();
  // The clock was set back.
  if (since > now) since = now;
  beatAt = now;
  if (!wallOn(useSettings.getState().settings)) return goTo(null);
  const { byWorkspace } = useTiles.getState();
  if (carried[0] !== byWorkspace || carried[1] !== useWallSeen.getState().byWorkspace) {
    for (const [ws, its] of Object.entries(byWorkspace)) carryLooks(ws, its?.tiles ?? NONE, now);
    carried = [byWorkspace, useWallSeen.getState().byWorkspace];
  }
  const front = wallFrontNow();
  if (!front) return goTo(null);
  const { workspaceId: ws, key } = front;
  goTo({ ws, at: key ?? front.tileIds.join() }, now);
  if (input === null || input < since || input > now || now - input > PERSON_MS) return;
  if (key) return noteLook(ws, [key], input, now);
  const tiles = (byWorkspace[ws]?.tiles ?? NONE).filter((t) => front.tileIds.includes(t.id));
  const before = tiles.map((t) => lookAt(useWallSeen.getState(), ws, chatKeys(ws, t), now) ?? -1);
  if (before.every((at) => at >= input)) return;
  for (const t of tiles) noteLook(ws, chatKeys(ws, t), input, now);
  const states = sessionStatesNow(now);
  const news = tiles.some((t, i) => {
    const state = states[`tile:${t.id}`];
    return !!state && isNews(state, t.id) && state.since !== null && state.since > before[i] && state.since <= input;
  });
  if (news) writeLooks(ws);
}

let stop: (() => void) | null = null;
/** Started once, at launch (`App.tsx`). */
export function startWallLook(): void {
  if (stop) return;
  void startWallSeen();
  const away = () => {
    if (document.hasFocus() && !document.hidden) return;
    forgetInput();
    goTo(null);
    writeAllLooks();
  };
  window.addEventListener("blur", away);
  document.addEventListener("visibilitychange", away);
  const timer = setInterval(() => beat(), BEAT_MS);
  for (const e of PRESSES) window.addEventListener(e, look, { capture: true, passive: true });
  stop = () => {
    for (const e of PRESSES) window.removeEventListener(e, look, { capture: true });
    window.removeEventListener("blur", away);
    document.removeEventListener("visibilitychange", away);
    clearInterval(timer);
  };
}

export function resetWallLookForTest(): void {
  stop?.();
  stop = null;
  beatAt = null;
  carried = [];
  place = null;
  since = 0;
}
