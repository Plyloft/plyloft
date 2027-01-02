// 1.191.0: the window's part of a team's run, against a room that follows
// the backend's rules for its places (`connect/run/steps.rs`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CopyView, ShellEnvInfo } from "../ipc";
import type { ConnectState, Peer, Provider, RunPart, RunPlace, RunSlot, RunTodo, SlotState, SlotWhy, TeamRun } from "../lib/connectIpc";
import { listeningOf, renewable } from "../lib/connectListening";
import { taskInstructions } from "../lib/connectTeam";
import { wakeMayFinish, wakesItself, wakingOn } from "../lib/connectWaking";
import { setPlatformForTests } from "../lib/platform";
import { runNeeds } from "../lib/connectRunView";
import { copyNameOf, copyWaits, runWaits, seenOf, withHidden } from "../lib/teamRun";
import { NO_TOOLS_NEXT, resumeMessage, runMessage } from "../lib/teamRunWords";
import { liveScreenFacts, registerTileScreen, type TileScreenNow } from "../lib/tileScreen";
import { TICK } from "../lib/connectTick";
import { useWaking } from "../components/connect/Waking";
import { useDoctor } from "../store/doctorStore";
import { resetReopenAllForTests, takeTurn, useReopenAll } from "../store/reopenAll";
import { resetReopenForTests } from "../store/reopenStore";
import { resetTeamRunForTests, teamOpened, useTeamRun, type TeamRunHandle } from "../store/teamRunStore";
import { useClaudeAccounts } from "../store/claudeAccountsStore";
import { ptyIdFor, useTiles, type Tile } from "../store/tileStore";
import { useWorkspaces } from "../store/workspaceStore";
import { boardWorkspace } from "./boardFixtures";
import { RunStatus } from "../components/connect/RunStatus";
import { act, renderUi, screen, waitFor } from "./render";

const GOAL = "Make the list faster";
const decode = (data: unknown) => new TextDecoder().decode(new Uint8Array(data as number[]));

// ── The room ────────────────────────────────────────────────────────────
type Place = RunSlot & { told?: boolean };
const place = (slot: string, part: RunPart, provider: Provider, at: RunPlace = "project"): Place =>
  ({ slot, part, provider, place: at, role: null, byLead: false, copyId: null, state: "toOpen", why: null, pty: null, chat: null });
const NO = "This place changed meanwhile.";

class Room {
  version = 1;
  on = true;
  id = "run-1a2b3c4d";
  wakes = 0;
  nodes: Peer[] = [];
  log: string[] = [];
  /** Run right after an action, as a person's press in between would. */
  after: ((op: string) => void) | null = null;
  constructor(public slots: Place[]) {}
  stop() {
    this.on = false;
    this.version++;
  }
  todo(): RunTodo[] {
    if (!this.on || this.slots.some((s) => s.state === "opening" || s.state === "messaging")) return [];
    const step = (s: Place, what: RunTodo["do"]): RunTodo[] =>
      [{ slot: s.slot, do: what, provider: s.provider, part: s.part, place: s.place, copyId: s.copyId, pty: s.pty, conversation: s.conversation ?? null, account: s.account ?? null }];
    const lead = this.slots.find((s) => s.part === "lead");
    const write = this.slots.find((s) => s !== lead && s.state === "toMessage");
    if (write) return step(write, write.told ? "resume" : "message");
    const opens = this.slots.find((s) => s.state === "toOpen");
    if (opens) return step(opens, opens.conversation ? "reopen" : "open");
    return lead?.state === "toMessage" && this.slots.some((s) => s.part === "worker" && s.state === "on") ? step(lead, lead.told ? "resume" : "message") : [];
  }
  state(): ConnectState {
    const run: TeamRun = {
      id: this.id, state: this.on ? "on" : "paused", why: this.on ? null : "person", goal: GOAL, startedAt: 1, until: null,
      limits: { extra: 0, wakes: 20, hours: 4, rounds: 2 }, used: { extra: 0, wakes: this.wakes, ms: 0 }, place: "project", checks: false, trials: {},
      slots: this.slots.map((s) => ({ ...s })), todo: this.todo(), after: [], ready: false, look: [], finishing: [], spent: false,
    };
    return { enabled: true, paused: false, version: this.version, nodes: [...this.nodes], edges: [], items: [], run };
  }
  control = ({ action }: Record<string, unknown>): ConnectState => {
    const a = action as { op: string; slot: string; state: SlotState; why?: SlotWhy | null; pty?: string | null; copy?: string | null };
    const s = this.slots.find((x) => x.slot === a.slot)!;
    if (a.op === "claimSlot") {
      const todo = this.todo()[0];
      if (todo?.slot !== a.slot) throw "Nothing is to be done for this chat now.";
      const writes = todo.do === "message" || todo.do === "resume";
      if (writes) this.wakes++;
      s.state = writes ? "messaging" : "opening";
    } else if (a.op === "bringBack") {
      if (!s.chat) throw NO;
      Object.assign(s, { state: "toOpen", why: null, pty: null, chat: null });
    } else if (a.op === "joinRun") {
      if (!["opening", "held"].includes(s.state) || s.chat) throw "This place isn’t waiting for a chat.";
      const node = this.nodes.find((n) => n.pty === a.pty);
      if (!node) throw "This chat isn’t open yet.";
      if (!node.capable) Object.assign(s, { pty: a.pty, copyId: a.copy ?? s.copyId, state: "held", why: node.trialAvailable ? "trial" : "noTools" });
      else Object.assign(s, { pty: a.pty, copyId: a.copy ?? s.copyId, state: "toMessage", why: null, chat: `chat-${a.slot}` });
    } else if (a.op === "slotState") {
      if (a.state === "opening" && (s.state !== "opening" || (s.pty && a.pty && s.pty !== a.pty))) throw NO;
      if (a.state === "toOpen" && (!["opening", "held", "gone"].includes(s.state) || s.chat)) throw NO;
      if (a.state === "toMessage" && (!["messaging", "held"].includes(s.state) || !s.chat)) throw NO;
      if (s.state === "messaging" && (a.state === "toMessage" || (a.state === "held" && a.why !== "sentence"))) this.wakes--;
      if (a.state === "on" && s.state === "messaging") s.told = true;
      Object.assign(s, { state: a.state, why: a.why ?? null, pty: a.state === "toOpen" ? null : a.pty ?? s.pty, copyId: a.copy ?? s.copyId });
    }
    if (a.op !== "view") {
      this.version++;
      this.log.push([a.op, a.slot, a.state, a.why].filter(Boolean).join(" "));
      this.after?.([a.op, a.slot, a.state].filter(Boolean).join(" "));
    }
    return this.state();
  };
}

// ── The terminals ───────────────────────────────────────────────────────
const idle = (extra: Partial<TileScreenNow> = {}): TileScreenNow => ({
  tail: "", blockTail: "", promptIdle: true, draft: false, working: false, decision: false, overlay: false, readyBox: true, boxDrawn: true,
  lastOutputAt: 0, lastInputAt: 0, holds: () => null, ...extra,
});
const tiles = () => Object.values(useTiles.getState().byWorkspace).flatMap((w) => w.tiles);
const screens = new Map<string, TileScreenNow>();
const offs: (() => void)[] = [];
const patch = (id: string, over: Partial<Tile>) => useTiles.setState((s) => ({
  byWorkspace: Object.fromEntries(Object.entries(s.byWorkspace).map(([w, x]) => [w, { ...x, tiles: x.tiles.map((t) => (t.id === id ? { ...t, ...over } : t)) }])),
}));
const PROMPT: Partial<Tile> = {
  promptBoxIdle: true, inputEmpty: true, inputDraft: false, question: null, lastOutputAt: 1, readiness: { lastOutputAt: 0, matcherIdle: true, leftReadyAt: 0 } as Tile["readiness"],
};

