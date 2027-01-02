import { notificationAccess, type NotificationAccess } from "../ipc";

/**
 * QoL 1.168 (Challenger 3): the system's notification permission as Plyloft
 * last read it (`notification_access`). The Windows plugin handoff alone
 * cannot prove system access. Only arm a click when access is confirmed.
 * Read at start, when the window comes to the front, and by the notification
 * row (Setup, Settings).
 */
let cached: NotificationAccess | null = null;

export function notificationsAllowed(): boolean {
  return cached === "allowed";
}

/** macOS was never asked. Windows always answers otherwise. */
export function notificationsNotAsked(): boolean {
  return cached === "not-asked";
}

export function setNotificationAccessCache(access: NotificationAccess | null): void {
  cached = access;
}

export function refreshNotificationAccess(): Promise<NotificationAccess | null> {
  return notificationAccess()
    .then((a) => {
      cached = a;
      return a;
    })
    .catch(() => {
      cached = null;
      return null;
    });
}
