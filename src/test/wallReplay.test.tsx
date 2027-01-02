// Card 4.3: after an absence the Wall goes over it again, on the tiles, when
// the person asks. It leaves everything as it is now.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WallBarActions } from "../components/wallPage/WallBarActions";
import { WallPage } from "../components/wallPage/WallPage";
import type { AwayEvent, AwayKind } from "../lib/whileAway";
import { useCopies } from "../store/copiesStore";
import { useDoctor } from "../store/doctorStore";
import { useWhileAway } from "../store/presence";
import { useProjectsPage } from "../store/projectsPage";
import { useKanban } from "../store/kanbanStore";
import { resetReopenAllForTests, useReopenAll } from "../store/reopenAll";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useTiles, type Tile } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { setWallOpen, wallOpenOf } from "../store/wallOpen";
import { loadWallPlaces } from "../store/wallPlaces";
import { useWallMap } from "../store/wallMap";
import { resetReplayForTest, useReplay } from "../store/wallReplay";
import { noteLook, resetWallSeenForTest } from "../store/wallSeen";
import { useWorkspaces } from "../store/workspaceStore";
import { boardWorkspace } from "./boardFixtures";
import { act, fireEvent, renderUi, screen, tauri, within } from "./render";

const MIN = 60_000;
const NOW = new Date(2026, 11, 30, 8, 0).getTime();
const SINCE = new Date(2026, 11, 29, 23, 10).getTime();
const clock = (h: number, m: number, day = 30) => new Date(2026, 11, day, h, m).getTime();
const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

const change = (label: string, over: Partial<Tile>) =>
  act(() => useTiles.setState((s) => ({ byWorkspace: { a: { ...s.byWorkspace.a!, tiles: s.byWorkspace.a!.tiles.map((t) => (t.label === label ? { ...t, ...over } : t)) } } })));
const idOf = (label: string) => useTiles.getState().byWorkspace.a!.tiles.find((t) => t.label === label)!.id;
const ev = (label: string, what: AwayKind, at: number): AwayEvent => ({ workspaceId: "a", target: { kind: "tile", tileId: label === "Old header" ? "gone" : idOf(label) }, title: label, what, at });
const away = (...events: AwayEvent[]) => act(() => useWhileAway.setState({ away: { since: SINCE, back: NOW, rows: [], more: false, events } }));
const night = () => away(ev("Search", "asked", clock(23, 40, 29)), ev("Checkout", "checksFailed", clock(2, 14)), ev("Old header", "merged", clock(6, 40)));

const tile = (name: string) => screen.getByRole("article", { name });
const names = () => screen.getAllByRole("article").map((t) => t.getAttribute("aria-labelledby") && within(t).getByRole("heading").textContent);
const offer = () => screen.queryByRole("button", { name: /^See what happened/ });
const stop = () => screen.queryByRole("button", { name: "Stop" });
const replayed = (name: string) => tile(name).querySelector(".wall-tile-replay")?.textContent ?? null;
const later = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const press = (el: HTMLElement) => { el.focus(); fireEvent.click(el, { detail: 0 }); };

