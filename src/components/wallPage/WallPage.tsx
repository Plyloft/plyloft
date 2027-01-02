import "./wallPage.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type FocusEvent, type KeyboardEvent, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useNeedsYou } from "../../hooks/useNeedsYou";
import { useReleaseTile, useReleaseTileRead } from "../../hooks/useReleaseTile";
import { useWallClock } from "../../hooks/useWallClock";
import { useWallItems } from "../../hooks/useWallItems";
import { useWallRest } from "../../hooks/useWallRest";
import { useWallTiles } from "../../hooks/useWallTiles";
import type { WallProjectRead } from "../../lib/wallIpc";
import type { WallItem } from "../../lib/wallItems";
import { forYouRows, ideasOf, noticeWaits } from "../../lib/wallNoChat";
import { arrowTo } from "../../lib/wallPlace";
import { visibleModalOpen } from "../../lib/visibleModal";
import { useConnectView } from "../../store/connectView";
import { useKanban } from "../../store/kanbanStore";
import { chatsFrom, chatsOf, openWallItem } from "../../store/openWallItem";
import { useInboxQuestions } from "../../store/askedInInbox";
import { setupIsOpen } from "../../store/setupStore";
import { backToWall, focusTile, focusTileAfter, focusWallItem, focusWallMap, showTile } from "../../store/tileActions";
import { useWallPanel } from "../../store/chatFiles";
import { useUi } from "../../store/uiStore";
import { noteWallOrder, noteWallRoom, useWallOpen, wallChatIn, wallChatOf } from "../../store/wallOpen";
import { InboxQuestionsSaid } from "../InboxQuestion";
import { useWallPlaces, wallOrder } from "../../store/wallPlaces";
import { useHasProjects } from "../../store/projectsPage";
import { useEscToProjects } from "../projectsPage/useEscToProjects";
import { ModeHeader } from "../ModeHeader";
import { leaveWallMap, MAP_PAGE, noteWallMapPlace, showMapPage, showNewTeam, showWallMap, useWallMap } from "../../store/wallMap";
import { WallButton, WallEmpty, WallGrid, WallSurface, WallTabs } from "../wall";
import { WallCopies } from "./WallCopies";
import { COPIES_TITLE } from "../../lib/copyWords";
import { leaveWallCopies, useWallCopies } from "../../store/wallCopies";
import { TrustOpens, WallNotifyLine } from "./WallAsks";
import { WallBarActions } from "./WallBarActions";
import { WallBoard } from "./WallBoard";
import { useBoxAi, WallBox } from "./WallBox";
import { useDoctor } from "../../store/doctorStore";
import { stopReplay, useReplay } from "../../store/wallReplay";
import { useStarted } from "../../store/wallBox";
import { forYou, release, useSyncedLine, useWallNotices, WallIdeas, WallNoticeLine } from "./WallNoChat";
import { WallPickChat } from "./WallPickChat";
import { isOrchestrator } from "../../lib/orchestrator";
import { useOrchestrator } from "../../store/orchestrator";
import { useTiles } from "../../store/tileStore";
import { leftBehind } from "./NewTeam";
import { headerOf } from "../../lib/tileHeader";
import { noteWallBarSlot, noteWallMates } from "../../store/wallBar";
import { orchestratorSays, OrchestratorSheet, orchestratorTile, useOrchestratorHere } from "./Orchestrator";
import { WallRest } from "./WallRest";
import { WallQuestionsLeft } from "./WallQuestion";
import { useTellSaid } from "../../store/wallSaid";
import { colleagueKey, colleagueTiles, useWallShown, WallElsewhere } from "./WallShow";
import { TeamLine } from "./TeamBriefs";
import { WallSide } from "./WallSide";
import { briefsOf, useTeamBriefs } from "../../store/teamBriefs";

/** Over the closed chats and the cards on the Board. */
export const NONE_OPEN = "No chats are open.";

/** The project is open: its own stores say everything. */
const NONE_CLOSED: Readonly<Record<string, WallProjectRead>> = {};

/** Esc there is the program's, or the field's. */
const TAKES_ESC = 'input, textarea, select, .xterm, .cm-editor, [role="menu"], [contenteditable]:not([contenteditable="false"])';

