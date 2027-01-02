import { useEffect, useRef } from "react";
import { giveBackTo } from "../../lib/hiddenFocus";

/** The title of the page `from` is in, where the keyboard can land. */
export function titleBy(from: Element | null | undefined): HTMLElement | null {
  const title = from?.closest("section")?.querySelector<HTMLElement>("h2") ?? null;
  title?.setAttribute("tabindex", "-1");
  return title;
}

/** Stop goes once the team has stopped, and the keyboard with it: it lands on
 *  the title, which says what happened. Not on the button that takes its
 *  place: a second press would undo the first. */
export function useStopPress(there: boolean): (e: { currentTarget: Element }, sent: Promise<boolean>) => void {
  const page = useRef<Element | null>(null);
  useEffect(() => {
    if (there || !page.current) return;
    const title = titleBy(page.current);
    page.current = null;
    giveBackTo(title);
  }, [there]);
  return (e, sent) => {
    page.current = e.currentTarget.closest("section");
    // It didn't go through: a stop that comes later isn't this press's.
    void sent.then((went) => { if (!went) page.current = null; });
  };
}
