import { create } from "zustand";
import { wallOn } from "../lib/settingsShape";
import { useProjectListTrouble } from "./projectListTrouble";
import { useSettings } from "./settingsStore";
import { effectiveCenterMode, notePlaceLeft, openCenterMode, placeOf, useUi } from "./uiStore";
import { useWorkspaces } from "./workspaceStore";

/**
 * Projects (the Wall): the page above every project's Wall, a
 * tile each. App-level, as All skills: it is drawn over the hosts, which stay
 * mounted, and choosing any place leaves it. With one project there is none.
 */
export const useProjectsPage = create<{ open: boolean }>(() => ({ open: false }));

const has = (workspaces: readonly unknown[], settings: Parameters<typeof wallOn>[0]) => workspaces.length > 1 && wallOn(settings);

/** There is a Projects page to go to: the Wall is on, with more than one project. */
export function useHasProjects(): boolean {
  const workspaces = useWorkspaces((s) => s.workspaces);
  return useSettings((s) => has(workspaces, s.settings));
}
export const hasProjects = (): boolean => has(useWorkspaces.getState().workspaces, useSettings.getState().settings);
/** Whether it is what the centre shows now. */
export function useFirstShown(): boolean {
  const first = useFirstScreen();
  return useUi((s) => {
    const mode = effectiveCenterMode(s.centerMode, null);
    return first && mode !== "inbox" && mode !== "activity" && !s.allSkillsOpen;
  });
}
/** With the Wall on and no project, the page is the first screen. Not before
 *  the list is read, nor when it couldn't be: there may be some. */
export function useFirstScreen(): boolean {
  const none = useWorkspaces((s) => s.loaded && s.workspaces.length === 0);
  const wall = useSettings((s) => s.loaded && wallOn(s.settings));
  const trouble = useProjectListTrouble((s) => s.trouble);
  return none && wall && !trouble;
}
/** With the Wall on, a project just added opens on its Wall. */
export const newProjectMode = (): "wall" | "board" => (wallOn(useSettings.getState().settings) ? "wall" : "board");
export const projectsShown = (): boolean => useProjectsPage.getState().open;

export function openProjects(): void {
  if (!hasProjects()) return;
  const ui = useUi.getState();
  ui.setAllSkillsOpen(false);
  if (!ui.gridVisible) ui.setGridVisible(true);
  useProjectsPage.setState({ open: true });
}

/** A press on a project: its Wall. */
export function openProjectWall(workspaceId: string): void {
  const { activeId, workspaces, setActive } = useWorkspaces.getState();
  if (!workspaces.some((w) => w.id === workspaceId)) return;
  if (activeId !== workspaceId) void setActive(workspaceId);
  openCenterMode(workspaceId, "wall");
}

const close = () => {
  if (!projectsShown()) return;
  notePlaceLeft({ mode: null, go: openProjects });
  useProjectsPage.setState({ open: false });
};
// Every way to a place sets a mode (the same one again included), chooses a
// project (the one already open included), or opens All skills.
useUi.subscribe((now, was) => {
  if (now.centerMode !== was.centerMode || (now.allSkillsOpen && !was.allSkillsOpen)) close();
});
useWorkspaces.subscribe((now, was) => {
  if (was.activeId && now.activeId !== was.activeId && !projectsShown()) notePlaceLeft(placeOf(was.activeId));
  if (now.chosen !== was.chosen || (was.activeId && now.activeId !== was.activeId) || !hasProjects()) close();
});
useSettings.subscribe(() => {
  if (!hasProjects()) close();
});

/** Plyloft opens here while the Wall is on; with one project, on its Wall.
 *  Once, when the projects and the settings are read, and not when something
 *  has already taken the person elsewhere. */
export function startOnProjects(): () => void {
  let stops: (() => void)[] = [];
  const stop = () => {
    stops.forEach((s) => s());
    stops = [];
  };
  const look = () => {
    const { workspaces, activeId, loaded } = useWorkspaces.getState();
    const { settings, loaded: read } = useSettings.getState();
    if (!loaded || !read) return;
    stop();
    const ui = useUi.getState();
    if (!wallOn(settings) || ui.allSkillsOpen || Object.keys(ui.centerMode).length > 0) return;
    if (workspaces.length > 1) openProjects();
    else if (activeId) openCenterMode(activeId, "wall");
  };
  stops = [useWorkspaces.subscribe(look), useSettings.subscribe(look)];
  look();
  return stop;
}
