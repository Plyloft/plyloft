// What was looked at on the Wall: when a look counts, one for each chat, kept
// by names that last, and what is new since.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import app from "../App.tsx?raw";
import type { WallItem } from "../lib/wallItems";
import type { AwayEvent } from "../lib/whileAway";
import { lookedAt } from "../store/lookedAt";
import { resetPresenceForTests, startPresence } from "../store/presence";
import { useProjectsPage } from "../store/projectsPage";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useTileSeen } from "../store/tileSeenStore";
import { useTiles, type Tile } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { BEAT_MS, PERSON_MS, resetWallLookForTest, startWallLook } from "../store/wallLook";
import { useWallOpen } from "../store/wallOpen";
import { newSinceLooked, resetWallSeenForTest, useWallSeen, wallItemSeen, WRITE_EVERY_MS } from "../store/wallSeen";
import { useWorkspaces } from "../store/workspaceStore";
import { tauri } from "./tauri";

const T = 1_800_000_000_000;
const MIN = 60_000;
const marks = (ws = "w") => useWallSeen.getState().byWorkspace[ws] ?? {};
const written = () => tauri().callsOf("wall_seen_mark").map((c) => c.args);
const beat = (ms = BEAT_MS) => vi.advanceTimersByTimeAsync(ms);
const key = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
const tile = (id: string, over: object = {}): Tile => ({ id, workspaceId: "w", kind: "claude", ptyId: `pty-${id}`, label: id, status: "running", startedAt: T - 60 * MIN, cwd: "/w", ...over }) as unknown as Tile;
const tiles = (...all: Tile[]) => useTiles.setState({ byWorkspace: { w: { tiles: all, expandedTileId: null } as never } });
const open = (...ids: string[]) => useWallOpen.setState({ byWorkspace: ids.length ? { w: ids } : {} });
const go = (mode: string) => useUi.setState({ centerMode: { w: mode } } as never);

let focus: boolean;
let disk: Record<string, Record<string, number>>;
function start() {
  startPresence();
  startWallLook();
}
async function restart() {
  resetWallLookForTest();
  resetPresenceForTests();
  resetWallSeenForTest();
  start();
  await beat(0);
}
beforeEach(() => {
  vi.useFakeTimers({ now: T });
  focus = true;
  vi.spyOn(document, "hasFocus").mockImplementation(() => focus);
  localStorage.clear();
  disk = {};
  tauri().allowUnhandled();
  tauri().fixture("wall_seen_load", () => structuredClone(disk));
  tauri().fixture("wall_seen_mark", (a: unknown) => {
    const { workspaceId: ws, marks: its } = a as { workspaceId: string; marks: Record<string, number> };
    disk[ws] = { ...disk[ws], ...its };
    return null;
  });
  resetWallSeenForTest();
  useWorkspaces.setState({ workspaces: [{ id: "w", name: "w", cwd: "/w" }] as never, activeId: "w" });
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
  useUi.setState({ centerMode: { w: "wall" }, selectedCardId: {}, allSkillsOpen: false, settingsOverlayOpen: false });
  useTileSeen.setState({ seen: {} });
  tiles(tile("t", { cliSessionId: "x" }), tile("u"));
  open("t");
  start();
});
afterEach(() => {
  resetWallLookForTest();
  resetPresenceForTests();
  document.body.replaceChildren();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a look needs a person", () => {
  it("nobody there: a chat left open is never seen", async () => {
    // Opening Plyloft, or its window coming to the front, is nobody's input.
    window.dispatchEvent(new Event("focus"));
    await beat(10 * MIN);
    expect(marks()).toEqual({});
  });

  it("the mark stays at the last input, and none counts after two minutes", async () => {
    await beat();
    key();
    await beat(90_000);
    expect(marks()["chat:w:claude:x"]).toBe(T + BEAT_MS);
    // Another chat comes in front by itself: the input was for the first.
    open("u");
    await beat(3 * BEAT_MS);
    expect(marks()["tile:w:u"]).toBeUndefined();
    key();
    expect(marks()["tile:w:u"]).toBe(Date.now());
    await beat(PERSON_MS + BEAT_MS);
    resetWallSeenForTest();
    await beat();
    expect(marks()).toEqual({});
  });

  it("read with the hands still, then left with a key: seen, and what the key leads to isn't yet", async () => {
    await beat(20_000);
    expect(marks()).toEqual({});
    for (const [type, from, to] of [["keydown", "tile:w:t", "u"], ["pointerdown", "tile:w:u", "t"]]) {
      window.addEventListener(type, () => open(to), { once: true });
      resetWallSeenForTest();
      window.dispatchEvent(new Event(type));
      await beat(5 * BEAT_MS);
      expect([marks()[from], marks()[`tile:w:${to}`]]).toEqual([Date.now() - 5 * BEAT_MS, undefined]);
    }
  });

  it("the key that wakes the computer is no look", async () => {
    await beat();
    vi.setSystemTime(Date.now() + MIN);
    key();
    await beat(5 * BEAT_MS);
    expect(marks()).toEqual({});
    key();
    expect(marks()["tile:w:t"]).toBe(Date.now());
  });

  it("a click, a scroll and a mouse that really moves are inputs too", async () => {
    const move = (x: number) => {
      const e = new Event("pointermove");
      return window.dispatchEvent(Object.assign(e, { screenX: x, screenY: 1 }));
    };
    move(1);
    move(1);
    await beat();
    expect(marks()).toEqual({});
    let last = 0;
    for (const input of [() => move(2), () => window.dispatchEvent(new Event("pointerdown")), () => window.dispatchEvent(new Event("wheel"))]) {
      input();
      await beat();
      expect(marks()["chat:w:claude:x"]).toBeGreaterThan(last);
      last = marks()["chat:w:claude:x"];
    }
  });

  it("back in front, after sleep, and with the clock set back it waits for an input", async () => {
    key();
    await beat();
    const after = async (what: () => void) => {
      resetWallSeenForTest();
      what();
      await beat();
      expect(marks()).toEqual({});
      key();
      await beat();
      expect(Object.keys(marks())).toContain("chat:w:claude:x");
    };
    await after(() => {
      focus = false;
      window.dispatchEvent(new Event("blur"));
      focus = true;
      window.dispatchEvent(new Event("focus"));
    });
    // Under two minutes, and nothing was told.
    await after(() => vi.setSystemTime(Date.now() + MIN));
    await after(() => vi.setSystemTime(Date.now() - 60 * MIN));
  });
});

