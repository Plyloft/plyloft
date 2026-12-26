// What Connect doesn't do on Windows, in the same words wherever it is said.

/** Plyloft can't tell which program really runs there (`compatibility/windows.rs`). */
export const WINDOWS_BY_HAND = "A Codex installed with npm, and anything inside WSL, works by copy and paste.";
/** Whether a stopped chat's prompt is empty hasn't been proved there. */
export const WINDOWS_NO_WAKING = "Plyloft can’t wake a stopped chat on Windows yet.";

/** Said only while an installed version isn't proved there (`asksTrial`). */
export function windowsTrial(asks: string[] = []): string {
  const names = asks.map((p) => (p === "Claude" ? "Claude Code" : p));
  if (!names.length) return "";
  return `Connect hasn’t been proved yet with your version of ${names.join(" and ")}. In each workspace it asks you to try ${
    names.length > 1 ? "them" : "it"
  }, again after every restart of Plyloft: select the chat on the canvas. `;
}