let room: Room;
let copies: CopyView[];
/** The terminal of a tile starts under the id it was given. */
function start(tile: Tile, over: Partial<Tile> = PROMPT, screen = idle()): string {
  const pty = ptyIdFor(tile.id);
  screens.set(tile.id, screen);
  offs.push(registerTileScreen(tile.id, () => screens.get(tile.id) ?? null));
  patch(tile.id, { ptyId: pty, ...over });
  room.nodes.push({ id: `node-${pty}`, pty, provider: tile.kind === "claude" ? "Claude" : "Codex", account: null, cwd: tile.cwd, ready: false, capable: true, paused: false });
  return pty;
}
const waiting = () => tiles().filter((t) => !t.ptyId);

let handle: TeamRunHandle | null = null;
function Host({ state }: { state: ConnectState }) {
  handle = useTeamRun("a", state, []);
  return null;
}
function mount(extra: Record<string, unknown> = {}) {
  const r = renderUi(<Host state={room.state()} />, { fixtures: {
    connect_control: room.control,
    compare_tile_answer: ({ ptyId }: Record<string, unknown>) =>
      ({ vendor: tiles().find((t) => t.ptyId === ptyId)?.kind, conversation: "unstarted", turn: "none", answer: null }),
    tile_screen_block: () => null, pty_write: () => undefined, pty_kill: () => undefined, connect_run_disk: () => ({ enough: true, free: null }),
    copy_list: () => copies, terminal_reopen_dismiss: () => undefined, ...extra,
  } });
  r.tauri.allowUnhandled();
  return r;
}
const pass = (ms = 2000) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const typed = (r: ReturnType<typeof mount>) => r.tauri.callsOf("pty_write").map((c) => [c.args.id, decode(c.args.data)] as const);
const slot = (id: string) => room.slots.find((s) => s.slot === id)!;
const copyRow = (id: string, over: Partial<CopyView> = {}) =>
  ({ id, name: id, path: `/copies/${id}`, state: "active", present: true, branch: "b", baseBranch: "main", baseCommit: "", createdAt: 1, changed: { count: 0, files: [] }, terminals: 0, restorable: false, saved: 0, ...over }) as CopyView;

let hidden = false;
beforeEach(() => {
  vi.useFakeTimers();
  resetTeamRunForTests();
  resetReopenAllForTests();
  resetReopenForTests();
  copies = [];
  hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  useTiles.setState({ byWorkspace: {} });
  useClaudeAccounts.setState({ rows: null, asked: false });
  useDoctor.setState({ env: { claudePath: "/c", codexPath: "/x", codexHealthy: true } as unknown as ShellEnvInfo } as never);
  useWorkspaces.setState({ workspaces: [{ ...boardWorkspace, id: "a", cwd: "/p" }], activeId: "a" });
});
afterEach(() => {
  offs.splice(0).forEach((off) => off());
  screens.clear();
  vi.restoreAllMocks();
  setPlatformForTests(null);
  vi.useRealTimers();
});

