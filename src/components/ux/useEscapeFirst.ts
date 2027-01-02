import { useEffect, useRef, type RefObject } from "react";

/**
 * Esc for a part of a surface that must answer it before the surface
 * does: an open menu closes, a filled search field clears. The dialog stack
 * (lib/dialogFocus) listens on `document` in the capture phase, so this
 * listens one step earlier, on `window`, and only while focus is inside
 * `root`.
 *
 * `orNowhere`: also while focus is on nothing. On a Mac a button pressed with
 * the mouse takes no focus, so a menu used with the mouse has it nowhere.
 * Never for a part of a workspace that isn't shown.
 */
export function useEscapeFirst(
  active: boolean,
  root: RefObject<HTMLElement | null>,
  onEscape: () => void,
  orNowhere = false,
): void {
  const handler = useRef(onEscape);
  handler.current = onEscape;
  useEffect(() => {
    if (!active) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      const el = root.current;
      if (!el) return;
      const at = document.activeElement;
      const nowhere = orNowhere && (!at || at === document.body) && getComputedStyle(el).visibility !== "hidden";
      if (!nowhere && !el.contains(at)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      handler.current();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active, root, orNowhere]);
}
