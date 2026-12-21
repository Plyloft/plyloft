import { create } from "zustand";
import { connectControl } from "../lib/connectIpc";
import type { Tile } from "./tileStore";
import { useTiles } from "./tileStore";

// Only the specific new tile produced by a successful Continue on may present
// the server's offer. Closing/restarting that tile loses this association.
interface RestoreStore {
  byTile: Record<string, { workspaceId: string; offerId: string; account: string | null }>;
  associate: (tileId: string, workspaceId: string, offerId: string, account: string | null) => void;
  forget: (tileId: string) => void;
  abandon: (tileId: string) => void;
}

export const useConnectRestores = create<RestoreStore>((set, get) => ({
  byTile: {},
  associate: (tileId, workspaceId, offerId, account) =>
    set((s) => ({ byTile: { ...s.byTile, [tileId]: { workspaceId, offerId, account } } })),
  forget: (tileId) => set((s) => {
    if (!s.byTile[tileId]) return s;
    const byTile = { ...s.byTile };
    delete byTile[tileId];
    return { byTile };
  }),
  abandon: (tileId) => {
    const offer = get().byTile[tileId];
    if (!offer) return;
    get().forget(tileId);
    void discardPreviousLinks(offer.workspaceId, offer.offerId);
  },
}));

useTiles.subscribe((s) => {
  const { byTile, abandon } = useConnectRestores.getState();
  for (const [id, offer] of Object.entries(byTile)) {
    const tile = s.byWorkspace[offer.workspaceId]?.tiles.find((t) => t.id === id);
    if (!tile || tile.pendingClose || tile.status !== "running") abandon(id);
  }
});

/** Remove only the abandoned offer. Room activity may change the version
 *  between reading and dismissing it, so retry using a fresh read. Failure
 *  to dismiss cannot restore links: no tile keeps an association with it. */
export async function discardPreviousLinks(workspaceId: string, offerId: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const room = await connectControl(workspaceId, { op: "view" }, null);
      if (!room?.restores?.some((offer) => offer.id === offerId)) return;
      await connectControl(workspaceId, { op: "dismissRestore", id: offerId }, room.version);
      return;
    } catch { /* The offer may already have expired or the version changed. */ }
  }
}

interface PreviousConnection {
  offerId: string | null;
}

/** Read the latest room, remember the topology with its version, then let
 *  Continue on proceed normally. A failed capture simply offers no links. */
export async function rememberPreviousLinks(tile: Tile, account: string | null, signal?: AbortSignal): Promise<PreviousConnection | null> {
  if (!tile.ptyId) return null;
  let previous: PreviousConnection | null = null;
  try {
    const room = await connectControl(tile.workspaceId, { op: "view" }, null);
    if (!room?.enabled || signal?.aborted) return null;
    const source = room.nodes.find((p) => p.pty === tile.ptyId);
    if (!source) return null;
    previous = { offerId: null };
    if (room.paused || source.paused || !source.capable || source.pending_resume ||
        !room.edges.some((e) => !e.paused && (e.from === source.id || e.to === source.id))) return previous;
    const captured = await connectControl(tile.workspaceId, { op: "rememberLinks", pty: tile.ptyId, to: account }, room.version);
    const offerId = captured?.restores?.find((r) => r.source === source.id)?.id ?? null;
    if (signal?.aborted) {
      if (offerId) void discardPreviousLinks(tile.workspaceId, offerId);
      return null;
    }
    previous.offerId = offerId;
  } catch { /* Continue on remains available when Connect cannot offer links. */ }
  return previous;
}