describe("opening a team", () => {
  it("opens one chat at a time, writes to each, and to the orchestrator last with the goal", async () => {
    room = new Room([place("lead", "lead", "Claude"), place("w1", "worker", "Codex"), place("w2", "worker", "Claude")]);
    const r = mount();
    await pass();
    expect(tiles().length).toBe(1);
    // Named to the backend before its terminal is there.
    expect(slot("lead").pty).toBe(ptyIdFor(tiles()[0].id));
    // Known as the team's from its first moment: it takes nobody off their page.
    expect(teamOpened("a", tiles()[0])).toBe(true);
    expect(teamOpened("a", { ptyId: "pty-of-the-person" })).toBe(false);
    await pass(20_000);
    expect(tiles().length).toBe(1);
    for (let n = 0; n < 3; n++) {
      expect(tiles().length).toBe(n + 1);
      start(waiting()[0]);
      await pass(6000);
    }
    await pass(6000);
    expect(tiles().length).toBe(3);
    expect(room.slots.map((s) => s.state)).toEqual(["on", "on", "on"]);
    expect(typed(r).map(([id]) => id)).toEqual([slot("w1").pty, slot("w2").pty, slot("lead").pty]);
    const last = typed(r)[2][1];
    expect(last).toContain(GOAL);
    expect(last).toContain(runMessage("lead", GOAL).slice(0, 80));
    expect(typed(r).slice(0, 2).every(([, text]) => !text.includes(GOAL))).toBe(true);
    // Opened plain: no argument, so no permission of any kind.
    expect(tiles().every((t) => !t.args?.length)).toBe(true);
    expect(room.wakes).toBe(3);
  });

  it.each<[string, Partial<Tile>, Partial<TileScreenNow>, SlotWhy]>([
    ["trust", { question: "trust" }, { decision: true, boxDrawn: false }, "trust"],
    ["a sign-in", {}, { promptIdle: false, readyBox: false, boxDrawn: false, blockTail: "Select login method:\n❯ 1. Claude account" }, "signIn"],
    ["a permission", { question: "decision" }, { decision: true, blockTail: "Do you want to proceed?\n❯ 1. Yes" }, "permission"],
    ["another question", { menuInView: true }, { decision: true }, "question"],
  ])("%s holds that chat alone, answers nothing, and goes on once the person did", async (_, tile, screen, why) => {
    room = new Room([place("w1", "worker", "Claude"), place("w2", "worker", "Claude")]);
    const r = mount();
    await pass();
    const first = waiting()[0];
    const pty = start(first, { ...PROMPT, promptBoxIdle: false, ...tile }, idle(screen));
    await pass(3000);
    expect([slot("w1").state, slot("w1").why, slot("w1").pty]).toEqual(["held", why, pty]);
    start(waiting()[0]);
    await pass(6000);
    expect(slot("w2").state).toBe("on");
    expect(typed(r).map(([id]) => id)).toEqual([slot("w2").pty]);
    screens.set(first.id, idle());
    patch(first.id, { ...PROMPT, menuInView: false });
    await pass(12_000);
    expect(slot("w1").state).toBe("on");
    expect(tiles().length).toBe(2);
    expect(typed(r).filter(([id]) => id === pty).length).toBe(1);
  });

  it.each<[string, Partial<TileScreenNow>, SlotWhy, Partial<Tile>]>([
    ["at work", { promptIdle: false, readyBox: false, working: true }, "busy", { promptBoxIdle: false }],
    ["a box Plyloft can't read", { readyBox: false }, "unclear", {}],
    ["the person's text in its box", { draft: true }, "text", { inputEmpty: false, inputDraft: true }],
    ["a screen it doesn't know", { promptIdle: false, readyBox: false, boxDrawn: false, working: true }, "unclear", { promptBoxIdle: false }],
    ["nothing read yet", { promptIdle: false, readyBox: false, boxDrawn: false }, "unclear", { promptBoxIdle: false }],
  ])("a question that is over is no longer said, also where nothing can be written yet: %s", async (_, screen, why, tile) => {
    room = new Room([place("w1", "worker", "Codex")]);
    const r = mount();
    await pass();
    const first = waiting()[0];
    const pty = start(first, { ...PROMPT, promptBoxIdle: false }, idle({ promptIdle: false, readyBox: false, working: true }));
    await pass(4000);
    // In the team already, and then it asks.
    screens.set(first.id, idle({ decision: true }));
    patch(first.id, { menuInView: true });
    await pass(3000);
    expect([slot("w1").state, slot("w1").why, slot("w1").chat]).toEqual(["held", "question", "chat-w1"]);
    screens.set(first.id, idle(screen));
    patch(first.id, { ...PROMPT, menuInView: false, ...tile });
    // Not for a moment between two drawings.
    await pass(2000);
    expect(slot("w1").why).toBe("question");
    await pass(30_000);
    expect([slot("w1").state, slot("w1").why]).toEqual(["held", why]);
    expect([typed(r), room.wakes]).toEqual([[], 0]);
    // Said once, not at every look.
    const said = room.log.length;
    await pass(30_000);
    expect(room.log.length).toBe(said);
    // It asks again: that is said at once.
    screens.set(first.id, idle({ decision: true }));
    patch(first.id, { menuInView: true });
    await pass(3000);
    expect(slot("w1").why).toBe("question");
    screens.set(first.id, idle());
    patch(first.id, { ...PROMPT, menuInView: false });
    await pass(12_000);
    expect(slot("w1").state).toBe("on");
    expect(typed(r).map(([id]) => id)).toEqual([pty]);
  });

  it("a sign-in that goes on in the browser still needs the person", async () => {
    room = new Room([place("w1", "worker", "Codex")]);
    const r = mount();
    await pass();
    const first = waiting()[0];
    start(first, { ...PROMPT, promptBoxIdle: false }, idle({ promptIdle: false, readyBox: false, working: true }));
    await pass(4000);
    const signIn = { promptIdle: false, readyBox: false, boxDrawn: false };
    screens.set(first.id, idle({ ...signIn, blockTail: "Sign in with ChatGPT" }));
    await pass(3000);
    expect([slot("w1").state, slot("w1").why]).toEqual(["held", "signIn"]);
    // Codex's own next screen, as the reader sees it.
    const browser = ["  Finish signing in via your browser", " ", "  If the link doesn't open automatically, open the following link to authenticate:", " ", "  https://auth.openai.com/", " ", "  Press esc to cancel"];
    screens.set(first.id, { ...idle(), ...liveScreenFacts("codex", browser, null) });
    expect(screens.get(first.id)).toMatchObject({ working: true, boxDrawn: false });
    await pass(60_000);
    expect([slot("w1").state, slot("w1").why]).toEqual(["held", "signIn"]);
    expect(typed(r)).toEqual([]);
  });

  it("writes nothing over what the person typed, pays no wake for it, and goes on when the box is empty", async () => {
    room = new Room([place("w1", "worker", "Claude")]);
    const r = mount();
    await pass();
    const tile = waiting()[0];
    start(tile, { ...PROMPT, inputEmpty: false, inputDraft: true }, idle({ draft: true }));
    await pass(6000);
    expect([slot("w1").state, slot("w1").why, room.wakes]).toEqual(["held", "text", 0]);
    expect(typed(r)).toEqual([]);
    screens.set(tile.id, idle());
    patch(tile.id, PROMPT);
    await pass(8000);
    expect(slot("w1").state).toBe("on");
    expect(typed(r).length).toBe(1);
  });

  it("a screen it can't read gets nothing, and doesn't stop the others", async () => {
    room = new Room([place("w1", "worker", "Claude"), place("w2", "worker", "Claude")]);
    const r = mount();
    await pass();
    start(waiting()[0], PROMPT, idle({ readyBox: null, boxDrawn: false }));
    await pass(40_000);
    // It asks nothing that Plyloft can see: that isn't said.
    expect([slot("w1").state, slot("w1").why]).toEqual(["held", "unclear"]);
    start(waiting()[0]);
    await pass(8000);
    expect(slot("w2").state).toBe("on");
    expect(typed(r).map(([id]) => id)).toEqual([slot("w2").pty]);
  });

  it("a worker closed while it opens is left out, and one that ends says so", async () => {
    room = new Room([place("w1", "worker", "Claude"), place("w2", "worker", "Claude")]);
    mount();
    await pass();
    act(() => useTiles.getState().removeTile(waiting()[0].id));
    await pass(3000);
    expect([slot("w1").state, slot("w1").why]).toEqual(["gone", "skipped"]);
    start(waiting()[0], { status: "crashed" });
    await pass(3000);
    expect([slot("w2").state, slot("w2").why]).toEqual(["held", "failed"]);
  });

  it("opens in a window nobody sees, after the sessions reopened in another project", async () => {
    room = new Room([place("w1", "worker", "Claude")]);
    hidden = true;
    mount();
    act(() => useReopenAll.setState({ run: { queue: ["b"], asked: [null], now: null, done: 0, total: 1, stopping: false } }));
    await pass(10_000);
    expect([tiles().length, room.log]).toEqual([0, []]);
    act(() => useReopenAll.setState({ run: null }));
    await pass(3000);
    expect(tiles().length).toBe(1);
    expect(takeTurn()).toBeNull();
  });

  it("goes on at the backend's tick while the page's own timers stand still", async () => {
    room = new Room([place("w1", "worker", "Claude")]);
    const r = mount();
    act(() => useReopenAll.setState({ run: { queue: ["b"], asked: [null], now: null, done: 0, total: 1, stopping: false } }));
    await pass(4000);
    act(() => useReopenAll.setState({ run: null }));
    vi.setSystemTime(Date.now() + 5000);
    await pass(10);
    expect(tiles().length).toBe(0);
    act(() => r.tauri.emit(TICK, null));
    await pass(10);
    expect(tiles().length).toBe(1);
  });

  it("names each chat with the number of its place, not the next one free", async () => {
    room = new Room([place("lead", "lead", "Codex"), place("w1", "worker", "Claude"), place("w2", "worker", "Codex")]);
    mount();
    for (let n = 0; n < 3; n++) {
      await pass(6000);
      start(waiting()[0]);
    }
    expect(tiles().map((t) => t.label)).toEqual(["codex 1", "claude 2", "codex 3"]);
  });

  it("on Windows a Codex waits for the one the person is opening in the same folder", async () => {
    setPlatformForTests("windows");
    room = new Room([place("w1", "worker", "Codex"), place("w2", "worker", "Codex")]);
    useTiles.getState().addCodexTile("a", "/p");
    mount();
    await pass(6000);
    expect(tiles().length).toBe(1);
    start(waiting()[0]);
    await pass(3000);
    expect(tiles().length).toBe(2);
    await pass(20_000);
    // The second one of the team only after the first is up.
    expect(tiles().length).toBe(2);
  });
});