/** A project's Wall (`behavior.wall`): its teams, cards, copies
 *  and chats, each once. It mounts no terminal and stops none: with a chat
 *  open, TileGrid's own is drawn beside `WallSide` (`.terminals-on-wall`). */
export function WallPage({ workspaceId }: { workspaceId: string }) {
  const now = useWallClock();
  const items = useWallItems(now, NONE_CLOSED, workspaceId, undefined, true);
  const said = useWallTiles(items, now);
  const orchestrator = useOrchestratorHere(workspaceId);
  const tiles = useMemo(() => said.map((t) => ({ ...t, tile: { ...t.tile, itemKey: t.item.viewKey, ...(isOrchestrator(orchestrator, t.item) ? orchestratorSays(t.item, orchestrator) : {}) } })), [said, orchestrator]);
  const claudeHere = useDoctor((s) => !!s.env?.claudePath);
  const { out, colleagues, login, elsewhere: others } = useWallShown(workspaceId, tiles);
  const rest = useWallRest(workspaceId, items, now);
  const elsewhere = { ...others, count: others.count + rest.elsewhere };
  const closed = rest.closed.length > 0 || rest.chatsUnread;
  const ai = useBoxAi();
  const noAi = useDoctor((s) => s.env !== null && !s.env.claudePath && !s.env.codexPath);
  const known = useKanban((s) => s.byWorkspace[workspaceId]?.loaded === true);
  // The current one, and all those in front.
  const open = useWallOpen((s) => wallChatIn(s, workspaceId));
  const front = useWallOpen((s) => s.byWorkspace[workspaceId]);
  const itemOf = (id: string) => tiles.find((t) => t.item.members.some((m) => m.tileId === id))?.item;
  const its = (open && itemOf(open)) || null;
  // The team of a chat in front: its Map stays beside it.
  const briefs = useTeamBriefs(briefsOf(workspaceId));
  const beside = briefs.find((b) => front?.some((id) => b.tiles.includes(id))) ?? null;
  const shown = (front ?? []).flatMap((id) => itemOf(id) ?? []);
  // Beside the chats, and from one to the next: an open one is never left out.
  const outBeside = useMemo(() => new Set([...out].filter((key) => !front?.some((id) => tiles.some((t) => t.item.viewKey === key && t.item.members.some((m) => m.tileId === id))))), [out, tiles, front]);
  const room = useRoom();
  const { target: panel } = useWallPanel(workspaceId, front ?? null, open);
  const oneSide = useWallOpen((s) => (panel ? s.panelSide ?? s.side : s.side));
  const side = (front?.length ?? 0) > 1 ? "narrow" : oneSide;
  // Its small Map has the team's chats. Where there is no room for it, the
  // ⋯ of the open chat does: one of the two, never both.
  const small = beside !== null && side !== "none";
  const onSmall = (i: WallItem) => small && i.kind === "team" && i.members.some((m) => m.tileId && beside.tiles.includes(m.tileId));
  const mated = [its, ...shown].find((i) => i && i.kind !== "card" && chatsOf(i).length > 1 && !onSmall(i)) ?? null;
  // A team linked by hand is no tile of its own.
  const byHand = !mated && !small && beside ? beside.tiles.flatMap((id) => { const i = itemOf(id); return i ? [{ id, label: i.members.find((m) => m.tileId === id)?.name || i.name, tileId: id as string | null }] : []; }) : [];
  const mates = mated ? chatsOf(mated) : byHand.length > 1 ? byHand : null;
  useLayoutEffect(() => noteWallMates(workspaceId, mates && { name: mated?.name ?? beside?.name ?? "", chats: mates }));
  useEffect(() => () => noteWallMates(workspaceId, null), [workspaceId]);
  // Alone, its name, its state and its ⋯ are the end of the page's own row.
  const alone = front?.length === 1;
  const slot = useCallback((el: HTMLElement | null) => noteWallBarSlot(workspaceId, el), [workspaceId]);

  const places = useWallPlaces((s) => s.byWorkspace);
  useEffect(() => noteWallOrder(workspaceId, wallOrder(tiles, places).filter((t) => !outBeside.has(t.item.viewKey)).map((t) => (t.item.kind === "card" ? [] : chatsFrom(t.spoken)))), [workspaceId, tiles, outBeside, places]);
  useKeyboardBack(workspaceId, open, its, tiles);
  useEscape(workspaceId, open !== null);
  const copies = useWallCopies((s) => s.of === workspaceId) && open === null;
  // Its team's Map, in the place of the tiles; a chat opens in front of both.
  const team = useWallMap((s) => s.team[workspaceId] ?? null);
  // A new one is made in the same place. While a team runs there is no other.
  const canMake = useConnectView((s) => !!s.byWorkspace[workspaceId] && !s.byWorkspace[workspaceId].run);
  const making = useWallMap((s) => s.making[workspaceId] === true) && canMake && open === null && !copies;
  const onMap = useWallMap((s) => s.on[workspaceId] === true) && team !== null && open === null && !copies && !making;
  const mapped = making || onMap;
  const onPage = useWallMap((s) => s.page[workspaceId] ?? null);
  const mapPage = onMap ? onPage : null;
  // A chat opened from the Map or its messages covers them: what is being
  // written there stays.
  const wrote = useWallMap((s) => s.wrote[workspaceId] === true);
  const kept = !mapped && !copies && team !== null && wrote;
  // Its team's Map says their questions too.
  const theirs = onMap ? items.flatMap((i) => (i.kind === "team" ? i.members.flatMap((m) => m.tileId ?? []) : [])).join("\n") : "";
  useTellSaid(useMemo(() => (theirs ? theirs.split("\n") : front), [theirs, front]), said);
  // The same one at each render, or the Map would be drawn anew each time.
  const place = useCallback((el: HTMLElement | null) => noteWallMapPlace(workspaceId, el), [workspaceId]);
  const leaveMap = useLeaveMap(workspaceId, onMap, making, team === null, tiles);
  useEscToProjects(open === null && !mapped && !copies);
  const board = useTileArrows(workspaceId);
  useNewTile(workspaceId, tiles);
  const run = useReplay((s) => (s.run?.workspaceId === workspaceId ? s.run : null));
  useKeyboardAcross(room, small, open);

  // With several projects, what waits and is no chat is on Projects, once.
  const { feed } = useNeedsYou(now);
  const first = forYou(useHasProjects() ? [] : forYouRows(feed), false);
  useReleaseTileRead(workspaceId);
  const toRelease = useReleaseTile(workspaceId);
  const releases = toRelease && release(workspaceId, toRelease);
  const offered = orchestratorTile(workspaceId, orchestrator, items, claudeHere, items.some((i) => isOrchestrator(orchestrator, i)));
  const last = releases || offered || colleagues.length > 0 ? <>{releases}{colleagueTiles(workspaceId, colleagues, login)}{offered}</> : null;
  const notices = useWallNotices(workspaceId, items);
  const synced = useSyncedLine(workspaceId, items);
  const ideas = ideasOf(feed, workspaceId);
  const under = closed || rest.notStarted !== 0;
  const asides = first !== null || last !== null || ideas.length > 0 || elsewhere.count > 0 || under;

  return (
    <WallSurface>
      {/* "Project › Wall" and no title under it saying Wall again. With a chat
          open Wall leads back, and the chat's own row (ChatBar) ends the path. */}
      <div className={alone ? "wall-page-bar wall-page-bar--chat" : "wall-page-bar"}>
        <ModeHeader
          mode="wall"
          workspaceId={workspaceId}
          title={null}
          trail={copies ? [COPIES_TITLE] : making ? [NEW_TEAM] : mapped && team ? [team, ...(mapPage ? [MAP_PAGE[mapPage.at]] : [])] : undefined}
          onModeCrumb={open ? () => backToWall(workspaceId) : copies ? () => leaveWallCopies(workspaceId) : mapped ? leaveMap : undefined}
          belowMode={open !== null}
        />
        {alone && <div className="wall-bar-chat" ref={slot} />}
        {!alone && !copies && !mapPage && <WallBarActions workspaceId={workspaceId} items={items} out={out} waits={said.some((t) => t.tile.state === "needs-you") || noticeWaits(notices[0])} now={now} />}
        {canMake && !making && !open && !copies && !mapPage && <WallButton look="quiet" data-wall-new-team="" onClick={() => { stopReplay(); showNewTeam(workspaceId, true, leftBehind(workspaceId, useWallMap.getState().proposed[workspaceId], orchestrator?.team?.id)); }}>{NEW_TEAM}</WallButton>}
        {team !== null && !open && !copies && !making && !mapPage && (
          <WallTabs label="View" tabs={VIEWS} value={mapped ? "map" : "wall"} onChange={(v) => { if (v === "map") stopReplay(); else if (useWallMap.getState().chats[workspaceId]) return leaveMap(); showWallMap(workspaceId, v === "map"); }} />
        )}
      </div>
      <h2 className="wall-unseen">{copies ? COPIES_TITLE : mapPage ? MAP_PAGE[mapPage.at] : "Wall"}</h2>
      <InboxQuestionsSaid />
      <TrustOpens workspaceId={workspaceId} free={open === null && !mapped && !copies} />
      {(mapped || kept) && <div className="wall-map-place" hidden={!mapped} ref={place} />}
      {copies && <WallCopies workspaceId={workspaceId} />}
      <div ref={room} hidden={mapped || copies} className={open ? "wall-page wall-page--chat" : "wall-page"} data-side={side}>
        {/* Hidden, not gone, behind an open chat: back where it was. */}
        <div className="wall-page-tiles">
          <WallNoticeLine workspaceId={workspaceId} notices={notices} />
          {notices.length === 0 && <WallNotifyLine />}
          <WallQuestionsLeft items={items} />
          {(tiles.length > 0 || (known && asides)) && (
            // Scrolls by itself, so the box under it never covers a tile.
            <div className="wall-board-scroll" {...board}>
              {tiles.length > 0 ? (
                <WallBoard label="Chats and cards" tiles={tiles} out={out} onOpen={openWallItem} reading={tiles.some((t) => t.reading)} first={first} last={last} replay={run} />
              ) : (
                <>
                  {(first || last) && <div className="wall-board"><WallGrid label="Chats and cards">{first}{last}</WallGrid></div>}
                  {noAi && elsewhere.count === 0 && under && <WallEmpty>{NONE_OPEN}</WallEmpty>}
                </>
              )}
              <WallElsewhere workspaceId={workspaceId} {...elsewhere} />
              <WallRest workspaceId={workspaceId} rest={rest} />
              <WallIdeas rows={ideas} />
            </div>
          )}
          {/* Not before the board is read: a card may be on its way; nor, with nothing else, before it is known
              whether something is over: the box would move. One and
              the same as the first tile comes: the keyboard stays in it. */}
          {known && (tiles.length > 0 || asides || !rest.reading) && <WallBox workspaceId={workspaceId} usual={ai ?? "claude"} alone={tiles.length === 0 && !asides} resume={!closed} under={synced} />}
        </div>
        {open && <WallSide workspaceId={workspaceId} tiles={tiles} out={outBeside} current={shown.map((i) => i.viewKey)} team={beside} front={front ?? []} onOpen={openWallItem} />}
        {open && <TeamLine ws={workspaceId} tiles={front ?? []} />}
      </div>
      <WallPickChat workspaceId={workspaceId} />
      <OrchestratorSheet workspaceId={workspaceId} items={items} />
    </WallSurface>
  );
}

