// The Wall's sentences from the live stores: when the last answers are read,
// and that one of another turn never shows.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { wallSentence, wallStateLine } from "../components/wall";
import { forgetAnswersForTests, useWallTiles } from "../hooks/useWallTiles";
import type { CompareAnswer } from "../lib/compareIpc";
import { registerTileScreen, type TileScreenNow } from "../lib/tileScreen";
import type { WallItem, WallStateKind } from "../lib/wallItems";
import { useInboxQuestions } from "../store/askedInInbox";
import { useClaudeAccounts } from "../store/claudeAccountsStore";
import { useBuilder } from "../store/builderStore";
import { registerQuestionReader } from "../store/questionReaders";
import { useTiles } from "../store/tileStore";
import { tauri } from "./tauri";

const T0 = 1_000_000;
let tileId = "";
let answer: Partial<CompareAnswer> | Error = {};
const done = (text: string, over: Partial<CompareAnswer> = {}): Partial<CompareAnswer> =>
  ({ vendor: "codex", conversation: "known", turn: "done", answer: text, answerKind: "text", cut: false, fromEarlierTurn: false, finishedAtMs: Date.now(), ...over });

const itemOf = (kind: WallStateKind, over: Partial<WallItem> = {}): WallItem => {
  const state = { kind, since: T0, ...(kind === "asks" ? { question: "choice" as const } : {}) };
  return {
    id: "tile:t", viewKey: "tile:t", kind: "chat", workspaceId: "w", name: "Prices", startedAt: 1, place: "project", state: { ...state, by: tileId },
    members: [{ id: tileId, role: "chat", ai: "codex", account: { known: true, id: "main" }, model: null, name: null, place: "project", state, tileId, ptyId: "p", conversation: null, cardId: null }],
    cards: [], pr: null, checked: null, reason: null, ...over,
  };
};
const reads = () => tauri().callsOf("compare_tile_answer").length;
const send = () => act(() => useTiles.getState().markSubmitted("p"));
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

