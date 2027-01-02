import "./wallSettings/wallSettings.css";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { useBoundedHold } from "../hooks/useBoundedHold";
import { useProjectPageReads } from "../hooks/useProjectPageReads";
import { showKanbanBacking } from "../lib/adoption";
import { keptBranches } from "../lib/branchCleanup";
import { useDialogFocus } from "../lib/dialogFocus";
import { EMPTY_ARRAY } from "../lib/empties";
import { leavePage } from "../lib/leaveGuard";
import { planSearchFlags } from "../lib/planPage";
import { isWindows, modOnly, windowDragRegion } from "../lib/platform";
import type { Values } from "../lib/repositoryPage";
import { ELSEWHERE, currentValueOf, hiddenIndexes, visibleIndex, SETTINGS_INDEX } from "../lib/settingsIndex";
import { wallBrief } from "../lib/wallBrief";
import { flowOfLink } from "../lib/settingsNav";
import { NO_LANDING, absentRowNote, rowLanding, searchElsewhere, searchSettings, type ElsewhereEntry } from "../lib/settingsSearch";
import { shortcutKeys } from "../lib/shortcuts";
import { projectShareable } from "../lib/uxScope";
import { sheetAbove } from "../lib/visibleModal";
import {
  REMEMBERED,
  WALL_NAV,
  WALL_PAGES,
  searchWall,
  wallLink,
  wallMoveOf,
  wallParent,
  wallPath,
  wallReopen,
  type WallElsewhere,
  type WallMove,
  type WallPlace as Place,
  type WallResult,
} from "../lib/wallSettings";
import { useAccount, useTeamAllowed } from "../store/accountStore";
import { useDefinitionReading } from "../store/definitionReadStore";
import { openWhatsNew, useHelp } from "../store/helpStore";
import { useKanban } from "../store/kanbanStore";
import { startQuickTour } from "../store/quickTourStore";
import { closeSettingsFlow, useSettingsFlow, type SettingsFlowId } from "../store/settingsFlowStore";
import { useSettings } from "../store/settingsStore";
import { setupIsOpen } from "../store/setupStore";
import { useTeamModels } from "../store/teamModelsStore";
import { openGuide } from "../store/tutorialStore";
import { useUi } from "../store/uiStore";
import { openWallCopies } from "../store/wallCopies";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { useAdoptionStatus } from "./AdoptionBanner";
import { AreasPage } from "./settings/AreasPage";
import { RepositoryValues, openElsewhereFrom } from "./settingsSearchParts";
import { CBtn, EmptyState, FoundRow, Group, Icon, Page, ProjectShareableContext, Row, RowBriefContext, SearchField, Sheet, StatusLine } from "./ux";
import { WallButton, WallCrumbs, WallGroup, WallPlace, WallResults } from "./wall";
import { AccountPage } from "./wallSettings/AccountPage";
import { AdvancedPage } from "./wallSettings/AdvancedPage";
import { AiPage } from "./wallSettings/AiPage";
import { LookPage } from "./wallSettings/LookPage";
import { ProjectPage } from "./wallSettings/ProjectPage";
import { SharingPage } from "./wallSettings/SharingPage";
import { TeamPage } from "./wallSettings/TeamPage";
import { WallSettingsNavContext } from "./wallSettings/parts";

/** How long a row a search or a link landed on stays marked. */
const FOUND_MS = 2000;

/** One draft holds a project's page and the places inside it, so going from
 *  one to another asks nothing; Areas and Sharing have their own. */
const draftOf = (p: Place) => (p.page === "project" ? (p.sub === "areas" || p.sub === "sharing" ? p.sub : "project") : p.page);

/**
 * Card 6.4: Settings while the Wall is on. Five pages in the whole window, and
 * one more for each project, opened from the project's own menu. The rows, and
 * how they save, are today's pages': this surface only says where each one is
 * (`lib/wallSettings.ts`). Off the Wall, `SettingsOverlay` draws today's.
 */