describe("a copy each", () => {
  it("opens the chat in it only once its setup is over, and the others meanwhile", async () => {
    room = new Room([place("w1", "worker", "Claude", "copies"), place("w2", "worker", "Claude")]);
    const r = mount({ copy_create: ({ name }: Record<string, unknown>) => {
      copies.push(copyRow("copy-1", { name: String(name), setup: { state: "running", at: 1 } }));
      return copies[0];
    } });
    await pass(3000);
    expect([slot("w1").state, slot("w1").why, slot("w1").copyId]).toEqual(["held", "settingUp", "copy-1"]);
    expect(tiles().map((t) => t.cwd)).toEqual(["/p"]);
    start(waiting()[0]);
    await pass(6000);
    copies[0] = { ...copies[0], setup: { state: "failed", at: 2 } };
    await pass(8000);
    expect(slot("w1").why).toBe("setupFailed");
    copies[0] = { ...copies[0], setup: { state: "done", at: 3 } };
    await pass(8000);
    expect(tiles().map((t) => t.cwd)).toEqual(["/p", "/copies/copy-1"]);
    expect(r.tauri.callsOf("copy_create").length).toBe(1);
  });

  it("says a copy that can't be made or doesn't fit, and opens nothing", async () => {
    room = new Room([place("w1", "worker", "Claude", "copies"), place("w2", "worker", "Claude", "copies")]);
    let free = false;
    mount({ copy_create: () => { throw "No copy was made."; }, connect_run_disk: () => ({ enough: free, free: 1 }) });
    await pass(6000);
    expect(room.slots.map((s) => s.why)).toEqual(["disk", "disk"]);
    free = true;
    await pass(40_000);
    expect(room.slots.map((s) => s.why)).toEqual(["noCopy", "noCopy"]);
    expect(tiles()).toEqual([]);
  });
});

describe("Stop between two steps", () => {
  const stopAt = (when: string) => { room.after = (op) => { if (op === when) room.stop(); }; };

  it.each(["claimSlot w1", "slotState w1 opening"])("after %s: nothing is opened", async (when) => {
    room = new Room([place("w1", "worker", "Claude")]);
    stopAt(when);
    mount();
    await pass(10_000);
    expect([tiles().length, slot("w1").state, slot("w1").pty]).toEqual([0, "toOpen", null]);
  });

  it("while the copy is made: the copy stays with its place, and Resume uses it", async () => {
    room = new Room([place("w1", "worker", "Claude", "copies")]);
    let r: ReturnType<typeof mount>;
    let done = (_: CopyView) => {};
    r = mount({ copy_create: () => new Promise<CopyView>((ok) => { done = ok; }) });
    await pass(3000);
    room.stop();
    r.rerender(<Host state={room.state()} />);
    copies = [copyRow("copy-1")];
    done(copies[0]);
    await pass(3000);
    expect([slot("w1").state, slot("w1").copyId]).toEqual(["toOpen", "copy-1"]);
    expect(tiles()).toEqual([]);
    room.on = true;
    room.version++;
    r.rerender(<Host state={room.state()} />);
    await pass(3000);
    expect(tiles().map((t) => t.cwd)).toEqual(["/copies/copy-1"]);
    expect(r.tauri.callsOf("copy_create").length).toBe(1);
  });

  it("while a chat starts: it is seen through and joins, and gets nothing", async () => {
    room = new Room([place("w1", "worker", "Claude"), place("w2", "worker", "Claude")]);
    const r = mount();
    await pass();
    room.stop();
    r.rerender(<Host state={room.state()} />);
    start(waiting()[0]);
    await pass(10_000);
    expect([tiles().length, slot("w1").state]).toEqual([1, "toMessage"]);
    expect(typed(r)).toEqual([]);
  });

  it("after the message was claimed: nothing is typed, and the wake comes back", async () => {
    room = new Room([place("w1", "worker", "Claude")]);
    let claims = 0;
    room.after = (op) => { if (op === "claimSlot w1" && ++claims === 2) room.stop(); };
    const r = mount();
    await pass();
    start(waiting()[0]);
    await pass(10_000);
    expect(typed(r)).toEqual([]);
    expect([claims, slot("w1").state, room.wakes]).toEqual([2, "toMessage", 0]);
  });
});

describe("a chat that prints so often that nothing can be written", () => {
  it("is said after 20 seconds, lets the others go on, and gets its message once it can", async () => {
    room = new Room([place("w1", "worker", "Claude"), place("w2", "worker", "Claude")]);
    const r = mount();
    let prints: string | null = null;
    const got: unknown[] = [];
    r.tauri.fixture("pty_write", (a: Record<string, unknown>) => {
      if (a.id === prints) throw "The screen changed meanwhile, so nothing was written.";
      got.push(a.id);
    });
    await pass();
    prints = waiting()[0].wantedPty ?? null;
    start(waiting()[0]);
    await pass(12_000);
    expect(slot("w1").state).not.toBe("held");
    await pass(20_000);
    expect([slot("w1").state, slot("w1").why, room.wakes]).toEqual(["held", "unclear", 0]);
    for (const t of waiting()) start(t);
    await pass(12_000);
    expect(slot("w2").state).toBe("on");
    expect([slot("w1").state, slot("w1").why]).toEqual(["held", "unclear"]);
    expect(got).not.toContain(prints);
    const id = prints;
    prints = null;
    await pass(15_000);
    expect(slot("w1").state).toBe("on");
    expect(got.filter((x) => x === id)).toHaveLength(1);
  });
});

describe("a message that stays in the box", () => {
  const open = async () => {
    room = new Room([place("w1", "worker", "Claude")]);
    const r = mount();
    let writes = 0;
    r.tauri.fixture("pty_write", () => { if (++writes === 1) screens.set(tiles()[0].id, idle({ draft: true })); });
    await pass();
    start(waiting()[0]);
    await pass(12_000);
    expect([slot("w1").state, slot("w1").why]).toEqual(["held", "sentence"]);
    expect(typed(r).length).toBe(1);
    return r;
  };
  it("is said, and written again once the person took it away", async () => {
    const r = await open();
    screens.set(tiles()[0].id, idle());
    await pass(12_000);
    expect(typed(r).length).toBe(2);
    expect(slot("w1").state).toBe("on");
  });
  it("on Windows, Stop between Codex's message and its Enter sends no Enter and says what is left", async () => {
    setPlatformForTests("windows");
    room = new Room([place("w1", "worker", "Codex")]);
    const r = mount();
    r.tauri.fixture("pty_write", () => {
      screens.set(tiles()[0].id, idle({ draft: true, lastOutputAt: Date.now() + 1, holds: () => true }));
    });
    await pass();
    start(waiting()[0]);
    // The Enter waits at least half a second after the text.
    while (!typed(r).length) await pass(100);
    room.stop();
    r.rerender(<Host state={room.state()} />);
    await pass(30_000);
    expect(typed(r).length).toBe(1);
    expect(typed(r)[0][1]).not.toMatch(/\r$/);
    expect([slot("w1").state, slot("w1").why]).toEqual(["held", "sentence"]);
  });
  // A slow or frozen Codex on Windows: an empty box proves nothing was taken
  // away until the text was seen there.
  const never = async () => {
    setPlatformForTests("windows");
    room = new Room([place("w1", "worker", "Codex")]);
    const r = mount();
    await pass();
    start(waiting()[0]);
    await pass(40_000);
    expect([slot("w1").state, slot("w1").why]).toEqual(["held", "sentence"]);
    expect(typed(r).length).toBe(1);
    return r;
  };
  it("is written once only while the box never shows it, for as long as the team lives", async () => {
    const r = await never();
    await pass(2 * 3_600_000);
    expect(typed(r).length).toBe(1);
    expect(typed(r)[0][1]).not.toMatch(/\r$/);
    expect([slot("w1").state, slot("w1").why]).toEqual(["held", "sentence"]);
    expect(room.log.filter((l) => l.startsWith("claimSlot")).length).toBe(2); // to open it, and to write
  }, 60_000);
  it("drawn late isn't written again until the person took it away", async () => {
    const r = await never();
    screens.set(tiles()[0].id, idle({ draft: true }));
    await pass(20_000);
    expect(typed(r).length).toBe(1);
    screens.set(tiles()[0].id, idle());
    await pass(12_000);
    expect(typed(r).length).toBe(2);
  });
  it("drawn late and sent by the person isn't written again", async () => {
    const r = await never();
    patch(tiles()[0].id, { submittedAt: Date.now() });
    screens.set(tiles()[0].id, idle({ working: true, promptIdle: false }));
    room.nodes = room.nodes.map((n) => ({ ...n, ready: true }));
    room.version++;
    r.rerender(<Host state={room.state()} />);
    await pass(3000);
    screens.set(tiles()[0].id, idle());
    await pass(12_000);
    expect(slot("w1").state).toBe("on");
    expect(typed(r).length).toBe(1);
  });
  it("is not written again once the person sent it", async () => {
    const r = await open();
    screens.set(tiles()[0].id, idle({ working: true, promptIdle: false }));
    patch(tiles()[0].id, { submittedAt: Date.now() });
    await pass(3000);
    room.nodes = room.nodes.map((n) => ({ ...n, ready: true }));
    room.version++;
    screens.set(tiles()[0].id, idle());
    r.rerender(<Host state={room.state()} />);
    await pass(5000);
    expect(slot("w1").state).toBe("on");
    expect(typed(r).length).toBe(1);
  });
});

