/**
 * 1.187.0: which session keeps the computer busy, in words. The figures are
 * the backend's (`machine_load.rs`); here each gets its session's name, its
 * project and where a click goes. Pure: no store.
 */
import type { KanbanCard } from "../ipc.ts";
import { laneKey, parseLaneKey } from "./buildBoth.ts";
import { liveSessionPty } from "./needsYou.ts";

export type SessionLoad = {
  id: string;
  /** The coordination record's kind, `codex-app` or `checks`. */
  kind: string;
  workspaceId: string | null;
  cardId: string | null;
  cores: number | null;
  memoryBytes: number;
  programs: string[];
  /** What it does, the most of it first; empty when no program says it. */
  doing: Doing[];
};

/** `process_doing.rs`: only what a program's name, or the known tool it runs,
 *  makes certain. */
export type Doing = "building" | "testing" | "browser" | "database" | "virtual";

/** What runs beside Plyloft, while the figures are open. */
export type BesideLoad = { kind: "app" | "simulator" | "searchIndex"; name: string | null; cores: number | null; memoryBytes: number };

/** A part of the load that is no session's. */
export type PartLoad = Pick<SessionLoad, "cores" | "memoryBytes" | "programs">;

export type MachineLoad = {
  cores: number;
  busyCores: number | null;
  /** Of those, what sessions and checks that ended since used. */
  endedCores: number;
  busy: boolean;
  /** While busy, what it is said to be busy with (`Says`); null when what
   *  weighed most has just ended. */
  says: "session" | "together" | "unplaced" | "others" | null;
  heaviest: string | null;
  /** What that uses, over the minute it is said of. */
  saidCores: number | null;
  /** `check_memory.rs`: "little" isn't good, nor short for certain; null when
   *  not known. */
  memory: "good" | "little" | "short" | "critical" | null;
  memoryTotal: number;
  /** The figures are open: all of the same seconds. */
  live: boolean;
  /** Against the minute before; null when it isn't clear. */
  trend: "up" | "down" | null;
  /** Sessions run, and there is no figure of now yet. */
  reading: boolean;
  sessions: SessionLoad[];
  plyloft: PartLoad | null;
  /** Started in Plyloft, by a session it can't name. */
  unplaced: PartLoad | null;
  beside: BesideLoad[];
};

export type LoadTarget =
  | { kind: "tile"; tileId: string }
  | { kind: "card"; cardId: string; lane?: "a" | "b"; session: boolean };

export type NamedLoad = {
  id: string;
  /** The session's row in the sidebar (`SessionRow.key`), when it has one. */
  row: string | null;
  name: string;
  project: string;
  /** Null: work with no page of its own. */
  target: LoadTarget | null;
  workspaceId: string | null;
  cores: number | null;
  memoryBytes: number;
  programs: string[];
  doing: Doing[];
};

export type LoadNames = {
  workspaces: readonly { id: string; name: string }[];
  tiles: Readonly<Record<string, { tiles: readonly { id: string; label: string; ptyId?: string | null }[] } | undefined>>;
  boards: Readonly<Record<string, { cards: readonly KanbanCard[] } | undefined>>;
};

/** What a card's session is, when it isn't its Builder. */
const OF_A_CARD: Record<string, string> = {
  checks: "Checks",
  "verify-collector": "Checks",
  reviewer: "Review",
  "reviewer-probe": "Review",
  intake: "Conversation",
  "codex-app": "Conversation",
};

/** Work with no card and no terminal of its own. */
const ALONE: Record<string, string> = {
  checks: "Checks",
  "verify-collector": "Checks",
  reviewer: "Review",
  "reviewer-probe": "Review",
  setup: "Setup",
};

function builderOf(names: LoadNames, id: string): { workspaceId: string; card: KanbanCard; lane?: "a" | "b" } | null {
  for (const [workspaceId, board] of Object.entries(names.boards)) {
    for (const card of board?.cards ?? []) {
      for (const lane of [undefined, "a", "b"] as const) {
        if (liveSessionPty(card, lane ? laneKey(card.id, lane) : card.id) === id) return { workspaceId, card, lane };
      }
    }
  }
  return null;
}

