import { useEffect, useSyncExternalStore } from "react";
import { questionTextOf } from "../store/questionReaders";
import { tileScreenNow } from "../lib/tileScreen";
import { useInboxQuestions } from "../store/askedInInbox";
import { useBuilder } from "../store/builderStore";
import { sessionStatesNow, useHiddenBuilders } from "../store/sessionStates";
import { useTileSeen } from "../store/tileSeenStore";
import { useTiles } from "../store/tileStore";
import { builderPtys } from "./builderPtys";

/**
 * When the Wall is worked out again: as soon as a chat is somewhere else than
 * it was, and every half minute for the minutes its tiles say. A chat at work
 * prints all the time, and that alone changes no tile: it only has its state
 * looked at, once a second. Whatever else a tile says (a card, a copy, a
 * team) comes from stores that are told. One clock, whoever asks.
 */
export const WALL_MINUTES_MS = 30_000;
const LOOK_MS = 1_000;
const LOOK_HIDDEN_MS = 5_000;
/** A turn is over after ten quiet seconds, which no store is told of. */
const SETTLED_MS = 15_000;

let now = Date.now();
let said = "";
/** The tiles themselves: one that opens, goes or asks is there at once. */
let shape = "";
let changedAt = 0;
let users = 0;
let beat: number | undefined;
let stop: (() => void) | null = null;
const listeners = new Set<() => void>();

function move(): void {
  // More changes in one millisecond are more moves. A clock set back is believed.
  const at = Date.now();
  now = at > now || now - at > LOOK_MS ? at : now + 1;
  shape = tilesNow();
  said = chatsNow(now);
  listeners.forEach((l) => l());
}

const tilesNow = () => JSON.stringify(Object.entries(useTiles.getState().byWorkspace).map(([ws, b]) => [ws, b?.tiles.map((t) => [
  t.id, t.pendingClose, t.startedAt, t.kind, t.ptyId, t.wantedPty, t.cliSessionId, t.account, t.label, t.teamName, t.cwd, t.tryOf, t.runId, t.status, t.submittedAt, t.question, t.questionResetsAt,
  // Claude writes on by itself: when its answer ended is the time it says.
  t.turnOver?.at, t.beganAt,
])]));

/** All that the tiles of chats are made of, but for when each last printed. */
function chatsNow(at: number): string {
  const states = sessionStatesNow(at);
  const { submittedAt, sentAt } = useBuilder.getState();
  return JSON.stringify([
    Object.entries(states).map(([key, s]) => [key, s.kind, s.question, s.opening, s.kind === "asks" ? questionTextOf(key) : null]),
    shape,
    Object.values(useTiles.getState().byWorkspace).flatMap((b) => b?.tiles ?? []).flatMap((t) => (states[`tile:${t.id}`]?.kind === "asks" ? [[t.id, tileScreenNow(t.id)?.blockTail]] : [])),
    builderPtys(), submittedAt, sentAt,
  ]);
}

function look(): void {
  beat = undefined;
  if (chatsNow(Date.now()) !== said) move();
  if (Date.now() - changedAt < SETTLED_MS) arm();
}
function arm(): void {
  beat ??= window.setTimeout(look, document.hidden ? LOOK_HIDDEN_MS : LOOK_MS);
}

function start(): () => void {
  move();
  const told = () => {
    changedAt = Date.now();
    arm();
  };
  told();
  const offs = [
    useTiles.subscribe(() => {
      if (tilesNow() !== shape) move();
      told();
    }),
    useBuilder.subscribe(told),
    useHiddenBuilders.subscribe(told),
    // A turn looked at is over, and a question that waits in the Inbox is one.
    useTileSeen.subscribe(told),
    useInboxQuestions.subscribe(told),
  ];
  const minutes = window.setInterval(move, WALL_MINUTES_MS);
  // Back in front, it is as it is now.
  const seen = () => { if (!document.hidden) move(); };
  document.addEventListener("visibilitychange", seen);
  return () => {
    offs.forEach((off) => off());
    window.clearInterval(minutes);
    window.clearTimeout(beat);
    beat = undefined;
    document.removeEventListener("visibilitychange", seen);
  };
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useWallClock(): number {
  useEffect(() => {
    users += 1;
    stop ??= start();
    return () => {
      users -= 1;
      if (users > 0) return;
      stop?.();
      stop = null;
    };
  }, []);
  return useSyncExternalStore(subscribe, () => now);
}
