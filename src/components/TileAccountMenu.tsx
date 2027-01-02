import { useEffect, useRef, type RefObject } from "react";
import { createPortal } from "react-dom";
import { MenuList, type MenuItem } from "./ux";

/**
 * 1.180.0 (E5): the menu under a Claude tile's account chip — S2 at its top,
 * then one Continue on {name} per other account (`lib/continueOn.ts`). The
 * tile clips what overflows it, so the menu is drawn over the page, at the
 * chip's place (the same list, keyboard and placement as every ⋯ menu). A
 * press outside the menu and the chip closes it.
 */
export function TileAccountMenu({
  anchor,
  items,
  label,
  trigger,
  onClose,
  page,
}: {
  /** The chip's box when the menu opened. */
  anchor: DOMRect;
  items: MenuItem[];
  label: string;
  trigger: RefObject<HTMLElement | null>;
  onClose: (refocus: boolean) => void;
  /** Which list it shows, for a menu that has more: another starts from its first row. */
  page?: string;
}) {
  const root = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    function onDown(e: PointerEvent) {
      const node = e.target as Node;
      if (root.current?.contains(node) || trigger.current?.contains(node)) return;
      onClose(false);
    }
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [onClose, trigger]);
  return createPortal(
    <span
      ref={root}
      className="ux-more"
      // A fixed box is its own stacking context: without the menu's level
      // here, the terminal's see-through layers (xterm's z-indexed canvases)
      // lie over the list and take the mouse's press (W2 walk, 2026-12-03).
      style={{
        position: "fixed",
        top: anchor.top,
        left: anchor.left,
        width: anchor.width,
        height: anchor.height,
        zIndex: "var(--z-menu)",
      }}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <MenuList key={page} items={items} label={label} onClose={onClose} />
    </span>,
    document.body,
  );
}