export function namedLoad(s: SessionLoad, names: LoadNames): NamedLoad {
  const project = (id: string | null) => names.workspaces.find((w) => w.id === id)?.name ?? "";
  const figures = { id: s.id, cores: s.cores, memoryBytes: s.memoryBytes, programs: s.programs, doing: s.doing };
  for (const w of names.workspaces) {
    const tile = names.tiles[w.id]?.tiles.find((t) => t.ptyId === s.id || t.id === s.id);
    if (tile) {
      const target: LoadTarget = { kind: "tile", tileId: tile.id };
      return { ...figures, row: `tile-${tile.id}`, name: tile.label, project: w.name, target, workspaceId: w.id };
    }
  }
  const builder = builderOf(names, s.id);
  if (builder) {
    const { workspaceId, card, lane } = builder;
    const target: LoadTarget = { kind: "card", cardId: card.id, ...(lane ? { lane } : {}), session: true };
    const row = `builder-${lane ? laneKey(card.id, lane) : card.id}`;
    return { ...figures, row, name: card.title, project: project(workspaceId), target, workspaceId };
  }
  if (s.workspaceId && s.cardId) {
    const cardId = parseLaneKey(s.cardId)?.cardId ?? s.cardId;
    // A project not opened yet has no board here: the card opens all the same.
    const title = names.boards[s.workspaceId]?.cards.find((c) => c.id === cardId)?.title ?? "A card";
    const what = OF_A_CARD[s.kind];
    const target: LoadTarget = { kind: "card", cardId, session: false };
    return { ...figures, row: null, name: what ? `${what} · ${title}` : title, project: project(s.workspaceId), target, workspaceId: s.workspaceId };
  }
  return { ...figures, row: null, name: ALONE[s.kind] ?? "Work in the background", project: project(s.workspaceId), target: null, workspaceId: s.workspaceId };
}

/** Of the whole computer, as *Computer CPU* counts, in steps of 5: it is an
 *  average of some seconds. Null for next to nothing. */
export function share(cores: number, of: number): number | null {
  const percent = Math.min(100, Math.round((cores / of) * 20) * 5);
  return percent > 0 ? percent : null;
}

export function cpuWords(cores: number, of: number): string {
  const percent = share(cores, of);
  return percent == null ? "hardly any CPU" : `about ${percent}% of the CPU`;
}

const MB = 1024 * 1024;

export function memoryWords(bytes: number): string {
  const gb = bytes / MB / 1024;
  if (gb >= 9.95) return `${Math.round(gb)} GB`;
  return gb >= 0.995 ? `${gb.toFixed(1)} GB` : `${Math.max(10, Math.round(bytes / MB / 10) * 10)} MB`;
}

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Names a person can know: not the system's parts of Plyloft's window. */
const known = (programs: readonly string[]) => programs.filter((p) => !/^(com\.apple\.|msedgewebview2$)/i.test(p));

/** "About 7.2 GB of memory · qemu, Python". */
function memoryLine(s: PartLoad): string {
  const programs = known(s.programs);
  return `About ${memoryWords(s.memoryBytes)} of memory${programs.length > 0 ? ` · ${programs.join(", ")}` : ""}`;
}

/** "About 30% of the CPU, about 7.2 GB of memory · qemu, Python". */
export function loadWords(s: PartLoad, of: number): string {
  const memory = memoryLine(s);
  return s.cores == null ? memory : `${upper(cpuWords(s.cores, of))}, a${memory.slice(1)}`;
}

const DOES: Record<Doing, string> = {
  building: "building",
  testing: "running tests",
  browser: "using a browser",
  database: "using a database",
  virtual: "running a virtual machine",
};

/** "Building and running tests"; null when nothing certain can be said. */
export function doingWords(doing: readonly Doing[]): string | null {
  const words = doing.slice(0, 2).map((d) => DOES[d]).filter(Boolean);
  return words.length > 0 ? upper(words.join(" and ")) : null;
}

export type Verdict = { says: string; trend: string | null };

/** Memory is what runs out: the list goes by it. */
export const isShort = (load: MachineLoad) => load.memory === "short" || load.memory === "critical";

/** It slows things: the processor full for a minute, or memory running out.
 *  Little left isn't slow for certain. */
export const slows = (load: MachineLoad | null): boolean => load != null && (load.busy || isShort(load));

/** The first line: is the computer what everything waits for, and is it
 *  getting better. Null while that isn't known: nothing is called fine by
 *  default. */
