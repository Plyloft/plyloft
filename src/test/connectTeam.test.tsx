import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectGraph, type GraphNode } from "../components/connect/Graph";
import { ConnectPanel } from "../components/connect/Panel";
import { TeamRestore } from "../components/connect/Restore";
import { TileGrid } from "../components/TileGrid";
import { exchangeWaits, isOutstanding, nextStep, outstanding, summarizeWaits } from "../lib/connectActivity";
import type { ConnectAction, ConnectState, Edge, Item, Peer, TeamOffer } from "../lib/connectIpc";
import { chatState, orchestratorInstructions, taskInstructions } from "../lib/connectTeam";
import { setPlatformForTests } from "../lib/platform";
import { connectRows } from "../store/connectAttention";
import { resetCopiesListenerForTests } from "../store/copiesStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import type { ShellEnvInfo } from "../ipc";
import { act, renderUi, screen, waitFor, within } from "./render";

vi.mock("../components/Terminal", () => ({ Terminal: () => <div data-testid="terminal" /> }));
vi.mock("../components/CodexSession", () => ({ CodexSession: () => <div /> }));

const peer = (id: string, extra: Partial<Peer> = {}): Peer => ({
  id, pty: `pty-${id}`, provider: id === "a" || id === "b" ? "Claude" : "Codex", account: null, cwd: "/p",
  ready: true, capable: true, paused: false, ...extra,
});
const node = (id: string, name: string, extra: Partial<GraphNode> = {}): GraphNode => ({
  id, name, provider: "Claude", account: "", status: "Connected", detail: "", paused: false, ready: true, ...extra,
});
const edge = (from: string, to: string, extra: Partial<Edge> = {}): Edge => ({
  id: from + to, from, to, both: true, topic: "Team work", paused: false, delegate: null, ...extra,
});
const task = (status: Item["status"], extra: Partial<Item> = {}): Item => ({
  id: "t1", from: "a", to: ["d"], text: "Fix the test", revision: "", kind: "task", status, reviews: [], received: [],
  created: 1, delegated: false, origin: "agent", ...extra,
});
const nodes = [node("a", "Lead"), node("b", "Docs"), node("d", "Tests"), node("f", "Release")];
const room = (extra: Partial<ConnectState> = {}): ConnectState => ({
  enabled: true, paused: false, version: 1, nodes: ["a", "b", "d", "f"].map((id) => peer(id)), edges: [], items: [], ...extra,
});
const team = (extra: Partial<ConnectState> = {}) => room({
  nodes: [peer("a", { orchestrator: true }), peer("b"), peer("d"), peer("f")],
  edges: [edge("a", "d", { tasksTo: "d" }), edge("a", "b")], ...extra,
});
const panel = (state: ConnectState, selected: string | null, extra = {}) => {
  const p = {
    state, nodes, selected, selectedEdge: null, draft: null, busy: false, act: vi.fn(async () => true),
    onSelect: vi.fn(), onEdge: vi.fn(), onDraft: vi.fn(), onFocus: vi.fn(), ...extra,
  };
  return { p, ...renderUi(<ConnectPanel {...p} />) };
};
afterEach(() => setPlatformForTests(null));

