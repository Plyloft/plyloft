// The load probe's page side (`app.perf`, `src-tauri/src/test_bridge_perf.rs`):
// how late the page's own timers run while terminals print, and whether the
// numbered lines of `scripts/perf/lines.mjs` all reached their terminals in
// order. Test-bridge builds only, like the rest of this folder.
import { linesOf, registry, type RegisteredTerm } from "./terminals";

const TICK_MS = 20;
/** Two hours of ticks: a probe left running stops growing there. */
const MAX_SAMPLES = 360_000;

export interface DelayStats {
  samples: number;
  p50: number | null;
  p95: number | null;
  max: number | null;
}

/** Nearest-rank percentiles, in ms with two decimals. */
export function delayStats(delays: readonly number[]): DelayStats {
  if (delays.length === 0) return { samples: 0, p50: null, p95: null, max: null };
  const sorted = [...delays].sort((a, b) => a - b);
  const at = (q: number) => Math.round(sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)] * 100) / 100;
  return { samples: sorted.length, p50: at(0.5), p95: at(0.95), max: at(1) };
}

export interface NumberedLines {
  run: string;
  first: number;
  last: number;
  count: number;
  /** Numbers skipped between `first` and `last` (older ones may have left
   *  the scrollback: `first` says from where it was checked). */
  missing: number;
  /** Lines whose number is not above the one before. */
  outOfOrder: number;
  /** The generator's last line arrived, with the total it printed. */
  ended: number | null;
}

/** What a terminal's lines say of each generator run in it. */
export function numberedLines(lines: readonly string[]): NumberedLines[] {
  const runs = new Map<string, NumberedLines>();
  for (const line of lines) {
    const end = /^PLYPERF (\S+) end (\d+)\s*$/.exec(line);
    if (end) {
      const run = runs.get(end[1]);
      if (run) run.ended = Number(end[2]);
      continue;
    }
    const match = /^PLYPERF (\S+) (\d+)(?:\s|$)/.exec(line);
    if (!match) continue;
    const n = Number(match[2]);
    const run = runs.get(match[1]);
    if (!run) {
      runs.set(match[1], { run: match[1], first: n, last: n, count: 1, missing: 0, outOfOrder: 0, ended: null });
      continue;
    }
    run.count += 1;
    if (n <= run.last) run.outOfOrder += 1;
    else {
      run.missing += n - run.last - 1;
      run.last = n;
    }
  }
  return [...runs.values()];
}

let stopRunning: (() => { js: DelayStats; frames: DelayStats }) | null = null;

function start() {
  stopRunning?.();
  const late: number[] = [];
  const gaps: number[] = [];
  let live = true;
  let due = performance.now() + TICK_MS;
  const tick = () => {
    if (!live) return;
    const now = performance.now();
    if (late.length < MAX_SAMPLES) late.push(Math.max(0, now - due));
    due = now + TICK_MS;
    setTimeout(tick, TICK_MS);
  };
  setTimeout(tick, TICK_MS);
  let shown = performance.now();
  const frame = () => {
    if (!live) return;
    const now = performance.now();
    if (gaps.length < MAX_SAMPLES) gaps.push(now - shown);
    shown = now;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  stopRunning = () => {
    live = false;
    return { js: delayStats(late), frames: delayStats(gaps) };
  };
}

/** Every generator that was started (`expected`) is there whole: from its
 *  first line, so the scrollback must hold them all, to its last. */
export function allArrived(runs: readonly NumberedLines[], expected: number): boolean {
  return (
    runs.length === expected &&
    runs.every((r) => r.first === 1 && r.missing === 0 && r.outOfOrder === 0 && r.ended === r.last)
  );
}

/** `ui.perf`: `start`, `stop` (the delays since) or `lines` (the check, with
 *  how many generators were started: `expected`). */
export function perf(params: Record<string, unknown>): unknown {
  switch (params.action) {
    case "start":
      start();
      return { started: true, visible: document.visibilityState === "visible" };
    case "stop": {
      if (!stopRunning) throw new Error("the load probe is not running: action start first");
      const result = stopRunning();
      stopRunning = null;
      return { ...result, visible: document.visibilityState === "visible" };
    }
    case "lines": {
      const expected = params.expected;
      if (typeof expected !== "number" || !Number.isInteger(expected) || expected < 1)
        throw new Error("lines needs expected: how many generators were started");
      const terminals = [...registry()] as RegisteredTerm[];
      const runs = terminals.flatMap((term) => numberedLines(linesOf(term)));
      return { terminals: terminals.length, expected, runs, ok: allArrived(runs, expected) };
    }
    default:
      throw new Error("action must be start, stop or lines");
  }
}
