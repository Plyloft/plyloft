/**
 * How many things wait, where it is seen with Plyloft's window closed: the
 * Mac's Dock, the taskbar and the clock's corner on Windows, and with the Wall
 * on the Mac's menu bar (card 4.4). One number, the Inbox's: every project's.
 * Only the number leaves the window, never a name: others see the screen.
 */
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { InboxFeed } from "../ipc";
import { attentionCounts, type AttentionCounts, type WaitingSession } from "../lib/needsYou";
import { isWindows } from "../lib/platform";
import { wallCounts } from "../lib/wallWaits";
import { branchCleanupCounts, useBranchCleanup } from "./branchCleanupStore";
import { useWallWaits } from "./wallWaits";

export const howManyWait = (feed: InboxFeed | null, rows: readonly WaitingSession[]): number =>
  countNow(feed, rows).total;

/** With the Wall on, what waits there (`lib/wallWaits.ts`), as the Inbox has it. */
function countNow(feed: InboxFeed | null, rows: readonly WaitingSession[]): AttentionCounts {
  const { all } = useWallWaits.getState();
  return all ? wallCounts(all, feed, rows) : attentionCounts(feed, rows, branchCleanupCounts(useBranchCleanup.getState().pending));
}

/** Says it when it changes. `numbered` (`waitingNumberOn`): beside the menu
 *  bar's or the clock's icon, as a number. */
export function outsideCount(numbered: boolean): (total: number) => void {
  let sent: number | null = null;
  return (total) => {
    if (!isWindows()) getCurrentWindow().setBadgeCount(total > 0 ? total : undefined).catch(() => {});
    if (sent === total) return;
    sent = total;
    invoke("window_set_attention", { count: total, numbered }).catch(() => {});
  };
}
