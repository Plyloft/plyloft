import { create } from "zustand";
import type { BoxFile } from "../lib/wallBoxWords";
import { tellNotSent } from "./notSent";

export type ChatView = "chat" | "terminal";
interface OfTile {
  /** What the person chose. */
  wanted: ChatView;
  /** The chat can stand over the terminal: read, and nothing asked. */
  can: boolean;
  /** The terminal shows itself because Claude asks something. */
  asks: boolean;
  /** Codex: it can't be told which conversation it is in. */
  unclear: boolean;
  /** The conversation it is in, as last read. */
  talk: string | null;
  /** That is the chat's it came from: this one's own isn't read yet. */
  carried: boolean;
  /** Written and not sent: it stays whatever is shown, and after Plyloft was
   *  closed (`wallDrafts.ts`). */
  draft: string;
  /** What goes with it, and how many drops are still being read. */
  files: readonly BoxFile[];
  reading: number;
  /** Where the message pressed last is (`wallChatSend.ts`). */
  going: Going;
  /** What is said of it. */
  says: string | null;
  /** The chat didn't get it, or that can't be told: its tile and the Inbox say
   *  so wherever the person is. It goes with `says`. `seen`: the person is on
   *  it, or came back to it, so nothing calls them until they leave it. */
  missed: { since: number; unsure: boolean; seen: boolean } | null;
}
/** `left`: in Claude's own box, not sent. `unsure`: written, and the
 *  conversation doesn't have it. */
export type Going = "no" | "sending" | "waiting" | "written" | "left" | "unsure";
const FIRST: OfTile = { wanted: "chat", can: false, asks: false, unclear: false, talk: null, carried: false, draft: "", files: [], reading: 0, going: "no", says: null, missed: null };

/** Of each Claude chat of the Wall, by tile. In memory, but for the text. */
export const useWallChatView = create<{ byTile: Record<string, OfTile> }>(() => ({ byTile: {} }));
export const chatViewOf = (s: { byTile: Record<string, OfTile> }, tileId: string): OfTile => s.byTile[tileId] ?? FIRST;
export const chatShows = (v: OfTile): boolean => v.can && v.wanted === "chat";

useWallChatView.subscribe(({ byTile }) =>
  tellNotSent("chat", Object.fromEntries(Object.entries(byTile).flatMap(([id, { missed }]) => (missed && !missed.seen ? [[id, { since: missed.since, unsure: missed.unsure, inBox: false }]] : [])))));

export function setChatView(tileId: string, change: Partial<OfTile>): void {
  const over = change.says === null ? { missed: null, ...change } : change;
  useWallChatView.setState((s) => ({ byTile: { ...s.byTile, [tileId]: { ...chatViewOf(s, tileId), ...over } } }));
}

const fronts = new Set<string>();
export const chatInFront = (tileId: string): boolean => fronts.has(tileId);
/** The person came to this chat, or left it. */
export function putChatInFront(tileId: string, front: boolean): void {
  if (front) fronts.add(tileId);
  else fronts.delete(tileId);
  const { missed } = chatViewOf(useWallChatView.getState(), tileId);
  if (missed && missed.seen !== front) setChatView(tileId, { missed: { ...missed, seen: front, since: front ? missed.since : Date.now() } });
}

export function forgetChatView(tileId: string): void {
  useWallChatView.setState((s) => ({ byTile: Object.fromEntries(Object.entries(s.byTile).filter(([id]) => id !== tileId)) }));
}

// That the chat comes back by itself is said once, until it first does.
const BACK_KEY = "plyloft.wall.chat-comes-back";
let known: boolean | undefined;
export function knowsItComesBack(): boolean {
  if (known !== undefined) return known;
  try {
    known = globalThis.localStorage?.getItem(BACK_KEY) === "1";
  } catch {
    known = false;
  }
  return known;
}
export function itCameBack(): void {
  if (knowsItComesBack()) return;
  known = true;
  try {
    globalThis.localStorage?.setItem(BACK_KEY, "1");
  } catch {
    // Known for this session only.
  }
}
export const resetBackForTests = () => (known = undefined);
