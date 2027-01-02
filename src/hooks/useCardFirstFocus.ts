import { useEffect, type RefObject } from "react";
import { flushSync } from "react-dom";
import { focusBrief, takeBriefFocus } from "../components/followUpFocus";
import type { KanbanCard } from "../ipc";
import { copyBriefEmpty } from "../lib/cardPresentation";
import { focusIsNowhere } from "../lib/hiddenFocus";
import { useCardArea } from "../store/cardAreaStore";
import { useProjectsPage } from "../store/projectsPage";
import { effectiveCenterMode, useUi } from "../store/uiStore";
import { useWorkspaces } from "../store/workspaceStore";

/** Where the keyboard is when the page opens on a card: its state, or its
 *  brief. `shown`: false once it is closed, for the page is kept and the same
 *  card can open on it again. `unfold`: shows a folded brief. */
export function useCardFirstFocus(card: KanbanCard, shown: boolean, state: RefObject<HTMLElement | null>, unfold: () => void): void {
  useEffect(() => {
    if (!shown) return;
    // N19: a card Follow up just opened starts on its brief. 1.174.0 C4:
    // so does a card made from a copy while its brief is empty.
    const onBrief = takeBriefFocus(card.id) || copyBriefEmpty(card, card.notes ?? "");
    // A start that had to ask for the area has the keyboard on it, also when
    // it asked before this page was drawn.
    const asked = areaAsked(card.id);
    const frame = requestAnimationFrame(() => {
      const brief = onBrief
        ? document.querySelector<HTMLTextAreaElement>(
            `[data-ply-card-host][data-ply-card-id="${CSS.escape(card.id)}"] textarea.ux-card-brief`,
          )
        : null;
      // 1.174.0 (C1, Challenger 2): a built card's brief is folded — Show
      // it (committed now, so it is focusable at once), then the cursor.
      if (brief?.closest("[hidden]")) flushSync(unfold);
      // Also one asked before the page was closed: its field is there already.
      if (!focusBrief(brief)) ((asked && areaField(card.id)) || nowAt(card.id, state))?.focus();
    });
    return () => cancelAnimationFrame(frame);
    // Once for each time it opens on a card.
  }, [card.id, shown]);
  // False while another page is in its place, the card still open.
  const here = useWorkspaces((s) => s.activeId === card.workspaceId);
  const covered = useProjectsPage((s) => s.open);
  const inView = useUi((s) => !s.allSkillsOpen && effectiveCenterMode(s.centerMode, card.workspaceId) === "board") && here && !covered;
  // Another page was pressed with the mouse, which leaves the keyboard nowhere,
  // and now the card is back. Who has the keyboard keeps it.
  useEffect(() => {
    if (!shown || !inView) return;
    const frame = requestAnimationFrame(() => {
      if (focusIsNowhere()) nowAt(card.id, state)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [card.id, shown, inView]);
}

const areaAsked = (id: string): boolean => useCardArea.getState().asked[id] !== undefined;
const areaField = (id: string) => document.querySelector<HTMLElement>(`[data-ply-card-host][data-ply-card-id="${CSS.escape(id)}"] :is([data-ply-now-area], [data-ply-card-area-pick]) select`);
/** Its area while that is asked, else its state. */
const nowAt = (id: string, state: RefObject<HTMLElement | null>) => (areaAsked(id) ? areaField(id) : null) ?? state.current;