export function verdict(load: MachineLoad): Verdict | null {
  const trend = load.trend === "up" ? "Getting busier" : load.trend === "down" ? "Easing off" : null;
  const used = load.busyCores == null ? null : Math.round((load.busyCores / load.cores) * 100);
  const full = used != null && used >= 90;
  const tight = used != null && used >= 70;
  // Memory's lines carry no trend: it is the processor's.
  const of = (says: string, trend: string | null = null) => ({ says, trend });
  if (load.memory === "critical") {
    return of(full ? "The CPU is full and memory is running out, so everything is slow" : "Memory is running out, so everything is slow");
  }
  if (load.memory === "short") return of(full ? "The CPU is full and memory is running low" : "Memory is running low");
  if (full) return of("The CPU is full, so everything takes longer", trend);
  if (load.memory === "little") return of(tight ? "CPU and memory have little room left" : "Little memory left");
  if (tight) return of("The CPU has little room left", trend);
  if (used == null || load.memory == null) return null;
  if (load.busy) return of("The CPU was full until a moment ago", trend);
  return of("CPU and memory are fine", trend);
}

/** Each part of the computer's figure in steps of 5, never more than it
 *  together: rounding up goes to those nearest to it, while there is room.
 *  Parts are read a moment apart from the whole, so they can be above it. */
export function shares(parts: readonly number[], whole: number, of: number): number[] {
  const steps = (cores: number) => Math.max(0, cores / of) * 20;
  const sum = parts.reduce((a, b) => a + b, 0);
  const fit = sum > whole ? whole / sum : 1;
  const exact = parts.map((cores) => steps(cores * fit));
  // A hair under a step is that step: these are sums of hundredths.
  const told = exact.map((n) => Math.floor(n + 1e-6));
  let room = Math.floor(steps(whole) + 1e-6) - told.reduce((a, b) => a + b, 0);
  const nearest = exact.map((n, i) => ({ i, left: n - told[i] })).sort((a, b) => b.left - a.left);
  for (const { i, left } of nearest) {
    if (room <= 0 || left < 0.5 - 1e-6) break;
    told[i] += 1;
    room -= 1;
  }
  return told.map((n) => n * 5);
}

export type LoadRow = {
  key: string;
  name: string;
  /** At the row's end. */
  value: string | null;
  /** One thing a line. */
  lines: string[];
  /** The session it is, when it is one. */
  session?: NamedLoad;
};

export type LoadPanel = { verdict: Verdict | null; measure: string; mine: LoadRow[]; outside: LoadRow[] };

/** At most this many sessions, and apps outside Plyloft. */
const SESSIONS = 8;
const APPS = 3;
/** With memory running out, an app is named from here. */
const HEAVY = 1024 * MB;

/** The pop-up. By processor, or by memory when that is what runs out.
 *  `details`: both, the programs, and what uses next to nothing. */