describe("naming an orchestrator", () => {
  it("ticks nothing, keeps existing links and confirms once", async () => {
    const { p, user } = panel(room({ edges: [edge("d", "a", { topic: "Mine" })] }), "a");
    await user.click(screen.getByText("Make this the orchestrator"));
    const chats = within(screen.getByRole("list", { name: "Chats to link" }));
    const box = (name: string) => chats.getByRole<HTMLInputElement>("checkbox", { name });
    expect(box("Tests").checked && box("Tests").disabled).toBe(true);
    expect(box("Tests takes tasks").checked).toBe(false);
    expect(box("Docs").checked).toBe(false);
    expect(chats.queryByRole("checkbox", { name: "Docs takes tasks" })).toBeNull();
    await user.click(box("Tests takes tasks"));
    await user.click(box("Docs"));
    await user.click(screen.getByRole("button", { name: "Make orchestrator and create 1 link" }));
    expect(p.act).toHaveBeenCalledTimes(1);
    expect(p.act).toHaveBeenCalledWith({
      op: "orchestrate", id: "a", topic: "Team work", links: [{ id: "b", tasks: false }, { id: "d", tasks: true }],
    });
  });

  it("leaves out chats that can't join and refuses tasks on a one-way link", async () => {
    const { user } = panel(room({
      nodes: [peer("a"), peer("b", { capable: false }), peer("d"), peer("f", { pending_resume: true })],
      edges: [edge("a", "d", { both: false })],
    }), "a");
    await user.click(screen.getByText("Make this the orchestrator"));
    expect(screen.getByText("Not available now: Docs, Release.")).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Tests takes tasks" }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Make orchestrator" })).toBeTruthy();
  });

  it("offers a second one apart, naming the first, and a later chat only as a choice", async () => {
    const { p, user } = panel(team(), "f");
    expect(screen.queryByText("Make this the orchestrator")).toBeNull();
    expect(screen.getByText("Not linked to the orchestrator, Lead.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Choose chats to link" }));
    expect(p.onSelect).toHaveBeenCalledWith("a");
    await user.click(screen.getByText("Make this another orchestrator"));
    expect(screen.getByText("Lead already has this role. One orchestrator is usually enough.")).toBeTruthy();
    expect(p.act).not.toHaveBeenCalled();
  });

  it("copies one message for each side, with the consent in the worker's", async () => {
    const lead = panel(team(), "a");
    const section = within(screen.getByRole("region", { name: "Orchestrator" }));
    expect(section.getByText(/Takes tasks: Tests\./)).toBeTruthy();
    expect(section.getByText("Not linked: Release.")).toBeTruthy();
    expect(section.getByRole("button", { name: "Copy orchestrator message" })).toBeTruthy();
    lead.unmount();
    panel(team(), "d");
    expect(screen.getByText("Takes tasks from Lead")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy tasks message" })).toBeTruthy();
    expect(taskInstructions).toMatch(/^I allow this chat to take tasks/);
    expect(taskInstructions).toContain("permission prompts still apply");
    expect(orchestratorInstructions).toContain("Never approve anything for me");
  });

  it("says what unticking cancels and undoes the mark in two steps", async () => {
    const { p, user } = panel(team({ items: [task("accepted")] }), "a");
    await user.click(screen.getByRole("button", { name: "Choose chats…" }));
    await user.click(screen.getByRole("checkbox", { name: "Tests takes tasks" }));
    expect(screen.getByText("Saving cancels 1 open task for Tests.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Stop being the orchestrator…" }));
    expect(p.act).not.toHaveBeenCalled();
    expect(screen.getByText("The links stay. 1 open task is cancelled.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Stop orchestrating" }));
    expect(p.act).toHaveBeenCalledWith({ op: "stopOrchestrating", id: "a" });
  });

  it("is never offered on Windows, to a muted chat or without tools", () => {
    for (const change of [{ capable: false }, { paused: true }, { pending_resume: true }]) {
      const r = panel(room({ nodes: [peer("a", change), peer("d")] }), "a");
      expect(screen.queryByText("Make this the orchestrator")).toBeNull();
      r.unmount();
    }
    setPlatformForTests("windows");
    panel(room(), "a");
    expect(screen.queryByText(/orchestrator/i)).toBeNull();
  });

  it("marks the card in words", () => {
    renderUi(<ConnectGraph nodes={[node("a", "Lead", { orchestrator: true }), node("d", "Tests")]} edges={[]}
      selected={null} selectedEdge={null} onSelect={vi.fn()} onEdge={vi.fn()} onLink={vi.fn()} onFocus={vi.fn()} />);
    expect(screen.getAllByText(/Orchestrator/)).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Select Lead" }).getAttribute("aria-description")).toContain("Orchestrator");
  });
});