describe("what is in front", () => {
  const seen = async () => {
    resetWallSeenForTest();
    key();
    await beat();
    return Object.keys(marks()).sort();
  };
  it("the chats open large, each; not the tiles, and nothing under what covers them", async () => {
    expect(await seen()).toEqual(["chat:w:claude:x", "tile:w:t"]);
    open("t", "u");
    expect(await seen()).toEqual(["chat:w:claude:x", "tile:w:t", "tile:w:u"]);
    open();
    expect(await seen()).toEqual([]);
    open("t");
    useUi.setState({ settingsOverlayOpen: true });
    expect(await seen()).toEqual([]);
    useUi.setState({ settingsOverlayOpen: false });
    const palette = document.body.appendChild(Object.assign(document.createElement("div"), { className: "palette-backdrop" }));
    expect(await seen()).toEqual([]);
    palette.remove();
    useProjectsPage.setState({ open: true });
    expect(await seen()).toEqual([]);
    useProjectsPage.setState({ open: false });
    focus = false;
    expect(await seen()).toEqual([]);
    focus = true;
    // With the Wall off, no page either.
    go("board");
    useUi.setState({ selectedCardId: { w: "c" } });
    expect(await seen()).toEqual(["card:w:c"]);
    useSettings.setState({ settings: DEFAULT_SETTINGS });
    expect(await seen()).toEqual([]);
  });

  it("not a chat under a file or what changed, nor is one that comes back until a key of its own", async () => {
    const panel = (at: object | null) => useUi.setState({ readingPanel: at ? { w: { path: "", nonce: 1, ...at } } : {} });
    const beside = (...ids: string[]) => useWallOpen.setState({ byWorkspace: { w: ids }, open: { w: ids }, used: { w: ids }, panelSide: "none" });
    beside("u", "t");
    for (const at of [{ filesOf: "t" }, { changesOf: "t" }, { path: "/w/a.md" }]) {
      panel(at);
      expect(await seen()).toEqual(["chat:w:claude:x", "tile:w:t"]);
      expect([lookedAt("tile:t"), lookedAt("tile:u")]).toEqual([true, false]);
    }
    panel(null);
    resetWallSeenForTest();
    await beat(5 * BEAT_MS);
    expect(marks()["tile:w:u"]).toBeUndefined();
    expect(await seen()).toContain("tile:w:u");
    // One chat, in a window with no room for both.
    beside("t");
    panel({ filesOf: "t" });
    expect(await seen()).toEqual(["chat:w:claude:x", "tile:w:t"]);
    useWallOpen.setState({ panelSide: null });
    expect(await seen()).toEqual([]);
    expect(lookedAt("tile:t")).toBe(false);
    useWallOpen.setState({ panelSide: "whole", used: {}, open: {} });
    panel(null);
  });

  it("a card and a team on their own page, and a team's hidden one not", async () => {
    go("board");
    expect(await seen()).toEqual([]);
    useUi.setState({ selectedCardId: { w: "gh-issue-7" } });
    expect(await seen()).toEqual(["card:w:gh-issue-7"]);
    go("terminals");
    expect(await seen()).toEqual([]);
    const team = document.body.appendChild(document.createElement("section"));
    team.dataset.wallRun = "v:other";
    expect(await seen()).toEqual([]);
    team.dataset.wallRun = "w:r";
    expect(await seen()).toEqual(["run:w:r"]);
    team.checkVisibility = () => false;
    expect(await seen()).toEqual([]);
  });
});