export function loadPanel(load: MachineLoad, named: readonly NamedLoad[], details: boolean): LoadPanel {
  const byMemory = isShort(load);
  type Figures = Omit<PartLoad, "programs">;
  const ended = load.endedCores > 0 ? { cores: load.endedCores, memoryBytes: 0, programs: [] } : null;
  const parts: Figures[] = [...named, load.unplaced, ended, load.plyloft, ...load.beside].filter((p) => p != null);
  const whole = load.busyCores ?? 0;
  const read = parts.reduce((sum, p) => sum + (p.cores ?? 0), 0);
  // The last is what has no name.
  const each = shares([...parts.map((p) => p.cores ?? 0), Math.max(0, whole - read)], whole, load.cores);
  const percents = new Map(parts.map((p, i) => [p, p.cores == null ? 0 : each[i]]));
  const percent = (p: Figures) => percents.get(p) || null;
  const value = (p: Figures) => {
    if (byMemory) return memoryWords(p.memoryBytes);
    const of = percent(p);
    return of == null ? null : `${of}%`;
  };
  const more = (p: PartLoad) => (!details ? [] : [byMemory && p.cores != null ? loadWords(p, load.cores) : memoryLine(p)]);
  const weighs = (p: Figures) => (byMemory ? p.memoryBytes >= HEAVY : percent(p) != null);

  const sessions = byMemory ? [...named].sort((a, b) => b.memoryBytes - a.memoryBytes) : [...named];
  // Not measured yet is not quiet.
  const quiet = (n: NamedLoad) => !byMemory && n.cores != null && percent(n) == null;
  const quietOnes = sessions.filter(quiet);
  const fold = !details && quietOnes.length > 1;
  const listed = fold ? sessions.filter((n) => !quiet(n)) : sessions;
  let told = 0;
  const mine: LoadRow[] = listed.slice(0, SESSIONS).map((n) => {
    told += percent(n) ?? 0;
    const does = quiet(n) ? "Quiet" : doingWords(n.doing);
    return { key: n.id, name: n.name, value: value(n), lines: [...(does ? [does] : []), ...more(n)], session: n };
  });
  if (listed.length > SESSIONS) mine.push({ key: "more", name: `${listed.length - SESSIONS} more, not shown`, value: null, lines: [] });
  if (fold) {
    const others = listed.length > 0 ? "other sessions" : "sessions";
    mine.push({ key: "quiet", name: `${quietOnes.length} ${others}, quiet`, value: null, lines: [] });
  }
  if (named.length === 0) mine.push({ key: "none", name: "No session is open", value: null, lines: [] });

  const part = (key: string, name: string, p: PartLoad | null, always = details) => {
    if (!p || !(always || weighs(p))) return;
    told += percent(p) ?? 0;
    mine.push({ key, name, value: value(p), lines: more(p) });
  };
  part("unplaced", UNPLACED, load.unplaced);
  if (!byMemory) part("ended", "Work that just ended", ended, false);
  part("plyloft", "Plyloft itself", load.plyloft, details || byMemory);

  const outside: LoadRow[] = [];
  const beside = byMemory ? [...load.beside].sort((a, b) => b.memoryBytes - a.memoryBytes) : load.beside;
  for (const b of beside) {
    const heavy = weighs(b) || (details && b.memoryBytes >= HEAVY);
    if (!heavy || outside.length >= APPS + 1) continue;
    // One of them can be the simulator, beside the three apps.
    if (b.kind !== "simulator" && outside.filter((r) => r.key !== "simulator").length >= APPS) continue;
    told += percent(b) ?? 0;
    const name = b.kind === "app" ? (b.name ?? "An app") : b.kind === "simulator" ? "iPhone simulator" : "macOS search index";
    const line = b.kind === "simulator" ? ["Plyloft can't tell whose it is"] : [];
    outside.push({ key: b.kind === "app" ? `app:${b.name}` : b.kind, name, value: value(b), lines: [...line, ...more({ ...b, programs: [] })] });
  }
  if (!byMemory) {
    // What can't be read by name, and all of the above that wasn't listed.
    const rest = each.reduce((a, b) => a + b, 0) - told;
    if (rest > 0) outside.push({ key: "rest", name: "macOS and others", value: `${rest}%`, lines: [] });
  }
  const measure = byMemory
    ? `About how much memory${load.memoryTotal > 0 ? `, of ${memoryWords(load.memoryTotal)}` : ""}`
    : "About how much of the CPU";
  return { verdict: verdict(load), measure, mine, outside };
}

export type BusySign = { what: string; who: string; title: string; opens: NamedLoad | null };

export const COMPUTER_IS_BUSY = "The computer is busy";
export const UNPLACED = "Started in Plyloft, session not known";

/** The one quiet line, while the computer has been full for a minute. Null
 *  otherwise, and with no session open: *Computer CPU* says it already. */
export function busySign(load: MachineLoad | null, named: readonly NamedLoad[]): BusySign | null {
  if (!load?.busy || named.length === 0) return null;
  const sign = (who: string, title: string, opens: NamedLoad | null = null): BusySign => ({ what: COMPUTER_IS_BUSY, who, title, opens });
  const said = load.saidCores;
  if (said == null) return null;
  const uses = `${upper(cpuWords(said, load.cores))} in the last minute.`;
  switch (load.says) {
    case "session": {
      const first = named.find((n) => n.id === load.heaviest);
      if (!first) return null;
      const title = `${first.name}. Of your sessions, this one uses the most. ${uses}${first.target ? " Opens it." : ""}`;
      return sign(first.name, title, first.target ? first : null);
    }
    case "together":
      return sign("Your sessions together", `No session stands out. ${uses} The arrow above lists what each one uses.`);
    case "unplaced": {
      const programs = known(load.unplaced?.programs ?? []);
      const names = programs.length > 0 ? `: ${programs.join(", ")}` : "";
      return sign(UNPLACED, `Programs that kept running after what started them ended${names}. ${uses} Plyloft can't tell which session they come from.`);
    }
    case "others":
      return sign(
        "Mostly not your sessions, as far as Plyloft sees",
        `Your sessions together: ${cpuWords(said, load.cores)} in the last minute. The rest comes from other programs, or from ones a session started that Plyloft can't follow.`,
      );
    default:
      return null;
  }
}
