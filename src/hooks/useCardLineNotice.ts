import { useState } from "react";
import { hoursLeft, lineOpen, lineWords, moreHours, outOfTime, pausedLine } from "../lib/cardRun";
import type { WallNotice } from "../lib/wallNoChat";
import { endLine, resumeLine, stopLine, useCardRun } from "../store/cardRunStore";
import { useKanban } from "../store/kanbanStore";
import { pushToast } from "../store/toastStore";

/** The cards of a Create and start, over the tiles they become: Stop while
 *  they are being started, Resume while they wait for the person. */
export function useCardLineNotice(ws: string): WallNotice | null {
  const run = useCardRun((s) => s.lines[ws]?.run);
  const at = useCardRun((s) => s.stoppedAt[ws]);
  const board = useKanban((s) => s.byWorkspace[ws]?.cards);
  const card = at ? board?.find((c) => c.id === at) : undefined;
  const [busy, setBusy] = useState(false);
  if (!lineOpen(run)) return null;
  const now = Date.now();
  const press = (title: string, what: () => Promise<void>) => () => {
    setBusy(true);
    what()
      .catch((e: unknown) => pushToast({ kind: "error", title, body: typeof e === "string" ? e : "Plyloft couldn’t confirm it. Look again in a moment." }))
      .finally(() => setBusy(false));
  };
  const waits = pausedLine(run, now, card, board);
  if (!waits) {
    return {
      kind: "cards", title: lineWords(run, board), text: "If you press Stop, no other card starts. The Builders already at work go on.",
      // Never held back: it is the way to stop them.
      choices: [{ label: "Stop", onClick: press("The cards weren’t stopped", () => stopLine(ws)) }],
    };
  }
  const more = outOfTime(run) || (run.until != null && now >= run.until);
  const add = moreHours(run);
  return {
    kind: "cards", ...(waits.asks ? { waits: true as const } : {}), title: `${waits.words} · ${waits.paused}`, text: "The cards stay on the Board.",
    choices: [
      ...(!more || hoursLeft(run) > 0 ? [{ label: more ? `Add ${add} ${add === 1 ? "hour" : "hours"} and resume` : "Resume", disabled: busy, onClick: press("The cards weren’t resumed", () => resumeLine(ws, more ? add : undefined)) }] : []),
      { label: "Start no more", disabled: busy, onClick: press("The cards weren’t stopped", () => endLine(ws)) },
    ],
  };
}
