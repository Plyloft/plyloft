/**
 * 1.186.0: the sessions open now and the cards of every project, for the
 * palette. A project not opened since launch has no board in this window:
 * its cards are read once a query is typed (the backend holds every board
 * already, for the Inbox), one project at a time, only their names kept, and
 * let go when the palette closes. Archived cards and workspaces are out.
 */
import { useEffect, useMemo, useState } from "react";
import { kanbanLoad, type KanbanCard } from "../ipc";
import { laneKey } from "../lib/buildBoth";
import { liveSessionPty } from "../lib/needsYou";
import type { FoundCard, FoundSession } from "../lib/paletteFinds";
import { useKanban } from "../store/kanbanStore";
import { useTiles } from "../store/tileStore";
import { useWorkspaces } from "../store/workspaceStore";

const NONE: FoundCard[] = [];

const light = (workspaceId: string, cards: readonly KanbanCard[]): FoundCard[] =>
  cards.filter((c) => !c.archived).map((c) => ({ workspaceId, id: c.id, title: c.title, issue: c.ghIssueNumber ?? null }));

export type PaletteFinds = { sessions: FoundSession[]; otherCards: FoundCard[] };

export function usePaletteFinds(wanted: boolean, activeWorkspaceId: string | null): PaletteFinds {
  const workspaces = useWorkspaces((s) => s.workspaces);
  // Null while nothing is searched: a session's output doesn't redraw it.
  const boards = useKanban((s) => (wanted ? s.byWorkspace : null));
  const tiles = useTiles((s) => (wanted ? s.byWorkspace : null));
  const [cold, setCold] = useState<Readonly<Record<string, FoundCard[]>>>({});

  useEffect(() => {
    if (!wanted) {
      setCold({});
      return;
    }
    let gone = false;
    void (async () => {
      for (const w of useWorkspaces.getState().workspaces) {
        if (gone) return;
        if (useKanban.getState().byWorkspace[w.id]?.loaded) continue;
        try {
          const cards = light(w.id, (await kanbanLoad(w.id)) ?? []);
          if (!gone) setCold((c) => ({ ...c, [w.id]: cards }));
        } catch {
          // Its Board says why when it is opened.
        }
      }
    })();
    return () => {
      gone = true;
    };
  }, [wanted]);

  const otherCards = useMemo(() => {
    if (!boards) return NONE;
    return workspaces.flatMap((w) => {
      if (w.id === activeWorkspaceId) return NONE;
      const board = boards[w.id];
      return board?.loaded ? light(w.id, board.cards) : (cold[w.id] ?? NONE);
    });
  }, [boards, cold, workspaces, activeWorkspaceId]);

  const sessions = useMemo(() => {
    const out: FoundSession[] = [];
    for (const w of workspaces) {
      for (const t of tiles?.[w.id]?.tiles ?? []) {
        if (t.status !== "running" || t.kind === "agent-run") continue;
        out.push({
          id: `tile:${t.id}`,
          workspaceId: w.id,
          name: t.label,
          agent: t.kind === "claude" ? "Claude" : t.kind === "shell" ? "Terminal" : "Codex",
          target: { kind: "tile", tileId: t.id },
        });
      }
      for (const c of boards?.[w.id]?.cards ?? []) {
        if (c.archived) continue;
        for (const lane of [undefined, "a", "b"] as const) {
          const key = lane ? laneKey(c.id, lane) : c.id;
          if (!liveSessionPty(c, key)) continue;
          const vendor = lane ? c.buildBoth?.lanes.find((l) => l.lane === lane)?.vendor : c.builder?.vendor;
          out.push({
            id: `builder:${key}`,
            workspaceId: w.id,
            name: c.title,
            agent: vendor === "codex" ? "Codex" : "Claude",
            target: { kind: "card", cardId: c.id, ...(lane ? { lane } : {}) },
          });
        }
      }
    }
    return out;
  }, [tiles, boards, workspaces]);

  return useMemo(() => ({ sessions, otherCards }), [sessions, otherCards]);
}
