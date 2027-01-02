import { useCallback } from "react";
import { mapName } from "../lib/connectRunView";
import { wallOn } from "../lib/settingsShape";
import type { WallTeam } from "../lib/wallItems";
import { useConnectView } from "./connectView";
import { useSettings } from "./settingsStore";
import type { Tile } from "./tileStore";

type Named = Pick<Tile, "workspaceId" | "ptyId" | "wantedPty"> & Partial<Pick<Tile, "teamName" | "labelSource">>;

/** With the Wall on, a chat of a team is called everywhere what its Map calls
 *  it ("Worker 1", or the person's own name for it), not what its terminal is. Null: it is in no team
 *  and a team that ended left it no name (`Tile.teamName`). */
export function teamNameIn(team: Pick<WallTeam, "run" | "nodes"> | null | undefined, pty: string | null | undefined): string | null {
  const run = team?.run;
  if (!run || !pty) return null;
  const chat = team.nodes?.find((p) => p.pty === pty)?.id;
  const slot = run.slots.find((s) => s.pty === pty || (chat && s.chat === chat));
  return slot ? mapName(run, slot) : null;
}
/** What a team that ended called it, where the person gave no name. */
export const leftName = (tile: Partial<Pick<Tile, "teamName" | "labelSource">>): string | null => (tile.labelSource !== "user" && tile.teamName) || null;
const nameOf = (team: WallTeam | null | undefined, tile: Named) => teamNameIn(team, tile.ptyId ?? tile.wantedPty) ?? leftName(tile);
export const teamNameNow = (tile: Named): string | null =>
  wallOn(useSettings.getState().settings) ? nameOf(useConnectView.getState().byWorkspace[tile.workspaceId], tile) : null;

export function useTeamName(tile: Named): string | null {
  const on = useSettings((s) => wallOn(s.settings));
  return useConnectView((s) => (on ? nameOf(s.byWorkspace[tile.workspaceId], tile) : null));
}

/** For a list of chats: what each is called, asked again when a team changes. */
export function useTeamNames(): (tile: Named) => string | null {
  const on = useSettings((s) => wallOn(s.settings));
  const teams = useConnectView((s) => (on ? s.byWorkspace : null));
  return useCallback((tile) => (teams ? nameOf(teams[tile.workspaceId], tile) : null), [teams]);
}