describe("a window loaded again", () => {
  it.each<[string, "lead" | "worker", Partial<Place>]>([
    ["a chat that was opening", "worker", { state: "opening", pty: "old-pty" }],
    ["a chat that hadn't got its message", "worker", { state: "toMessage", pty: "old-pty", chat: "c" }],
    ["the orchestrator before its message", "lead", { state: "toMessage", pty: "old-pty", chat: "c" }],
  ])("ends the terminal nobody can see before its place is opened again, once: %s", async (_, part, over) => {
    room = new Room([place("w1", part, "Claude")]);
    Object.assign(room.slots[0], over);
    // The end of a chat still in the team reads as closed by the person, and
    // the orchestrator's pauses the team.
    const closed: string[] = [];
    const r = mount({ pty_kill: () => {
      if (!room.slots[0].chat) return;
      closed.push("w1");
      Object.assign(room.slots[0], { chat: null, state: "gone", why: "closed" });
    } });
    await pass(6000);
    expect(closed).toEqual([]);
    expect(r.tauri.callsOf("pty_kill").map((c) => c.args.id)).toEqual(["old-pty"]);
    expect(tiles().length).toBe(1);
    const all = r.tauri.calls.map((c) => (c.cmd === "connect_control" ? (c.args.action as { op: string }).op : c.cmd));
    expect(all.indexOf("pty_kill")).toBeLessThan(all.indexOf("claimSlot"));
  });

  it("finds the copy it was making by its name", async () => {
    room = new Room([place("w1", "worker", "Claude", "copies")]);
    copies = [copyRow("copy-9", { name: copyNameOf(room.state().run!, "w1") })];
    const r = mount();
    await pass(3000);
    expect(tiles().map((t) => t.cwd)).toEqual(["/copies/copy-9"]);
    expect([slot("w1").copyId, r.tauri.callsOf("copy_create").length]).toEqual(["copy-9", 0]);
  });

  it("waits for a step taken by the window before, and leaves a chat at work alone", async () => {
    room = new Room([place("w1", "worker", "Claude"), place("w2", "worker", "Claude")]);
    Object.assign(room.slots[0], { state: "opening" });
    Object.assign(room.slots[1], { state: "on", pty: "busy-pty", chat: "c" });
    const r = mount();
    await pass(10_000);
    expect(tiles()).toEqual([]);
    expect(r.tauri.callsOf("pty_kill")).toEqual([]);
  });

  it("names a chat at work that no tile shows, and opens it again only on a press, after its old terminal ended", async () => {
    room = new Room([place("w1", "worker", "Claude"), place("w2", "worker", "Claude")]);
    Object.assign(room.slots[0], { state: "on", pty: "busy-pty", chat: "c", conversation: "conv-1", told: true });
    Object.assign(room.slots[1], { state: "gone", why: "closed" });
    const rows = [{ workspaceId: "a", id: "r1", kind: "claude", cwd: "/a", cliSessionId: "conv-1", startedAt: 1, title: "Work", titleSource: "cli", live: false, resumable: true }];
    let end: () => void = () => {};
    const r = mount({ pty_kill: () => new Promise<void>((done) => { end = done; }), terminal_resume_check: { kind: "ready" }, terminal_sessions_history_all: () => ({ sessions: rows, unreadable: [] }) });
    await pass(4000);
    expect(handle!.hidden).toEqual(["busy-pty"]);
    const shown = withHidden(room.state(), handle!.hidden);
    expect(runNeeds(shown.run!).map((n) => [n.slot, n.press.map((p) => p.do)])).toEqual([["w1", ["bring"]]]);
    await act(async () => void handle!.act({ op: "bringBack", slot: "w1" }));
    await pass(4000);
    r.rerender(<Host state={room.state()} />);
    await pass(4000);
    expect(r.tauri.callsOf("pty_kill").map((c) => c.args.id)).toEqual(["busy-pty"]);
    expect(tiles(), "not two of one conversation").toEqual([]);
    end();
    await pass(4000);
    expect(tiles().length).toBe(1);
    expect(handle!.hidden).toEqual([]);
  });

  // The kill returns at once; the program under it takes a moment to end.
  it.each([["ends a moment later", 3, "opening"], ["is really open elsewhere", 1e9, "held"]])("Open again waits for its own old program, not for good: it %s", async (_, busy, state) => {
    room = new Room([place("w1", "worker", "Claude")]);
    Object.assign(room.slots[0], { state: "on", pty: "busy-pty", chat: "c", conversation: "conv-1", told: true });
    const rows = [{ workspaceId: "a", id: "r1", kind: "claude", cwd: "/a", cliSessionId: "conv-1", startedAt: 1, title: "Work", titleSource: "cli", live: false, resumable: true }];
    let left = busy;
    // First Plyloft's own record of that terminal, then the program's.
    const r = mount({ terminal_resume_check: () => (left-- <= 0 ? { kind: "ready" } : left % 2 ? { kind: "elsewhere" } : { kind: "inTile", workspaceId: "a", ptyId: "busy-pty" }), terminal_sessions_history_all: () => ({ sessions: rows, unreadable: [] }) });
    await pass(4000);
    await act(async () => void handle!.act({ op: "bringBack", slot: "w1" }));
    r.rerender(<Host state={room.state()} />);
    await pass(4000);
    expect([slot("w1").state, tiles().length]).toEqual(["opening", state === "opening" ? 1 : 0]);
    await pass(12_000);
    expect(slot("w1").state).toBe(state);
    // The team has no button to open it anyway.
    if (state === "held") expect(handle!.said.w1).toBe("Its conversation looks open somewhere else on this computer. Close it there first");
  });
});

