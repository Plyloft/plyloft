import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type ReactNode, type RefObject } from "react";

/** How long the pointer rests on the words before the box opens. */
const REST = 350;

/**
 * Card 6.4: the whole sentence of a row that says its explanation in one line
 * (`RowBriefContext`). It opens while the pointer rests on the line or the
 * keyboard is in the row, over what is below: the row never changes height,
 * and the box takes no press. Esc closes it, before the surface hears it.
 */
export function useRowWhole(on: boolean, row: RefObject<HTMLElement | null>, says = "") {
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const stop = () => window.clearTimeout(timer.current);
  useEffect(() => stop, []);
  // A row that says something else for a while (a change, an error) hears no
  // one leave it: the box doesn't come back by itself after that.
  useEffect(() => {
    if (on) return;
    stop();
    setOpen(false);
  }, [on]);
  // Words that arrive while the keyboard is in the row are seen whole at once.
  useLayoutEffect(() => {
    if (says && row.current?.querySelector(":focus-visible")) setOpen(true);
  }, [says, row]);
  const shown = on && open;
  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => {
      // An open menu of the row hides the box, and Esc is the menu's.
      if (e.key !== "Escape" || row.current?.querySelector('[aria-expanded="true"]')) return;
      // Nor is it the box's while the keyboard is in a sheet over the page.
      const sheet = document.activeElement?.closest('[role="dialog"]');
      if (sheet && !sheet.contains(row.current)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [shown, row]);
  return {
    shown,
    hint: {
      onPointerEnter: () => {
        stop();
        timer.current = window.setTimeout(() => setOpen(true), REST);
      },
      onPointerLeave: () => {
        stop();
        if (!row.current?.querySelector(":focus-visible")) setOpen(false);
      },
    },
    row: {
      onFocus: (e: FocusEvent<HTMLElement>) => {
        if (e.target.matches(":focus-visible")) setOpen(true);
      },
      onBlur: (e: FocusEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      },
    },
  };
}

/** Under the row, or over it where the window ends or a notice about the row
 *  is under it. */
export function RowWhole({ over = false, children }: { over?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  useLayoutEffect(() => {
    setUp((box.current?.getBoundingClientRect().bottom ?? 0) > window.innerHeight);
  }, []);
  return (
    <div ref={box} className={up || over ? "ux-row-whole ux-row-whole--up" : "ux-row-whole"} aria-hidden="true">
      {children}
    </div>
  );
}