export function WallSettings() {
  const setOpen = useUi((s) => s.setSettingsOverlayOpen);
  const flow = useSettingsFlow((s) => s.flow);
  useEffect(() => closeSettingsFlow, []);
  const [query, setQuery] = useState("");
  const searching = query.trim().length > 0;

  // ── Where the person is ───────────────────────────────────────────────
  const remembered = useSettings((s) => s.settings.windows?.settingsPage ?? null);
  const [place, setPlace] = useState<Place>(() => ({ page: wallReopen(remembered) }));
  const placeNow = useRef(place);
  placeNow.current = place;
  // Settings can open before the file that names the page has been read.
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) setPlace({ page: wallReopen(remembered) });
  }, [remembered]);
  const page = place.page;
  useEffect(() => {
    if (!moved.current || page === "project") return;
    const id = REMEMBERED[page];
    void useSettings
      .getState()
      .update((latest) =>
        latest.windows?.settingsPage === id ? latest : { ...latest, windows: { ...latest.windows, settingsPage: id } },
      )
      .catch((e) => console.warn("settings page not remembered:", e));
  }, [page]);

  // ── A row a search or a link landed on ────────────────────────────────
  const [landing, dispatch] = useReducer(rowLanding, NO_LANDING);
  const timer = useRef<number | null>(null);
  const restartedFor = useRef(-1);
  const nonceNow = useRef(landing.nonce);
  nonceNow.current = landing.nonce;
  const forgetLater = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      dispatch({ kind: "forget" });
    }, FOUND_MS);
  }, []);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );
  const onArrived = useCallback(
    (token: string) => {
      dispatch({ kind: "arrived", token });
      if (timer.current === null || restartedFor.current === nonceNow.current) return;
      restartedFor.current = nonceNow.current;
      forgetLater();
    },
    [forgetLater],
  );
  const onMissing = useCallback((token: string) => {
    const at = placeNow.current;
    const entry = SETTINGS_INDEX.find((e) => {
      const move = e.kind === "setting" ? wallMoveOf(e) : null;
      return move && "here" in move && move.here.page === at.page && move.here.sub === at.sub && move.here.row === token;
    });
    dispatch({ kind: "missing", token, note: absentRowNote(token, entry) });
  }, []);
  /** What a link or a result says about a row that isn't here any more. */
  const [note, setNote] = useState<string | null>(null);

  const go = useCallback(
    (next: Place, focus = false, then?: () => void) => {
      closeSettingsFlow();
      const move = () => {
        moved.current = true;
        setNote(null);
        setQuery("");
        setPlace({ page: next.page, ...(next.sub ? { sub: next.sub } : {}) });
        if (next.row) {
          dispatch({ kind: "land", token: next.row, focus });
          forgetLater();
        } else dispatch({ kind: "leave" });
        then?.();
      };
      if (draftOf(next) === draftOf(placeNow.current)) move();
      else leavePage(move);
    },
    [forgetLater],
  );
  const leaveFor = useCallback(
    (then: () => void) => {
      closeSettingsFlow();
      leavePage(() => {
        setOpen(false);
        then();
      });
    },
    [setOpen],
  );
  const close = useCallback(() => leaveFor(() => {}), [leaveFor]);

  // ── The open project ──────────────────────────────────────────────────
  const ws = useWorkspaces((s) => s.workspaces.find((w) => w.id === s.activeId)) ?? null;
  const wsId = ws?.id ?? null;
  const { status, settled, changing } = useAdoptionStatus(wsId);
  const definitionReading = useDefinitionReading(wsId);
  const boardReading = useBoundedHold(!!wsId && (!settled || changing || definitionReading), wsId);
  const licensed = useTeamAllowed();
  const boardNotSetByRepository = !ws || showKanbanBacking(status, licensed, ws.kanbanSyncMode === "githubIssues");
  useProjectPageReads(wsId, page === "project", `${page}/${place.sub ?? ""}`, !!status?.hasDefinition);

  const elsewhere = useCallback(
    (what: WallElsewhere) => {
      if (what === "copies") {
        if (wsId) leaveFor(() => openWallCopies(wsId));
        return;
      }
      // Settings gives the keyboard back a frame after it closes; what opens
      // over the window waits for that.
      const later = (then: () => void) => leaveFor(() => requestAnimationFrame(() => requestAnimationFrame(then)));
      if (what === "whats-new") later(openWhatsNew);
      if (what === "tour" || what === "first-card") later(() => void openGuide());
      if (what === "quick-tour") later(startQuickTour);
    },
    [leaveFor, wsId],
  );
  const follow = useCallback(
    (move: WallMove, name: string | null, focus = false, then?: () => void) => {
      if ("here" in move) return go(move.here, focus, then);
      if ("elsewhere" in move && move.opens && move.opens !== "help" && move.opens !== "first-card") return elsewhere(move.opens);
      moved.current = true;
      setQuery("");
      const where = "gone" in move ? move.gone : `${move.elsewhere}.`;
      setNote(name ? `“${name}” is no longer here. ${where}` : where);
    },
    [go, elsewhere],
  );

  // ── Links ─────────────────────────────────────────────────────────────
  const link = useUi((s) => s.settingsSection);
  const linkRow = useUi((s) => s.settingsRow);
  const linkFocus = useUi((s) => s.settingsRowFocus);
  const consume = useUi((s) => s.consumeSettingsSection);
  useEffect(() => {
    if (!link) return;
    const move = wallLink(link, linkRow);
    if (move) {
      // One question about a draft for the page and what opens on it.
      const named = flowOfLink(link);
      follow(move, linkRow, linkFocus, named ? () => useSettingsFlow.getState().open(named as SettingsFlowId) : undefined);
    }
    consume();
  }, [link, linkRow, linkFocus, consume, follow]);

  // ── Search ────────────────────────────────────────────────────────────
  const settings = useSettings((s) => s.settings);
  const info = useAccount((s) => s.info);
  const teamShared = useTeamModels(ws?.id).shared;
  const hasKeptBranches = useKanban((s) => keptBranches((wsId && s.byWorkspace[wsId]?.cards) || EMPTY_ARRAY).length > 0);
  const hasTeam = useSettings((s) => (s.settings.team?.teamRepo ?? null) !== null);
  const visibility = useMemo(
    () => ({
      boardNotSetByRepository,
      boardIsGithubBacked: ws?.kanbanSyncMode === "githubIssues",
      hasTeam,
      ...planSearchFlags(info),
      // Who owns the team is known only once its page has read it.
      isTeamOwner: true,
      teamMode: true,
      repositorySharesSettings: teamShared,
      hasKeptBranches,
      wallIsOn: true,
    }),
    [boardNotSetByRepository, ws?.kanbanSyncMode, hasTeam, info, teamShared, hasKeptBranches],
  );
  const [repoValues, setRepoValues] = useState<Values | null>(null);
  const appVersion = useHelp((s) => s.version);
  const groups = useMemo(
    () =>
      searchWall(query, visibleIndex(visibility), {
        currentValue: (item) => currentValueOf(item, settings, repoValues),
        appVersion,
      }),
    [query, visibility, settings, repoValues, appVersion],
  );
  const absent = useMemo(
    () =>
      !query.trim() || groups.length > 0
        ? null
        : (hiddenIndexes(visibility)
            .flatMap((index) => searchSettings(query, index, {}))
            .map((r) => r.entry.absentNote)
            .find(Boolean) ?? null),
    [query, groups.length, visibility],
  );
  const others = useMemo(() => searchElsewhere(query, ELSEWHERE, { hasWorkspace: Boolean(ws) }), [query, ws]);
  const projects = useWorkspaces((s) => s.workspaces);
  const [asking, setAsking] = useState<WallResult | null>(null);
  const openResult = (r: WallResult) => {
    // A project's row is in every project: which one is asked, unless the
    // person is already in one's settings.
    if ("here" in r.move && r.move.here.page === "project" && page !== "project" && projects.length > 1) setAsking(r);
    else follow(r.move, r.was ?? r.label);
  };
  const pickProject = (w: Workspace) => {
    const r = asking;
    setAsking(null);
    if (!r) return;
    if (w.id !== wsId) void useWorkspaces.getState().setActive(w.id);
    follow(r.move, r.label);
  };

  // ── The keyboard ──────────────────────────────────────────────────────
  const surface = useRef<HTMLDivElement | null>(null);
  const searchId = useId();
  const headingId = useId();
  const dismiss = useCallback(() => {
    if (useSettingsFlow.getState().flow !== null) return closeSettingsFlow();
    if (query.trim()) {
      setQuery("");
      document.getElementById(searchId)?.focus();
      return;
    }
    const up = wallParent(placeNow.current);
    if (up) go(up);
    else close();
  }, [close, go, query, searchId]);
  useDialogFocus({ containerRef: surface, initialFocusRef: surface, onDismiss: dismiss, yieldTo: () => sheetAbove() });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (setupIsOpen() || !modOnly(e) || e.key.toLowerCase() !== "f" || sheetAbove()) return;
      const el = document.getElementById(searchId);
      if (!(el instanceof HTMLInputElement)) return;
      e.preventDefault();
      e.stopPropagation();
      el.focus();
      el.select();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [searchId]);
  // A new place starts at its top, and the keyboard goes with the person: what
  // they pressed is gone with the place they left.
  const here = `${page}/${place.sub ?? ""}`;
  const was = useRef(here);
  useLayoutEffect(() => {
    if (was.current === here) return;
    was.current = here;
    const root = surface.current;
    root?.querySelectorAll(".wall-settings-main .ux-page").forEach((el) => (el.scrollTop = 0));
    if (root && !root.contains(document.activeElement)) root.focus();
  }, [here]);

  const [menuAt, setMenuAt] = useState<HTMLElement | null>(null);
  const nav = useMemo(() => ({ place, go, menuAt }), [place, go, menuAt]);
  const path = wallPath(place, ws?.name);
  const up = wallParent(place);
  const ancestors: (Place | null)[] = [null, { page }, ...(up?.sub ? [up] : [])];

  return (
    <div className="ux-backdrop">
      <div
        ref={surface}
        className="ux-surface wall wall-settings"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        tabIndex={-1}
      >
        <aside className="wall-settings-side">
          {!isWindows() && <div className="wall-settings-titlebar" data-tauri-drag-region={windowDragRegion()} />}
          <div className="wall-settings-back">
            <WallButton look="quiet" onClick={close} title={`Close settings (${shortcutKeys("settings")})`}>
              <Icon name="back" size="sm" /> Back
            </WallButton>
          </div>
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder="Search settings"
            inputId={searchId}
            onEnter={() => {
              const first = groups[0]?.results[0];
              if (first) openResult(first);
            }}
            describedBy={searching ? headingId : undefined}
          />
          <nav aria-label="Settings">
            {page === "project" && ws && (
              <>
                <WallGroup label={ws.name}>
                  <WallPlace label={WALL_PAGES.project.label} current={!searching} onPress={() => go({ page: "project" })} />
                </WallGroup>
              </>
            )}
            {WALL_NAV.map((id) => (
              <WallPlace
                key={id}
                label={WALL_PAGES[id].label}
                current={!searching && page === id}
                onPress={() => go({ page: id })}
              />
            ))}
          </nav>
        </aside>
        <div className="wall-settings-main">
          <div className="wall-settings-crumbs" data-tauri-drag-region={windowDragRegion()}>
            <WallCrumbs
              hidden={searching}
              path={path.map((name, i) => {
                const to = i < path.length - 1 ? ancestors[i] : null;
                return { name, to: to && (() => go(to)) };
              })}
            />
            <span ref={setMenuAt} hidden={searching} />
          </div>
          {searching && (
            <Page>
              <WallResults
                query={query}
                groups={groups}
                elsewhere={others}
                absentNote={absent}
                headingId={headingId}
                onOpen={openResult}
                onElsewhere={(e: ElsewhereEntry) => leaveFor(() => openElsewhereFrom(e, ws))}
                onSearchApp={() => {
                  const typed = query.trim();
                  leaveFor(() => useUi.getState().openPalette("commands", typed));
                }}
              />
            </Page>
          )}
          {/* Under the results the page is hidden, not gone: a draft stays. */}
          <div className="ux-surface-page" hidden={searching}>
            {(note ?? landing.absent) && (
              <div className="wall-settings-note" role="status">
                <StatusLine state="empty">{note ?? landing.absent}</StatusLine>
              </div>
            )}
            <RowBriefContext.Provider value={wallBrief}>
            <WallSettingsNavContext.Provider value={nav}>
              <FoundRow
                token={landing.token}
                nonce={landing.nonce}
                marked={landing.marked}
                focus={landing.focus === true}
                onArrived={onArrived}
                onMissing={onMissing}
              >
                <ProjectShareableContext.Provider value={projectShareable(status, false)}>
                  {page === "look" && <LookPage />}
                  {page === "ai" && <AiPage />}
                  {page === "account" && <AccountPage />}
                  {page === "team" && <TeamPage />}
                  {page === "advanced" && <AdvancedPage />}
                  {page === "project" &&
                    (!ws ? (
                      <Page>
                        <EmptyState>No project is open. Open one, and its settings are here.</EmptyState>
                      </Page>
                    ) : place.sub === "areas" ? (
                      <AreasPage key={ws.id} workspaceId={ws.id} />
                    ) : place.sub === "sharing" ? (
                      <SharingPage
                        key={ws.id}
                        ws={ws}
                        board={{ setByRepository: !boardNotSetByRepository, adoption: status, reading: boardReading }}
                      />
                    ) : (
                      <ProjectPage key={ws.id} ws={ws} />
                    ))}
                </ProjectShareableContext.Provider>
              </FoundRow>
            </WallSettingsNavContext.Provider>
            </RowBriefContext.Provider>
          </div>
        </div>
        {searching && wsId && !flow && <RepositoryValues workspaceId={wsId} onValues={setRepoValues} />}
        {asking && (
          <Sheet title="In which project?" lede={`“${asking.label}” is set for each project.`} onClose={() => setAsking(null)}>
            <Group label="Projects">
              {[...projects].sort((a, b) => Number(b.id === wsId) - Number(a.id === wsId)).map((w) => (
                <Row key={w.id} kind="item" label={w.name} action={<CBtn onClick={() => pickProject(w)}>Open</CBtn>} />
              ))}
            </Group>
          </Sheet>
        )}
      </div>
    </div>
  );
}