describe("Resume", () => {
  const rows = [{ workspaceId: "a", id: "r1", kind: "claude", cwd: "/copies/c", cliSessionId: "conv-1", startedAt: 1, title: "Work", titleSource: "cli", account: "second", live: false, resumable: true }];
  const history = { terminal_sessions_history_all: () => ({ sessions: rows, unreadable: [] }) };
  const back = () => {
    room = new Room([{ ...place("w1", "worker", "Claude", "copies"), conversation: "conv-1", told: true, copyId: "c" }]);
  };

  it("opens the same conversation where it ran, on its account, and never says the goal again", async () => {
    room = new Room([{ ...place("lead", "lead", "Claude"), conversation: "conv-1", told: true }, { ...place("w1", "worker", "Codex"), state: "on" }]);
    const r = mount({ ...history, terminal_resume_check: { kind: "ready" } });
    await pass(3000);
    const [tile] = tiles();
    expect([tile.cwd, tile.account, tile.args, tile.label]).toEqual(["/copies/c", "second", ["--resume", "conv-1"], "Work"]);
    start(tile);
    await pass(8000);
    expect(slot("lead").state).toBe("on");
    const [[, text]] = typed(r);
    expect(text).toContain(resumeMessage("lead").slice(0, 60));
    expect(text).not.toContain(GOAL);
  });

  it("opens each new chat on the account chosen for it, and names none where none was", async () => {
    room = new Room([{ ...place("w1", "worker", "Claude"), account: "second" }, place("w2", "worker", "Claude"), { ...place("w3", "worker", "Claude"), account: "main" }]);
    mount();
    for (let n = 0; n < 3; n++) {
      await pass(4000);
      start(waiting()[0]);
      await pass(6000);
    }
    expect(tiles().map((t) => t.account)).toEqual(["second", undefined, "main"]);
  });

  it("holds a chat that would come back on another account, also when the list of accounts wasn't read", async () => {
    back();
    // Its account was removed, and Main's folder has the conversation.
    const astray = { ...rows[0], resumeAccount: null, resumeLastRanOn: false };
    mount({ terminal_sessions_history_all: () => ({ sessions: [astray], unreadable: [] }), terminal_resume_check: { kind: "ready" } });
    await pass(3000);
    expect(tiles()).toEqual([]);
    expect([slot("w1").state, slot("w1").why]).toEqual(["held", "failed"]);
    expect(handle!.said.w1).toBe("Its conversation can’t be opened on the account it last ran on. Press Stop, then Resume team: there you can choose another account");
  });

  // The sheet's own output, through the driver, with the record between them.
  it.each([["in this project", "a"], ["with the newest row in another project on the same folder", "b"]])("opens a chat on the last account chosen, also after a pause before it opened, %s", async (_, newest) => {
    vi.useRealTimers();
    back();
    room.slots[0].account = "work";
    room.stop();
    room.control = ((control) => (args: Record<string, unknown>) => {
      const a = args.action as { op: string; chosen?: Record<string, { account?: string }> };
      if (a.op !== "resumeRun") return control(args);
      for (const [key, c] of Object.entries(a.chosen ?? {})) if (c.account) slot(key).account = c.account;
      room.on = true;
      room.version++;
      return room.state();
    })(room.control);
    const record = [
      { ...rows[0], account: "work", movedTo: undefined as string | undefined },
      ...(newest === "b" ? [{ ...rows[0], id: "r2", workspaceId: "b", startedAt: 2, account: "work", movedTo: undefined as string | undefined }] : []),
    ];
    const account = (id: string | null, name: string, signedIn: string) => ({ id, name, signedIn, isCurrent: !id, folder: null, continueOnExplained: true });
    let list = [account(null, "Main", "yes"), account("work", "Work", "no"), account("studio", "Studio", "yes")];
    const said = (from: unknown) => ({ conversationId: "conv-1", firstTime: false, from });
    // Its copy isn't ready the first time, so nothing opens before the pause.
    let ready = false;
    const Both = ({ state }: { state: ConnectState }) => <>
      <RunStatus run={state.run!} act={async (a) => { const next = await handle!.act(a); r.rerender(<Both state={next} />); return true; }} onOpenChats={() => {}} onEnd={() => {}} />
      {ready && <Host state={state} />}
      {!ready && <Idle />}
    </>;
    const Idle = () => { handle = { act: async (action) => room.control({ action }), said: {}, hidden: [] }; return null; };
    const r = renderUi(<Both state={room.state()} />, { fixtures: {
      connect_control: (a: Record<string, unknown>) => room.control(a), connect_run_tools: { Claude: { version: "2", state: "ok" }, Codex: { version: "0", state: "ok" } },
      ai_accounts_list: () => list, terminal_resume_check: { kind: "ready" }, copy_list: () => copies, terminal_reopen_dismiss: () => undefined,
      // As the backend: every row resumes where the newest one says.
      terminal_sessions_history_all: () => {
        const last = record[record.length - 1];
        const on = last.movedTo === "main" ? null : last.movedTo ?? last.account ?? null;
        return { sessions: record.map((x) => ({ ...x, resumeAccount: on, resumeLastRanOn: true })), unreadable: [] };
      },
      continue_on_check: ({ request }: Record<string, unknown>) => said((request as { from: string }).from),
      continue_on_close: ({ request }: Record<string, unknown>) => said((request as { from: string }).from),
      continue_on_link: ({ request }: Record<string, unknown>) => {
        const q = request as { to: string; record?: boolean };
        if (q.record) record[record.length - 1].movedTo = q.to;
        return null;
      },
    } });
    r.tauri.allowUnhandled();
    const choose = async (words: RegExp, id: string) => {
      await screen.findByText(words);
      await r.user.click(screen.getByRole("button", { name: /^Chat 1: / }));
      await r.user.selectOptions(screen.getByRole("combobox", { name: "Account: Chat 1" }), id);
      await r.user.keyboard("{Escape}");
      await r.user.click(screen.getByRole("button", { name: "Resume team" }));
      await waitFor(() => expect(room.on).toBe(true));
    };
    await choose(/^Work isn’t signed in/, "studio");
    expect(slot("w1").account).toBe("studio");
    room.stop();
    list = [list[0], list[1], account("studio", "Studio", "no")];
    await act(() => useClaudeAccounts.getState().refresh());
    r.rerender(<Both state={room.state()} />);
    await choose(/^Studio isn’t signed in/, "main");
    ready = true;
    r.rerender(<Both state={room.state()} />);
    await waitFor(() => expect(tiles()).toHaveLength(1));
    // None said: the record sends it to Main, as every other way of opening it.
    expect(tiles()[0].account).toBeUndefined();
    expect(record[record.length - 1].movedTo).toBe("main");
    expect(r.tauri.callsOf("continue_on_link").map((c) => (c.args.request as { from: string }).from)).toEqual(["work", "studio"]);
    expect(r.tauri.callsOf("terminal_resume_check")[0].args.account ?? null).toBeNull();
  });

  it.each([["Claude’s own title", "cli", "claude 1"], ["the person’s name", "user", "Work"]])("a chat that does the work comes back with %s only if it tells it apart", async (_, titleSource, label) => {
    back();
    mount({ terminal_sessions_history_all: () => ({ sessions: [{ ...rows[0], titleSource }], unreadable: [] }), terminal_resume_check: { kind: "ready" } });
    await pass(3000);
    expect(tiles().map((t) => t.label)).toEqual([label]);
  });

  it.each([["the number its copy has", null, "claude 2"], ["the next one where that is taken", "claude 2", "claude 3"]])("a chat comes back with %s", async (_, taken, label) => {
    room = new Room([{ ...place("lead", "lead", "Claude"), state: "gone" }, { ...place("w1", "worker", "Claude", "copies"), conversation: "conv-1", told: true, copyId: "c" }]);
    if (taken) start(useTiles.getState().addClaudeTile("a", "/copies/x", { plain: taken }));
    mount({ ...history, terminal_resume_check: { kind: "ready" } });
    await pass(3000);
    expect(tiles().slice(-1)[0].label).toBe(label);
    expect(copyNameOf(room.state().run!, "w1")).toMatch(/ 2$/);
  });

  it("uses a tile that already runs it, and opens none", async () => {
    back();
    const own = useTiles.getState().addClaudeTile("a", "/copies/c", { cliSessionId: "conv-1" });
    const pty = start(own);
    mount({ ...history, terminal_resume_check: { kind: "inTile", workspaceId: "a", ptyId: pty } });
    await pass(8000);
    expect(tiles().length).toBe(1);
    expect([slot("w1").state, slot("w1").pty]).toEqual(["on", pty]);
  });

  describe("a chat reopened by hand without Connect", () => {
    const open = async (screen = idle()) => {
      back();
      const own = useTiles.getState().addClaudeTile("a", "/copies/c", { cliSessionId: "conv-1" });
      const pty = start(own, PROMPT, screen);
      room.nodes[0].capable = false;
      let there = true;
      const r = mount({ ...history,
        terminal_resume_check: () => (there ? { kind: "inTile", workspaceId: "a", ptyId: pty } : { kind: "ready" }),
        pty_kill: () => { there = false; setTimeout(() => act(() => useTiles.getState().removeTile(own.id)), 700); } });
      await pass(8000);
      expect([slot("w1").state, slot("w1").why, tiles().length]).toEqual(["held", "failed", 1]);
      expect(handle!.said.w1).toContain("without Connect");
      expect(r.tauri.callsOf("pty_kill"), "never by itself").toEqual([]);
      const again = async () => {
        room.control({ action: { op: "slotState", slot: "w1", state: "toOpen" } });
        r.rerender(<Host state={room.state()} />);
        await pass(6000);
      };
      return { r, own, pty, again };
    };

    it("is closed by Try again, which says so, and opened once with Connect", async () => {
      const { r, own, pty, again } = await open();
      await again();
      expect(r.tauri.callsOf("pty_kill").map((c) => c.args.id)).toEqual([pty]);
      expect(tiles().map((t) => [t.id === own.id, t.args])).toEqual([[false, ["--resume", "conv-1"]]]);
      start(tiles()[0]);
      await pass(8000);
      expect(slot("w1").state).toBe("on");
    });

    it.each([["works", { promptIdle: false, working: true }], ["holds text", { draft: true }], ["asks something", { promptIdle: false, decision: true }]])("is left alone while it %s", async (_, screen) => {
      const { r, again } = await open(idle(screen));
      await again();
      expect(r.tauri.callsOf("pty_kill")).toEqual([]);
      expect([slot("w1").state, tiles().length]).toEqual(["held", 1]);
      expect(handle!.said.w1).toContain("busy");
      // Free since: the words that were there didn't say it is closed.
      screens.set(tiles()[0].id, idle());
      await again();
      expect(r.tauri.callsOf("pty_kill")).toEqual([]);
      expect(handle!.said.w1).toContain("closes it");
      await again();
      expect(r.tauri.callsOf("pty_kill").length).toBe(1);
    });
  });

  it("says that a conversation of before is the one opened again, or what to do first", async () => {
    back();
    mount({ ...history, terminal_resume_check: { kind: "ready" } });
    await pass(3000);
    start(tiles()[0]);
    room.nodes[0].capable = false;
    await pass(8000);
    expect([slot("w1").state, slot("w1").why]).toEqual(["held", "noTools"]);
    expect(handle!.said.w1).toBe(NO_TOOLS_NEXT.same);
    for (const [now, words] of [[idle({ promptIdle: false, decision: true }), NO_TOOLS_NEXT.asks], [idle({ promptIdle: false, working: true }), NO_TOOLS_NEXT.notFree], [idle(), NO_TOOLS_NEXT.same]] as const) {
      screens.set(tiles()[0].id, now);
      await pass(4000);
      expect(handle!.said.w1).toBe(words);
    }
  });

  describe("a new chat that opened without Connect", () => {
    const open = async (screen = idle()) => {
      room = new Room([{ ...place("lead", "lead", "Claude"), state: "gone" }, place("w1", "worker", "Codex")]);
      const r = mount({ pty_kill: ({ id }: Record<string, unknown>) => { setTimeout(() => act(() => { const t = tiles().find((x) => x.ptyId === id); if (t) useTiles.getState().removeTile(t.id); }), 700); } });
      await pass(3000);
      const pty = start(tiles()[0], PROMPT, screen);
      room.nodes[0].capable = false;
      await pass(8000);
      expect([slot("w1").state, slot("w1").why, tiles().length]).toEqual(["held", "noTools", 1]);
      await pass(20_000);
      expect(r.tauri.callsOf("pty_kill"), "never by itself").toEqual([]);
      const [need] = runNeeds(room.state().run!);
      expect([need.what, need.press.map((p) => p.do)]).toEqual(["Connect didn’t start in this chat", ["again", "skip"]]);
      const again = async () => {
        room.control({ action: { op: "slotState", slot: "w1", state: "toOpen" } });
        r.rerender(<Host state={room.state()} />);
        await pass(6000);
      };
      return { r, pty, again };
    };

    it("is said as it is, and Try again closes it and opens one with Connect", async () => {
      const { r, pty, again } = await open();
      expect(handle!.said.w1).toBe("Try again closes it and opens a new, empty one");
      await again();
      expect(r.tauri.callsOf("pty_kill").map((c) => c.args.id)).toEqual([pty]);
      expect(tiles().length).toBe(1);
      start(tiles()[0]);
      await pass(8000);
      expect(slot("w1").state).toBe("on");
    });

    it("is left alone while something is typed in it", async () => {
      const { r, again } = await open(idle({ draft: true }));
      expect(handle!.said.w1).toBe("Something is typed in it. Send it or clear it, then press Try again");
      await again();
      expect(r.tauri.callsOf("pty_kill")).toEqual([]);
      expect([slot("w1").state, slot("w1").why, tiles().length]).toEqual(["held", "noTools", 1]);
      expect(handle!.said.w1).toBe("Something is typed in it. Send it or clear it, then press Try again");
      // Empty again: it says so, and only the next press closes it.
      screens.set(tiles()[0].id, idle());
      await pass(4000);
      expect(handle!.said.w1).toBe("Try again closes it and opens a new, empty one");
      expect(r.tauri.callsOf("pty_kill")).toEqual([]);
      await again();
      expect(r.tauri.callsOf("pty_kill").length).toBe(1);
    });
  });

  it.each([
    ["another program is in it", { kind: "elsewhere" }, "failed"],
    ["its copy is gone", { kind: "folderGone" }, "noCopy"],
  ])("opens nothing new when %s", async (_, check, why) => {
    back();
    mount({ ...history, terminal_resume_check: check });
    await pass(6000);
    expect(tiles()).toEqual([]);
    expect([slot("w1").state, slot("w1").why]).toEqual(["held", why]);
  });
});

