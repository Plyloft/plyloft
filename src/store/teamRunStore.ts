import { connectControl, type ConnectState, type RunAction } from "../lib/connectIpc";
import type { Tile } from "./tileStore";

export interface TeamRunHandle {
  /** The state after it, or the backend's words as the rejection. */
  act: (action: RunAction) => Promise<ConnectState>;
}

/** Does the steps the backend lists for a run, one at a time. */
export function useTeamRun(ws: string, _state: ConnectState, _tiles: readonly Tile[]): TeamRunHandle {
  return { act: (action) => connectControl(ws, action, null) };
}