const NEW_TEAM = "New team";
const VIEWS = [{ id: "wall", label: "Wall" }, { id: "map", label: "Map" }] as const;

/** Esc on the Map, or Wall over it, goes back to the tiles, on its team's; Esc
 *  from a new team, whose words are kept, to where it was opened. */
function useLeaveMap(workspaceId: string, on: boolean, making: boolean, over: boolean, tiles: readonly { item: WallItem }[]) {
  const all = useRef(tiles);
  all.current = tiles;
  const leave = useCallback(() => {
    // From one of its pages, the Map.
    if (useWallMap.getState().page[workspaceId]) {
      showMapPage(workspaceId, null);
      return focusWallMap(workspaceId);
    }
    if (leaveWallMap(workspaceId)) return focusTileAfter(wallChatOf(workspaceId)!);
    focusWallItem(workspaceId, all.current.find(({ item }) => item.kind === "team")?.item.viewKey ?? null);
  }, [workspaceId]);
  useEffect(() => {
    if (!on && !making) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || setupIsOpen() || visibleModalOpen() || useUi.getState().settingsOverlayOpen) return;
      if (e.target instanceof Element && e.target.closest(TAKES_ESC) && !(making && e.target.matches("[data-new-team-goal]") && !e.isComposing)) return;
      if (making) {
        flushSync(() => showNewTeam(workspaceId, false));
        // Back to the chat that proposed it, where it still waits.
        const its = useWallMap.getState().proposed[workspaceId], from = useOrchestrator.getState().byWorkspace[workspaceId];
        const tile = its && from?.pty && from.team?.id === its.id ? useTiles.getState().getTileByPtyId(from.pty) : null;
        if (tile) return void showTile(workspaceId, tile.id);
        return document.querySelector<HTMLElement>("[data-wall-new-team]")?.focus();
      }
      // A copy that is gone has no list to go back from: to the copies it came from.
      const page = useWallMap.getState().page[workspaceId];
      if (page?.at === "changes" && page.from) return showMapPage(workspaceId, { at: page.from });
      leave();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [workspaceId, on, making, leave]);
  // The team is over, and its Map went with the button that had the keyboard.
  const was = useRef(false);
  useEffect(() => {
    const at = document.activeElement;
    if (was.current && over && (!at || at === document.body)) {
      const chat = wallChatOf(workspaceId);
      if (chat) focusTileAfter(chat);
      else focusWallItem(workspaceId, null);
    }
    was.current = on;
  }, [workspaceId, on, over]);
  return leave;
}

