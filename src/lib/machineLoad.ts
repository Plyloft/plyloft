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
};

export type MachineLoad = {
  cores: number;
  busyCores: number | null;
  busy: boolean;
  heaviest: string | null;
  sessions: SessionLoad[];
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
  const figures = { id: s.id, cores: s.cores, memoryBytes: s.memoryBytes, programs: s.programs };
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

/** "about 3 of 10 cores": nobody has to know what 257% means. */
export function coresWords(cores: number, of: number): string {
  if (cores < 0.15) return "hardly any CPU";
  if (cores < 0.75) return "about half a core";
  const whole = Math.round(cores);
  return whole >= of ? `almost all ${of} cores` : `about ${whole} of ${of} cores`;
}

const MB = 1024 * 1024;

export function memoryWords(bytes: number): string {
  const gb = bytes / MB / 1024;
  if (gb >= 9.95) return `${Math.round(gb)} GB`;
  return gb >= 0.995 ? `${gb.toFixed(1)} GB` : `${Math.max(10, Math.round(bytes / MB / 10) * 10)} MB`;
}

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "About 3 of 10 cores, 7.2 GB of memory · qemu, Python". Every figure is a
 *  measure over some seconds, so the first word covers both. */
export function loadWords(s: Pick<NamedLoad, "cores" | "memoryBytes" | "programs">, of: number): string {
  const memory = `${memoryWords(s.memoryBytes)} of memory`;
  const figures = s.cores == null ? `about ${memory}` : `${coresWords(s.cores, of)}, about ${memory}`;
  return upper(figures) + (s.programs.length > 0 ? ` · ${s.programs.join(", ")}` : "");
}

/** All of Plyloft's sessions together. */
export function sessionsCores(load: MachineLoad): number {
  return load.sessions.reduce((sum, s) => sum + (s.cores ?? 0), 0);
}

export function otherProgramsWords(load: MachineLoad): string | null {
  if (load.busyCores == null) return null;
  return upper(coresWords(Math.max(0, load.busyCores - sessionsCores(load)), load.cores));
}

export type BusySign = { what: string; who: string; title: string; opens: NamedLoad | null };

export const COMPUTER_IS_BUSY = "The computer is busy";

/** The one quiet line, while the computer has been full for a minute. Null
 *  otherwise, and with no session open: *Computer CPU* says it already. */
export function busySign(load: MachineLoad | null, named: readonly NamedLoad[]): BusySign | null {
  if (!load?.busy || named.length === 0) return null;
  const first = named.find((n) => n.id === load.heaviest);
  if (!first || first.cores == null) {
    return {
      what: COMPUTER_IS_BUSY,
      who: "Mostly other programs, not your sessions",
      title: `Your sessions use ${coresWords(sessionsCores(load), load.cores)}. The rest is other programs.`,
      opens: null,
    };
  }
  const together =
    named.length > 1 ? ` All your sessions together: ${coresWords(sessionsCores(load), load.cores)}.` : "";
  return {
    what: COMPUTER_IS_BUSY,
    who: `${first.name}: ${coresWords(first.cores, load.cores)}`,
    title: `Of your sessions, this one uses the most. ${loadWords(first, load.cores)}.${together}${first.target ? " Opens it." : ""}`,
    opens: first.target ? first : null,
  };
}
