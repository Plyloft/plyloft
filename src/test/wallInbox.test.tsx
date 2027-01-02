// The Wall and the Inbox over the same sessions: a tile is orange only for one
// the Inbox lists, and one the Inbox lists is orange unless its last answer was
// read and asks nothing.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { KanbanCard } from "../ipc";
import { waitingSessions, type WaitingTileInput } from "../lib/needsYou";
import { shownBuilderState } from "../lib/sessionState";
import { registerTileScreen, type TileScreenNow } from "../lib/tileScreen";
import { wallItems, type WallInput } from "../lib/wallItems";
import { wallTileProps, type Answered } from "../lib/wallSentence";
import { tileState } from "../store/sessionStates";
import { useTiles, type Tile } from "../store/tileStore";
import { sendFromChat } from "../store/wallChatSend";
import { setChatView } from "../store/wallChatView";
import { tauri } from "./tauri";

const NOW = 10_000_000;
const none = { projects: [{ id: "w", cwd: "/w" }], tiles: {}, saved: {}, cards: {}, copies: {}, teams: {}, states: {} } as unknown as WallInput;
const ANSWERS: [string, Answered | null | undefined][] = [
  ["asks", { text: "Which blue?", asks: true }], ["done", { text: "All fixed.", asks: false }], ["can't be told", { text: null, asks: null }], ["not found", null], ["being read", undefined],
];

function agree(input: WallInput, listed: ReturnType<typeof waitingSessions>, answer: Answered | null | undefined) {
  const [item] = wallItems(input);
  const { state } = wallTileProps(item, { now: NOW, accounts: null, of: () => ({ answer }) });
  const inbox = listed.some((r) => !r.muted);
  if (state === "needs-you") expect(inbox).toBe(true);
  if (inbox && item.state.kind === "yourTurn") expect(state === "needs-you").toBe(answer !== undefined && answer?.asks !== false);
  else if (inbox) expect(state).toBe("needs-you");
  return [inbox, state];
}

/** When a message from the Wall counts as sent: as its own way says it. */
async function sentFromTheWall(at: number): Promise<number | undefined> {
  vi.useFakeTimers({ now: at });
  const { id } = useTiles.getState().addClaudeTile("w", "/w");
  const screen: TileScreenNow = { tail: "", blockTail: "", promptIdle: true, draft: false, working: false, decision: false, overlay: false, readyBox: true, boxDrawn: true, lastOutputAt: 0, lastInputAt: 0, holds: () => null };
  off = registerTileScreen(id, () => screen);
  useTiles.getState().setPtyId(id, "p");
  useTiles.getState().markPromptBox("p", true, true, false);
  useTiles.getState().markReadiness("p", "claude", { lastOutputAt: at, matcherIdle: true });
  let sent = false;
  const t = tauri();
  t.allowUnhandled();
  t.fixture("compare_tile_answer", () => ({ vendor: "claude", conversation: "known", turn: "done", cut: false }));
  t.fixture("tile_screen_block", () => null);
  t.fixture("wall_chat_mark", () => ({ conversation: "c", at: 0 }));
  t.fixture("wall_chat_since", () => (sent ? [{ text: "Pick a blue", pastedImages: 0 }] : []));
  t.fixture("pty_write", () => void (sent = true));
  setChatView(id, { draft: "Pick a blue" });
  const going = sendFromChat(id, "p");
  await vi.advanceTimersByTimeAsync(2_000);
  await going;
  return useTiles.getState().getTileByPtyId("p")?.submittedAt;
}

let off = () => {};
afterEach(() => {
  off();
  vi.useRealTimers();
  useTiles.setState({ byWorkspace: {} });
});
let base: WaitingTileInput;
beforeEach(async () => {
  const submittedAt = await sentFromTheWall(NOW - 90_000);
  base = {
    id: "t", label: "Prices", kind: "claude", status: "running", startedAt: NOW - 100_000, lastOutputAt: NOW - 50_000, submittedAt, promptBoxIdle: true,
    readiness: { lastOutputAt: NOW - 50_000, promptBoxIdle: true, turnIdle: true, scannedAt: NOW - 1_000 },
  } as unknown as WaitingTileInput;
});
const tile = (over: Partial<WaitingTileInput>, answer: Answered | null | undefined, seen: Record<string, string> = {}) => {
  const t = { ...base, ...over };
  const states = { "tile:t": tileState(t, seen.t, NOW)! };
  return agree(
    { ...none, tiles: { w: { tiles: [{ ...t, cwd: "/w", ptyId: "p" } as unknown as Tile] } }, states } as WallInput,
    waitingSessions({ tilesByWorkspace: { w: { tiles: [t] } }, builders: {}, cardTitle: () => null, now: NOW, tileSeen: seen }), answer,
  );
};

it.each(ANSWERS)("a chat whose turn ended, its answer: %s", (_, answer) => {
  expect(tile({}, answer)[0]).toBe(true);
  expect(tile({}, answer, { t: `ready@${base.submittedAt}` })).toEqual([false, "quiet"]);
});

it("a chat that asks, one at its limit and one at work", () => {
  for (const question of ["decision", "trust", "bypass"] as const) expect(tile({ question, questionInView: true }, null)).toEqual([true, "needs-you"]);
  expect(tile({ question: "usageLimit" }, null)).toEqual([false, "quiet"]);
  expect(tile({ promptBoxIdle: false, lastOutputAt: NOW, readiness: { lastOutputAt: NOW, promptBoxIdle: false, turnIdle: false } as never }, null)).toEqual([false, "working"]);
});

it.each(ANSWERS)("a card whose Builder ended its turn, its answer: %s", (_, answer) => {
  const live = {
    workspaceId: "w", vendor: "claude" as const, ptyId: "b", startedAt: NOW - 100_000, lastOutputAt: NOW - 50_000, promptBoxIdle: true, turnIdle: true,
    turnIdleSettled: true, turnIdleAt: NOW - 50_000, lastSettledScanAt: NOW - 1_000, questionInView: false,
  };
  const card = { id: "k", title: "Menu", columnId: "doing", workspaceId: "w", builder: { vendor: "claude", startedAt: NOW - 100_000, sessionLost: false, snapshots: [], ptyId: "b" } } as unknown as KanbanCard;
  const states = { "builder:k": shownBuilderState(live, { sentAt: NOW - 90_000, submittedAt: NOW - 90_000 }, NOW) };
  const said = { "w:k": { group: "needs_you", checked: false, headline: "Your turn", why: "done", buildersWork: true } } as const;
  const [inbox] = agree({ ...none, cards: { w: [card] }, states, said }, waitingSessions({ tilesByWorkspace: {}, builders: { k: live }, cardTitle: () => "Menu", card: () => card, now: NOW }), answer);
  expect(inbox).toBe(true);
});
