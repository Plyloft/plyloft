import { useEffect } from "react";
import { create } from "zustand";
import { wallSentence, wallStateLine, type WallStateInput } from "../components/wall/wallState";

/** Its words: a second that changes none draws nothing. */
const words = (s: WallStateInput | undefined) => s && JSON.stringify([s.state, wallStateLine(s), wallSentence(s)]);

/** What each chat open on the Wall says, by tile: told by the Wall, which
 *  draws the same in its rows. In memory, and gone with the page. */
export const useWallSaid = create<{ byTile: Record<string, WallStateInput> }>(() => ({ byTile: {} }));

/** For the team's Map: the question of a chat in a terminal here, once the Wall
 *  could read it. */
export function useAskedOnMap(on: boolean): (tileId: string | undefined) => string | null {
  const byTile = useWallSaid((s) => (on ? s.byTile : null));
  return (tileId) => {
    const said = tileId ? byTile?.[tileId] : undefined;
    return said?.state === "needs-you" ? said.say?.trim() || null : null;
  };
}

/** `rows`: the Wall's, with what each of their chats says. */
export function useTellSaid(front: readonly string[] | undefined, rows: readonly { chats: ReadonlyMap<string, WallStateInput> }[]): void {
  useEffect(() => {
    const was = useWallSaid.getState().byTile;
    const next = { ...was };
    let changed = false;
    for (const { chats } of rows) for (const [id, said] of chats) {
      if (!front?.includes(id) || words(was[id]) === words(said)) continue;
      next[id] = said;
      changed = true;
    }
    if (changed) useWallSaid.setState({ byTile: next });
  }, [front, rows]);
  useEffect(() => () => {
    useWallSaid.setState((s) => ({ byTile: Object.fromEntries(Object.entries(s.byTile).filter(([id]) => !front?.includes(id))) }));
  }, [front]);
}
