// What the Map, the Wall's line and the list beside a chat say, where they
// said something else of the same thing (round of 1 January 2027).
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TeamBriefs } from "../components/wallPage/TeamBriefs";
import { TeamMap, type TeamMapProps } from "../components/wallPage/TeamMap";
import { WallSide } from "../components/wallPage/WallSide";
import type { WallTileProps } from "../components/wall";
import { useCardLineNotice } from "../hooks/useCardLineNotice";
import type { ConnectState, Edge, Item, Peer } from "../lib/connectIpc";
import { NOT_LISTENING } from "../lib/connectListening";
import { fixtureCard, PRESENTATION_FIXTURES } from "../lib/cardPresentation.fixtures";
import { presentCard } from "../lib/cardPresentation";
import { wallItems, type WallItem } from "../lib/wallItems";
import type { GraphNode } from "../components/connect/Graph";
import { noteLine, resetCardRunForTests } from "../store/cardRunStore";
import { useKanban } from "../store/kanbanStore";
import { briefsOf, useTeamBriefs } from "../store/teamBriefs";
import { useTiles } from "../store/tileStore";
import { renderUi, screen, within } from "./render";

const NOW = 60 * 60_000;
const peer = (id: string, extra: Partial<Peer> = {}) => ({ id, pty: `pty-${id}`, provider: "Claude", ready: true, capable: true, identified: true, paused: false, ...extra }) as Peer;
const node = (id: string, name: string) => ({ id, name, provider: "Claude", account: "", status: "", detail: "", paused: false, ready: true }) as GraphNode;
const edge = (from: string, to: string, extra: Partial<Edge> = {}) => ({ id: `${from}-${to}`, from, to, both: true, topic: "Opening hours", paused: false, delegate: null, ...extra }) as Edge;
const item = (extra: Partial<Item>) => ({ id: "m", from: "a", to: ["b"], kind: "note", text: "Closed at noon.", revision: "", status: "sent", reviews: [], received: [], created: NOW - 120_000, delegated: false, ...extra }) as unknown as Item;
const proposals = [{ id: "p", from: "lead", at: 1, stage: "decided", cleaned: false, cards: ["c1", "c2"].map((id) => ({ id, title: id, text: "", area: null, created: true })) }];
const line = (steps: string[], why: string | null = null) => ({ proposal: "p", cards: steps.map((step, i) => ({ id: `c${i + 1}`, step })), atOnce: 1, afterMerge: false, hours: 4, ms: 0, until: null, why });
const hand = (extra: object = {}) => ({ enabled: true, paused: false, version: 1, run: null, items: [], proposals, nodes: [peer("lead", { orchestrator: true }), peer("a")], edges: [edge("lead", "a", { tasksTo: "a" })], ...extra }) as unknown as ConnectState;
const none = vi.fn();
const props = (state: ConnectState, extra: Partial<TeamMapProps> = {}): TeamMapProps => ({
  ws: "w", state, run: null, nodes: [node("lead", "Chat about the winter prices"), node("a", "Search"), node("b", "News")], now: NOW, listening: NOT_LISTENING, wakeHeld: [], onReview: none, runAct: vi.fn(async () => null), onListen: vi.fn(async () => []),
  act: vi.fn(async () => true), connect: vi.fn(async () => true), onFocus: none, onOpen: none, onSlot: none, onEnd: none, onOpenCopies: none, onMap: none, onDetails: none, onChats: none, onPauseAll: none, onTurnOff: none, onRefresh: none, busy: false, error: "", ...extra,
}) as unknown as TeamMapProps;
const fixtures = { copy_list: [], connect_run_tools: null, terminal_sessions_history_all: { sessions: [] } };
const title = (state: ConnectState) => {
  const r = renderUi(<TeamMap {...props(state)} />, { fixtures });
  const at = screen.getByRole("heading", { level: 2 });
  const out = [at.textContent, at.closest("div")!.parentElement!.querySelector("p")?.textContent ?? ""];
  r.unmount();
  return out;
};
/** A card at work when Plyloft was closed. */
const stopped = (id: string) => ({ ...fixtureCard(id, { notes: "x", columnId: "in_progress", lastRunStatus: "running", builder: { vendor: "claude", startedAt: 1, snapshots: [], sessionLost: true, lostOnRestart: true } as never }), workspaceId: "w" });
const board = (...cards: object[]) => useKanban.setState({ byWorkspace: { w: { cards, loaded: true } } } as never);
beforeEach(() => resetCardRunForTests());
afterEach(() => { board(); useTiles.setState({ byWorkspace: {} }); useTeamBriefs.setState({ byWorkspace: {} }); });

