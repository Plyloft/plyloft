import { useEffect, useLayoutEffect, useReducer, useRef } from "react";

// What moves the page waits for the press in course: leaving a field saves it,
// and a row that went away at once took the button from under the mouse.
let held = false;
let timer: number | undefined;
const waiting = new Set<() => void>();

function over() {
  window.clearTimeout(timer);
  // The click comes right after the release, and finds what was pressed.
  timer = window.setTimeout(() => {
    held = false;
    for (const draw of [...waiting]) draw();
  });
}
if (typeof window !== "undefined") {
  const on = (type: string, run: (e: PointerEvent) => void) => window.addEventListener(type, run as (e: Event) => void, true);
  on("pointerdown", (e) => {
    if (e.button !== 0) return;
    window.clearTimeout(timer);
    held = true;
  });
  on("pointerup", over);
  // What the click itself opens is drawn with it.
  on("click", () => void (held = false));
  // A release nobody hears: taken by a drag, or outside the window.
  on("pointercancel", over);
  on("dragend", over);
  on("blur", (e) => void (e.target === e.currentTarget && held && over()));
  on("pointermove", (e) => void (held && e.buttons === 0 && over()));
}

/** `value`, but while the mouse is down what was drawn before the press. Only
 *  for what is drawn: what a press does reads the value itself. */
export function useSteady<T>(value: T): T {
  const drawn = useRef(value);
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const shown = held ? drawn.current : value;
  useLayoutEffect(() => void (drawn.current = shown));
  useEffect(() => {
    if (shown === value) return;
    // Released since it was drawn.
    if (!held) return draw();
    waiting.add(draw);
    return () => void waiting.delete(draw);
  });
  return shown;
}
