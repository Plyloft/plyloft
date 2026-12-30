import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ListeningRow } from "../components/connect/Listening";
import { listeningOf, listeningWords, renewable, roleMessage, SOON, stoppedKey } from "../lib/connectListening";
import type { ConnectState, Edge, Item, Peer } from "../lib/connectIpc";
import { orchestratorInstructions, taskInstructions } from "../lib/connectTeam";
import type { CompareAnswer } from "../lib/compareIpc";
import { setPlatformForTests } from "../lib/platform";
import { registerTileScreen, type TileScreenNow } from "../lib/tileScreen";
import { connectRows, LISTENING } from "../store/connectAttention";
import { useConnectReports } from "../store/connectReports";
import { promptFree, sendRoleMessage } from "../store/connectSend";
import { useTiles, type Tile } from "../store/tileStore";
import { renderUi, screen, waitFor } from "./render";
import { installTauriStub } from "./tauri";

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const peer = (id: string, extra: Partial<Peer> = {}): Peer => ({
  id, pty: `pty-${id}`, provider: "Codex", account: null, cwd: "/p", ready: true, capable: true, paused: false, ...extra,
});
const edge = (to: string): Edge => ({ id: "a" + to, from: "a", to, both: true, topic: "Team work", paused: false, delegate: null, tasksTo: to });
const wait = (extra: Partial<NonNullable<ConnectState["waits"]>[string]>) => ({ until: null, ended: null, ranOut: false, ...extra });
const team = (extra: Partial<ConnectState> = {}): ConnectState => ({
  enabled: true, paused: false, version: 1, items: [],
  nodes: [peer("a", { orchestrator: true, provider: "Claude" }), peer("d"), peer("f")], edges: ["d", "f"].map(edge), ...extra,
});
const task = (to: string, status: Item["status"]): Item => ({
  id: "t-" + to, from: "a", to: [to], text: "Do it", revision: "", kind: "task", status, reviews: [], received: [], created: 1, delegated: false,
});
const atPrompt = () => "yourTurn";
const ids = (list: { id: string }[]) => list.map((x) => x.id);

afterEach(() => {
  setPlatformForTests(null);
  useConnectReports.setState({ seen: new Set() });
  useTiles.setState({ byWorkspace: {} });
});

