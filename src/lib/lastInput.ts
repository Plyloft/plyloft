/** What the person touched last. Nothing of what is typed is kept. */
let last: "mouse" | "keys" = "keys";
let enter = false;

if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", () => { last = "mouse"; enter = false; }, { capture: true, passive: true });
  window.addEventListener("keydown", (e) => { last = "keys"; enter = e.key === "Enter" && !e.shiftKey; }, { capture: true, passive: true });
}

export const lastInput = () => last;
/** It was Enter: the next one may be for the same button, gone by now. */
export const lastWasEnter = () => enter;
