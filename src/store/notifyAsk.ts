import { create } from "zustand";
import { notificationRequestAccess } from "../ipc";
import { pushErrorToast } from "../lib/errorToast";
import { wallOn } from "../lib/settingsShape";
import { notificationsNotAsked, setNotificationAccessCache } from "./notificationAccessCache";
import { useSettings } from "./settingsStore";

/**
 * With the Wall, macOS's permission to notify is asked about the first time
 * Plyloft had something to say while the person was away and couldn't (card
 * 6.3). Plyloft only offers it; macOS's own question comes on their press.
 */
const LEFT_KEY = "ply.notificationsLeft";
const left = (): boolean => {
  try {
    return localStorage.getItem(LEFT_KEY) === "1";
  } catch {
    return false;
  }
};

export const useNotifyAsk = create<{ due: boolean; asking: boolean }>(() => ({ due: false, asking: false }));

/** Something was due while the person was away. */
export function noteNotificationDue(): void {
  if (wallOn(useSettings.getState().settings) && notificationsNotAsked() && !left()) useNotifyAsk.setState({ due: true });
}

/** Said once. Settings › Notifications still has it. */
export function leaveNotifications(): void {
  try {
    localStorage.setItem(LEFT_KEY, "1");
  } catch {
    // Without storage it is asked again at the next launch.
  }
  useNotifyAsk.setState({ due: false });
}

export async function allowNotifications(): Promise<void> {
  if (useNotifyAsk.getState().asking) return;
  useNotifyAsk.setState({ asking: true });
  try {
    setNotificationAccessCache(await notificationRequestAccess());
    useNotifyAsk.setState({ due: false });
  } catch (e) {
    pushErrorToast("macOS didn't answer about notifications", e, { then: "They are still off. Try again." });
  } finally {
    useNotifyAsk.setState({ asking: false });
  }
}