describe("when a team stops listening", () => {
  it("says it five minutes before, and once the time ran out", () => {
    const at = (left: number) => listeningOf(team({ listening: ["d"], waits: { d: wait({ until: NOW + left }) } }), atPrompt, NOW);
    expect(at(SOON + 1)).toEqual({ soon: [], stopped: [] });
    expect(ids(at(SOON).soon)).toEqual(["d"]);
    const over = listeningOf(team({ waits: { d: wait({ ended: NOW - 1, ranOut: true }), f: wait({ ended: NOW - 5 * MIN }) } }), atPrompt, NOW);
    expect(ids(over.stopped)).toEqual(["d", "f"]);
    expect(listeningWords(over)).toBe("2 chats stopped listening");
  });

  it("says nothing of a chat that never listened, works, has a task, or is between two calls", () => {
    const stopped = (extra: Partial<ConnectState>, word: () => string | undefined = atPrompt) => ids(listeningOf(team(extra), word, NOW).stopped);
    const d = { d: wait({ ended: NOW - 5 * MIN, ranOut: true }) };
    expect(stopped({})).toEqual([]);
    expect(stopped({ waits: d })).toEqual(["d"]);
    expect(stopped({ waits: d }, () => "working")).toEqual([]);
    expect(stopped({ waits: d, items: [task("d", "accepted")] })).toEqual([]);
    expect(stopped({ waits: d, items: [task("d", "sent")] })).toEqual(["d"]);
    expect(stopped({ waits: { d: wait({ ended: NOW - 10_000 }) } })).toEqual([]);
    expect(stopped({ waits: { d: wait({ ended: NOW - 5 * MIN }) } }, () => "unknown")).toEqual([]);
    expect(stopped({ waits: d, paused: true })).toEqual([]);
    expect(stopped({ waits: d, edges: [] })).toEqual([]);
    setPlatformForTests("windows");
    expect(stopped({ waits: d })).toEqual(["d"]);
  });

  it("speaks of an orchestrator only while something of its team is open", () => {
    const waits = { a: wait({ ended: NOW - 5 * MIN, ranOut: true }) };
    expect(listeningOf(team({ waits }), atPrompt, NOW).stopped).toEqual([]);
    expect(ids(listeningOf(team({ waits, items: [task("d", "accepted")] }), atPrompt, NOW).stopped)).toEqual(["a"]);
  });

  it("begins again only waits worth it, and gives each chat its own message", () => {
    const state = team({ listening: ["d", "f"], waits: { d: wait({ until: NOW + 10 * MIN }), f: wait({ until: NOW + 34 * MIN }) } });
    expect(renewable(state, NOW)).toEqual(["d"]);
    expect(roleMessage(state, "a")).toBe(orchestratorInstructions);
    expect(roleMessage(state, "d")).toBe(taskInstructions);
  });

  it("doesn't offer to go on with a wait whose window has an end of its own, and says why", async () => {
    const at = NOW + 2 * MIN;
    const standby = (id: string) => ({ [id]: { until: at, remaining: 3, started: true, waiting: true, sources: ["a"] } });
    const state = team({ listening: ["d", "f"], waits: { d: wait({ until: at }), f: wait({ until: at }) }, standby: standby("d") });
    expect(renewable(state, NOW)).toEqual(["f"]);
    const both = listeningOf(state, atPrompt, NOW);
    expect(both.soon).toEqual([{ id: "d", at, timed: true }, { id: "f", at }]);
    const row = (listening: typeof both) => <ul><ListeningRow listening={listening} name={(id) => "Chat " + id} onListen={async () => []} /></ul>;
    const r = renderUi(row(both));
    expect(screen.getByText(/Chat d is in Timed listening/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep listening" })).toBeTruthy();
    r.rerender(row({ ...both, soon: both.soon.slice(0, 1) }));
    expect(screen.queryByRole("button", { name: "Keep listening" })).toBeNull();
  });

  it("stops saying Not started of a chat that isn't in the list any more", async () => {
    const row = (ids: string[]) => <ul><ListeningRow listening={{ soon: [], stopped: ids.map((id) => ({ id, at: 5 })) }} name={(id) => "Chat " + id}
      onListen={async () => [{ id: "f", words: "Codex is working." }]} /></ul>;
    const r = renderUi(row(["d", "f"]));
    await r.user.click(screen.getByRole("button", { name: "Start listening" }));
    expect(await screen.findByText(/Not started: Chat f/)).toBeTruthy();
    r.rerender(row(["d"]));
    expect(screen.queryByText(/Not started/)).toBeNull();
    r.rerender(row([]));
    expect(screen.queryByRole("listitem")).toBeNull();
  });

  it("is one row of the Inbox for the whole team, without a word of theirs", () => {
    const listening = { stopped: [{ id: "d", at: 5 }], soon: [{ id: "f", at: 90 }] };
    const peers = new Map(["d", "f"].map((id) => [id, { tileId: "t-" + id, label: "Chat " + id, provider: "Codex" }]));
    const rows = connectRows("w", [], peers, 50, new Set(), [], [], listening);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ where: "Chat d, Chat f", since: 5,
      connect: { request: LISTENING, label: "1 chat stopped listening · 1 chat stops listening soon" } });
  });

  it("starts them on one press, names the ones it left alone, and can be put off", async () => {
    const stopped = [{ id: "d", at: 5 }, { id: "f", at: 6 }];
    const onListen = vi.fn(async () => [{ id: "f", words: "Codex is working." }]);
    const { user } = renderUi(<ul><ListeningRow listening={{ soon: [], stopped }} name={(id) => "Chat " + id} onListen={onListen} /></ul>);
    expect(onListen).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Start listening" }));
    expect(onListen).toHaveBeenCalledOnce();
    expect(await screen.findByText("Not started: Chat f. Codex is working.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Not now" }));
    expect([...useConnectReports.getState().seen]).toEqual(stopped.map(stoppedKey));
    const waits = { d: wait({ ended: 5, ranOut: true }) };
    expect(listeningOf(team({ waits }), atPrompt, NOW, useConnectReports.getState().seen).stopped).toEqual([]);
  });
});

