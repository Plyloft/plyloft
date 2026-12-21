import { afterEach, describe, expect, it, vi } from "vitest";
import { tauri } from "./tauri";
import { notificationsPermitted, sendNative } from "../lib/agentNotifier";
import { setPlatformForTests } from "../lib/platform";

// Windows: the notification plugin's page script reads "denied" until the
// permission is asked for, so Ply asks there (no prompt on the desktop). The
// Mac never prompts from here.
describe("notificationsPermitted", () => {
  afterEach(() => setPlatformForTests(null));

  it.each([true, false])("posts through the Mac notification center once, without a plugin fallback (accepted %s)", async (accepted) => {
    setPlatformForTests("mac");
    const legacy = vi.fn();
    vi.stubGlobal("Notification", Object.assign(legacy, { permission: "granted" }));
    try {
      tauri().fixture("notification_send", () => {
        if (!accepted) throw new Error("refused");
        return null;
      });
      expect(await sendNative("Connect", "Waiting")).toBe(accepted);
      expect(tauri().callsOf("notification_send").map(c => c.args)).toEqual([{ title: "Connect", body: "Waiting" }]);
      expect(tauri().callsOf("notification_request_access")).toHaveLength(0);
      expect(legacy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("asks on Windows when the plugin reads not granted", async () => {
    setPlatformForTests("windows");
    const requestPermission = vi.fn(async () => "granted" as const);
    const ok = await notificationsPermitted({ isPermissionGranted: async () => false, requestPermission });
    expect(ok).toBe(true);
    expect(requestPermission).toHaveBeenCalledOnce();
  });

  it("never asks on the Mac", async () => {
    setPlatformForTests("mac");
    const requestPermission = vi.fn(async () => "granted" as const);
    const ok = await notificationsPermitted({ isPermissionGranted: async () => false, requestPermission });
    expect(ok).toBe(false);
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("does not ask when already granted", async () => {
    setPlatformForTests("windows");
    const requestPermission = vi.fn(async () => "granted" as const);
    expect(await notificationsPermitted({ isPermissionGranted: async () => true, requestPermission })).toBe(true);
    expect(requestPermission).not.toHaveBeenCalled();
  });
});
