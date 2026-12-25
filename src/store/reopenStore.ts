import { create } from "zustand";
import { terminalReopenDismiss, terminalReopenOffers, type TerminalSession } from "../ipc";
import { tilesInGridOrder, useTiles } from "./tileStore";

/**
 * QoL 1.168 (block 4, D5, owner D11): what each workspace's Terminals offers
 * to reopen after a relaunch — the Claude and Codex sessions open when
 * Plyloft last quit (`terminal_reopen_offers`), read once at launch. Put
 * away (taken, or "Not now") it is gone for good: the record is cleared too
 * (`terminal_reopen_dismiss`). In memory; the record is the backend's.
 *
 * F3 (1.172.1, owner 2026-10-28): offered only until you open or start a
 * session in that workspace (a new tile, Resume…, a Restart, a card's
 * session that shows as a tile there). Then it puts itself away the same
 * way, without a word; History › Sessions still has each, with Resume.
 */
interface ReopenState {
  byWorkspace: Record<string, TerminalSession[]>;
  /** When this launch began offering: a tile started at or after it is you
   *  working. Null until `startReopenOffers` (tests set it). */
  since: number | null;
  /** 1.186.0: a project whose offer stands after the Inbox reopened part of
   *  it: only a session opened after that puts the rest away. */
  sinceIn?: Record<string, number>;
  /** 1.186.0: where the reopened ones were, for the ones still to come:
   *  every row offered at first, and the tiles of those that are back. */
  layoutIn?: Record<string, { rows: TerminalSession[]; tileIds: [string, string][] }>;
}

export const useReopen = create<ReopenState>(() => ({ byWorkspace: {}, since: null }));

/** 1.186.0: projects whose sessions the Inbox is reopening: its own tiles
 *  don't put the rest away. */
const reopening = new Set<string>();
export function holdReopen(workspaceId: string): void {
  reopening.add(workspaceId);
}

/** 1.186.0: the Inbox is done with this project: `settled` are the sessions
 *  it tried, with their tile, or null for one that couldn't be opened. What
 *  is left stays offered; with nothing left the offer is put away. */
export function settleReopen(workspaceId: string, settled: ReadonlyMap<string, string | null>, now = Date.now()): void {
  reopening.delete(workspaceId);
  const s = useReopen.getState();
  const rows = s.byWorkspace[workspaceId] ?? [];
  const left = rows.filter((r) => !settled.has(r.id));
  if (left.length === 0) return dismissReopen(workspaceId);
  if (settled.size === 0) return;
  // One that can't come back isn't offered after the next quit either.
  const gone = [...settled].filter(([, tile]) => tile === null).map(([id]) => id);
  if (gone.length > 0) void terminalReopenDismiss(workspaceId, gone).catch(() => {});
  const before = s.layoutIn?.[workspaceId];
  const back = [...settled].filter((x): x is [string, string] => x[1] != null);
  useReopen.setState({
    byWorkspace: { ...s.byWorkspace, [workspaceId]: left },
    sinceIn: { ...s.sinceIn, [workspaceId]: now + 1 },
    layoutIn: { ...s.layoutIn, [workspaceId]: { rows: before?.rows ?? rows, tileIds: [...(before?.tileIds ?? []), ...back] } },
  });
}

let started = false;

/** App start: read the offers once. */
export function startReopenOffers(): void {
  if (started) return;
  started = true;
  useReopen.setState({ since: Date.now() });
  void terminalReopenOffers()
    .then((all) => {
      if (all && typeof all === "object") {
        useReopen.setState({ byWorkspace: all });
        // A session opened while the offers were being read counts too.
        putAwayOnceWorking();
      }
    })
    .catch(() => {});
}

/** The workspace's offer is put away, here and in the record. */
export function dismissReopen(workspaceId: string): void {
  const { byWorkspace } = useReopen.getState();
  if (byWorkspace[workspaceId]) {
    const next = { ...byWorkspace };
    delete next[workspaceId];
    useReopen.setState({ byWorkspace: next });
  }
  void terminalReopenDismiss(workspaceId).catch(() => {});
}

/** Insert an explicitly recovered tile at its former position relative to
 *  the nearest surviving restored tile. Only this new tile moves, leaving
 *  any other tiles (and their current order) alone. The ids come from
 *  successful resume actions, never titles or guessed conversation ids. */
export function restoreReopenPosition(workspaceId: string, slots: (string | undefined)[], tileId: string): void {
  const slot = slots.indexOf(tileId);
  if (slot < 0) return;
  useTiles.setState((s) => {
    const ws = s.byWorkspace[workspaceId];
    if (!ws) return s;
    const ordered = tilesInGridOrder(ws.tiles, ws.gridOrder);
    const oldIndex = ordered.findIndex(t => t.id === tileId);
    if (oldIndex < 0) return s;
    const available = new Set(ordered.filter(t => !t.pendingClose).map(t => t.id));
    const present = (id: string | undefined) => id !== undefined && available.has(id);
    const next = slots.slice(slot + 1).find(present);
    const previous = slots.slice(0, slot).reverse().find(present);
    const gridOrder = ordered.map(t => t.id);
    gridOrder.splice(oldIndex, 1);
    const index = next ? gridOrder.indexOf(next) : previous ? gridOrder.indexOf(previous) + 1 : gridOrder.length;
    if (oldIndex === index) return s;
    gridOrder.splice(index, 0, tileId);
    return { byWorkspace: { ...s.byWorkspace, [workspaceId]: { ...ws, gridOrder } } };
  });
}

type TilesState = ReturnType<typeof useTiles.getState>;

/** F3: a workspace with an offer where a session was opened or started since
 *  the offer began puts it away — that workspace's only. */
export function putAwayOnceWorking(tiles: Pick<TilesState, "byWorkspace"> = useTiles.getState()): void {
  const { byWorkspace, since, sinceIn } = useReopen.getState();
  // The hot path: every tile change lands here, and usually nothing is offered.
  if (since == null || Object.keys(byWorkspace).length === 0) return;
  for (const workspaceId of Object.keys(byWorkspace)) {
    if (reopening.has(workspaceId)) continue;
    const from = sinceIn?.[workspaceId] ?? since;
    if (tiles.byWorkspace[workspaceId]?.tiles.some((t) => t.startedAt >= from)) dismissReopen(workspaceId);
  }
}

useTiles.subscribe((s, prev) => {
  if (s.byWorkspace !== prev.byWorkspace) putAwayOnceWorking(s);
});

/** Tests: start again. */
export function resetReopenForTests(): void {
  started = false;
  reopening.clear();
  useReopen.setState({ byWorkspace: {}, since: null, sinceIn: undefined, layoutIn: undefined });
}