beforeEach(async () => {
  resetReplayForTest();
  resetReopenAllForTests();
  resetWallSeenForTest();
  tauri().allowUnhandled();
  act(() => {
    useWhileAway.setState({ away: null });
    useTiles.setState({ byWorkspace: {} });
    useCopies.setState({ byWorkspace: {} });
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
    setWallOpen("a", null);
    useProjectsPage.setState({ open: false });
    useDoctor.setState({ env: { path: "/usr/bin", shell: "/bin/zsh", claudePath: "/c", codexPath: null } } as never);
    useWorkspaces.setState({ workspaces: ["a", "b"].map((id) => ({ ...boardWorkspace, id, name: `Project ${id}`, cwd: `/${id}` })), activeId: "a" });
    useKanban.setState({ byWorkspace: { a: { cards: [], loaded: true } } } as never);
    useUi.setState({ centerMode: { a: "wall" }, selectedCardId: {} });
    for (const label of ["Search", "Checkout", "Prices"]) useTiles.getState().addClaudeTile("a", "/a", { label });
    useTiles.setState((s) => ({ byWorkspace: { a: { ...s.byWorkspace.a!, tiles: s.byWorkspace.a!.tiles.map((t) => ({ ...t, ptyId: `p-${t.label}`, status: "running" as const, lastOutputAt: NOW })) } } }));
  });
  change("Search", { question: "decision" });
  await loadWallPlaces();
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("is offered after an absence with two things or more, and never starts by itself", () => {
  renderUi(<WallPage workspaceId="a" />);
  expect(offer()).toBeNull();
  away(ev("Search", "asked", clock(23, 40, 29)));
  expect(offer()).toBeNull();
  night();
  expect(offer()!.textContent).toBe(`See what happened since ${time(SINCE)}`);
  later(60_000);
  expect(stop()).toBeNull();
  act(() => useWhileAway.setState((s) => ({ away: { ...s.away!, since: SINCE - 24 * 60 * MIN } })));
  expect(offer()!.textContent).toBe(`See what happened since Monday ${time(SINCE)}`);
});

it("plays the night on the tiles, and leaves each as it is now", () => {
  renderUi(<WallPage workspaceId="a" />);
  night();
  const before = [names(), screen.getAllByRole("article").map((t) => t.textContent)];
  const checkout = tile("Checkout").textContent;
  const button = offer()!;
  press(button);
  // One button: the keyboard is still on it.
  expect(stop()).toBe(button);
  expect(document.activeElement).toBe(button);
  // Until its hour each is as it is now.
  expect(screen.getAllByRole("article").map((t) => t.textContent)).toEqual(before[1]);
  later(1_400);
  expect(replayed("Search")).toBe(`${time(clock(23, 40, 29))} Stopped on a question`);
  expect([replayed("Checkout"), tile("Checkout").textContent]).toEqual([null, checkout]);
  later(1_400);
  expect(replayed("Checkout")).toBe(`${time(clock(2, 14))} Checks failed`);
  expect(tile("Checkout").dataset.just).toBe("true");
  expect(tile("Search").dataset.just).toBeUndefined();
  later(1_400);
  expect(document.querySelector(".wall-page-bar")!.textContent).toContain("Old header: Pull request merged");
  expect(names()).toEqual(before[0]);
  later(1_400);
  expect([names(), screen.getAllByRole("article").map((t) => t.textContent)]).toEqual(before);
  // Seen to its end, it goes; the keyboard goes to the first tile.
  expect([offer(), stop()]).toEqual([null, null]);
  expect(document.activeElement).toBe(within(tile(names()[0]!)).getByRole("button", { name: names()[0]! }));
});

it("asked for on a team's Map, it plays on the tiles; and going to the Map ends it", () => {
  act(() => useWallMap.setState({ team: { a: "Faster checkout" }, on: { a: true } }));
  renderUi(<WallPage workspaceId="a" />);
  night();
  press(offer()!);
  expect([useWallMap.getState().on.a, useReplay.getState().run !== null]).toEqual([false, true]);
  press(screen.getByRole("tab", { name: "Map" }));
  expect([useWallMap.getState().on.a, useReplay.getState().run]).toEqual([true, null]);
  act(() => useWallMap.setState({ team: {}, on: {} }));
});

it("keeps the orange dot of whoever waits, and of who starts to wait meanwhile", () => {
  renderUi(<WallPage workspaceId="a" />);
  night();
  press(offer()!);
  const orange = (name: string) => [tile(name).dataset.waits, !!tile(name).querySelector(".wall-mark--needs-you")];
  later(2_800);
  expect(orange("Search")).toEqual(["true", true]);
  // A grey dot: it was then, not now.
  expect(orange("Checkout")).toEqual([undefined, true]);
  expect(replayed("Checkout")).not.toBeNull();
  const order = names();
  change("Checkout", { question: "decision" });
  change("Prices", { question: "decision" });
  expect([orange("Checkout"), orange("Prices")]).toEqual([["true", true], [undefined, true]]);
  expect(names()).toEqual(order);
  // Its Stop is still there, and the tiles were not given another size.
  expect(stop()).not.toBeNull();
  expect(tile("Prices").style.height).not.toBe("");
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(tile("Prices").style.height).toBe("");
});

it("takes no dropped file on a tile that shows the past, and takes it again after", () => {
  renderUi(<WallPage workspaceId="a" />);
  night();
  const takes = (name: string) => tile(name).dataset.dropZone;
  expect([takes("Search"), takes("Prices")]).toEqual(["wall-tile", "wall-tile"]);
  press(offer()!);
  later(1_400);
  expect(replayed("Search")).not.toBeNull();
  // Prices is as it is now all along.
  expect([takes("Search"), takes("Prices")]).toEqual([undefined, "wall-tile"]);
  press(stop()!);
  expect(takes("Search")).toBe("wall-tile");
});

it("a file held over a tile that goes to the past leaves no mark on it after", () => {
  renderUi(<WallPage workspaceId="a" />);
  night();
  press(offer()!);
  fireEvent.dragOver(tile("Search"), { dataTransfer: { types: ["application/x-atelier-path"], files: [], items: [], getData: () => "/a/x.md" } });
  expect(tile("Search").dataset.over).toBe("true");
  later(1_400);
  expect([replayed("Search") !== null, tile("Search").dataset.over]).toEqual([true, undefined]);
  press(stop()!);
  expect([tile("Search").dataset.dropZone, tile("Search").dataset.over]).toEqual(["wall-tile", undefined]);
});

it("keeps its places also when a chat closes or another opens under it", () => {
  renderUi(<WallPage workspaceId="a" />);
  night();
  press(offer()!);
  const order = names();
  // With the keyboard too, the first press only stops: nothing moves.
  for (const key of ["Alt", "Home"]) fireEvent.keyDown(within(tile("Checkout")).getByRole("button", { name: "Checkout" }), { key, altKey: true });
  expect([stop(), names()]).toEqual([null, order]);
  press(offer()!);
  act(() => {
    useTiles.setState((s) => ({ byWorkspace: { a: { ...s.byWorkspace.a!, tiles: s.byWorkspace.a!.tiles.filter((t) => t.label !== "Prices") } } }));
    useTiles.getState().addClaudeTile("a", "/a", { label: "New one" });
  });
  expect(names()).toEqual(order);
  fireEvent.click(stop()!);
  expect(names()).toContain("New one");
  expect(names()).not.toContain("Prices");
});

it("stops at once with Stop, Esc or a press on a tile, and stays offered", () => {
  renderUi(<WallPage workspaceId="a" />);
  night();
  for (const end of [
    () => fireEvent.click(stop()!),
    () => fireEvent.keyDown(stop()!, { key: "Escape" }),
    () => fireEvent.click(within(tile("Checkout")).getByRole("button", { name: "Checkout" })),
  ]) {
    press(offer()!);
    later(1_400);
    end();
    expect([replayed("Search"), replayed("Checkout"), stop()]).toEqual([null, null, null]);
    expect(offer()).not.toBeNull();
  }
  // That press opened nothing, and Esc didn't go to Projects.
  expect(screen.queryByRole("button", { name: "Wall" })).toBeNull();
  expect(useProjectsPage.getState().open).toBe(false);
  later(60_000);
  expect(stop()).toBeNull();
});

it("goes once its news was looked at, or answered from its tile, or after some work here", () => {
  renderUi(<WallPage workspaceId="a" />);
  night();
  const look = (label: string, at: number) => act(() => noteLook("a", [`tile:a:${idOf(label)}`], at, at));
  look("Checkout", NOW + 1);
  expect(offer()).not.toBeNull();
  change("Search", { question: null as never });
  expect(offer()).toBeNull();

  change("Search", { question: "decision" });
  expect(offer()).not.toBeNull();
  later(6 * MIN);
  look("Prices", NOW + 5 * MIN);
  expect(offer()).toBeNull();
});

it("isn't there beside an open chat, and stops when one opens", () => {
  renderUi(<WallPage workspaceId="a" />);
  night();
  press(offer()!);
  act(() => setWallOpen("a", idOf("Prices")));
  expect([offer(), stop()]).toEqual([null, null]);
  act(() => setWallOpen("a", null));
  expect(offer()).not.toBeNull();
  expect(stop()).toBeNull();
});

it("with less motion asked for, opens the plain list instead", () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduced-motion"), media: query, addEventListener() {}, removeEventListener() {} }));
  renderUi(<WallPage workspaceId="a" />);
  night();
  press(offer()!);
  const list = screen.getByRole("dialog", { name: `Since ${time(SINCE)}` });
  expect(within(list).getAllByRole("listitem").map((r) => r.textContent)).toEqual([
    `${time(clock(23, 40, 29))}SearchStopped on a question`,
    `${time(clock(2, 14))}CheckoutChecks failed`,
    "4 h 26 min with nothing",
    `${time(clock(6, 40))}Old header: Pull request merged`,
  ]);
  expect([stop(), replayed("Search")]).toEqual([null, null]);
  // Each opens its chat; one that is gone is only text.
  expect(within(list).getAllByRole("button").map((b) => b.querySelector(".wall-row-text > span")?.textContent ?? b.textContent)).toEqual(["Search", "Checkout", "Close"]);
  // It stays while it is read, whatever would take the button away.
  act(() => useReopenAll.setState({ run: { queue: ["a"], done: 0, total: 2, now: null, stopping: false } as never }));
  expect(list.isConnected).toBe(true);
  act(() => useWhileAway.setState({ away: null }));
  expect(list.isConnected).toBe(true);
  expect(within(list).getAllByRole("listitem")).toHaveLength(4);
  fireEvent.click(within(list).getByRole("button", { name: "Close" }));
  later(100);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(offer()).toBeNull();
  expect(document.activeElement).toBe(within(tile(names()[0]!)).getByRole("button", { name: names()[0]! }));
});

it("opens a chat from the list, and the rest can still be asked for", () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduced-motion"), media: query, addEventListener() {}, removeEventListener() {} }));
  renderUi(<WallPage workspaceId="a" />);
  night();
  press(offer()!);
  press(within(screen.getByRole("dialog")).getByRole("button", { name: /Checkout/ }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(wallOpenOf("a")).toEqual([idOf("Checkout")]);
  act(() => setWallOpen("a", null));
  expect(offer()).not.toBeNull();
});

it("says in the bar what happened to a tile this Wall doesn't show", () => {
  const items = useTiles.getState().byWorkspace.a!.tiles.map((t) => ({ viewKey: t.label, kind: "chat", workspaceId: "a", cards: [], members: [{ tileId: t.id, state: { kind: "asks", since: null } }], state: { kind: "asks", since: null } })) as never;
  renderUi(<WallBarActions workspaceId="a" items={items} out={new Set(["Checkout"])} waits={false} now={NOW} />);
  night();
  press(offer()!);
  later(2_800);
  expect(document.querySelector(".wall-bar-acts")!.textContent).toContain("Checkout: Checks failed");
});
