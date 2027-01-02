import { useState } from "react";
import { firstCardOffer, firstCardWorkspace } from "../lib/firstCardGuide";
import { openGuidedCard, startGuidedFirstCard } from "../store/firstCardGuideStore";
import { useSettings } from "../store/settingsStore";
import { useSetupFinish, type useSetupRequired } from "../store/setupFinishStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces } from "../store/workspaceStore";

/** OB-16 (§14): the guided first card, from Settings or Help. */
export function useGuidedFirstCard(required: ReturnType<typeof useSetupRequired>) {
  const [making, setMaking] = useState(false);
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const configuredIds = useSetupFinish((s) => s.configuredIds);
  const guide = useSettings((s) => s.settings.onboarding?.firstCard ?? null);
  const cardWs = firstCardWorkspace(
    activeId,
    workspaces.map((w) => w.id),
    configuredIds,
  );
  const offer = firstCardOffer(guide, required.items, cardWs);

  async function go() {
    const leave = () => useUi.getState().setSettingsOverlayOpen(false);
    if (offer.kind === "open") {
      await openGuidedCard(offer.workspaceId, offer.cardId);
      leave();
      return;
    }
    if (offer.kind !== "start" || offer.disabled || !cardWs) return;
    setMaking(true);
    try {
      await startGuidedFirstCard(cardWs);
      leave();
    } catch {
      // The Board's toast has said why.
    } finally {
      setMaking(false);
    }
  }
  return { offer, making, go };
}