function wall(first: WallStateKind) {
  const view = renderHook(({ items, now }) => useWallTiles(items, now), { initialProps: { items: [itemOf(first)], now: T0 } });
  return {
    say: () => {
      const { tile } = view.result.current[0];
      return wallSentence(tile) ?? wallStateLine(tile);
    },
    be: (kind: WallStateKind, over?: Partial<WallItem>) => view.rerender({ items: [itemOf(kind, over)], now: Date.now() }),
    tick: () => view.rerender({ items: view.result.current.map((x) => x.item), now: Date.now() }),
    close: view.unmount,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  forgetAnswersForTests();
  useClaudeAccounts.setState({ rows: [], asked: true });
  tauri().fixture("compare_tile_answer", () => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  tileId = useTiles.getState().addCodexTile("w", "/w").id;
  useTiles.getState().setPtyId(tileId, "p");
  send();
});
afterEach(() => void vi.useRealTimers());

it("reads the answer once when the turn ends, never while it works or on a tick, and leaves no line in the log", async () => {
  answer = done("Added the prices. More.");
  const w = wall("working");
  await pass(5_000);
  expect(reads()).toBe(0);
  const before = w.say();
  expect(before).toMatch(/^Working/);
  w.be("yourTurn");
  // Nothing new is said until it is read.
  expect(w.say()).toBe(before);
  w.tick();
  expect(w.say()).toBe(before);
  answer = done("Added the prices. More.");
  await pass(0);
  expect(w.say()).toBe("Added the prices.");
  for (let i = 0; i < 20; i++) {
    await pass(1_000);
    w.tick();
  }
  w.be("idle");
  await pass(0);
  expect(w.say()).toBe("Added the prices.");
  expect(tauri().callsOf("compare_tile_answer").map((c) => c.args)).toEqual([{ ptyId: "p", quiet: true }]);
});

it("an answer goes when the chat works again, also with nothing sent, and one that comes late is not shown", async () => {
  answer = done("First.");
  const w = wall("yourTurn");
  await pass(0);
  expect(w.say()).toBe("First.");
  w.be("working");
  expect(w.say()).toMatch(/^Working/);
  answer = done("Second.");
  await pass(1);
  answer = done("Second.");
  w.be("yourTurn");
  await pass(0);
  expect(w.say()).toBe("Second.");
  expect(reads()).toBe(2);

  let give = (_: unknown) => {};
  tauri().fixture("compare_tile_answer", () => new Promise((r) => (give = r)));
  await pass(1_000);
  send();
  w.tick();
  expect(w.say()).toBe("Turn ended");
  await pass(0);
  const late = done("Third.");
  await pass(1_000);
  send();
  w.tick();
  give(late);
  await pass(0);
  expect(w.say()).toBe("Turn ended");
});

it("asks again when the file isn't written yet, then says the plain state", async () => {
  await pass(10);
  send();
  answer = done("Of the turn before.", { finishedAtMs: T0 });
  const w = wall("yourTurn");
  await pass(0);
  expect(w.say()).toBe("Turn ended");
  answer = done("All fixed.");
  await pass(1_000);
  expect(w.say()).toBe("All fixed.");
  expect(reads()).toBe(2);

  w.be("working");
  answer = new Error("no");
  w.be("yourTurn");
  await pass(60_000);
  expect(w.say().replace(/\u00a0/g, " ")).toMatch(/^Your turn/);
  expect(reads()).toBe(5);
});

it("a turn stopped without an answer is asked once, and a closed Wall asks no more", async () => {
  answer = done("Old.", { fromEarlierTurn: true });
  const w = wall("yourTurn");
  await pass(60_000);
  expect(w.say()).toMatch(/^Your turn/);
  expect(reads()).toBe(1);
  w.be("working");
  answer = done("x", { turn: "open" });
  w.be("yourTurn");
  await pass(0);
  w.close();
  await pass(60_000);
  expect(reads()).toBe(2);
});

it("an answer finished before the chat was last seen at rest is of another turn, also with nothing sent", async () => {
  answer = done("Of before.");
  const w = wall("yourTurn");
  await pass(1_000);
  expect(w.say()).toBe("Of before.");
  w.tick();
  await pass(1_000);
  // It wakes by itself, and its file isn't written yet when it ends.
  w.be("working");
  await pass(1_000);
  w.be("yourTurn");
  await pass(0);
  expect(w.say()).toMatch(/^Working/);
  answer = done("Of now.");
  await pass(1_000);
  expect(w.say()).toBe("Of now.");
});

it("the last try takes an answer later than the last message, if only the screen says otherwise", async () => {
  answer = done("Of before.");
  const w = wall("yourTurn");
  await pass(1_000);
  w.tick();
  w.be("working");
  w.be("yourTurn");
  await pass(1_000);
  expect(w.say()).toMatch(/^Working/);
  await pass(3_000);
  expect(w.say()).toBe("Of before.");
  // Never one from before what was sent last.
  await pass(10);
  send();
  w.be("working");
  w.be("yourTurn");
  await pass(4_000);
  expect(w.say()).toMatch(/^Your turn/);
});

it("every chat of a tile is read, and the one that asks speaks", async () => {
  const second = useTiles.getState().addCodexTile("w", "/w").id;
  act(() => {
    useTiles.getState().setPtyId(second, "p2");
    useTiles.getState().markSubmitted("p2");
  });
  tauri().fixture("compare_tile_answer", ({ ptyId }: { ptyId: string }) => done(ptyId === "p2" ? "Which blue?" : "The dates are right."));
  const one = itemOf("yourTurn").members[0];
  const w = wall("working");
  w.be("yourTurn", { kind: "copy", members: [{ ...one, name: "Dates" }, { ...one, id: second, tileId: second, ptyId: "p2", name: "Colours" }] });
  await pass(0);
  expect(w.say()).toBe("Colours: Which blue?");
  expect(reads()).toBe(2);
});

it("a card's Builder is read as a chat is, from when its card was last sent something", async () => {
  const builder = (over: Partial<WallItem> = {}): Partial<WallItem> => ({
    kind: "card", checked: false, reason: { why: "done", words: "Your turn", member: null, cardId: "k", more: 0 }, state: { kind: "yourTurn", since: T0, by: "builder:k" },
    members: [{ ...itemOf("yourTurn").members[0], id: "builder:k", role: "builder", tileId: null, ptyId: "b", cardId: "k" }], ...over,
  });
  useBuilder.setState({ submittedAt: { k: T0 + 10 } });
  await pass(20);
  answer = done("Should the menu close by itself?");
  const w = wall("working");
  w.be("yourTurn", builder());
  await pass(0);
  expect(w.say()).toBe("Should the menu close by itself?");
  expect(tauri().callsOf("compare_tile_answer").map((c) => c.args)).toEqual([{ ptyId: "b", quiet: true }]);
  // Nothing to read it from: that it stopped, at once.
  w.be("working");
  answer = { conversation: "none", turn: "none", cut: false };
  w.be("yourTurn", builder());
  await pass(0);
  expect(w.say()).toBe("Codex stopped. Your turn.");
});

it("a team, a card with its own words and a chat nothing was sent to read no answer", async () => {
  answer = done("No.");
  const w = wall("working");
  w.be("yourTurn", { kind: "team" });
  w.be("yourTurn", { kind: "card", reason: { why: "card", words: "Checks failed", member: null, cardId: "k", more: 0 } });
  await pass(5_000);
  expect(w.say()).toBe("Checks failed");
  useTiles.setState((s) => ({ byWorkspace: { w: { ...s.byWorkspace.w, tiles: s.byWorkspace.w.tiles.map((t) => ({ ...t, submittedAt: undefined })) } } }));
  w.be("idle");
  await pass(5_000);
  expect(w.say()).toMatch(/^Idle/);
  expect(reads()).toBe(0);
});

it("the question is read again from the screen each time; Claude's own comes whole from the Inbox", () => {
  let asked = "Which one?";
  const away = registerQuestionReader(`tile:${tileId}`, () => asked);
  const w = wall("asks");
  expect(w.say()).toBe("Which one?");
  asked = "And which colour?";
  vi.setSystemTime(T0 + 1_000);
  w.tick();
  expect(w.say()).toBe("And which colour?");
  const claude = itemOf("asks");
  // Claude's command is read from the rows of its screen, whole.
  asked = "Do you want to proceed? · Bash command · npm test Run the tests";
  const rows = ["─".repeat(60), " Bash command", " Run the tests", "╌".repeat(60), " npm test", "╌".repeat(60), " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel · Tab to amend"];
  const shut = registerTileScreen(tileId, () => ({ blockTail: rows.join("\n") }) as TileScreenNow);
  w.be("asks", { members: [{ ...claude.members[0], ai: "claude" }] });
  expect(w.say()).toBe("Asks to run npm test");
  // Two rows aren't surely one command.
  rows.splice(5, 0, " --all");
  w.be("asks", { members: [{ ...claude.members[0], ai: "claude" }] });
  expect(w.say()).toBe("Asks for your permission. Open it to read what for.");
  shut();
  act(() => useInboxQuestions.setState({ waiting: [{ id: "q", ptyId: "p", askedAt: 1, expiresAt: 2, questions: [{ question: "Whole question?", header: "", multiSelect: false, options: [] }, { question: "And?", header: "", multiSelect: false, options: [] }] }] }));
  w.be("asks", { members: [{ ...claude.members[0], ai: "claude" }] });
  expect(w.say()).toBe("Whole question? (1 of 2)");
  away();
});

it("says which chat a tile speaks for: the one whose answer asks, not the last that stopped", async () => {
  const other = useTiles.getState().addCodexTile("w", "/w").id;
  useTiles.getState().setPtyId(other, "q");
  act(() => useTiles.getState().markSubmitted("q"));
  tauri().fixture("compare_tile_answer", ({ ptyId }: Record<string, unknown>) => done(ptyId === "p" ? "Which price should I use?" : "Added the prices."));
  const first = itemOf("yourTurn");
  const second = { ...first.members[0], id: other, tileId: other, ptyId: "q", state: { kind: "yourTurn" as const, since: T0 + 5 } };
  const item = { ...first, kind: "copy" as const, state: { ...second.state, by: other }, members: [first.members[0], second] };
  const view = renderHook(({ now }) => useWallTiles([item], now), { initialProps: { now: T0 } });
  await pass(10);
  view.rerender({ now: T0 + 10 });
  expect(wallSentence(view.result.current[0].tile)).toContain("Which price should I use?");
  expect(view.result.current[0].spoken.state.by).toBe(tileId);
  view.unmount();
});

it("a Wall opened again says at once what it said, and reads it again only for another turn", async () => {
  answer = done("Which one do you want?");
  const first = wall("yourTurn");
  await pass(10);
  expect(first.say()).toBe("Which one do you want?");
  first.close();
  const before = reads();
  const second = renderHook(({ items }) => useWallTiles(items, T0), { initialProps: { items: [itemOf("yourTurn")] } });
  expect([wallSentence(second.result.current[0].tile), second.result.current[0].reading]).toEqual(["Which one do you want?", false]);
  await pass(10);
  expect(reads()).toBe(before);
  second.unmount();
  // It worked and stopped while nobody looked.
  answer = done("All fixed.");
  const item = itemOf("yourTurn");
  const later = { kind: "yourTurn" as const, since: T0 + 50 };
  const third = renderHook(({ items }) => useWallTiles(items, T0), { initialProps: { items: [{ ...item, state: { ...later, by: tileId }, members: [{ ...item.members[0], state: later }] }] } });
  expect([wallSentence(third.result.current[0].tile), third.result.current[0].reading]).toEqual([null, true]);
  await pass(10);
  third.rerender({ items: [{ ...item, state: { ...later, by: tileId }, members: [{ ...item.members[0], state: later }] }] });
  expect(wallSentence(third.result.current[0].tile)).toBe("All fixed.");
  third.unmount();
});

it("a chat at its limit says it can go on once the time has passed", () => {
  const now = new Date(2026, 11, 31, 14, 0).getTime();
  vi.setSystemTime(now);
  act(() => useTiles.getState().markQuestion("p", "usageLimit", "3:30pm"));
  const item = itemOf("paused");
  const state = { kind: "paused" as const, since: now, question: "usageLimit" as const };
  const items = [{ ...item, state: { ...state, by: tileId }, members: [{ ...item.members[0], state }] }];
  const view = renderHook(({ now }) => useWallTiles(items, now), { initialProps: { now } });
  expect(view.result.current[0].tile.say).toBe("Paused by your plan’s limit until 3:30pm.");
  view.rerender({ now: now + 5_400_000 });
  expect(view.result.current[0].tile).toMatchObject({ state: "quiet", say: "Your plan’s limit has reset. Open it to go on." });
  view.unmount();
});