describe("waking and listening inside a run", () => {
  const state = (over: (r: Room) => void = () => {}) => {
    room = new Room([{ ...place("lead", "lead", "Claude"), state: "on", pty: "p", chat: "a" }, { ...place("w1", "worker", "Claude"), state: "on", pty: "pty-d", chat: "d" }]);
    over(room);
    return room.state();
  };

  it("counts as a permission while it is on, for its orchestrator only", () => {
    expect([wakingOn(state()), wakeMayFinish(state(), "a"), wakeMayFinish(state(), "z")]).toEqual([true, true, false]);
    const off = state((r) => { r.on = false; });
    expect([wakingOn(off), wakeMayFinish(off, "a")]).toEqual([false, false]);
    expect(wakeMayFinish({ ...off, run: { ...off.run!, why: "used" } }, "a")).toBe(true);
    expect(wakingOn({ ...state(), paused: true })).toBe(false);
    const item = { id: "t", from: "a", to: ["d"], kind: "task", status: "sent", created: 1000 } as never;
    expect(wakesItself(state(), [], "d", [item], 2000)).toBe(true);
  });

  it("wakes no chat that didn't get its message yet", async () => {
    const s = state((r) => { r.slots[1].state = "toMessage"; });
    expect(runWaits(s, "d")).toBe(true);
    function Loop() {
      useWaking("w", s, () => s);
      return null;
    }
    const r = renderUi(<Loop />, { fixtures: { connect_wake_next: () => [{ lead: "a", item: "t", to: "d", pty: "pty-d", held: null }] } });
    await pass(6000);
    expect(r.tauri.callsOf("connect_wake_next").length).toBe(1);
    expect(r.tauri.callsOf("connect_wake")).toEqual([]);
  });

  it("doesn't call a chat of the run one that stopped listening", () => {
    const at = 1_800_000_000_000;
    const s: ConnectState = { ...state(), waits: { d: { until: null, ended: at - 600_000, ranOut: true } },
      nodes: ["a", "d"].map((id) => ({ id, pty: id, capable: true, ready: true, paused: false, orchestrator: id === "a" }) as Peer),
      edges: [{ id: "e", from: "a", to: "d", both: true, topic: "", paused: false, delegate: null, tasksTo: "d" }] };
    expect(listeningOf(s, () => "yourTurn", at).stopped).toEqual([]);
    expect(listeningOf({ ...s, run: null }, () => "yourTurn", at).stopped.length).toBe(1);
    const soon = { ...s, listening: ["d"], waits: { d: { until: at + 60_000, ended: null, ranOut: false } } };
    expect([renewable(soon, at), renewable({ ...soon, run: null }, at)]).toEqual([[], ["d"]]);
  });
});

