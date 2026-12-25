import { expect, it } from "vitest";
import { tauri } from "./tauri";
import { sayRecoveredSettings, settingsRecoveredToast } from "../lib/settingsRecovered";
import { isPersistent, useToasts } from "../store/toastStore";

it("says once which settings were reset, where, and that the rest stayed", async () => {
  tauri().fixture("settings_recovered", { all: false, fields: ["terminals.scrollbackLines", "appearance"], keptAs: "/c/settings.json.broken-1" });
  await sayRecoveredSettings();
  const { toasts } = useToasts.getState();
  const toast = toasts[toasts.length - 1]!;
  expect(toast.title).toBe("Some settings went back to their defaults");
  // Until the person closes it: only it names the settings and the copy.
  expect(isPersistent(toast)).toBe(true);
  expect(toast.body).toMatch(/^Plyloft couldn't read them and kept all the others\. Look at Settings › .*Appearance.*Editor and terminals/);
  expect(toast.details).toContain("/c/settings.json.broken-1");
});

it("says nothing when nothing was lost, and all when all was", async () => {
  const before = useToasts.getState().toasts.length;
  tauri().fixture("settings_recovered", { all: false, fields: [], keptAs: "/c/x" });
  await sayRecoveredSettings();
  tauri().fixture("settings_recovered", null);
  await sayRecoveredSettings();
  expect(useToasts.getState().toasts).toHaveLength(before);
  expect(settingsRecoveredToast({ all: true, fields: [], keptAs: null }).title).toBe("Your settings went back to their defaults");
  expect(settingsRecoveredToast({ all: false, fields: ["editor.tabSize"], keptAs: "/c/x" }).title).toBe("A setting went back to its default");
});