describe("the title of the Map", () => {
  const ask = "Ask Chat about the winter prices for the next task, in its chat.";
  it("says the cards at work, and Paused after Stop", () => {
    expect(title(hand({ cardRun: line(["working", "waiting"]) }))).toEqual(["Cards: 1 working, 1 to start.", ask]);
    expect(title(hand({ cardRun: line(["waiting", "waiting"], "person") }))).toEqual(["Cards: 2 to start.", `Paused: you stopped it. ${ask}`]);
    expect(title(hand())[0]).toBe("No task is open.");
  });
  it("says a card the person started", () => {
    board({ ...fixtureCard("c1", { notes: "x", columnId: "in_progress", verifyStatus: "running" }), workspaceId: "w" });
    expect(title(hand())[0]).toBe("Cards: 1 working.");
  });
  it("says the cards that wait where no chats are linked", () => {
    const alone = { nodes: [], edges: [] };
    expect(title(hand({ ...alone, cardRun: line(["waiting", "waiting", "waiting"], "quit") }))).toEqual(["Cards: 3 to start.", "Paused: Plyloft was closed."]);
    expect(title(hand(alone))[0]).toBe("No chats are linked now.");
  });
});

describe("after Plyloft is opened again", () => {
  function Line() { const n = useCardLineNotice("w"); return <p>{n?.title}</p>; }
  it("the Wall's line says paused of the cards whose tiles say it", () => {
    board(stopped("c1"), stopped("c2"));
    expect(presentCard(stopped("c1") as never, PRESENTATION_FIXTURES[0].live).headline).toBe("Paused when Plyloft closed");
    noteLine("w", { version: 1, cardRun: line(["needsYou", "needsYou", "waiting"], "quit") } as never);
    const r = renderUi(<Line />);
    expect(r.container.textContent).toBe("Cards: 2 paused, 1 to start · Paused: Plyloft was closed");
  });
  it("one that does ask still needs the person", () => {
    board(stopped("c1"), { ...stopped("c2"), builder: { ...stopped("c2").builder, lostOnRestart: false } });
    noteLine("w", { version: 1, cardRun: line(["needsYou", "needsYou", "waiting"], "quit") } as never);
    expect(renderUi(<Line />).container.textContent).toMatch(/^Cards: 1 needs you, 1 paused, 1 to start/);
  });
  it("nor does the team's tile ask for such a card", () => {
    const run = { id: "r", goal: "Footer", startedAt: 1, state: "paused", why: "quit", ready: false, look: [], after: [], limits: {}, used: {}, slots: [{ slot: "lead", provider: "Claude", part: "lead", state: "on", why: null, pty: null, chat: null, copyId: null, place: "project" }] };
    const of = (group: string) => wallItems({
      projects: [{ id: "w", cwd: "/p" }], tiles: {}, saved: {}, cards: { w: [stopped("c1")] }, copies: {}, states: {}, teams: { w: { run, cardRun: line(["needsYou"], "quit"), paused: false } }, said: { "w:c1": { group, checked: false, headline: "Paused when Plyloft closed" } },
    } as never).find((x: WallItem) => x.kind === "team")!.state.kind;
    expect([of("on_hold"), of("needs_you")]).toEqual(["paused", "yourTurn"]);
  });
});

it("a pair of linked chats says who wrote to whom", () => {
  const two = (extra: Partial<Item>) => {
    const r = renderUi(<TeamMap {...props(hand({ proposals: [], nodes: [peer("a"), peer("b")], edges: [edge("a", "b")], items: [item(extra)] }))} />, { fixtures });
    const says = within(screen.getByRole("list", { name: "Linked chats" })).getByRole("button").querySelector(".wall-row-value")!.textContent;
    r.unmount();
    return says;
  };
  expect(two({})).toBe("“Search” sent “News” a message 2 minutes ago");
  expect(two({ from: "b", to: ["a"], created: NOW })).toBe("“News” sent “Search” a message");
});

