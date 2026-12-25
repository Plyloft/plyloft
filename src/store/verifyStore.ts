import { create } from "zustand";
import {
  verifyStart,
  verifyStatus,
  verifyListInflight,
  onVerifyDone,
  onVerifyProgress,
  type VerifyJobStatus,
  type VerifyRequestPayload,
} from "../ipc";
import { onCheckQueueChanged } from "../lib/checkQueueIpc";
import { liveChecksOf, type LiveChecks } from "../lib/liveChecks";
import { useKanban } from "./kanbanStore";
import { useShip } from "./shipStore";

/**
 * v1.10.x (Phase B): UI mirror of the global verify queue. The backend
 * runs as many verify pipelines at once as Card checks at once says, never
 * two in one checkout; this store caches the most recent status per (workspace, card) so the
 * Verifying column + VerifyPanel render without polling per-cell.
 *
 * The store subscribes once to `verify://progress`, `verify://done` and
 * the line's own changes, and re-pulls fresh status on every notification.
 */
interface VerifyStoreShape {
  /** Keyed by `${workspaceId}::${cardId}`. */
  byKey: Record<string, VerifyJobStatus>;
  /** All in-flight jobs (active + queued) for batch surfaces. */
  inflight: VerifyJobStatus[];

  start: (req: VerifyRequestPayload) => Promise<string>;
  refresh: (workspaceId: string, cardId: string) => Promise<void>;
  refreshInflight: () => Promise<void>;
  /** One-time bootstrap: subscribe to verify events. Idempotent. */
  bootstrapListeners: () => Promise<void>;
}

let listenersBootstrapped = false;
let asked = 0;
/** The request each card's status came from: a slower, older answer never
 *  takes the place of a newer one. */
const answered = new Map<string, number>();
let inflightAnswered = 0;

function key(workspaceId: string, cardId: string): string {
  return `${workspaceId}::${cardId}`;
}

function newer(k: string, request: number): boolean {
  if ((answered.get(k) ?? 0) > request) return false;
  answered.set(k, request);
  return true;
}

export const useVerify = create<VerifyStoreShape>((set, get) => ({
  byKey: {},
  inflight: [],

  start: async (req) => {
    const id = await verifyStart(req);
    // Re-fetch status so the row flips to Queued/Running immediately.
    await get().refresh(req.workspaceId, req.cardId);
    await get().refreshInflight();
    return id;
  },

  refresh: async (workspaceId, cardId) => {
    const request = ++asked;
    try {
      const status = await verifyStatus(workspaceId, cardId);
      const k = key(workspaceId, cardId);
      if (!status || !newer(k, request)) return;
      set((s) => ({ byKey: { ...s.byKey, [k]: status } }));
    } catch (e) {
      console.error("verify status fetch failed", e);
    }
  },

  refreshInflight: async () => {
    const request = ++asked;
    try {
      // Null with no backend (the headless smoke run).
      const list = (await verifyListInflight()) ?? [];
      if (inflightAnswered > request) return;
      inflightAnswered = request;
      // A finished one still listed is read once its card is (`verify://done`).
      const jobs = list
        .filter((job) => liveChecksOf(job) !== null)
        .map((job) => [key(job.workspaceId, job.cardId), job] as const)
        .filter(([k]) => newer(k, request));
      set((s) => ({ inflight: list, byKey: jobs.length ? { ...s.byKey, ...Object.fromEntries(jobs) } : s.byKey }));
    } catch (e) {
      console.error("verify inflight fetch failed", e);
    }
  },

  bootstrapListeners: async () => {
    if (listenersBootstrapped) return;
    listenersBootstrapped = true;
    const inflight = () => get().refreshInflight();
    await onVerifyProgress(inflight);
    // Someone got in line, got a place or left it.
    await onCheckQueueChanged(inflight);
    await onVerifyDone(async () => {
      await inflight();
      const cached = Object.values(get().byKey);
      // v1.9.1 (Bug B): force-reload the kanban for every workspace
      // touched by the verify queue so card.verifyStatus / .verifyHistory
      // reflect what the backend just persisted. Without this, the FE
      // cache stays at the pre-verify state and a subsequent
      // updateCard() (e.g., after Ship now) would clobber the verify
      // update on disk. Before the jobs: a finished job over a card still
      // saved as `queued` would read as checks that never ran.
      const wsIds = new Set(cached.map((j) => j.workspaceId));
      for (const wsId of wsIds) {
        await useKanban.getState().loadFromDisk(wsId, true);
      }
      // Re-pull every job we have cached so terminal states (passed /
      // failed / timedOut) land in `byKey`.
      for (const job of cached) {
        await get().refresh(job.workspaceId, job.cardId);
      }
      // A passing verify flips a card to `verifyStatus: passed`, which is
      // the gate for `Ship batch (N)` toolbar visibility. Refresh the
      // ship store's pending count so the button appears without
      // requiring a fresh AppToolbar mount.
      await useShip.getState().refreshPendingCount();
      await useShip.getState().refreshUnverifiedCount();
    });
    await inflight();
  },
}));

/** One card's checks as they are now. */
export function useLiveChecks(card: { workspaceId: string; id: string }): LiveChecks {
  return useVerify((s) => liveChecksOf(s.byKey[key(card.workspaceId, card.id)]));
}

export function resetVerifyForTests() {
  listenersBootstrapped = false;
  answered.clear();
  useVerify.setState({ byKey: {}, inflight: [] });
}
