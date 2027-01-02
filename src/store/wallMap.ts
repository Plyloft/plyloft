import type { ProposedTeam } from "../lib/newTeam";
import { create } from "zustand";
import { wallOn } from "../lib/settingsShape";
import { useSettings } from "./settingsStore";
import { useTiles } from "./tileStore";
import { putWallChats, wallChatsOf, type WallChats } from "./wallOpen";

/** What opens in the place of the Map, and goes back to it. `n`: one more each
 *  time the messages are asked for. `from` the copies: back to them first. */
export type MapPage =
  | { at: "details" } | { at: "copies" }
  | { at: "messages"; request?: string; n: number }
  | { at: "changes"; copy: string; from: "copies" | null };
export const MAP_PAGE: Record<MapPage["at"], string> = {
  details: "Time, turns and copies", messages: "All links and messages", copies: "Copies", changes: "What changed",
};

/** The Map of each project's Wall, in memory: Connect's own state draws it
 *  (`connect/Workspace.tsx`), in the place the Wall's page gives it. */
export const useWallMap = create<{
  /** On its Map, not on its tiles. */
  on: Readonly<Record<string, boolean>>;
  /** Opened from its team's tile: on that team, also where another one waits. */
  fromTile: Readonly<Record<string, boolean>>;
  /** The chats that were open when its team's tile opened it, while it is on. */
  chats: Readonly<Record<string, WallChats | null>>;
  /** What its team is for, or null while it has none. Only Connect says it. */
  team: Readonly<Record<string, string | null>>;
  /** Where it is drawn, while it is shown. */
  place: Readonly<Record<string, HTMLElement | null>>;
  /** A new team is being made there, in the place of its Map. */
  making: Readonly<Record<string, boolean>>;
  /** The team the orchestrator proposed, if that is the one being made. What
   *  the person reads stays, whatever becomes of its chat. */
  proposed: Readonly<Record<string, ProposedTeam | null>>;
  /** How high the top of the page was as Start was pressed: the team's tiles
   *  stay where they were until the person leaves its Map. */
  held: Readonly<Record<string, number>>;
  /** Null: the Map itself. */
  page: Readonly<Record<string, MapPage | null>>;
  /** Its messages were opened since the Map is: what is half written there
   *  stays, whatever is in front. */
  wrote: Readonly<Record<string, boolean>>;
}>(() => ({ on: {}, fromTile: {}, chats: {}, team: {}, place: {}, making: {}, proposed: {}, held: {}, page: {}, wrote: {} }));

const put = <K extends "on" | "fromTile" | "chats" | "team" | "place" | "making" | "proposed" | "held" | "page" | "wrote">(key: K, ws: string, value: ReturnType<typeof useWallMap.getState>[K][string]) => {
  if (useWallMap.getState()[key][ws] !== value) useWallMap.setState((s) => ({ [key]: { ...s[key], [ws]: value } }) as never);
};
export const showMapPage = (ws: string, page: MapPage | null) => {
  if (page?.at === "messages") put("wrote", ws, true);
  put("page", ws, page);
};
let asked = 0;
/** Its links and messages, on one of them. */
export const showMapMessages = (ws: string, request?: string) => showMapPage(ws, { at: "messages", request, n: ++asked });
/** To the tiles, with nothing remembered of the Map. */
const showTiles = (ws: string) => {
  put("fromTile", ws, false);
  put("chats", ws, null);
  put("on", ws, false);
  put("held", ws, 0);
  put("page", ws, null);
  put("wrote", ws, false);
};
export const showWallMap = (ws: string, on: boolean, fromTile = false) => {
  if (on) {
    put("fromTile", ws, fromTile);
    put("chats", ws, fromTile ? wallChatsOf(ws) : null);
    put("on", ws, true);
    put("page", ws, null);
    put("wrote", ws, false);
  } else showTiles(ws);
  put("making", ws, false);
};
export const showNewTeam = (ws: string, on: boolean, proposed: ProposedTeam | null = null) => {
  if (on) put("proposed", ws, proposed);
  put("making", ws, on);
  if (on) put("page", ws, null);
  put("held", ws, 0);
};
export const holdWallTop = (ws: string, height: number) => put("held", ws, height);
/** Back to where the person came from: the chats that were open, those that are
 *  still there. False: to the tiles. */
export function leaveWallMap(ws: string): boolean {
  const was = useWallMap.getState().chats[ws];
  showWallMap(ws, false);
  const there = (id: string) => !!useTiles.getState().byWorkspace[ws]?.tiles.some((t) => t.id === id && !t.pendingClose);
  // One opened from the Map since stays in front; and with the Wall off
  // nothing of it stays.
  if (!wallOn(useSettings.getState().settings) || !was?.open.some(there) || wallChatsOf(ws)) return false;
  putWallChats(ws, { open: was.open.filter(there), used: was.used.filter(there) });
  return true;
}
/** A team that is over takes its Map with it: the next one starts on the tiles,
 *  and the person is back where they were, unless they write a new one. */
export const noteWallTeam = (ws: string, team: string | null) => {
  if (team === null && useWallMap.getState().team[ws]) {
    if (useWallMap.getState().making[ws]) showTiles(ws);
    else leaveWallMap(ws);
  }
  put("team", ws, team);
};
export const noteWallMapPlace = (ws: string, place: HTMLElement | null) => put("place", ws, place);