it("a chat enlarged in Terminals, as on the Wall; not the ones side by side, nor under Connect or the copies", async () => {
  const grid = document.body.appendChild(document.createElement("div"));
  for (const id of ["t", "u"]) grid.appendChild(document.createElement("div")).dataset.tileId = id;
  const enlarged = (id: string | null) => useTiles.setState((s) => ({ byWorkspace: { w: { ...s.byWorkspace.w!, expandedTileId: id } } }));
  const seen = async () => {
    resetWallSeenForTest();
    key();
    await beat();
    return Object.keys(marks()).sort();
  };
  go("terminals");
  expect(await seen()).toEqual([]);
  enlarged("t");
  expect(await seen()).toEqual(["chat:w:claude:x", "tile:w:t"]);
  grid.className = "tile-grid--behind";
  expect(await seen()).toEqual([]);
  grid.className = "";
  // The same person's rule.
  await beat(PERSON_MS);
  resetWallSeenForTest();
  await beat();
  expect(marks()).toEqual({});
});

describe("the names", () => {
  it("a look passes to the conversation once known and after a /clear, wherever the person is, also after a restart", async () => {
    open("u");
    key();
    await beat();
    expect(marks()).toEqual({ "tile:w:u": T });
    open();
    go("board");
    tiles(tile("u", { cliSessionId: "a" }));
    await beat();
    tiles(tile("u", { cliSessionId: "b" }));
    await beat();
    expect(marks()).toEqual({ "tile:w:u": T, "chat:w:claude:a": T, "chat:w:claude:b": T });
    await beat(WRITE_EVERY_MS);
    expect(disk.w).toEqual({ "chat:w:claude:a": T, "chat:w:claude:b": T });
    // Resumed in a new terminal nobody opened, then cleared again.
    tiles(tile("n", { cliSessionId: "b" }));
    await restart();
    await beat();
    tiles(tile("n", { cliSessionId: "c" }), tile("other", { cliSessionId: "z" }));
    await beat();
    expect(marks()["chat:w:claude:c"]).toBe(T);
    expect(marks()["chat:w:claude:z"]).toBeUndefined();
  });

  it("a later look on disk or here stays, and one to come is replaced", async () => {
    disk = { w: { "chat:w:claude:x": T + 60 * MIN, "card:w:c": T - 9 } };
    await restart();
    key();
    await beat();
    expect(marks()).toEqual({ "chat:w:claude:x": T, "tile:w:t": T, "card:w:c": T - 9 });
  });
});

it("a look noted while the file is being read is the later one", async () => {
  let read = (_: object) => {};
  tauri().fixture("wall_seen_load", () => new Promise((done) => { read = done; }));
  await restart();
  key();
  await beat();
  read({ w: { "chat:w:claude:x": T - 9, "card:w:c": T - 9 } });
  await beat(0);
  expect(marks()).toEqual({ "chat:w:claude:x": T, "tile:w:t": T, "card:w:c": T - 9 });
});

