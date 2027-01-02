// Dev only: the sidebar with the Wall on, beside an invented project's Wall.
// `?screen=sidebar&projects=1|12`, `&rename` for the sheet, and `&off` for today's.
import { SidebarSlot } from "../components/SidebarSlot";
import { WorkspaceSidebar } from "../components/WorkspaceSidebar";
import { useAllSkills } from "../store/allSkillsStore";
import { useInbox } from "../store/inboxStore";
import { useKanban } from "../store/kanbanStore";
import { useSettings } from "../store/settingsStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces } from "../store/workspaceStore";
import { ProjectsBoard } from "../components/projectsPage/ProjectsPage";
import { WallSurface } from "../components/wall";
import { WallPageSample } from "./WallPageSample";

const NAMES = ["Notes app", "Shop", "Help centre", "Booking calendar", "Photo archive", "Newsletter", "Weather widget", "Budget sheet", "Recipe book", "Travel diary", "Podcast site", "Garden planner"];

export function seedSidebar(projects: number, wall: boolean, rename: boolean, twins: boolean): void {
  useWorkspaces.setState({ workspaces: NAMES.slice(0, projects).map((name, i) => ({ id: i ? `w${i}` : "w", name: twins && i === 1 ? NAMES[0] : name, cwd: twins ? ["~/code/notes-app", "~/old/notes-app-2025"][i] ?? `/w${i}` : `/w${i}`, createdAt: 1, lastOpenedAt: 12 - i, openFiles: [], activeFile: null })), activeId: "w", loaded: true });
  useSettings.setState((s) => ({ settings: { ...s.settings, behavior: { ...s.settings.behavior, wall } } }));
  useUi.setState({ centerMode: { w: wall ? "wall" : "terminals" }, renameWorkspaceRequest: rename ? "w" : null });
  const at = Date.now() - 60_000;
  const chat = (id: string, workspaceId: string, label: string) => ({ id, workspaceId, kind: "claude", ptyId: `p-${id}`, label, cwd: "/w", startedAt: at, status: "running", pendingClose: false, expanded: false, lastOutputAt: at, promptBoxIdle: true, submittedAt: at - 30_000, readiness: { lastOutputAt: at, matcherIdle: true, leftReadyAt: at - 30_000 } });
  const of = (...tiles: ReturnType<typeof chat>[]) => ({ tiles, expandedTileId: null });
  useTiles.setState({ byWorkspace: { w: of(chat("a", "w", "Sign-in page"), chat("b", "w", "Broken links")), ...(projects > 1 ? { w1: of(chat("c", "w1", "Checkout")) } : {}) } } as never);
  useKanban.setState({ byWorkspace: {} });
  useAllSkills.setState({ attention: 3 });
  const waits = (id: string, workspaceId: string) => ({ id, kind: "card_failed", group: "needs_you", workspaceId, workspaceName: "", cardId: id, runId: null, title: id, detail: null, url: null, at, seenAt: null, seenEligible: true });
  useInbox.setState({ feed: { generatedAt: at, windowDays: 28, events: projects > 1 ? [waits("x", "w"), waits("y", "w1")] : [waits("x", "w")], costRollup: [], eligibilityProof: {} } } as never);
}

/** `&twins`: Projects, with a name twice. */
const TWINS = [
  { id: "w", tile: { name: "Notes app", detail: "~/code/notes-app", state: "needs-you", ai: "1 needs you", say: "Sign-in page: Should people stay signed in after they close the browser?" } },
  { id: "w1", tile: { name: "Notes app", detail: "~/old/notes-app-2025", state: "working", stateWords: "Working · 2 chats" } },
  { id: "w2", tile: { name: "Shop", state: "quiet", stateWords: "No chats open" } },
] as const;

export function SidebarSample({ twins }: { twins: boolean }) {
  return (
    <div className="ws-shell-body" style={{ height: "100vh", display: "flex" }}>
      <SidebarSlot>{(onNavigate) => <WorkspaceSidebar env={null} onNavigate={onNavigate} />}</SidebarSlot>
      <div style={{ flex: 1, minWidth: 0 }}>
        {twins ? <WallSurface><ProjectsBoard tiles={TWINS} onOpen={() => {}} /></WallSurface> : <WallPageSample count={6} />}
      </div>
    </div>
  );
}
