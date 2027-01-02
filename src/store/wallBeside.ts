import { MOST_BESIDE } from "../lib/wallPlace";
import type { WallItem } from "../lib/wallItems";
import { chatsFrom } from "./openWallItem";
import { focusChosen } from "./tileActions";
import { pushToast } from "./toastStore";
import { addWallOpen, useWallOpen } from "./wallOpen";

export const FOUR = "Four at a time. Send one back to the Wall first.";
export const NO_ROOM = "No room for two. Make the window wider, or hide the sidebar.";
export const TWO = "No room for more than two. Make the window taller.";

type Open = ReturnType<typeof useWallOpen.getState>;

/** The chat of `item` that would come beside the open ones, who waits first,
 *  as a press on its row; null: a card, which
 *  has its page, or none that isn't there already. */
export function besideOf(s: Open, item: WallItem): string | null {
  if (item.kind === "card") return null;
  const front = s.byWorkspace[item.workspaceId] ?? [];
  return chatsFrom(item).find((id) => !front.includes(id)) ?? null;
}

/** Why no other can come beside; null: one can. */
export function besideOff(s: Open, workspaceId: string): string | null {
  const open = s.open[workspaceId]?.length ?? 0;
  if (s.fit === 1) return NO_ROOM;
  if (open < s.fit) return null;
  return s.fit < MOST_BESIDE ? TWO : FOUR;
}

/** Card 2.3: one more beside the open ones, with the keyboard. When there is
 *  no room it says why. False: there is nothing to put beside. */
export function openChatBeside(workspaceId: string, tileId: string | null): boolean {
  if (!tileId) return false;
  const off = besideOff(useWallOpen.getState(), workspaceId);
  if (off) pushToast({ kind: "info", title: off });
  else {
    addWallOpen(workspaceId, tileId);
    focusChosen(tileId);
  }
  return true;
}
export const openWallBeside = (item: WallItem): boolean => openChatBeside(item.workspaceId, besideOf(useWallOpen.getState(), item));
