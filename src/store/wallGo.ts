/** The chats at work now, in every project and also off the screen, from the
 *  one reading of the sessions (`sessionStates.ts`). For the Wall's bar. */
import type { ChatsNow } from "../lib/wallGo";
import { useBuilder } from "./builderStore";
import { useKanban } from "./kanbanStore";
import { sessionStatesNow, useHiddenBuilders } from "./sessionStates";
import { cardIdOfSessionKey } from "../lib/buildBoth";
import { useTiles } from "./tileStore";

export function chatsNow(now: number): ChatsNow {
  const projects = new Map<string, string>();
  for (const [ws, its] of Object.entries(useTiles.getState().byWorkspace)) for (const t of its?.tiles ?? []) projects.set(`tile:${t.id}`, ws);
  const { byCard } = useBuilder.getState();
  for (const key of Object.keys(useHiddenBuilders.getState().byKey)) projects.set(`builder:${key}`, projectOfCard(cardIdOfSessionKey(key)));
  for (const [key, { workspaceId }] of Object.entries(byCard)) projects.set(`builder:${key}`, workspaceId);
  const working: Record<string, number> = {};
  let unsure = false;
  for (const [id, { kind }] of Object.entries(sessionStatesNow(now))) {
    if (kind === "unknown" || kind === "asks") unsure = true;
    if (kind !== "working") continue;
    const ws = projects.get(id) ?? "";
    working[ws] = (working[ws] ?? 0) + 1;
  }
  return { working, unsure };
}

const projectOfCard = (id: string): string =>
  Object.entries(useKanban.getState().byWorkspace).find(([, board]) => board?.cards.some((c) => c.id === id))?.[0] ?? "";
