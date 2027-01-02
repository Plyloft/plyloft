import { useEffect, useRef, useState } from "react";
import type { ShellEnvInfo } from "../../ipc";
import { useNeedsYou, useNow } from "../../hooks/useNeedsYou";
import { useSharedFolders } from "../../hooks/useSharedFolders";
import { useBoardReadOnly, useReleaseTile } from "../../hooks/useReleaseTile";
import { pickerAreas } from "../../lib/areaPicker";
import { COPIES_TITLE } from "../../lib/copyWords";
import { slows } from "../../lib/machineLoad";
import { machineWords } from "../../lib/platform";
import { boardReleaseItem } from "../../lib/releaseSheet";
import { shortcutKeys, type ShortcutId } from "../../lib/shortcuts";
import { navDestination, type NavDestinationId } from "../../lib/sidebarNav";
import { ADD_PROJECT_LABEL, useAddProject } from "../../store/addProjectStore";
import { askArchive, openArchived, useArchive } from "../../store/archiveStore";
import { useAllSkills } from "../../store/allSkillsStore";
import { useAreasView, useCurrentArea } from "../../store/areaStore";
import { openWallCopies } from "../../store/wallCopies";
import { openRelease } from "../../store/projectRelease";
import { useReleaseScopes, useScopesReading } from "../../store/releaseScopeStore";
import { useWallOpen } from "../../store/wallOpen";
import { TEAM_BOARD_READ_ONLY_MESSAGE } from "../../lib/teamGateCardWrites";
import { openProjects, useFirstShown, useHasProjects, useProjectsPage } from "../../store/projectsPage";
import { useLoadList, useMachineLoad } from "../../store/machineLoadStore";
import { useQuickTour } from "../../store/quickTourStore";
import { useTutorialRuntime } from "../../store/tutorialStore";
import { effectiveCenterMode, goToCenterMode, openLibraryPage, useUi, type CenterMode } from "../../store/uiStore";
import { useWorkspaces, type Workspace } from "../../store/workspaceStore";
import { OPEN_PALETTE_EVENT, SidebarStatusRows, useShipBatchRow } from "../SidebarFootRows";
import { HelpMenu } from "../tutorial/HelpMenu";
import { useDoctor } from "../../store/doctorStore";
import { orchestratorMenuItem, useOrchestratorHere } from "./Orchestrator";
import { Icon, MoreMenu } from "../ux";
import { WallButton, WallPlace, WallGroup } from "../wall";
import { WallShow } from "./WallShow";
import "./wallSidebar.css";
import { RemoveProjectSheet, RenameProjectSheet } from "./ProjectSheets";

const KEYS: Partial<Record<NavDestinationId, ShortcutId>> = {
  search: "palette",
  inbox: "modeInbox",
  history: "modeHistory",
  board: "modeBoard",
  code: "modeCode",
  terminals: "modeTerminals",
  library: "modeLibrary",
  settings: "settings",
};

/**
 * The sidebar while the Wall is on (`behavior.wall`): the level above
 * (Projects), who waits (Inbox), the open project with its places, and one
 * quiet row for the rest. A chat is on the Wall and a project on Projects:
 * neither is listed again here. Its words and tour anchors are
 * `NAV_DESTINATIONS`', as today's sidebar's.
 */