it("tells a chat that works never to end in silence, and which failures stop it", () => {
  const worker = runMessage("worker", "");
  expect(worker).toContain("Never end your turn on a task you accepted without that report.");
  // It asked in words for the commit its task includes, and gave the task up.
  expect(worker).toContain("commit them there before you report. I allow that commit, so don't ask me about it here; never push.");
  expect(worker).toContain("request it with the program's own permission prompt, so that I can answer it, and never work around it.");
  for (const text of [worker, taskInstructions]) expect(text).toMatch(/If a command or a check .*fails?, put it right if you can, or report blocked with the reason\./);
  // Only a failed call of Connect's own stops a chat, not a failed command.
  for (const text of [worker, runMessage("reviewer", ""), taskInstructions]) {
    // A refused text is put right and sent once more, never round and round.
    expect(text).toMatch(/If ply_connect refuses a text and says why, correct it and call once more\. If the same text is refused again and it is a report, report one short line in its place, with the same stage( and verdict)?, and say that the rest is in this chat\. If that is refused too, or another text is refused again, or a ply_connect call fails in any other way .*stop and tell me\.$/);
    expect(text).not.toContain("If a call fails");
    // A review completed without its verdict is refused.
    expect(text.includes("with the same stage and verdict")).toBe(text === runMessage("reviewer", ""));
  }
});

it("reads a copy's setup and a sign-in only where they are", () => {
  expect([undefined, "running", "failed", "done", "skipped"].map((s) => copyWaits({ setup: s ? { state: s as "done", at: 1 } : null })))
    .toEqual([null, "settingUp", "setupFailed", null, null]);
  const tile = { status: "running", pendingClose: false, ptyId: "p", question: null } as Tile;
  expect(seenOf(tile, idle({ blockTail: "I added Sign in with ChatGPT to the page" }))).toEqual({ at: "prompt" });
});

it("gives a terminal the id that was named once, and another when it starts again", () => {
  const tile = useTiles.getState().addClaudeTile("a", "/p", { pty: "named" });
  expect([ptyIdFor(tile.id), ptyIdFor(tile.id)]).toEqual(["named", "named"]);
  patch(tile.id, { ptyId: "named", status: "crashed" });
  expect(ptyIdFor(tile.id)).not.toBe("named");
  const again = useTiles.getState().restartTile(tile.id)!;
  expect(ptyIdFor(again)).not.toBe("named");
});

describe("a place that had a chat before", () => {
  const rows = [{ workspaceId: "a", id: "r1", kind: "claude", cwd: "/p", cliSessionId: "conv-1", startedAt: 1, title: "Work", titleSource: "cli", account: null, live: false, resumable: true }];
  it.each([["still running", false], ["closed (control)", true]])("after /clear, Resume reopens the saved conversation; old tile %s", async (_, close) => {
    room = new Room([place("w1", "worker", "Claude")]);
    const r = mount({ terminal_sessions_history_all: () => ({ sessions: rows, unreadable: [] }), terminal_resume_check: { kind: "ready" } });
    await pass();
    const old = waiting()[0];
    start(old);
    await pass(8000);
    expect(slot("w1").state).toBe("on");
    // left: Rust retired the peer, keeps the conversation, Resume -> toOpen
    room.nodes = [];
    if (close) act(() => useTiles.getState().removeTile(old.id));
    Object.assign(slot("w1"), { state: "toOpen", why: null, chat: null, pty: null, conversation: "conv-1", told: true });
    room.version++;
    room.log = [];
    r.rerender(<Host state={room.state()} />);
    await pass(4000);
    for (let i = 0; i < 60; i++) { const w = waiting()[0]; if (w) start(w); await pass(2000); }
    expect(tiles().some((t) => t.args?.includes("conv-1"))).toBe(true);
    expect(slot("w1").state).toBe("on");
  });
  it("Try again on a conversation slow to come back opens no second one", async () => {
    room = new Room([{ ...place("w1", "worker", "Claude"), conversation: "conv-1", told: true }]);
    const r = mount({ terminal_sessions_history_all: () => ({ sessions: rows, unreadable: [] }), terminal_resume_check: { kind: "ready" } });
    await pass(100_000);
    expect([slot("w1").state, slot("w1").why]).toEqual(["held", "failed"]);
    room.control({ action: { op: "slotState", slot: "w1", state: "toOpen" } });
    r.rerender(<Host state={room.state()} />);
    await pass(6000);
    expect(tiles().length).toBe(1);
  });
  it.each([["claude", "Claude"], ["codex", "Codex"]] as const)("a chat that draws nothing is named, and joins by itself once it is there: %s", async (vendor, provider) => {
    room = new Room([place("w1", "worker", provider)]);
    mount();
    await pass();
    const [tile] = tiles();
    start(tile, {}, idle(liveScreenFacts(vendor, Array(30).fill(""), null)));
    await pass(100_000);
    expect([slot("w1").state, slot("w1").why, tiles().length]).toEqual(["held", "failed", 1]);
    expect(runNeeds(room.state().run!).map((n) => n.press.map((p) => p.do))).toEqual([["again", "skip"]]);
    screens.set(tile.id, idle());
    patch(tile.id, PROMPT);
    await pass(12_000);
    expect([slot("w1").state, tiles().length]).toEqual(["on", 1]);
  });
  it("Try again on a chat slow to start opens no second one", async () => {
    room = new Room([place("w1", "worker", "Codex")]);
    const r = mount();
    await pass();
    await pass(100_000);
    expect([slot("w1").state, slot("w1").why]).toEqual(["held", "failed"]);
    room.control({ action: { op: "slotState", slot: "w1", state: "toOpen" } });
    r.rerender(<Host state={room.state()} />);
    await pass(6000);
    expect(tiles().length).toBe(1);
  });
});