describe("tasks", () => {
  it("shows the state and lets the person cancel, with no review controls", async () => {
    const { p, user } = panel(team({ items: [task("sent")] }), null, { messageSelection: 1 });
    expect(screen.getByText("Queued for receipt")).toBeTruthy();
    expect(screen.getByText(/Tests is not listening/)).toBeTruthy();
    for (const name of ["Approve", "Copy message", "Record manual review"])
      expect(screen.queryByRole("button", { name })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Cancel task" }));
    await user.click(screen.getByRole("button", { name: "Confirm cancel" }));
    expect(p.act).toHaveBeenCalledWith({ op: "cancel", id: "t1" });
  });

  it("keeps the reports of a finished task", () => {
    panel(team({ items: [task("completed", { received: ["d"], progress: [
      { stage: "accepted", text: "On it", at: 1, note: "" }, { stage: "completed", text: "All green", at: 2, note: "n" },
    ] })] }), null, { messageSelection: 1 });
    expect(screen.getByText("Reported completed")).toBeTruthy();
    expect(screen.getByText("All green")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel task" })).toBeNull();
  });

  it("chases a queued task, never the work on one", () => {
    const now = 60 * 60_000;
    const running = task("accepted", { received: ["d"] });
    const labels = new Map(["a", "d"].map((id) => [id, { tileId: id, label: id, provider: "Codex" }]));
    const rows = (item: Item) => connectRows("w", [{ ...item, deadline: now * 9 }], labels, now);
    expect(isOutstanding(running)).toBe(true);
    expect(summarizeWaits(exchangeWaits(running), now)?.long).toBe(false);
    expect(rows(running)).toEqual([]);
    expect(summarizeWaits(exchangeWaits(task("sent")), now)?.long).toBe(true);
    expect(rows(task("sent"))[0].connect.label).toBe("Task queued");
    for (const closed of ["completed", "blocked", "declined", "cancelled"] as const)
      expect(isOutstanding(task(closed))).toBe(false);
    // Work that runs never hides what waits for somebody.
    const note = task("sent", { id: "n", kind: "note", created: 5 });
    expect(outstanding([running, note])[0].id).toBe("n");
    expect(nextStep(running, (id) => id)).toBe("d has a task from a");
  });
});

describe("the state an orchestrator reads", () => {
  const at = 60 * 60_000;
  const idle = { lastOutputAt: 60_000, matcherIdle: true, leftReadyAt: 50_000 };
  const tile = { kind: "claude" as const, status: "running" as const, startedAt: 1, lastOutputAt: 60_000, readiness: idle };
  it("is one closed word, and unknown whenever the header isn't sure", () => {
    expect(chatState(tile, undefined, at)).toBe("yourTurn");
    expect(chatState({ ...tile, readiness: { ...idle, running: true } }, undefined, at)).toBe("working");
    expect(chatState({ ...tile, readiness: { ...idle, waiting: true } }, undefined, at)).toBe("asksPerson");
    expect(chatState({ ...tile, question: "decision" }, undefined, at)).toBe("asksPerson");
    expect(chatState({ ...tile, menuInView: true }, undefined, at)).toBe("asksPerson");
    expect(chatState(tile, "setup", at)).toBe("asksPerson");
    expect(chatState({ ...tile, question: "usageLimit" }, undefined, at)).toBe("usageLimit");
    for (const unsure of [
      { ...tile, readiness: undefined }, { ...tile, lastOutputAt: undefined }, { ...tile, status: "done" as const },
      { ...tile, readiness: { ...idle, viewingUsage: true } }, { ...tile, pendingClose: true }, { ...tile, kind: "shell" as const },
      { ...tile, readiness: { ...idle, matcherIdle: false } }, // silent for minutes, yet not at its prompt
    ]) expect(chatState(unsure, undefined, at)).toBe("unknown");
    expect(chatState(tile, "starting", at)).toBe("unknown");
  });
});

const offer: TeamOffer = {
  ready: 1, waiting: 1, checks: 1,
  chats: [
    { id: "a", provider: "Claude", role: null, orchestrator: true, state: "open" },
    { id: "d", provider: "Codex", role: "Tests", orchestrator: false, state: "open" },
    { id: null, provider: "Claude", role: null, orchestrator: false, state: "missing" },
  ],
};

describe("after a restart", () => {
  it("offers once, says what is missing and can be dismissed", async () => {
    const send = vi.fn(async () => true);
    const { user, rerender } = renderUi(<TeamRestore state={room({ team: offer })} nodes={nodes} act={send} busy={false} />);
    expect(screen.getByText("Lead · Orchestrator")).toBeTruthy();
    expect(screen.getByText("Not open with Connect")).toBeTruthy();
    expect(screen.getByText(/1 link had GitHub prerequisites\. Create it again yourself\./)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Recreate 1 of 2 links" }));
    expect(send.mock.calls).toEqual([[{ op: "restoreTeam" }]]);
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(send).toHaveBeenLastCalledWith({ op: "dismissTeam" });
    rerender(<TeamRestore state={room({ team: { ...offer, ready: 0, waiting: 1 } })} nodes={nodes} act={send} busy={false} />);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Recreate 1 link" }).disabled).toBe(true);
    rerender(<TeamRestore state={room({ team: null })} nodes={nodes} act={send} busy={false} />);
    expect(screen.queryByRole("region", { name: "Links from last time" })).toBeNull();
  });
});

describe("in Terminals", () => {
  const ws: Workspace = { id: "w-team", name: "Orders", cwd: "/p", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null };
  const env = {
    path: "/usr/bin", shell: "/bin/zsh", claudePath: "/c", claudeVersion: "2.1.358", codexPath: null, codexVersion: null, codexHealthy: false,
    gitPath: "/g", gitVersion: "2.50.1", ghPath: null, ghVersion: null, supportsStreamJson: true, probeError: null,
  } as ShellEnvInfo;
  function mount(first: ConnectState) {
    resetCopiesListenerForTests();
    useWorkspaces.setState({ workspaces: [ws], activeId: ws.id });
    useUi.getState().setCenterMode(ws.id, "terminals");
    let state = first;
    const sent: ConnectAction[] = [];
    const r = renderUi(<TileGrid env={env} workspace={ws} />, {
      fixtures: {
        terminal_conversations: [], ai_accounts_list: [], tile_screen_block: null,
        connect_control: ({ action, version }: { action: ConnectAction; version: number | null }) => {
          if (action.op === "view") return version === state.version ? null : state;
          if (action.op !== "states" && version !== state.version) throw "Connect changed.";
          sent.push(action);
          if (action.op === "enable") state = { ...state, enabled: action.enabled, version: state.version + 1 };
          return state;
        },
      { ...tile, readiness: { ...idle, matcherIdle: null } }, // the matcher can't answer: the header only guesses
      },
    });
    // What the screen itself shows still counts without the matcher.
    expect(chatState({ ...tile, readiness: { ...idle, matcherIdle: null, running: true } }, undefined, at)).toBe("working");
    expect(chatState({ ...tile, readiness: { ...idle, matcherIdle: null, waiting: true } }, undefined, at)).toBe("asksPerson");
    return { ...r, sent, set: (next: Partial<ConnectState>) => { state = { ...state, ...next, version: state.version + 1 }; } };
  }
  afterEach(() => useTiles.setState({ byWorkspace: {} }));

  it("asks to turn Connect on before the chats come back, and does nothing alone", async () => {
    const r = mount({ ...room({ team: { ...offer, ready: 0, waiting: 2 } }), enabled: false, version: 0, nodes: [] });
    const line = await screen.findByRole("region", { name: "Connect links from last time" });
    expect(line.textContent).toContain("Connect linked 3 chats here last time.");
    expect(r.sent).toEqual([]);
    r.set({}); // a tile opened meanwhile, and nothing polls while Connect is off
    await r.user.click(within(line).getByRole("button", { name: "Turn on Connect" }));
    await waitFor(() => expect(r.sent).toEqual([{ op: "enable", enabled: true }]));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Connect links from last time" })).toBeNull());
  });

  it("shows nothing on Windows", async () => {
    setPlatformForTests("windows");
    const r = mount({ ...room({ team: offer }), enabled: false, version: 0, nodes: [] });
    await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
    expect(screen.queryByRole("region", { name: "Connect links from last time" })).toBeNull();
    expect(r.tauri.callsOf("connect_control")).toEqual([]);
  });

  it("tells the backend closed words, and only while there is an orchestrator", async () => {
    const tile = useTiles.getState().addClaudeTile(ws.id, ws.cwd, { label: "Secret title", cliSessionId: "c1", account: "main" });
    useTiles.getState().setPtyId(tile.id, "pty-a");
    const r = mount(room({ nodes: [peer("a")], edges: [] }));
    r.tauri.allowUnhandled(); // the tile's own reads
    await r.user.click(screen.getByTitle("Coordinate terminal sessions in this workspace"));
    await act(async () => { await new Promise((done) => setTimeout(done, 100)); });
    expect(r.sent.some((a) => a.op === "states")).toBe(false);
    r.set({ nodes: [peer("a", { orchestrator: true })] });
    await waitFor(() => expect(r.sent.some((a) => a.op === "states")).toBe(true), { timeout: 4000 });
    const states = r.sent.find((a) => a.op === "states")!;
    expect(Object.keys(states).sort()).toEqual(["op", "states"]);
    expect(states).toEqual({ op: "states", states: { a: "unknown" } });
  });
});