const idle = (extra: Partial<TileScreenNow> = {}): TileScreenNow => ({
  tail: "", blockTail: "", promptIdle: true, draft: false, working: false, decision: false, overlay: false, readyBox: true, boxDrawn: true,
  lastOutputAt: 0, lastInputAt: 0, holds: () => null, ...extra,
});
const known = { vendor: "claude", conversation: "known", turn: "done", answer: "Private answer" } as CompareAnswer;

describe("typing a role message into a chat", () => {
  let look = idle();
  let answer: CompareAnswer | null = known;
  let block: string | null = null;
  let tauri: ReturnType<typeof installTauriStub>;
  let off = () => {};
  beforeEach(() => {
    look = idle();
    answer = known;
    block = null;
    tauri = installTauriStub({ connect_refused: null, compare_tile_answer: () => { if (!answer) throw "gone"; return answer; }, tile_screen_block: () => block, pty_write: () => undefined });
    useTiles.setState({ byWorkspace: { w: { tiles: [{
      id: "tile-d", ptyId: "pty-d", workspaceId: "w", kind: "claude", label: "Docs", cwd: "/p", status: "running", pendingClose: false, expanded: false,
      startedAt: 1, lastOutputAt: 1, promptBoxIdle: true, inputEmpty: true, inputDraft: false, question: null,
      readiness: { lastOutputAt: 0, matcherIdle: true, leftReadyAt: 0 },
    } as unknown as Tile] } } } as never);
    off = registerTileScreen("tile-d", () => look);
  });
  afterEach(() => off());
  const writes = () => tauri.callsOf("pty_write");

  it("pastes the whole message and sends it, marked as Plyloft's own", async () => {
    expect(await sendRoleMessage("pty-d", taskInstructions, () => null)).toBeNull();
    expect(writes()).toHaveLength(1);
    expect(writes()[0].args).toMatchObject({ id: "pty-d", own: true });
    const text = new TextDecoder().decode(new Uint8Array(writes()[0].args.data as number[]));
    expect(text).toContain(taskInstructions);
    expect(text.endsWith("\r")).toBe(true);
  });

  it.each<[string, () => void]>([
    ["a question is open", () => { look = idle({ decision: true }); }],
    ["the folder isn't trusted yet", () => { block = "trust"; }],
    ["something is typed", () => { look = idle({ draft: true }); }],
    ["a turn runs", () => { look = idle({ working: true }); }],
    ["a turn is open in its file", () => { answer = { ...known, turn: "open" }; }],
    ["the screen can't say", () => { look = idle({ promptIdle: null, readyBox: null, draft: null }); }],
    ["another thing is drawn there", () => { look = idle({ boxDrawn: false }); }],
    ["its state can't be read", () => { answer = null; }],
    ["it moved to another conversation", () => useTiles.setState((s) => ({ byWorkspace: { w: { ...s.byWorkspace.w,
      tiles: s.byWorkspace.w.tiles.map((t) => ({ ...t, newConversation: true })) } } }))],
    ["the chat was closed", () => useTiles.setState({ byWorkspace: {} })],
  ])("writes nothing when %s", async (_, change) => {
    change();
    const words = await sendRoleMessage("pty-d", taskInstructions, () => null);
    expect(words).toBeTruthy();
    expect(words).not.toContain("Private");
    expect(writes()).toEqual([]);
  });

  it("looks once more right before the write", async () => {
    const free = await promptFree("pty-d", () => null);
    expect(free.ok).toBe(true);
    look = idle({ decision: true });
    expect(free.ok && free.guard()).toBeTruthy();
    look = idle({ lastInputAt: Date.now() + 1000 });
    expect(free.ok && free.guard()).toBeTruthy();
    expect(await sendRoleMessage("pty-d", taskInstructions, () => "Connect changed meanwhile.")).toBe("Connect changed meanwhile.");
    await waitFor(() => expect(writes()).toEqual([]));
  });
});
