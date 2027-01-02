import { useRef, useState, type KeyboardEvent, type SyntheticEvent } from "react";
import { useSteady } from "../hooks/useSteady";
import { lastWasEnter } from "./lastInput";

/** Under the field whose Enter was held. */
export const ENTER_HELD = "Not sent: this text was already here. Press an arrow key or click in it first.";

/** What the person's last press chose by itself, as a selector: a chat's tile,
 *  the chat of a card. Its Enter is never held. */
let chosen: string | null = null;
if (typeof window !== "undefined") {
  const anew = { capture: true, passive: true };
  window.addEventListener("pointerdown", () => { chosen = null; }, anew);
  // Held down it is still the press that chose it.
  window.addEventListener("keydown", (e) => { if (!e.repeat) chosen = null; }, anew);
}
export const noteChosen = (selector: string): void => { chosen = selector; };

const MODIFIERS = new Set(["Meta", "Control", "Shift", "Alt", "AltGraph", "CapsLock", "Fn"]);

/**
 * For a field that sends with Enter. When Plyloft puts the keyboard in it after
 * an Enter (something was closed, a page came back), the next Enter may still be
 * for what is gone, and would send a message left half written: it waits for a
 * key of the person's or a press in the field, and a line says why.
 * `something`: there is something to send.
 */
export function useHeldEnter(something: boolean) {
  /** The text the keyboard found there; null: nothing is held. */
  const waits = useRef<string | null>(null);
  const [said, setSaid] = useState(false);
  // It goes with a press of the mouse: what is under it stays there till then.
  const held = useSteady(said && something);
  const free = () => {
    waits.current = null;
    setSaid(false);
  };
  return {
    /** An Enter was held: say `ENTER_HELD`. */
    held,
    /** First in the field's own `onKeyDown`. True: that Enter does nothing. */
    holds: (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      // Kept down, it is one press: what it opened isn't sent by it.
      if (e.key === "Enter" && !e.shiftKey && e.repeat && something) {
        e.preventDefault();
        return true;
      }
      if (waits.current === null || MODIFIERS.has(e.key)) return false;
      if (e.key !== "Enter" || e.shiftKey || !something || e.currentTarget.value !== waits.current) {
        free();
        return false;
      }
      e.preventDefault();
      setSaid(true);
      return true;
    },
    field: {
      onFocus: (e: SyntheticEvent<HTMLTextAreaElement>) => {
        waits.current = something && lastWasEnter() && !(chosen && e.currentTarget.closest(chosen)) ? e.currentTarget.value : null;
      },
      onBlur: free,
      onPointerDown: free,
    },
  };
}
