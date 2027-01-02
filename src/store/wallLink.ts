import { create } from "zustand";
import { stopReplay } from "./wallReplay";

/** Linking two chats from the Wall (5.9), in memory: the Wall asks for it and
 *  Connect, which has the chats and their links, answers it. */
export const useWallLink = create<{
  /** The terminal it starts from; empty: the person chooses that one too. */
  from: Readonly<Record<string, string | null>>;
  /** The Map opens on the linked chats, where a team has it too. */
  pairs: Readonly<Record<string, boolean>>;
  /** One more each time the person turns Connect on from the Wall. */
  on: Readonly<Record<string, number>>;
}>(() => ({ from: {}, pairs: {}, on: {} }));

export const askWallLink = (ws: string, tile = ""): void => {
  stopReplay();
  useWallLink.setState((s) => ({ from: { ...s.from, [ws]: tile } }));
};
export const askConnectOn = (ws: string): void => useWallLink.setState((s) => ({ on: { ...s.on, [ws]: (s.on[ws] ?? 0) + 1 } }));
export const closeWallLink = (ws: string): void => useWallLink.setState((s) => ({ from: { ...s.from, [ws]: null } }));
export const showPairs = (ws: string, on: boolean): void => useWallLink.setState((s) => ({ pairs: { ...s.pairs, [ws]: on } }));
