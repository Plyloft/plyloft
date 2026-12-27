// What Connect doesn't do on Windows, in the same words wherever it is said.

/** Plyloft can't tell which program really runs there (`compatibility/windows.rs`). */
export const WINDOWS_BY_HAND = "A chat inside WSL, or one that starts through a program Plyloft doesn’t know, works by copy and paste.";
/** Claude's own mailbox asks there for a token Plyloft doesn't have (`wake.rs`). */
export const WINDOWS_NO_NOTICES = "Wake notices for reviews are on Mac only.";

/** Said only while an installed version isn't proved there (`asksTrial`). */
export function windowsTrial(asks: string[] = []): string {
  const names = asks.map((p) => (p === "Claude" ? "Claude Code" : p));
  if (!names.length) return "";
  return `Connect hasn’t been proved yet with your version of ${names.join(" and ")}. In each workspace it asks you to try ${
    names.length > 1 ? "them" : "it"
  }, again after every restart of Plyloft: select the chat on the canvas. `;
}
