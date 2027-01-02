import { useEffect } from "react";
import { visibleModalOpen } from "../../lib/visibleModal";
import { hasProjects, openProjects } from "../../store/projectsPage";
import { setupIsOpen } from "../../store/setupStore";
import { useUi } from "../../store/uiStore";

/** Esc there is the program's, or the field's. */
const TAKES_ESC = 'input, textarea, select, .xterm, .cm-editor, [role="menu"], [contenteditable]:not([contenteditable="false"])';

/** Esc on a project's Wall goes back to Projects, unless it is somebody
 *  else's. `on`: false while a chat is open there, which Esc closes first. */
export function useEscToProjects(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || !hasProjects() || setupIsOpen() || visibleModalOpen() || useUi.getState().settingsOverlayOpen) return;
      if (e.target instanceof Element && e.target.closest(TAKES_ESC)) return;
      openProjects();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [on]);
}
