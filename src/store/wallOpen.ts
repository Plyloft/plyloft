import { create } from "zustand";
import { chatsThatFit, inFront, least, nextChat, sideThatFits, sideWithPanel, type WallSideFit } from "../lib/wallPlace";
import { wallOn } from "../lib/settingsShape";
import { useSettings } from "./settingsStore";

/** The chats open large on each project's Wall (cards 2.2 and 2.3), by
 *  `tileId`, in memory only. Not Terminals' `expandedTileId`: that page keeps
 *  its own. */
interface WallOpen {
  /** Those in front, in their places. */
  byWorkspace: Readonly<Record<string, readonly string[]>>;
  /** All of them: in a small window only one or two are in front. */
  open: Readonly<Record<string, readonly string[]>>;
  /** The same, the current one at the end. */
  used: Readonly<Record<string, readonly string[]>>;
  /** How many have room now. */
  fit: number;
  /** How much of the list beside one chat has. */
  side: WallSideFit;
  /** The same with a file or what changed beside the chat; null: over it. */
  panelSide: WallSideFit | null;
  /** The width a chat needs, in px. */
  least: number;
}
export const useWallOpen = create<WallOpen>(() => ({ byWorkspace: {}, open: {}, used: {}, fit: 1, side: "whole", panelSide: "whole", least: least(7.5) }));

const NONE: readonly string[] = [];
const last = (ids: readonly string[] | undefined) => ids?.[ids.length - 1] ?? null;
export const wallOpenOf = (workspaceId: string): readonly string[] => useWallOpen.getState().byWorkspace[workspaceId] ?? NONE;
/** The current one: the keyboard is in it, or was; or it was pressed. */
export const wallChatIn = (s: WallOpen, workspaceId: string): string | null => last(s.used[workspaceId]);
export const wallChatOf = (workspaceId: string): string | null => wallChatIn(useWallOpen.getState(), workspaceId);

const same = (a: readonly string[], b: readonly string[] | undefined) => a.length === b?.length && a.every((x, i) => x === b[i]);
const without = <T,>(all: Readonly<Record<string, T>>, key: string) => {
  const { [key]: _, ...rest } = all;
  return rest;
};
/** `now`: the one the keyboard goes to; null: where it was. */
function put(workspaceId: string, open: readonly string[], now: string | null): void {
  useWallOpen.setState((s) => {
    if (open.length === 0) {
      return s.open[workspaceId] ? { byWorkspace: without(s.byWorkspace, workspaceId), open: without(s.open, workspaceId), used: without(s.used, workspaceId) } : {};
    }
    const before = (s.used[workspaceId] ?? NONE).filter((id) => open.includes(id) && id !== now);
    const used = now ? [...before, now] : before;
    const front = inFront(open, used, s.fit);
    const was = s.byWorkspace[workspaceId];
    return {
      ...(same(front, was) ? {} : { byWorkspace: { ...s.byWorkspace, [workspaceId]: front } }),
      ...(same(open, s.open[workspaceId]) ? {} : { open: { ...s.open, [workspaceId]: open } }),
      ...(same(used, s.used[workspaceId]) ? {} : { used: { ...s.used, [workspaceId]: used } }),
    };
  });
}
const allOf = (workspaceId: string) => useWallOpen.getState().open[workspaceId] ?? NONE;

/** Told of each chat somebody goes to, whatever the way there. */
let going: (workspaceId: string, tileId: string) => void = () => {};
export function onWallGoing(told: typeof going): void {
  going = told;
}

/** Shows one, in the place of the one the keyboard is in; null: the Wall
 *  alone. */
export function setWallOpen(workspaceId: string, tileId: string | null): void {
  if (tileId === null) return put(workspaceId, NONE, null);
  going(workspaceId, tileId);
  const open = allOf(workspaceId);
  const place = wallChatOf(workspaceId);
  put(workspaceId, open.includes(tileId) ? open : place ? open.map((id) => (id === place ? tileId : id)) : [tileId], tileId);
}
export function addWallOpen(workspaceId: string, tileId: string): void {
  going(workspaceId, tileId);
  const open = allOf(workspaceId);
  put(workspaceId, open.includes(tileId) ? open : [...open, tileId], tileId);
}
/** The chats open on a Wall, to find them again as they were. */
export interface WallChats { open: readonly string[]; used: readonly string[] }
export const wallChatsOf = (workspaceId: string): WallChats | null => {
  const { open, used } = useWallOpen.getState();
  return open[workspaceId] ? { open: open[workspaceId], used: used[workspaceId] ?? NONE } : null;
};
/** Back as they were. Nobody goes to one of them: a file left open beside them
 *  stays too. */
export function putWallChats(workspaceId: string, { open, used }: WallChats): void {
  useWallOpen.setState((s) => ({ used: { ...s.used, [workspaceId]: used } }));
  put(workspaceId, open, last(used));
}
/** One goes back to the Wall; the others stay. */
export function takeWallBack(workspaceId: string, tileId: string): void {
  put(workspaceId, allOf(workspaceId).filter((id) => id !== tileId), null);
}
/** The keyboard went into one, or it was pressed. */
export function noteWallChat(workspaceId: string, tileId: string): void {
  if (wallOpenOf(workspaceId).includes(tileId)) put(workspaceId, allOf(workspaceId), tileId);
}

/** The Wall's size, and a character's: how many have room follows. */
const measured = { page: { width: 0, height: 0 }, cell: { width: 7.5, height: 16 } };
export function noteWallRoom(now: Partial<typeof measured>): void {
  Object.assign(measured, now);
  const fit = chatsThatFit(measured.page, measured.cell);
  const side = sideThatFits(measured.page.width, measured.cell.width);
  const was = useWallOpen.getState();
  const panelSide = sideWithPanel(measured.page.width, measured.cell.width);
  const needs = least(measured.cell.width);
  if (side !== was.side || panelSide !== was.panelSide || needs !== was.least) useWallOpen.setState({ side, panelSide, least: needs });
  if (fit === was.fit) return;
  useWallOpen.setState({ fit });
  for (const ws of Object.keys(useWallOpen.getState().open)) put(ws, allOf(ws), null);
}

/** The chats of each project's Wall as it shows them, told by its page. */
const inOrder = new Map<string, readonly (readonly string[])[]>();
export function noteWallOrder(workspaceId: string, items: readonly (readonly string[])[]): void {
  inOrder.set(workspaceId, items);
}
/** The next chat: with several in front, of those, and nobody's place changes. */
export function besideWallChat(workspaceId: string, by: 1 | -1): string | null {
  const open = wallChatOf(workspaceId);
  const front = wallOpenOf(workspaceId);
  if (open && front.length > 1) return front[(front.indexOf(open) + by + front.length) % front.length];
  return open ? nextChat(inOrder.get(workspaceId) ?? [], open, by) : null;
}

/** With the Wall off nothing of it stays. */
useSettings.subscribe(({ settings }) => {
  if (!wallOn(settings) && Object.keys(useWallOpen.getState().open).length) useWallOpen.setState({ byWorkspace: {}, open: {}, used: {} });
});
