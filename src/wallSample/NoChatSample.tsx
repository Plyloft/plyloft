// Dev only: what has no chat (card 2.12), in the whole window.
// `?screen=nochat&projects=1|12`; `&page=wall` for the project's Wall with
// several projects; `&notice` (`&notices`: more than one), `&many` (areas), `&menu`; `&design=lists`, the drawing not chosen.
import { useEffect } from "react";
import { SidebarSlot } from "../components/SidebarSlot";
import { WorkspaceSidebar } from "../components/WorkspaceSidebar";
import { ModeHeader } from "../components/ModeHeader";
import { ProjectsBoard } from "../components/projectsPage/ProjectsPage";
import { WallButton, WallRow, WallRows, WallSurface } from "../components/wall";
import { WallBox } from "../components/wallPage/WallBox";
import { WallBoard } from "../components/wallPage/WallBoard";
import { forYou, release, useWallNotices, WallIdeas, WallNoticeLine } from "../components/wallPage/WallNoChat";
import type { InboxEvent, ReleaseScope } from "../ipc";
import type { ProjectTile } from "../lib/wallProjects";
import { forYouRows, ideasOf, releaseTile } from "../lib/wallNoChat";
import { openProjects, useProjectsPage } from "../store/projectsPage";
import { useReleaseScopes } from "../store/releaseScopeStore";
import { useErrorBlocks } from "../store/errorBlockStore";
import { useInbox } from "../store/inboxStore";
import { seedSidebar } from "./SidebarSample";
import { sampleTiles } from "./WallPageSample";
import { useWorkspaces } from "../store/workspaceStore";

const row = (id: string, kind: InboxEvent["kind"], title: string, over: Partial<InboxEvent> = {}): InboxEvent => ({ id, kind, group: "needs_you", workspaceId: "w", workspaceName: "Notes app", cardId: null, runId: null, title, detail: null, url: null, at: 1, seenAt: null, seenEligible: true, ...over });
const EVENTS = [
  row("s", "skill_needs_ok", "Release checklist needs your OK"),
  row("p", "team_plugin_refused", "Codex doesn't get the team's review-tools skills"),
  row("i", "next_improvement_ideas", "Next improvement: 3 ideas", { group: "news" }),
];
const scope = (over: Partial<ReleaseScope> = {}) => ({ workspaceId: "w", area: null, name: null, targetBranch: "main", sinceTag: "v1.4.0", cardsTotal: 4, otherTotal: 2, readyCardIds: [], refusal: null, inFlight: null, countProblem: null, ...over }) as ReleaseScope;

export function seedNoChat(projects: number, onWall: boolean, few: boolean): void {
  seedSidebar(projects, true, false, false);
  const { feed } = useInbox.getState();
  useInbox.setState({ feed: { ...feed!, events: [...feed!.events, ...EVENTS.filter((e) => !few || e.id !== "p")] } });
  useReleaseScopes.setState({ byWorkspace: { w: { scopes: [scope()], failed: false } }, read: async () => {} });
  if (projects > 1 && !onWall) openProjects();
}

const STATES: ProjectTile["tile"][] = [
  { name: "Notes app", state: "needs-you", ai: "2 need you", say: "Sign-in page: Should people stay signed in after they close the browser?" },
  { name: "Shop", state: "needs-you", ai: "1 needs you", say: "Checkout: Checks failed" },
  { name: "", state: "working", stateWords: "Working · 2 chats" },
  { name: "", state: "quiet", stateWords: "3 paused" },
  { name: "", state: "quiet", stateWords: "Nothing running" },
];

/** The Board's own words, from a setup not shared and a folder left behind. */
function SampleNotices({ many }: { many: boolean }) {
  useEffect(() => {
    useWorkspaces.setState((s) => ({ workspaces: s.workspaces.map((w) => ({ ...w, kanbanSyncMode: "githubIssues" })) }));
    if (many) useErrorBlocks.setState({ byWorkspace: { w: { localState: { branch: "main", outcome: { kind: "dirty", behind: 4 }, folder: { branch: "main", newer: 4, changedCount: 2, changedPaths: ["notes.ts", "app.css"], headAt: 1_797_000_000, head: "4f2c1aa", path: "/Users/me/notes-app" } } } } as never });
  }, [many]);
  return <WallNoticeLine workspaceId="w" notices={useWallNotices("w", [])} />;
}

export function NoChatSample({ lists, notice, notices }: { lists: boolean; notice: boolean; notices: boolean }) {
  const feed = useInbox((s) => s.feed);
  const projects = useWorkspaces((s) => s.workspaces);
  const page = useProjectsPage((s) => s.open);
  const rows = forYouRows(feed);
  const ideas = ideasOf(feed, "w");
  const tile = releaseTile(useReleaseScopes((s) => s.byWorkspace.w?.scopes ?? null), null)!;
  const many = projects.length > 1;
  useEffect(() => void (document.body.dataset.ready = "yes"), []);
  const board = page ? (
    <ProjectsBoard first={lists ? null : forYou(rows, true)} tiles={projects.map((w, i) => ({ id: w.id, tile: { ...(STATES[i] ?? STATES[4]), name: w.name } }))} onOpen={() => {}} />
  ) : (
    <WallBoard label="Chats and cards" tiles={sampleTiles(6)} onOpen={() => {}} first={lists || many ? null : forYou(rows, false)} last={lists ? null : release("w", tile)} />
  );
  return (
    <div className="ws-shell-body center-stage" style={{ height: "100vh", display: "flex" }}>
      <SidebarSlot>{(onNavigate) => <WorkspaceSidebar env={null} onNavigate={onNavigate} />}</SidebarSlot>
      <div className="center-mode-host center-mode-wall" style={{ flex: 1, minWidth: 0, position: "relative" }}>
        <WallSurface>
          {page ? <ModeHeader mode={null} label="Projects" unscoped actions={<WallButton>Add a project</WallButton>} /> : <div className="wall-page-bar"><ModeHeader mode="wall" workspaceId="w" title={null} /></div>}
          <div className="wall-page"><div className="wall-page-tiles">
            {notice && !page && <SampleNotices many={notices} />}
            {lists && (
              <div style={{ padding: "0 16px 32px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 32 }}>
                {[["For you", rows.map((r) => [r.title, "Open"])], ["Also", [["Notes app: 4 cards and 2 other changes on main since v1.4.0", "Release…"], ["Notes app: 3 ideas", "Look at the ideas"]]]].map(([name, its]) => (
                  <section key={name as string}><h3>{name as string}</h3><WallRows label={name as string}>{(its as string[][]).map(([l, v]) => <WallRow key={l} label={l} value={v} onPress={() => {}} />)}</WallRows></section>
                ))}
              </div>
            )}
            <div className="wall-board-scroll">
              {board}
              {!lists && !page && <WallIdeas rows={ideas} />}
            </div>
            {!page && <WallBox workspaceId="w" usual="claude" />}
          </div></div>
        </WallSurface>
      </div>
    </div>
  );
}