/** How long the tile of a chat just started stays marked. */
const NEW_MS = 1_600;

/** The chat the box has just opened comes into view, marked for a moment: the
 *  ones that wait stand before it. */
function useNewTile(workspaceId: string, tiles: readonly { item: WallItem }[]) {
  const started = useStarted((s) => s.byWorkspace[workspaceId]);
  useEffect(() => {
    if (!started) return;
    const key = tiles.find(({ item }) => item.members.some((m) => m.tileId === started))?.item.viewKey;
    const tile = key && [...document.querySelectorAll<HTMLElement>(".wall-page-tiles [data-wall-item]")].find((t) => t.dataset.wallItem === key);
    if (!tile) return;
    useStarted.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [workspaceId]: undefined } }));
    tile.scrollIntoView?.({ block: "nearest" });
    tile.dataset.new = "true";
    window.setTimeout(() => delete tile.dataset.new, NEW_MS);
  });
}

/** The chat closed, or the card's page: the keyboard on the tile it was, else on
 *  the first. Not where the person came to the Wall from elsewhere. */
function useKeyboardBack(workspaceId: string, open: string | null, its: WallItem | null, tiles: readonly { item: WallItem }[]) {
  const left = useRef<string | null>(null);
  const key = its?.viewKey ?? null;
  useEffect(() => {
    if (key) left.current = key;
  }, [key]);
  const all = useRef(tiles);
  all.current = tiles;
  const was = useRef(false);
  useEffect(() => {
    const card = useUi.getState().cardFromWall[workspaceId];
    if (card) useUi.setState(({ cardFromWall: { [workspaceId]: _, ...rest } }) => ({ cardFromWall: rest }));
    if (open) {
      if (card) focusTileAfter(open);
    } else if (card) focusWallItem(workspaceId, all.current.find(({ item }) => item.cards.some((c) => c.id === card))?.item.viewKey ?? colleagueKey(card));
    else if (was.current && useWallMap.getState().on[workspaceId]) focusWallMap(workspaceId);
    else if (was.current) focusWallItem(workspaceId, left.current);
    was.current = open !== null;
  }, [workspaceId, open]);
}