export function WallSidebar({ env, onNavigate }: { env: ShellEnvInfo | null; onNavigate?: () => void }) {
  const active = useWorkspaces((s) => s.workspaces.find((w) => w.id === s.activeId) ?? null);
  // A card opened from the Wall is still at the Wall.
  const centre = useUi((s) => (active && s.cardFrom[active.id]?.mode) || effectiveCenterMode(s.centerMode, active?.id ?? null));
  const allSkillsOpen = useUi((s) => s.allSkillsOpen);
  const projectsOpen = useProjectsPage((s) => s.open);
  const hasProjects = useHasProjects();
  const first = useFirstShown();
  const skills = useAllSkills((s) => s.attention);
  const waiting = useNeedsYou(useNow()).total;
  const ready = useShipBatchRow(onNavigate);
  const [more, setMore] = useState(false);
  // A tour points at places behind More, too.
  const guided = useTutorialRuntime((s) => s.panelOpen);
  const quick = useQuickTour((s) => s.quick != null);
  const touring = guided || quick;
  const byTour = useRef(false);
  const open = useRef(more);
  open.current = more;
  useEffect(() => {
    if (!touring || open.current) return;
    byTour.current = true;
    setMore(true);
    // Its end closes what it opened, unless the person has pressed More since.
    return () => {
      if (byTour.current) setMore(false);
      byTour.current = false;
    };
  }, [touring]);

  const here: NavDestinationId | null = projectsOpen ? "projects" : allSkillsOpen ? "all-skills" : active ? (centre === "activity" ? "history" : centre) : null;
  // On the Wall the release has a tile, which counts these too. A tour points
  // at the row.
  const chatOpen = useWallOpen((s) => (active && s.byWorkspace[active.id]?.length) || 0) > 0;
  const tile = useReleaseTile(active?.id ?? null) !== null && here === "wall" && !chatOpen && !touring;
  const batch = tile ? null : ready;
  const go = (does: () => void) => () => {
    does();
    onNavigate?.();
  };
  const place = (id: NavDestinationId, does: () => void, { keys, ...over }: { count?: number; needsYou?: boolean; disabled?: boolean; title?: string; keys?: boolean } = {}) => {
    const { label, tour } = navDestination(id);
    const key = KEYS[id];
    return <WallPlace key={id} label={label} tour={tour} current={here === id} title={key && `${label} (${shortcutKeys(key)})`} note={keys && key ? shortcutKeys(key) : undefined} onPress={go(does)} {...over} />;
  };
  const mode = (id: NavDestinationId, to: CenterMode, over = {}) => place(id, () => active && goToCenterMode(active.id, to), { disabled: !active, ...over });

  // Its row stands at the foot while the computer is slow; else the list is
  // here, and the keyboard comes back when it closes.
  const slow = useMachineLoad((s) => slows(s.load));
  const listed = useLoadList((s) => s.asked);
  const computer = useRef<HTMLButtonElement>(null);
  const moreRow = useRef<HTMLButtonElement>(null);
  const wasListed = useRef(listed);
  useEffect(() => {
    if (wasListed.current && !listed && document.activeElement === document.body) (computer.current ?? moreRow.current)?.focus();
    wasListed.current = listed;
  }, [listed]);

  const rest = [
    active && mode("terminals", "terminals"),
    active && mode("library", "library"),
    mode("history", "activity"),
    place("all-skills", () => useUi.getState().setAllSkillsOpen(true), { count: skills, title: machineWords("All skills: every skill on this Mac, and where each one is used") }),
    slow ? null : <WallPlace key="this-computer" ref={computer} label="This computer" onPress={() => useLoadList.setState({ asked: true })} />,
  ].filter((r) => r !== null);

  return (
    <>
      {/* On the first screen there is nowhere to go yet. */}
      {!first && <nav className="wall-sidebar-nav" aria-label="Navigation">
        <WallGroup>
          {place("search", () => window.dispatchEvent(new Event(OPEN_PALETTE_EVENT)), { keys: true })}
          {hasProjects && place("projects", openProjects)}
          {mode("inbox", "inbox", { count: waiting, needsYou: true })}
        </WallGroup>
        {/* Out of what scrolls, which would cut their menus. */}
        {active && (
          <WallGroup>
            <ProjectHead project={active} releases={ready !== null} onNavigate={onNavigate} />
            <WallShow workspaceId={active.id} onWall={here === "wall"} />
          </WallGroup>
        )}
        <div className="wall-sidebar-places">
          {active ? (
            <WallGroup label={active.name}>
              {mode("wall", "wall")}
              {mode("board", "board")}
              {mode("code", "code")}
            </WallGroup>
          ) : (
            <WallGroup>
              <WallPlace label={ADD_PROJECT_LABEL} onPress={go(() => useAddProject.getState().openAddProject())} />
            </WallGroup>
          )}
          <WallGroup>
            <WallPlace
              ref={moreRow}
              label="More"
              quiet
              expanded={more}
              count={more ? 0 : skills}
              onPress={() => {
                byTour.current = false;
                setMore(!more);
              }}
            />
            {/* Closed, it still shows the place the person is on. */}
            {more ? rest : rest.filter((r) => r.key === here)}
          </WallGroup>
        </div>
      </nav>}
      <div className="wall-sidebar-foot">
        <SidebarStatusRows env={env} onNavigate={onNavigate} onlySlow />
        {batch && <WallPlace label={batch.label} title={batch.title} tour={navDestination("ship-batch").tour} onPress={batch.open} />}
        <div className="wall-sidebar-last">
          {place("settings", () => useUi.getState().setSettingsOverlayOpen(true))}
          <HelpMenu onNavigate={onNavigate} trigger={({ ref, props, label, dot }) => <WallPlace ref={ref} menu={props} label={label} note={dot ? "New" : undefined} />} />
        </div>
      </div>
    </>
  );
}