describe("the writes", () => {
  const typing = async (s: number) => { for (let i = 0; i < s; i += 1) { key(); await beat(); } };
  it("one every five minutes while the person stays and nothing is new", async () => {
    await typing(290);
    expect(written()).toHaveLength(0);
    await typing(20);
    expect(written()).toHaveLength(1);
    await beat(3 * WRITE_EVERY_MS);
    expect(written()).toHaveLength(2);
    await beat(3 * WRITE_EVERY_MS);
    expect(written()).toHaveLength(2);
  });

  it("at once when something new was seen", async () => {
    await typing(3);
    expect(written()).toHaveLength(0);
    tiles(tile("t", { cliSessionId: "x", question: "choice", turnIdle: false, askedInInboxAt: Date.now() }));
    await beat();
    expect(written()).toHaveLength(0);
    await typing(1);
    expect(written()).toHaveLength(1);
    await typing(5);
    expect(written()).toHaveLength(1);
  });

  it("on leaving the chat and on leaving Plyloft", async () => {
    await typing(2);
    open("u");
    await beat();
    expect(disk.w["chat:w:claude:x"]).toBe(T + BEAT_MS);
    open("t");
    await typing(2);
    const { length } = written();
    focus = false;
    window.dispatchEvent(new Event("blur"));
    expect(written()).toHaveLength(length + 1);
    // Also one that passed to a chat's new conversation, with nothing in front.
    tiles(tile("t", { cliSessionId: "after-clear" }));
    await beat();
    expect(written()).toHaveLength(length + 1);
    window.dispatchEvent(new Event("blur"));
    expect(Object.keys(disk.w)).toContain("chat:w:claude:after-clear");
  });

  it("one refused holds for this run and goes with the next", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    tauri().fixture("wall_seen_mark", () => Promise.reject("newer"));
    await typing(1);
    open();
    await beat(3 * WRITE_EVERY_MS);
    expect(written()).toHaveLength(1);
    expect(marks()["chat:w:claude:x"]).toBe(T);
    tauri().fixture("wall_seen_mark", null);
    go("board");
    useUi.setState({ selectedCardId: { w: "c" } });
    await typing(1);
    go("wall");
    await beat();
    expect(Object.keys(written().slice(-1)[0].marks as object).sort()).toEqual(["card:w:c", "chat:w:claude:x"]);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("what is new since", () => {
  const put = (its: Record<string, number>) => useWallSeen.setState({ byWorkspace: { w: its } });
  const chat = (id: string, kind: string, since: number | null) => ({ id, ai: "claude", tileId: id, conversation: null, state: { kind, since } });
  const item = (kind: WallItem["kind"], id: string, members: object[], state: object = {}) => ({ id, kind, workspaceId: "w", members, state }) as unknown as WallItem;
  const seen = (i: WallItem) => wallItemSeen(useWallSeen.getState(), i, T);

  it("a copy is seen when each of its chats was, after its own news, at any time", () => {
    const copy = item("copy", "copy:w:c", [chat("a", "yourTurn", T - 50), chat("b", "asks", T - 10), chat("n", "working", T - 1)]);
    put({ "tile:w:a": T - 40 });
    expect(seen(copy)).toBe(false);
    put({ "tile:w:a": T - 40, "tile:w:b": T - 11 });
    expect(seen(copy)).toBe(false);
    put({ "tile:w:a": T - 40, "tile:w:b": T - 5 });
    expect(seen(copy)).toBe(true);
  });

  it("a turn the Inbox took as seen is still new, and a chat that did nothing isn't", () => {
    const idle = item("chat", "tile:w:a", [chat("a", "idle", T - 50)]);
    expect(seen(idle)).toBe(true);
    useTileSeen.setState({ seen: { a: "turn" } });
    expect(seen(idle)).toBe(false);
    put({ "tile:w:a": T - 50 });
    expect(seen(idle)).toBe(true);
  });

  it("a team and a card go by their own page, and no time is no answer", () => {
    const team = (since: number | null) => item("team", "run:w:r", [chat("a", "asks", T - 50)], { kind: "asks", since });
    put({ "tile:w:a": T });
    expect(seen(team(T - 50))).toBe(false);
    put({ "run:w:r": T - 40 });
    expect(seen(team(T - 50))).toBe(true);
    expect(seen(team(null))).toBeNull();
  });

  it("of what happened while away, only what came after the last look", () => {
    const at = (target: AwayEvent["target"], when: number): AwayEvent => ({ workspaceId: "w", target, title: "", what: "finished", at: when });
    put({ "card:w:c": T - 10, "chat:w:claude:x": T - 10 });
    const events = [
      at({ kind: "card", cardId: "c" }, T - 20), at({ kind: "card", cardId: "c" }, T - 5), at({ kind: "card", cardId: "d" }, T - 20),
      at({ kind: "tile", tileId: "t" }, T - 20), at({ kind: "tile", tileId: "t" }, T - 5), at({ kind: "tile", tileId: "u" }, T - 20),
      at({ kind: "run", runId: "r" }, T - 20),
    ];
    const news = newSinceLooked(useWallSeen.getState(), events, () => useTiles.getState().byWorkspace.w!.tiles, T);
    expect(news.map((e) => events.indexOf(e))).toEqual([1, 2, 4, 5, 6]);
  });
});

it("starts once, and leaves the Inbox's mark alone", async () => {
  expect(app.match(/^ {4}startWallLook\(\);$/gm)).toHaveLength(1);
  const before = useTileSeen.getState();
  key();
  await beat();
  expect(useTileSeen.getState()).toBe(before);
});