it("who plans keeps its whole name, with what it does under it", () => {
  renderUi(<TeamMap {...props(hand())} />, { fixtures });
  const tile = document.querySelector<HTMLElement>('[data-map-tile="lead"]')!;
  expect([tile.dataset.plans, tile.querySelector(".wall-map-by")!.textContent]).toEqual(["under", "Gives the tasks"]);
  expect(document.querySelector<HTMLElement>('[data-map-tile="a"]')!.dataset.plans).toBeUndefined();
  const css = readFileSync("src/components/wallPage/teamMap.css", "utf8");
  expect(css).toMatch(/\[data-plans\] \.wall-map-name \{[^}]*white-space: normal;/);
  expect(css).toMatch(/\[data-plans="under"\] \.wall-map-head > \.wall-map-by \{[^}]*grid-row: 2;/);
});

describe("beside a chat of a team that ended", () => {
  const tile = (id: string, extra: object = {}) => ({ id: `t-${id}`, ptyId: `pty-${id}`, workspaceId: "w", kind: "claude", label: id, labelSource: "auto", cwd: "/p", status: "running", pendingClose: false, ...extra });
  const shown = (id: string, state: WallTileProps["state"] = "quiet") => {
    const its = { id, viewKey: id, kind: "chat", workspaceId: "w", name: id, cards: [], members: [{ id, tileId: `t-${id}` }], state: { kind: "idle", since: null, by: null } } as unknown as WallItem;
    return { item: its, spoken: its, tile: { name: id, state } as WallTileProps };
  };
  const side = (state: ConnectState, tiles: object[], on: ReturnType<typeof shown>[]) => {
    useTiles.setState({ byWorkspace: { w: { tiles } } } as never);
    function Side() {
      const [brief] = useTeamBriefs(briefsOf("w"));
      return <><TeamBriefs {...props(state)} tileOf={(chat) => (chat ? `t-${chat}` : null)} />{brief && <WallSide workspaceId="w" tiles={on} out={new Set()} current={[]} team={brief} front={["t-a"]} onOpen={none} />}</>;
    }
    const r = renderUi(<Side />, { fixtures });
    const names = (label: string) => [...(screen.queryByRole("list", { name: label })?.querySelectorAll(".wall-row-text > span:first-child") ?? [])].map((x) => x.textContent);
    const out = { team: names("Chats of the team"), others: names("Chats and cards"), rows: [...document.querySelectorAll(".wall-team-aside li")].map((x) => x.textContent) };
    r.unmount();
    return out;
  };
  const did = (id: string, text: string) => item({ id, from: "lead", to: ["a"], kind: "task", text, status: "accepted" });
  const tasks = hand({ proposals: [], items: [did("t1", "ALPHA.md"), did("t2", "BETA.md")] });
  it("each is there once, by the name its header has", () => {
    const ended = [tile("lead", { teamName: "Planner · Footer" }), tile("a", { teamName: "Worker 1 · ALPHA.md" }), tile("x")];
    expect(side(tasks, ended, [shown("lead"), shown("a"), shown("x")])).toMatchObject({ team: ["Planner · Footer", "Worker 1 · ALPHA.md"], others: ["x"] });
    const named = [ended[0], tile("a", { teamName: "Worker 1 · ALPHA.md", label: "Prices", labelSource: "user" })];
    expect(side(tasks, named, [shown("a")]).team).toEqual(["Planner · Footer", "Prices"]);
  });
  it.each([["needs-you", "Needs you"], ["working", "Working"]] as const)("one whose tile alone knows that it is %s says so there", (state, words) => {
    const ended = [tile("lead", { teamName: "Planner" }), tile("a", { teamName: "Worker 1" })];
    const over = { ...tasks, items: tasks.items.map((i) => ({ ...i, status: "cancelled" })) } as ConnectState;
    const at = side(over, ended, [shown("lead"), shown("a", state)]);
    expect([at.team, at.others]).toEqual([["Planner", "Worker 1"], []]);
    expect(at.rows[1]).toContain(words);
    expect(side(over, ended, [shown("lead"), shown("a")]).rows[1]).not.toContain(words);
  });
  it("a team by hand that never was Plyloft's stays as it is", () => {
    const { team, others } = side(tasks, [tile("lead"), tile("a")], [shown("lead"), shown("a")]);
    expect([team.sort(), others.sort()]).toEqual([["ALPHA.md", "BETA.md", "Chat about the winter prices"], ["a", "lead"]]);
  });
});