/** *Release…*, word for word the Board's, read when the menu opens. */
function useReleaseItem(workspaceId: string) {
  const reading = useScopesReading(workspaceId);
  const areas = pickerAreas(useAreasView(workspaceId));
  const area = useCurrentArea(workspaceId);
  const readOnly = useBoardReadOnly(workspaceId);
  const { label, hint, off, areaId } = boardReleaseItem(reading, areas, area, Date.now());
  return {
    label,
    disabled: readOnly || off,
    hint: readOnly ? TEAM_BOARD_READ_ONLY_MESSAGE : off ? hint : undefined,
    onSelect: () => openRelease(areaId === undefined ? { workspaceId } : { workspaceId, areaId }),
  };
}

/** The open project's name, and what of it is nowhere else at one press:
 *  pages of today's first, then what is done to the project. `releases`: the
 *  sidebar or the Wall has the release already. */
function ProjectHead({ project, releases, onNavigate }: { project: Workspace; releases: boolean; onNavigate?: () => void }) {
  const [sheet, setSheet] = useState<{ does: "rename" | "remove"; project: Workspace } | null>(null);
  // ⌘K's Rename.
  const asked = useUi((s) => s.renameWorkspaceRequest);
  useEffect(() => {
    if (!asked) return;
    const its = useWorkspaces.getState().workspaces.find((w) => w.id === asked);
    useUi.getState().requestWorkspaceRename(null);
    if (its) setSheet({ does: "rename", project: its });
  }, [asked]);
  const close = () => setSheet(null);
  const rename = () => setSheet({ does: "rename", project });
  const folder = useSharedFolders().get(project.id);
  const archived = useArchive((s) => s.projects.length);
  const release = useReleaseItem(project.id);
  const orchestrator = useOrchestratorHere(project.id);
  const claude = useDoctor((s) => !!s.env?.claudePath);
  // On Projects it is at the top; with one project there is no such page.
  const hasProjects = useHasProjects();
  const to = (does: () => void) => () => {
    does();
    onNavigate?.();
  };
  return (
    <>
      <h2 className="wall-side-head">
        <span dir="auto" title={`${project.name}\n${project.cwd}`}>{project.name}</span>
        <MoreMenu
          label={`More for ${project.name}`}
          onOpen={() => void useReleaseScopes.getState().read(project.id)}
          trigger={({ ref, props, label }) => (
            <WallButton ref={ref} look="quiet" aria-label={label} title={label} onKeyDown={(e) => { if (e.key === "F2") { e.preventDefault(); rename(); } }} {...props}>
              <Icon name="more" />
            </WallButton>
          )}
          items={[
            ...(folder ? [{ heading: folder }] : []),
            { label: COPIES_TITLE, onSelect: to(() => openWallCopies(project.id)) },
            { label: "Instructions", onSelect: to(() => openLibraryPage(project.id, "instructions")) },
            { label: "Project settings", onSelect: to(() => useUi.getState().openSettingsSection("general", { workspaceId: project.id })) },
            ...(releases ? [] : [release]),
            ...orchestratorMenuItem(project.id, orchestrator, claude),
            "divider",
            ...(hasProjects ? [] : [{ label: `${ADD_PROJECT_LABEL}…`, onSelect: () => useAddProject.getState().openAddProject() }]),
            { label: "Rename…", onSelect: rename },
            { label: "Archive", onSelect: () => void askArchive(project) },
            // On Projects they are at the foot of the page.
            ...(archived > 0 && !hasProjects ? [{ label: `Archived projects (${archived})`, onSelect: openArchived }] : []),
            { label: "Remove…", danger: true, onSelect: () => setSheet({ does: "remove", project }) },
          ]}
        />
      </h2>
      {sheet?.does === "rename" && <RenameProjectSheet project={sheet.project} onClose={close} />}
      {sheet?.does === "remove" && <RemoveProjectSheet project={sheet.project} onClose={close} />}
    </>
  );
}