/** A team's small Map goes away as the window gets narrow: the keyboard goes
 *  from it to the ⋯ that has its chats then, and back. */
function useKeyboardAcross(page: RefObject<HTMLElement | null>, small: boolean, open: string | null) {
  const at = useRef<"map" | "more" | null>(null);
  const chat = useRef(open);
  chat.current = open;
  useEffect(() => {
    const el = page.current!.closest<HTMLElement>(".center-stage") ?? document.body;
    let moves = 0;
    const comes = ({ target }: globalThis.FocusEvent) => {
      moves += 1;
      const on = target as Element;
      at.current = page.current!.contains(on) && on.closest(".wall-team-aside") ? "map" : on.closest(MORE) ? "more" : null;
    };
    // One that is taken away under the keyboard still counts: some browsers
    // say it left before the other is drawn.
    const goes = () => {
      const was = moves;
      queueMicrotask(() => { if (moves === was) at.current = null; });
    };
    el.addEventListener("focusin", comes);
    el.addEventListener("focusout", goes);
    return () => {
      el.removeEventListener("focusin", comes);
      el.removeEventListener("focusout", goes);
    };
  }, [page]);
  useLayoutEffect(() => {
    if (at.current !== (small ? "more" : "map")) return;
    at.current = null;
    const now = document.activeElement;
    if (now && now !== document.body && !now.closest(`.wall-team-aside, ${MORE}`)) return;
    const find = (what: string) => page.current?.querySelector<HTMLElement>(what);
    const tile = chat.current ? document.querySelector<HTMLElement>(`[data-tile-id="${CSS.escape(chat.current)}"]`) : null;
    const to = small ? find('.wall-team-aside button[aria-current="true"]') ?? find(".wall-team-aside button") : tile && headerOf(tile)?.querySelector<HTMLElement>(MORE);
    if (to) to.focus();
    else if (chat.current) focusTile(chat.current);
  }, [page, small]);
}

