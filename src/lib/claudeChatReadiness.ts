import { useEffect, useRef, useState } from "react";
import type { Tile } from "../store/tileStore";
import { choiceMenuInView, CLAUDE_BOX_RULE } from "./attention";
import { tileScreenNow, type TileScreenNow } from "./tileScreen";

/** An observation of the chat opening on this launch. Tool readiness has its
 * own evidence from Connect's backend. All of these observations are UI only. */
export type ClaudeChatReadiness = "starting" | "setup" | "available" | "ended";

type Screen = Pick<TileScreenNow, "blockTail" | "boxDrawn" | "readyBox" | "boxMode" | "working" | "decision">;

/** The CLI's onboarding choices have to be drawn as a menu. Merely seeing its
 * vocabulary in a conversation (or in the member's input) says nothing. */
function setupMenu(screen: Screen): boolean {
  if (screen.boxDrawn !== false) return false;
  const rows = screen.blockTail.split("\n");
  let selected = -1;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (/^\s*❯\s+\S/.test(rows[i])) {
      selected = i;
      break;
    }
  }
  if (selected < 0 || rows.slice(selected + 1).some((row) => /^\s*[⏺●⎿]/.test(row))) return false;
  // The actual 2.1.353 browser and account-copy prompts have unnumbered
  // choices and their own footer. Require both the specific choices and the
  // footer, even when the member has moved the selection to another choice.
  const menu = rows.map((row) => row.trim().replace(/^❯\s*/, ""));
  const text = menu.join(" ").replace(/\s+/g, " ");
  const footer = menu.slice(selected + 1).join(" ").replace(/\s+/g, " ");
  if (/enter to confirm · esc to keep browser tools off/i.test(footer) &&
      text.includes("No, keep browser tools off") && text.includes("Yes, use my browser")) return true;
  if (/enter to confirm · esc to exit/i.test(footer) &&
      text.includes("This session belongs to another account")) {
    if (text.includes("Exit Claude Code") && text.includes("Change login") &&
        /Copy to .+ and continue/.test(text)) return true;
    // In a short tile Claude scrolls the picker to two rows. A scroll
    // arrow replaces the third choice. Only recognize an adjacent pair.
    const pair = rows.map(row => row.trim()).join("\n");
    if (text.includes("Started as") && text.includes("Logged in as") &&
        /^(?:❯ +Exit Claude Code\n↓ +Change login|↑ +Exit Claude Code\n❯ +Change login|↑ +Change login\n❯ +Copy to .+ and continue)$/m.test(pair)) return true;
  }
  if (/enter to (?:select|confirm|continue)/i.test(footer) &&
      /choose the text style|choose (?:a|your) theme/i.test(text) &&
      /\bdark mode\b/i.test(text) && /\blight mode\b/i.test(text)) return true;
  if (!choiceMenuInView("claude", screen.blockTail)) return false;
  const choices = rows.filter((row) => /^\s*(?:❯\s*)?\d+\.\s/.test(row)).join("\n");
  return /(?:continue without|enable|disable|allow) browser tools|copy to .+ and continue/i.test(choices) ||
    (/\bdark mode\b/i.test(choices) && /\blight mode\b/i.test(choices));
}

/** The composer with Claude's mode line where its bottom rule was: a frame
 * that Windows can leave on screen after a slow start, until something redraws
 * it. It says that the chat opened, nothing more: `boxProof` still reads no
 * box there, so nothing is typed into it. */
function modeLineOverBox(screen: Screen): boolean {
  if (screen.boxDrawn !== false || screen.decision !== false) return false;
  const [top, input, last] = screen.blockTail.split("\n").slice(-3);
  return last !== undefined && CLAUDE_BOX_RULE.test(top) &&
    /^\s*❯(?!\s*\d+\.\s)/.test(input) &&
    /^\s*[─━]*\s*(?:⏵⏵|⏸)\s+[a-z][a-z ]*\bon\b/i.test(last);
}

export function claudeChatReadiness(
  tile: Pick<Tile, "status" | "ptyId" | "pendingClose" | "question" | "startFailed">,
  screen: Screen | null,
  previous: ClaudeChatReadiness = "starting",
): ClaudeChatReadiness {
  if (tile.pendingClose || tile.startFailed || (tile.status !== "running" && tile.status !== "pending")) return "ended";
  if (!tile.ptyId) return "starting";
  if (previous === "available") return previous;
  if (!screen) return "starting";
  // Trust and bypass are already recognized by the tile's settled scan. Only
  // count them during startup, while a real composer has yet to be observed.
  if (setupMenu(screen) || (screen.boxDrawn === false &&
      (tile.question === "trust" || tile.question === "bypass" || tile.question === "account"))) return "setup";
  // The actual REPL composer proves opening, even during a running turn.
  // An unidentified screen or a half-drawn frame cannot prove it.
  if (screen.boxDrawn === true && screen.decision === false &&
      (screen.readyBox === true || screen.boxMode === true || screen.working === true)) return "available";
  if (modeLineOverBox(screen)) return "available";
  // After opening, ordinary tool permissions, redraws and command menus do
  // not undo that milestone. It never grants any operation through Connect.
  return "starting";
}

interface Observation {
  ptyId: string | null;
  state: ClaudeChatReadiness;
}

/** Reads only the currently drawn screen, on the same cadence as the other
 * terminal indicators. Retains only status flags, scoped to a launch. */
export function useClaudeChatReadiness(
  tiles: readonly Tile[],
  onLaunch?: (tile: Tile, state: "setup" | "available") => void,
): ReadonlyMap<string, ClaudeChatReadiness> {
  const [observed, setObserved] = useState<ReadonlyMap<string, Observation>>(new Map());
  const previous = useRef(observed);
  const latestTiles = useRef(tiles);
  latestTiles.current = tiles;
  const unresolved = tiles.filter((tile) => {
    if (tile.kind !== "claude" || claudeChatReadiness(tile, null) === "ended") return false;
    const read = observed.get(tile.id);
    return read?.ptyId !== tile.ptyId || read.state !== "available";
  }).map((tile) => `${tile.id}:${tile.ptyId ?? ""}`).join("|");
  useEffect(() => {
    function scan() {
      const old = previous.current;
      const next = new Map<string, Observation>();
      for (const tile of latestTiles.current) {
        if (tile.kind !== "claude") continue;
        const before = old.get(tile.id);
        const prior = before && before.ptyId === tile.ptyId ? before.state : undefined;
        const screen = prior === "available" || !tile.ptyId ? null : tileScreenNow(tile.id);
        const state = claudeChatReadiness(tile, screen, prior);
        if (state !== prior && (state === "setup" || state === "available")) onLaunch?.(tile, state);
        next.set(tile.id, { ptyId: tile.ptyId, state });
      }
      const same = old.size === next.size && [...next].every(([id, value]) => {
        const before = old.get(id);
        return before?.ptyId === value.ptyId && before.state === value.state;
      });
      if (!same) {
        previous.current = next;
        setObserved(next);
      }
    }
    scan();
    if (!unresolved) return;
    const timer = window.setInterval(scan, 1000);
    return () => window.clearInterval(timer);
  }, [unresolved, onLaunch]);
  return new Map(tiles.filter((tile) => tile.kind === "claude").map((tile) => {
    const read = observed.get(tile.id);
    const state = read && read.ptyId === tile.ptyId ? read.state : "starting";
    const ended = claudeChatReadiness(tile, null) === "ended";
    return [tile.id, ended ? "ended" : state];
  }));
}
