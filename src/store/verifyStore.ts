import { create } from "zustand";
import {
  verifyStart,
  verifyStatus,
  verifyListInflight,
  onVerifyDone,
  onVerifyProgress,
  type VerifyJobStatus,
  type KanbanCard,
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
  /** The jobs were read at least once. Until then a card with none here may
   *  still have one. */
  known: boolean;
  /** Cards saved as asked for since the jobs were last read (the request
   *  count then): having no job here says nothing about them yet. */
  unsure: Record<string, number>;
  /** By run id. */
  checksSince: ChecksSince;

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
let stopWatching: () => void = () => {};
const timers = new Set<ReturnType<typeof setTimeout>>();
let readAgain = false;
let retries = 0;

type Boards = ReturnType<typeof useKanban.getState>["byWorkspace"];

function key(workspaceId: string, cardId: string): string {
  return `${workspaceId}::${cardId}`;
}

function newer(k: string, request: number): boolean {
  if ((answered.get(k) ?? 0) > request) return false;
  answered.set(k, request);
  return true;
}

/** 1.186.0: since when each run has been in line, or running: what the last
 *  read said, kept while it says the same. */
export type ChecksSince = Record<string, { phase: "queued" | "running"; at: number }>;

export function checksSinceNext(was: ChecksSince, jobs: readonly VerifyJobStatus[], now: number): ChecksSince {
  const next: ChecksSince = {};
  for (const job of jobs) {
    const phase = liveChecksOf(job);
    if (!phase) continue;
    const before = was[job.verifyRunId];
    // `startedAt` is the current step's: right the first time only.
    next[job.verifyRunId] =
      before?.phase === phase ? before : { phase, at: job.state.kind === "running" ? job.state.startedAt : now };
  }
  return next;
}

export const useVerify = create<VerifyStoreShape>((set, get) => ({
  byKey: {},
  inflight: [],
  known: false,
  unsure: {},
  checksSince: {},

  start: async (req) => {
    try {
      const id = await verifyStart(req);
      // Re-fetch status so the row flips to Queued/Running immediately.
      await get().refresh(req.workspaceId, req.cardId);
      return id;
    } finally {
      // Refused too: the checks it found already there are what to show.
      await get().refreshInflight();
    }
  },

  refresh: (workspaceId, cardId) => readCards(workspaceId, [cardId]),

  refreshInflight: async () => {
    const request = ++asked;
    let list: VerifyJobStatus[];
    try {
      // Null with no backend (the headless smoke run).
      list = (await verifyListInflight()) ?? [];
    } catch (e) {
      console.error("verify inflight fetch failed", e);
      readAgainLater();
      return;
    }
    if (inflightAnswered > request) return;
    inflightAnswered = request;
    // One that ended and is still listed is read with its card, below. A
    // card can have one running and one in line: it says it runs.
    const live = new Map<string, VerifyJobStatus>();
    for (const job of list) {
      const k = key(job.workspaceId, job.cardId);
      if (liveChecksOf(job) !== null && liveChecksOf(live.get(k)) !== "running") live.set(k, job);
    }
    const jobs = [...live].filter(([k]) => newer(k, request));
    set((s) => ({
      inflight: list,
      checksSince: checksSinceNext(s.checksSince, list, Date.now()),
      known: true,
      byKey: jobs.length ? { ...s.byKey, ...Object.fromEntries(jobs) } : s.byKey,
      unsure: jobs.reduce((unsure, [k]) => sureOf(unsure, k, request), s.unsure),
    }));
    // Live a moment ago, or just asked for, and not on the list.
    const { byKey, unsure } = get();
    const gone = new Set([
      ...Object.keys(byKey).filter((k) => liveChecksOf(byKey[k]) !== null),
      ...Object.keys(unsure).filter((k) => unsure[k] < request),
    ]);
    const byWs = new Map<string, string[]>();
    for (const k of gone) {
      if (live.has(k) || (answered.get(k) ?? 0) > request) continue;
      const at = k.indexOf("::");
      const ws = k.slice(0, at);
      byWs.set(ws, [...(byWs.get(ws) ?? []), k.slice(at + 2)]);
    }
    for (const [ws, cards] of byWs) await readCards(ws, cards);
    if (!readAgain) retries = 0;
  },

  bootstrapListeners: async () => {
    if (listenersBootstrapped) return;
    listenersBootstrapped = true;
    const inflight = () => get().refreshInflight();
    // Before anything draws a card newly saved as asked for.
    stopWatching = useKanban.subscribe((s, before) => {
      if (markAsked(s.byWorkspace, before.byWorkspace)) void inflight();
    });
    markAsked(useKanban.getState().byWorkspace, {});
    // Someone got in line, got a place or left it.
    await Promise.all([
      keepListening(() => onVerifyProgress(inflight)),
      keepListening(() => onCheckQueueChanged(inflight)),
      keepListening(() => onVerifyDone(onDone)),
    ]);
    // Read even when a listener could not be put on.
    await inflight();
  },
}));

/** The checks of some of a workspace's cards, its board read at most once. */
async function readCards(workspaceId: string, cardIds: string[]): Promise<void> {
  const request = ++asked;
  const get = useVerify.getState;
  const read = await Promise.all(
    cardIds.map(async (cardId) => {
      const k = key(workspaceId, cardId);
      try {
        return [{ k, status: (await verifyStatus(workspaceId, cardId)) ?? null }];
      } catch (e) {
        console.error("verify status fetch failed", e);
        readAgainLater();
        return [];
      }
    }),
  );
  const answers = read.flat();
  const ended = ({ k, status }: (typeof answers)[number]) =>
    liveChecksOf(status) === null && (liveChecksOf(get().byKey[k]) !== null || k in get().unsure);
  if (answers.some(ended)) {
    // They ended (or are gone): the card's own result first. Without it a
    // card still read as `queued` would say they never finished.
    await useKanban.getState().loadFromDisk(workspaceId, true);
  }
  const fresh = answers.filter(({ k }) => newer(k, request));
  if (fresh.length === 0) return;
  useVerify.setState((s) => {
    const byKey = { ...s.byKey };
    let unsure = s.unsure;
    for (const { k, status } of fresh) {
      // Nothing known of it: checks that were live died without a result.
      if (status) byKey[k] = status;
      else if (liveChecksOf(byKey[k]) !== null) delete byKey[k];
      unsure = sureOf(unsure, k, request);
    }
    return { byKey, unsure };
  });
}

async function onDone() {
  const get = useVerify.getState;
  await get().refreshInflight();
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
}

/** Marks the cards newly saved as asked for: what they say waits for the
 *  next read of the jobs. */
function markAsked(boards: Boards, before: Boards): boolean {
  const marks: Record<string, number> = {};
  for (const [ws, board] of Object.entries(boards)) {
    if (!board || board === before[ws]) continue;
    const was = new Map(before[ws]?.cards.map((c) => [c.id, c]));
    for (const card of board.cards) {
      const old = was.get(card.id);
      if (card !== old && savedAsAsked(card) && !(old && savedAsAsked(old))) marks[key(ws, card.id)] = asked;
    }
  }
  if (Object.keys(marks).length === 0) return false;
  useVerify.setState((s) => ({ unsure: { ...s.unsure, ...marks } }));
  return true;
}

function savedAsAsked(card: KanbanCard): boolean {
  return card.verifyStatus === "queued" || card.verifyStatus === "running";
}

/** `unsure` without the card, when the answer was asked for after its mark. */
function sureOf(unsure: Record<string, number>, k: string, request: number): Record<string, number> {
  if (!(k in unsure) || unsure[k] >= request) return unsure;
  const { [k]: _, ...rest } = unsure;
  return rest;
}

function later(attempt: number, run: () => void) {
  const timer = setTimeout(() => {
    timers.delete(timer);
    run();
  }, Math.min(30_000, 1_000 * 2 ** attempt));
  timers.add(timer);
}

function readAgainLater() {
  if (readAgain) return;
  readAgain = true;
  later(retries++, () => {
    readAgain = false;
    void useVerify.getState().refreshInflight();
  });
}

async function keepListening(listen: () => Promise<unknown>, attempt = 0): Promise<void> {
  try {
    await listen();
    // What it would have said meanwhile.
    if (attempt > 0) await useVerify.getState().refreshInflight();
  } catch (e) {
    console.error("verify listener failed", e);
    later(attempt, () => void keepListening(listen, attempt + 1));
  }
}

/** One card's checks as they are now; `undefined` until that is known. */
export function checksNow(
  s: Pick<VerifyStoreShape, "byKey" | "known" | "unsure">,
  k: string,
): LiveChecks | undefined {
  return liveChecksOf(s.byKey[k]) ?? (s.known && !(k in s.unsure) ? null : undefined);
}

export function useLiveChecks(card: { workspaceId: string; id: string }): LiveChecks | undefined {
  return useVerify((s) => checksNow(s, key(card.workspaceId, card.id)));
}

export function resetVerifyForTests() {
  listenersBootstrapped = false;
  stopWatching();
  timers.forEach(clearTimeout);
  timers.clear();
  readAgain = false;
  retries = 0;
  answered.clear();
  useVerify.setState({ byKey: {}, inflight: [], known: false, unsure: {}, checksSince: {} });
}

type CardRef = { workspaceId: string; id: string };

function memoryHolds(s: VerifyStoreShape, card: CardRef): boolean {
  const state = s.byKey[key(card.workspaceId, card.id)]?.state;
  return state?.kind === "queued" && state.memory === true;
}

/** The card's checks: it is their turn, and they wait for memory. */
export const waitsForMemory = (card: CardRef): boolean => memoryHolds(useVerify.getState(), card);
export const useWaitsForMemory = (card: CardRef): boolean => useVerify((s) => memoryHolds(s, card));
