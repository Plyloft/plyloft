import { Fragment, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import type { ConnectState, Peer, TeamRun } from "../../lib/connectIpc";
import { mapName, runState } from "../../lib/connectRunView";
import { canJoinTeam, takersOf } from "../../lib/connectTeam";
import { handLeads, type TeamPress } from "../../lib/teamPage";
import { heldMap, laneSays, MANY_LANES, mapSays, mapStep, ofReview, wallMap, wireSays, wireWords, type MapLane, type MapSide, type MapWire, type WallMap } from "../../lib/wallMap";
import { mapCards } from "../../lib/mapCards";
import { presentCard } from "../../lib/cardPresentation";
import { cardLiveFrom, useCardLiveSources } from "../../hooks/useCardLive";
import { useKanban } from "../../store/kanbanStore";
import { useUi } from "../../store/uiStore";
import { TeamRestore } from "../connect/Restore";
import { useWorkspaceCopies } from "../../store/copiesStore";
import { lastNews, newsWords } from "../../lib/teamBrief";
import { showMapPage, useWallMap } from "../../store/wallMap";
import { Icon, MoreMenu, type MenuItem } from "../ux";
import { StateMark, WallButton, WallSheet, WallSpot } from "../wall";
import { TeamDetails, type TeamPageProps } from "./TeamPage";
import { useLines, usePressed, wireText } from "./LineSheets";
import { LINKED_CHATS, LinkedChats, LineSheet } from "./LinkedChats";
import { showPairs, useWallLink } from "../../store/wallLink";
import { LeadSheet, ListenSheet, RoleSheet, StopChatSheet, WakeSheet } from "./ChatSheets";
import { cantLink, handLinks, lineTo, linkTargets, listensTo, madeByHand } from "../../lib/wallLinks";
import { MapPagePlace, TeamChanges, TeamCopies, useTeamCopies } from "./TeamMapPage";
import { Mapped, useTeamPage } from "./useTeamPage";
import { useStopPress } from "./stopPress";
import "./teamMap.css";

export interface TeamMapProps extends TeamPageProps {
  /** Its own page: time and turns, copies, every chat. */
  onDetails: () => void;
  /** What the chat asks on its screen now, as the Wall says it. */
  asked?: (chat: string) => string | null;
}

const firstLine = (text: string) => text.trim().split("\n")[0];

/** One team made by hand. The messages stay whole: one that goes to another
 *  team can wait for the person too. */
export function onlyTeam(state: ConnectState, lead: string): ConnectState {
  const ids = new Set([lead, ...takersOf(state, lead).map((p) => p.id)]);
  return {
    ...state, run: null, nodes: state.nodes.filter((p) => ids.has(p.id)),
    edges: state.edges.filter((e) => ids.has(e.from) && ids.has(e.to)),
  };
}

/** The teams of the project: the one Plyloft follows, then those by hand. */
export function teamsIn(state: ConnectState, run: TeamRun | null, nodes: TeamMapProps["nodes"]) {
  const runLead = run?.slots.find((s) => s.part === "lead")?.chat;
  const waits = (ids: readonly (string | null)[]) => nodes.some((n) => n.attention && ids.includes(n.id));
  return [
    ...(run ? [{ id: run.id, name: firstLine(run.goal), lead: undefined as Peer | undefined, waits: waits(run.slots.map((s) => s.chat)) || run.look.length > 0 }] : []),
    ...handLeads(state).filter((p) => p.id !== runLead).map((lead) => ({
      id: lead.id, name: `Team of “${nodes.find((n) => n.id === lead.id)?.name ?? "a closed chat"}”`, lead: lead as Peer | undefined,
      waits: waits([lead.id, ...takersOf(state, lead.id).map((p) => p.id)]),
    })),
  ];
}

/** The Wall's Map: who plans, one lane for each task, who reviews, and what
 *  passes between them. With several teams, one at a time. */
export function TeamMap(props: TeamMapProps) {
  const { state, run, nodes } = props;
  const [picked, pick] = useState<string | null>(null);
  const teams = teamsIn(state, run, nodes);
  const pairs = useWallLink((s) => s.pairs[props.ws] === true);
  const linked = madeByHand(state.edges).length > 0;
  // Until the person chooses, the one that waits for them; never changed
  // under them after that.
  const first = useRef<string | null>(useWallMap((s) => s.fromTile[props.ws]) ? run?.id ?? null : null);
  first.current = teams.some((t) => t.id === first.current) ? first.current : (teams.find((t) => t.waits) ?? teams[0])?.id ?? null;
  const team = teams.find((t) => t.id === picked) ?? teams.find((t) => t.id === first.current);
  const choose = teams.length + Number(linked) > 1 && (
    <MoreMenu label="Teams" items={[
      ...teams.map((t): MenuItem => ({ label: t.name, checked: !(pairs && linked) && t === team, value: t.waits ? "Waits for you" : undefined, onSelect: () => { showPairs(props.ws, false); pick(t.id); } })),
      ...(linked ? [{ label: LINKED_CHATS, checked: pairs, onSelect: () => showPairs(props.ws, true) }] : []),
    ]}
      trigger={({ ref, props: its }) => <WallButton look="quiet" ref={ref} {...its}>{pairs && linked ? LINKED_CHATS : team?.name} <Icon name="expand" size="sm" /></WallButton>} />
  );
  if (!team || (pairs && linked)) return <LinkedChats {...props} choose={choose} />;
  const its = team.lead ? onlyTeam(state, team.lead.id) : state;
  return (
    <OneTeam key={team.id} {...props} whole={state} run={team.lead ? null : run} state={its} lead={team.lead?.id}
      choose={choose} />
  );
}

type Row = { kind: "lane"; lane: MapLane } | { kind: "down" | "say"; lane: MapLane; next?: MapLane } | { kind: "done" };

function OneTeam({ choose, lead, whole, ...props }: TeamMapProps & { choose: ReactNode; lead?: string; /** The project's, with the links to chats outside this team. */ whole: ConnectState }) {
  const { ws, run, state, nodes, now, act, connect, error, onRefresh, onFocus, onSlot, onOpen, toRead = 0 } = props;
  const shownPage = useWallMap((s) => s.page[ws] ?? null);
  const canStop = run?.state === "on" && !run.ready;
  const stopped = useStopPress(canStop);
  const all = useWorkspaceCopies(ws);
  const copies = useTeamCopies(ws, run);
  const team = useTeamPage({ ...props, onChanges: () => showMapPage(ws, copies.changed.length === 1 ? { at: "changes", copy: copies.changed[0].id, from: null } : { at: "copies" }) });
  const { page, resume, go, main, sheets, troubles } = team;
  const board = useKanban((s) => s.byWorkspace[ws]?.cards);
  const live = useCardLiveSources();
  const cards = mapCards({ state, run, lead: lead ?? run?.slots.find((s) => s.part === "lead")?.chat, board: board ?? [], now, says: (card) => presentCard(card, cardLiveFrom(live, card, null, now)) });
  const next = wallMap({ run, state, page, chats: nodes.map((n) => n.id), cards, lead });

  // Nothing changes place under the pointer or the keyboard.
  const shown = useRef<WallMap | null>(null);
  const [over, setOver] = useState(false);
  const [keys, setKeys] = useState(false);
  const [linking, setLinking] = useState<string | null>(null);
  // The + is gone once it is pressed: Esc has to reach the map.
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (linking) cancel.current?.focus(); }, [linking]);
  const map = heldMap(shown.current, next, over || keys || linking !== null);
  useEffect(() => { shown.current = map; });

  const [opened, setOpened] = useState<{ lane: string; down: boolean } | null>(null);
  const top = useWallMap((s) => s.held[ws]);
  const [allDone, setAllDone] = useState(false);
  const [away, setAway] = useState(false);
  const [quieting, setQuieting] = useState<string | null>(null);
  /** A link with no line of its own, by id. */
  const [line, setLine] = useState<string | null>(null);
  const [relinking, setRelinking] = useState(false);
  const [asking, setAsking] = useState<{ what: "role" | "listen" | "wake" | "lead"; chat: string } | null>(null);

  const many = map.lanes.length + map.done.length > MANY_LANES || !!run?.ready;
  const lanes = allDone || linking !== null ? [...map.lanes, ...map.done] : map.lanes;
  const rows: Row[] = lanes.flatMap((lane, i): Row[] => [
    { kind: "lane", lane },
    ...(opened?.lane === lane.id && !opened.down && lane.wire ? [{ kind: "say" as const, lane }] : []),
    ...(lane.down && lanes[i + 1] ? [{ kind: "down" as const, lane, next: lanes[i + 1] }, ...(opened?.lane === lane.id && opened.down ? [{ kind: "say" as const, lane, next: lanes[i + 1] }] : [])] : []),
  ]);
  if (map.done.length && linking === null) rows.push({ kind: "done" });
  const last = rows.reduce((at, r, i) => (r.kind === "lane" && !r.lane.after ? i : at), 0);

  // One filled button: on the tile it is about, else at the top.
  const same = (a: TeamPress | null | undefined) => JSON.stringify(a) === JSON.stringify(page.press);
  const pressOf = (it: { asks: string[] }) => page.presses.get(it.asks[0]) ?? null;
  const tiles = [...lanes.filter((l) => l.open), ...map.checks, ...(map.lead ? [map.lead] : [])];
  const cardFirst = page.press ? undefined : lanes.find((l) => l.card && l.open && !l.gone)?.id;
  const owner = page.press && tiles.find((t) => t.asks.length > 0 && same(pressOf(t)))?.id;

  const open = (chat: string | null, slot?: string) => {
    if (chat && nodes.some((n) => n.id === chat)) return () => onFocus([chat]);
    const at = run?.slots.find((s) => s.slot === slot || (chat && s.chat === chat));
    return at?.pty && onSlot ? () => onSlot(at) : undefined;
  };
  // Two accounts of one AI in the team: then it matters which.
  const accountOf = (chat: string | null) => {
    const own = nodes.find((n) => n.id === chat);
    const all = new Set(nodes.filter((n) => n.provider === own?.provider && state.nodes.some((p) => p.id === n.id)).map((n) => n.account));
    return run && own?.account && all.size > 1 ? own.account : "";
  };
  // A chat with several tasks is linked from the first of its tiles.
  const placed = [...(map.lead ? [map.lead] : []), ...lanes, ...map.checks];
  const firstOf = (it: MapLane | MapSide) => !!it.chat && placed.find((t) => t.chat === it.chat) === it;
  /** As its tile here says it, which is what the person pressed. */
  const calledChat = (chat: string) => placed.find((t) => t.chat === chat)?.name ?? nodes.find((n) => n.id === chat)?.name ?? "a closed chat";
  const links = whole.edges;
  const lines = useLines({ ws, links, state: whole, now, name: calledChat, act: connect, error, busy: !!props.busy });
  const canLink = (it: MapLane | MapSide) => state.enabled && !state.paused && firstOf(it) && nodes.length > 1 && cantLink(whole, it.chat!) === null;
  /** Why the one it starts from can't be linked any more. */
  const broken = !linking ? null : !state.enabled || state.paused ? "All links are paused" : cantLink(whole, linking);
  const targets = linking && !broken ? linkTargets(whole, linking, nodes.map((n) => n.id)) : [];
  const linkTo = (to: string) => { lines.link(linking!, to); setLinking(null); };
  /** Its links that no line is drawn for. */
  const apart = (it: MapLane | MapSide) => {
    const talks = "talks" in it ? it.talks.flatMap((t) => links.filter((e) => e.id === t.link)) : [];
    const away = firstOf(it) ? handLinks(links, it.chat).filter((l) => !lanes.some((x) => x.chat === l.with) || !("talks" in it)).map((l) => l.edge) : [];
    return [...talks, ...away].map((edge) => ({ edge, with: calledChat(edge.from === it.chat ? edge.to : edge.from) }));
  };
  /** Said on the tile: a link to a chat with no lane here. */
  const others = (it: MapLane | MapSide) => {
    const talks = "talks" in it ? it.talks.map((t) => t.link) : [];
    const names = apart(it).filter((l) => !talks.includes(l.edge.id)).map((l) => `“${l.with}”${l.edge.paused ? " (paused)" : ""}`);
    return names.length ? `Linked to ${names.join(", ")}` : "";
  };
  const chatPress = usePressed({ act: connect, error });
  const ask = (next: NonNullable<typeof asking>) => { chatPress.fresh(); setAsking(next); };
  const menuOf = (it: MapLane | MapSide, opens?: () => void): MenuItem[] => {
    const peer = state.nodes.find((p) => p.id === it.chat);
    const own = state.enabled && !state.paused && peer && !peer.paused && firstOf(it) ? lineTo(state, it.chat) : undefined;
    return [
      ...(opens ? [{ label: "Open the chat", onSelect: opens }] : []),
      ...(canLink(it) ? [{ label: "Link to another chat…", onSelect: () => setLinking(it.chat) }] : []),
      ...apart(it).map((l) => ({ label: `The line to “${l.with}”…`, onSelect: () => setLine(l.edge.id) })),
      ...(own ? lines.menu(own) : []),
      ...(peer && !peer.paused && state.enabled && !state.paused && firstOf(it) ? [
        { label: "Its role…", hint: peer.role ?? undefined, onSelect: () => ask({ what: "role", chat: peer.id }) },
        ...(whole.standby?.[peer.id] || listensTo(whole, peer.id).length ? [{ label: "Listen for a while…", onSelect: () => ask({ what: "listen", chat: peer.id }) }] : []),
        ...(!run && canJoinTeam(peer) ? [{ label: peer.orchestrator ? "Its team…" : "Let it give tasks…", onSelect: () => ask({ what: "lead", chat: peer.id }) }] : []),
      ] : []),
      ...(peer && state.enabled && !state.paused ? [peer.paused
        ? { label: "Resume its messages", onSelect: () => void connect({ op: "pause", id: peer.id, paused: false }) }
        : { label: "Stop its messages…", onSelect: () => setQuieting(peer.id) }] : []),
    ];
  };
  const sayOf = (it: MapLane | MapSide) => (it.chat && it.asks.some((key) => key === `ask-${it.chat}`) && props.asked?.(it.chat)) || it.say;
  /** Whose chat a task is in, as that chat is called once it is open. */
  const openCard = (id: string) => useUi.getState().selectCard(ws, id, true);
  const doerOf = (it: MapLane | MapSide) => {
    const slot = "slot" in it ? run?.slots.find((s) => s.slot === it.slot && s.part === "worker") : undefined;
    const name = slot && mapName(run!, slot);
    return name !== it.name && name;
  };
  const tile = (it: MapLane | MapSide, row: number, col: number, more: { style: CSSProperties; slim?: boolean; after?: boolean; /** So does the one under it. */ next?: boolean; also?: string; says?: ReactNode }) => {
    const gone = "gone" in it && it.gone;
    const target = linking && firstOf(it) ? targets.find((t) => t.id === it.chat) : undefined;
    const card = "card" in it && it.card;
    const opens = gone || (card && linking) ? undefined : card ? () => openCard(it.id) : linking ? (target && !target.why ? () => linkTo(target.id) : undefined) : open(it.chat, "slot" in it ? it.slot : it.id);
    const press = !gone && !linking && (!("open" in it) || it.open) ? pressOf(it) : null;
    const by = [it.by, accountOf(it.chat)].filter(Boolean).join(" · ");
    const menu = gone || linking || card ? [] : menuOf(it, opens);
    const plus = !gone && !linking && canLink(it);
    const from = linking && it.chat === linking;
    const full = "full" in it ? it.full : undefined;
    // What starts after another is in the same chat as that one.
    const doer = !more.after && doerOf(it);
    const words = linking ? (broken || card ? "" : from ? "From here" : target ? target.why ?? "Link here" : it.chat ? `Same chat as “${calledChat(it.chat)}”` : "No chat yet") : [doer, sayOf(it)].filter(Boolean).join(" · ");
    const also = linking ? "" : [more.also, others(it)].filter(Boolean).join(" · ");
    return (
      <article className="wall-map-tile" data-map-tile={it.id} data-plans={col === 0 ? (by.length > 13 ? "under" : "") : undefined} data-waits={it.mark === "needs-you" || undefined} data-slim={(more.slim && !press && !(card && it.open)) || undefined} data-after={more.after || undefined} data-next={more.next || undefined} data-from={from || undefined} data-target={(linking && !!opens) || undefined} style={more.style} title={full && full !== it.name ? full : undefined}>
        <div className="wall-map-head">
          <StateMark state={it.mark} />
          <h3>{opens ? <WallSpot look="name" data-spot={`${row},${col}`} onClick={opens} aria-label={[it.name, words, also, by].filter(Boolean).join(". ")}><span className="wall-map-name">{it.name}</span></WallSpot> : it.name}</h3>
          <p title={words}>{more.says && !linking ? <>{doer && `${doer} · `}{more.says}</> : words}{also && <span>{words && " · "}{also}</span>}</p>
          {by && <span className="wall-map-by">{by}</span>}
          {menu.length > 0 && <MoreMenu items={menu} trigger={({ ref, props: its, icon }) => (
            <span className="wall-map-more" data-open={its["aria-expanded"] || undefined}><WallButton look="quiet" ref={ref} aria-label={`More for ${it.name}`} {...its}><Icon name={icon} /></WallButton></span>
          )} />}
        </div>
        {press && <div className="wall-map-acts"><WallButton look={owner === it.id ? "main" : "plain"} aria-label={`${press.label}: ${it.name}`} onClick={() => go(press)}>{press.label}</WallButton></div>}
        {card && !gone && !linking && it.open && <div className="wall-map-acts"><WallButton look={it.id === cardFirst ? "main" : "plain"} aria-label={`Open the card: ${it.name}`} onClick={() => openCard(it.id)}>Open the card</WallButton></div>}
        {plus && <WallSpot look="plus" aria-label={`Link “${it.name}” to another chat`} title="Link to another chat" onClick={() => setLinking(it.chat)}><Icon name="add" size="sm" /></WallSpot>}
      </article>
    );
  };
  // On the line to the lane under it, or, to the reviewer, the tile's own words.
  const wire = (w: MapWire, lane: MapLane, to: MapLane | null, row: number) => {
    // On the lane's own words: a question of the chat's can begin like them.
    const review = ofReview(lane), told = review ? lane.say : sayOf(lane);
    const says = to ? wireSays(w, now) || "linked" : review ? laneSays(lane, now) : told;
    const words = wireWords(w, lane.name, to?.name ?? null, now);
    const arrow = !w.way || !to ? null : w.way === "out" ? "down" : "up";
    const drawn = <span className="wall-map-says" data-way={arrow ?? undefined} aria-hidden="true">{arrow && <Icon name="back" size="sm" />}{says}</span>;
    const its = opened?.lane === lane.id && opened.down === !!to;
    // Words that aren't of the review are the tile's: a press opens its chat,
    // where a question is answered.
    // WebKit doesn't focus a pressed button: Esc has to reach the map.
    return to || review ? (
      <WallSpot look="word" data-spot={`${row},${to ? 1 : 2}`} aria-label={to ? words : `${told}. ${words}`} aria-expanded={its} disabled={lane.gone}
        onClick={(e) => { e.currentTarget.focus(); setOpened(its ? null : { lane: lane.id, down: !!to }); }}>{drawn}</WallSpot>
    ) : <>{says}{words && <span className="wall-unseen">. {words}</span>}</>;
  };
  const say = (lane: MapLane, to: MapLane | null) => {
    const w = to ? lane.down! : lane.wire!;
    const item = state.items.find((i) => i.id === w.item);
    // Who does a task has no line of its own to the reviewer: the review, and
    // the fix that comes back, are sent by who plans.
    const link = to ? state.edges.find((e) => e.id === lane.down!.link) : lineTo(state, w.way === "back" ? lane.chat : map.checks.find((c) => c.id === lane.check)?.chat);
    const text = wireText(state, w);
    return (
      <div role="region" className="wall-map-say" aria-label={wireWords(w, lane.name, to?.name ?? null, now)}>
        <div className="wall-map-say-head"><p>{wireWords(w, lane.name, to?.name ?? null, now)}</p><WallButton look="quiet" onClick={shut}>Close</WallButton></div>
        {text && <p className="wall-map-text" dir="auto">{text}</p>}
        <div className="wall-map-acts">
          {link && state.enabled && !state.paused && lines.acts(link)}
          {item && <WallButton look="quiet" onClick={() => onOpen(item.id)}>See it in all messages</WallButton>}
        </div>
      </div>
    );
  };

  const box = useRef<HTMLDivElement>(null);
  const spots = () => [...(box.current?.querySelectorAll<HTMLElement>("[data-spot]") ?? [])].map((el) => {
    const [row, col] = el.dataset.spot!.split(",").map(Number);
    return { el, row, col };
  });
  // What the keyboard was on can go away by itself (a review that is
  // over): it stays on that lane, or on the nearest one.
  const on = useRef({ id: "", row: 0 });
  useEffect(() => {
    const at = document.activeElement;
    if (!keys || (at && box.current?.contains(at))) return;
    const all = at === document.body ? spots() : [];
    const near = all.find((s) => s.el.closest<HTMLElement>("[data-map-tile]")?.dataset.mapTile === on.current.id)
      ?? all.filter((s) => s.col === 1).sort((a, b) => Math.abs(a.row - on.current.row) - Math.abs(b.row - on.current.row))[0];
    if (near) near.el.focus();
    else setKeys(false);
  });
  /** Closed, the keyboard is back on what it was opened from, or on its tile
   *  where that opens nothing any more. */
  const shut = () => {
    const was = box.current?.querySelector<HTMLElement>('.wall-map-word[aria-expanded="true"]')
      ?? spots().find((s) => s.col === 1 && s.el.closest<HTMLElement>("[data-map-tile]")?.dataset.mapTile === opened?.lane)?.el;
    setOpened(null);
    was?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (e.key === "Escape" && opened) {
      e.preventDefault();
      return shut();
    }
    const all = spots(), at = all.find((s) => s.el === e.target);
    const to = at && mapStep(all, at, e.key);
    if (!to) return;
    e.preventDefault();
    setKeys(true);
    to.el.focus();
  };
  /** Back from choosing, on the tile it started from. */
  const unlink = () => {
    const was = linking;
    setLinking(null);
    requestAnimationFrame(() => spots().find((s) => s.col !== 2 && s.el.closest<HTMLElement>("[data-map-tile]")?.dataset.mapTile === placed.find((t) => t.chat === was)?.id)?.el.focus());
  };
  // On the document: a press on an empty spot takes the focus off the map.
  const leave = useRef(unlink);
  useEffect(() => { leave.current = unlink; });
  useEffect(() => {
    if (!linking) return;
    const esc = (e: globalThis.KeyboardEvent) => {
      // Another project, or a page over the Map: that Esc isn't for it.
      if (cancel.current?.checkVisibility?.({ visibilityProperty: true }) === false) return;
      if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); leave.current(); }
    };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [linking]);
  const lined = line ? whole.edges.find((e) => e.id === line) : undefined;
  const waking = lead ? state.waking?.[lead] : undefined;
  const askedPeer = asking && whole.nodes.find((p) => p.id === asking.chat);
  const ofChat = { state: whole, name: calledChat, act: chatPress.act, error: chatPress.error, busy: !!props.busy, onClose: () => setAsking(null) };
  const menu: MenuItem[] = [
    { label: "Time, turns and copies", onSelect: props.onDetails },
    { label: "All links and messages", onSelect: props.onMap },
    ...(state.enabled && !state.paused ? [{ label: "Pause all links…", onSelect: props.onPauseAll }] : []),
    ...(lead && state.enabled && !state.paused ? [{ label: "Wake stopped chats…", value: waking && !waking.stopped ? `${waking.left} left` : undefined, onSelect: () => ask({ what: "wake", chat: lead }) }] : []),
    // With none ready it says what to open first.
    ...(state.enabled && !state.paused && state.team && (!run || state.team.links.some((l) => l.state === "ready")) ? [{ label: "Recreate links from last time…", onSelect: () => setRelinking(true) }] : []),
    ...(team.again ? [{ label: "Resume team…", onSelect: team.again }] : []),
    ...(run ? ["divider" as const, { label: "End team…", onSelect: props.onEnd }] : []),
  ];

  const news = lastNews(state, run);
  const checked = map.checks.length > 0, { head, sub } = mapSays(page, map, lanes);
  // One thing waits for the person: the rest steps back, never out of reading.
  const waits = linking === null && placed.some((t) => t.mark === "needs-you" && !("gone" in t && t.gone));
  const under = (i: number) => rows.slice(i + 1).flatMap((r) => (r.kind === "lane" ? [r.lane] : []))[0];
  const trunk = (i: number) => ({ "data-up": (i > 0 && i <= last) || undefined, "data-down": i < last || undefined });
  return (
    <>
    <section className="wall-map" hidden={shownPage !== null} aria-label="Map of the team" data-wall-run={run ? `${ws}:${run.id}` : undefined}
      data-run-state={run ? runState(run, { asks: nodes, items: state.items, before: state.before, held: props.wakeHeld }) : "hand"}>
      <div className="wall-map-top" style={top ? { minHeight: top } : undefined}>
        {linking ? <>
          <div><div role="status"><h2>{broken ? `“${calledChat(linking)}” can’t be linked now` : `Link “${calledChat(linking)}” to which chat?`}</h2></div><p>{broken ? `${broken}.` : "Press the other chat. Esc goes back."}</p></div>
          <WallButton ref={cancel} onClick={unlink}>Cancel</WallButton>
        </> : <>
        <div>
          {choose}
          <div role="status"><h2>{head}</h2></div>
          {(sub || news !== null) && <p>{sub}{news !== null && <span> {newsWords(news, now)}.</span>}</p>}
          {run?.state === "paused" && resume.extra && <Mapped>{resume.extra}</Mapped>}
          {((main && !owner) || toRead > 0) && (
            <div className="wall-map-acts">
              {!owner && main}
              {toRead > 0 && <WallButton look="quiet" onClick={props.onDetails}>{`Details · ${toRead} to read`}</WallButton>}
            </div>
          )}
          {troubles && <p role="alert">{troubles}{error && <> <WallButton look="quiet" onClick={onRefresh}>Refresh</WallButton></>}</p>}
        </div>
        {canStop && <WallButton look="quiet" data-run="stop" onClick={(e) => stopped(e, act({ op: "pauseRun" }))}>Stop</WallButton>}
        <MoreMenu items={menu} trigger={({ ref, props: its, icon }) => <WallButton look="quiet" ref={ref} aria-label="More for this team" {...its}><Icon name={icon} /></WallButton>} />
        </>}
      </div>
      <div className="wall-map-lanes" ref={box} data-many={many || undefined} data-waiting={waits || undefined} data-checked={checked || undefined} data-alone={!rows.length || undefined} data-unled={(!map.lead && rows.length > 0) || undefined} onKeyDown={onKeyDown}
        onPointerOver={(e) => setOver(!!(e.target as Element).closest(".wall-map-tile, .wall-map-word, .wall-map-say"))} onPointerLeave={() => setOver(false)}
        onFocus={(e) => {
          const spot = e.target.closest<HTMLElement>("[data-map-tile], [data-lane]");
          on.current = { id: spot?.dataset.mapTile ?? spot?.dataset.lane ?? "", row: Number(e.target.dataset.spot?.split(",")[0] ?? on.current.row) };
        }}
        onPointerDown={() => setKeys(false)} onKeyUp={(e) => { if (e.key === "Tab") setKeys(true); }}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setKeys(false); }}>
        {map.lead && tile(map.lead, 0, 0, { style: { gridRow: "1 / span 2", gridColumn: 1 } })}
        {rows.length > 0 && (
          <ul aria-label={lanes.some((l) => l.card) ? "Tasks and cards" : "Tasks"}>
            {rows.map((r, i) => {
              const at = { gridRow: i + 1 };
              if (r.kind === "done") return (
                <li key="done"><div className="wall-map-tile" data-slim style={{ ...at, gridColumn: 3 }}>
                  <div className="wall-map-head"><StateMark state="ready" /><h3>{map.done.length} {map.done.some((d) => d.card) ? "" : "tasks "}done</h3><p>{map.done.map((d) => d.name).join(", ")}</p>
                    <span><WallButton look="quiet" aria-expanded={allDone} aria-label={allDone ? "Show the finished tasks in one line" : "Show the finished tasks"} onClick={() => setAllDone(!allDone)}>{allDone ? "Hide" : "Show"}</WallButton></span></div>
                </div></li>
              );
              const lane = r.lane, off = r.kind !== "lane" || !!lane.after;
              const sides = <>
                <span className="wall-map-line" data-side="left" {...trunk(i)} data-off={off || undefined} style={{ ...at, gridColumn: 2 }} aria-hidden="true" />
                {checked && <span className="wall-map-line" data-side="right" {...trunk(i)} data-off={off || (r.kind === "lane" && !lane.wire) || undefined} data-live={(r.kind === "lane" && !!lane.wire?.item) || undefined} style={{ ...at, gridColumn: 4 }} aria-hidden="true" />}
              </>;
              if (r.kind === "lane") return (
                <li key={lane.id} data-lane={lane.id} data-gone={lane.gone || undefined}>
                  {sides}
                  {tile(lane, i, 1, { style: { ...at, gridColumn: 3 }, says: checked && lane.wire ? wire(lane.wire, lane, null, i) : undefined, slim: many, after: !!lane.after, next: !!lane.after && !!under(i)?.after, also: lane.talks.length ? `Linked to ${lane.talks.map((t) => `“${t.with}”`).join(", ")}` : undefined })}
                </li>
              );
              return (
                <Fragment key={`${lane.id}-${r.kind}-${r.next ? "down" : ""}`}>
                  <li>{sides}{r.kind === "down"
                    ? <span className="wall-map-down" style={{ ...at, gridColumn: 3 }}>{wire(lane.down!, lane, r.next!, i)}</span>
                    : <div style={{ ...at, gridColumn: 3 }}>{say(lane, r.next ?? null)}</div>}</li>
                </Fragment>
              );
            })}
          </ul>
        )}
        {map.checks.map((c, i) => <Fragment key={c.id}>{tile(c, i, 3, { style: { gridRow: `${i * 2 + 1} / span 2`, gridColumn: 5 } })}</Fragment>)}
      </div>
      {map.outside.length > 0 && (
        <div className="wall-map-outside">
          <span>{map.outside.length === 1 ? "1 chat of this project isn’t in this team" : `${map.outside.length} chats of this project aren’t in this team`}</span>
          {linking ? !broken && map.outside.map((id) => {
            const why = targets.find((t) => t.id === id)?.why;
            return why ? <span key={id}>{calledChat(id)}: {why}</span> : <WallButton key={id} aria-label={`Link here: ${calledChat(id)}`} onClick={() => linkTo(id)}>{calledChat(id)}</WallButton>;
          }) : <WallButton look="quiet" aria-expanded={away} aria-label={away ? "Hide the chats that aren’t in this team" : "Show the chats that aren’t in this team"} onClick={() => setAway(!away)}>{away ? "Hide" : "Show"}</WallButton>}
          {away && !linking && map.outside.map((id) => <WallButton key={id} aria-label={`Open the chat: ${nodes.find((n) => n.id === id)?.name}`} onClick={() => onFocus([id])}>{nodes.find((n) => n.id === id)?.name}</WallButton>)}
        </div>
      )}
      {lined && <LineSheet edge={lined} state={whole} now={now} name={calledChat} lines={lines} act={connect} error={error} busy={!!props.busy} onOpen={onOpen} onFocus={onFocus} onClose={() => setLine(null)} />}
      {!lined && lines.sheet}
      {asking && askedPeer && (asking.what === "role" ? <RoleSheet {...ofChat} peer={askedPeer} />
        : asking.what === "listen" ? <ListenSheet {...ofChat} peer={askedPeer} onFocus={onFocus} />
          : asking.what === "lead" ? <LeadSheet {...ofChat} peer={askedPeer} nodes={nodes} onFocus={onFocus} />
          : <WakeSheet {...ofChat} lead={askedPeer.id} />)}
      {quieting && <StopChatSheet called={[...lanes, ...map.checks, ...(map.lead ? [map.lead] : [])].find((t) => t.chat === quieting)?.name ?? "this chat"} after={run ? "The team waits until you resume them." : "Its team can’t reach it until you resume them."}
        onStop={() => void connect({ op: "pause", id: quieting, paused: true })} onClose={() => setQuieting(null)} />}
      {relinking && (
        <WallSheet title="Links from last time" onClose={() => setRelinking(false)} actions={<WallButton onClick={() => setRelinking(false)}>Close</WallButton>}>
          <Mapped><TeamRestore onWall ws={ws} state={state} nodes={nodes} act={async (a) => { const ok = await connect(a); if (ok) setRelinking(false); return ok; }} busy={!!props.busy} /></Mapped>
        </WallSheet>
      )}
    </section>
    {shownPage?.at === "details" && (
      <MapPagePlace at="details">
        {troubles && <p role="alert" className="wall-team-trouble">{troubles}{error && <> <WallButton look="quiet" onClick={onRefresh}>Refresh</WallButton></>}</p>}
        <div className="wall-team-details"><TeamDetails {...props} its={team} /></div>
      </MapPagePlace>
    )}
    {shownPage?.at === "copies" && <TeamCopies ws={ws} names={copies.names} />}
    {shownPage?.at === "changes" && <TeamChanges key={shownPage.copy} ws={ws} copy={all.find((c) => c.id === shownPage.copy)} name={copies.names.get(shownPage.copy) ?? "This copy"} from={shownPage.from} />}
    {sheets}
    </>
  );
}
