import type { MouseEvent } from "react";
import { mod } from "../../lib/platform";

/** ⌘-click (Ctrl on Windows) puts what was pressed beside the open chats;
 *  where there is nothing to put there it is a plain press. */
export const addsBeside = (open: (el: Element) => boolean) => (e: MouseEvent) => {
  if (!mod(e) || !(e.target instanceof Element) || !open(e.target)) return;
  e.preventDefault();
  e.stopPropagation();
};
