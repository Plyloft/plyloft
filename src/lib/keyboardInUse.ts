/** Keys that move or press. Writing isn't using the keyboard to go around. */
const GOES = /^(Tab|Enter|Escape| |Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/;

/** `data-keyboard` on the page while the last thing used was the keyboard, not
 *  the mouse. Returns what stops it. */
export function watchKeyboard(root: HTMLElement = document.documentElement): () => void {
  const key = (e: KeyboardEvent) => {
    if (GOES.test(e.key)) root.toggleAttribute("data-keyboard", true);
  };
  const mouse = () => root.toggleAttribute("data-keyboard", false);
  window.addEventListener("keydown", key, true);
  window.addEventListener("pointerdown", mouse, true);
  return () => {
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("pointerdown", mouse, true);
  };
}