const MORE = "[data-chat-more]";

/** Tells how large the page is: how many chats have room follows. */
function useRoom() {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const note = () => {
      const { width, height } = el.getBoundingClientRect();
      if (width) noteWallRoom({ page: { width, height } });
    };
    note();
    const watch = new ResizeObserver(note);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return ref;
}

/** Where each project's tiles were scrolled to: a card's page takes this one's
 *  place, and coming back finds them there. */
const scrolled = new Map<string, number>();

/** Esc gives back the current chat, as ⌘W does, unless it is somebody else's. */
function useEscape(workspaceId: string, open: boolean) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || setupIsOpen() || visibleModalOpen() || useUi.getState().settingsOverlayOpen) return;
      if (e.target instanceof Element && e.target.closest(TAKES_ESC)) return;
      backToWall(workspaceId, wallChatOf(workspaceId) ?? undefined);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [workspaceId, open]);
}

const TILE = "[data-wall-item], [data-wall-aside]";

/** The arrows go from tile to tile. One that goes away under the keyboard
 *  hands it to the one that takes its place; a question, to the next one. */
function useTileArrows(workspaceId: string) {
  const at = useRef<{ el: Element; index: number; question: boolean } | null>(null);
  // So that this runs when a question leaves its tile.
  useInboxQuestions((s) => s.waiting);
  const page = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (page.current) page.current.scrollTop = scrolled.get(workspaceId) ?? 0;
  }, [workspaceId]);
  const names = () => [...(page.current?.querySelectorAll<HTMLElement>(".wall-tile-open") ?? [])];
  useEffect(() => {
    if (!at.current || at.current.el.isConnected) return;
    const { index, question } = at.current;
    at.current = null;
    if (document.activeElement !== document.body) return;
    const all = names();
    const asks = question ? [...(page.current?.querySelectorAll<HTMLElement>("[data-wall-question]") ?? [])] : [];
    const next = asks.find((q) => all.findIndex((n) => n.closest("[data-wall-item]")?.contains(q)) >= index) ?? asks[0];
    if (next) return next.focus();
    if (all.length) all[Math.min(index, all.length - 1)].focus();
    else focusWallItem(workspaceId, null);
  });
  return {
    ref: page,
    onScroll: () => void scrolled.set(workspaceId, page.current?.scrollTop ?? 0),
    onFocus: (e: FocusEvent) => {
      at.current = { el: e.target, question: !!e.target.closest("[data-wall-question]"), index: Math.max(0, names().findIndex((n) => n.closest(TILE)?.contains(e.target))) };
    },
    onBlur: (e: FocusEvent) => {
      if (e.target.isConnected) at.current = null;
    },
    onKeyDown: (e: KeyboardEvent) => {
      // Held on Send, the keyboard is somewhere else by now: one press, one thing.
      if (e.repeat && e.key === "Enter") return e.preventDefault();
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.defaultPrevented) return;
      const all = names();
      const index = all.indexOf(e.target as HTMLElement);
      if (index < 0) return;
      const row = all.map((n) => n.closest<HTMLElement>(TILE)?.offsetTop);
      const to = arrowTo(e.key, index, all.length, row.filter((top) => top === row[0]).length);
      if (to === null) return;
      e.preventDefault();
      all[to].focus();
    },
  };
}
