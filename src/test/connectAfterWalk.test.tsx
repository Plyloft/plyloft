// What a walk with real chats found (2026-12-26).
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Earlier } from "../components/connect/Earlier";
import type { GraphNode } from "../components/connect/Graph";
import { ProposalSheet } from "../components/connect/Proposal";
import { TeamRestore } from "../components/connect/Restore";
import { TileGrid } from "../components/TileGrid";
import type { ConnectAction, ConnectState, KeptTask, Peer, Proposal, StateBeat, TeamOffer, TeamRun } from "../lib/connectIpc";
import { STILL } from "../lib/connectStill";
import { TICK } from "../lib/connectTick";
import type { ShellEnvInfo } from "../ipc";
import { resetCopiesListenerForTests } from "../store/copiesStore";
import { useAreas } from "../store/areaStore";
import { useReopen } from "../store/reopenStore";
import { useTiles } from "../store/tileStore";
import { useToasts } from "../store/toastStore";
import { effectiveCenterMode, useUi } from "../store/uiStore";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { act, renderUi, screen, waitFor, within } from "./render";

const room = (extra: Partial<ConnectState> = {}): ConnectState => ({
  enabled: true, paused: false, version: 1, nodes: [], edges: [], items: [], ...extra,
});
const task = (id: string, extra: Partial<KeptTask> = {}): KeptTask => ({
  id, from: { id: null, name: null, provider: "Claude", place: 0 }, to: { id: null, name: null, provider: "Codex", place: 1 },
  text: "Task " + id, state: "completed", received: true, created: 1, at: 1, report: null, facts: null, needs: null, ...extra,
});
const team: TeamOffer = {
  chats: [
    { id: null, provider: "Claude", role: null, orchestrator: true, state: "missing" },
    { id: "d", provider: "Codex", role: null, orchestrator: false, state: "unverified" },
    { id: null, provider: "Claude", role: null, orchestrator: false, state: "missing" },
  ],
  links: [{ from: 0, to: 1, both: true, topic: "Team work", tasksTo: 1, state: "waiting" }],
};
const nodes: GraphNode[] = [
  { id: "d", name: "Tests", provider: "Codex", account: "", ready: false, paused: false, status: "", detail: "", sessionNumber: 2 },
];
const proposal: Proposal = {
  id: "p", from: "p", who: { name: null, provider: "Claude" }, at: 5, stage: "open", cleaned: false,
  cards: [1, 2].map((n) => ({ id: `c${n}`, title: `Card ${n}`, text: "Do it", area: null, created: false })),
};
const ws: Workspace = { id: "w-walk", name: "Orders", cwd: "/p", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null };
const css = (file: string) => readFileSync(`src/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const rule = (file: string, selector: string) =>
  [...css(file).matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === selector).map((m) => m[2]).join("\n");

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  useReopen.setState({ byWorkspace: {} });
  useTiles.setState({ byWorkspace: {} });
  useToasts.setState({ toasts: [] });
});

describe("what is left of last time", () => {
  const show = (state: ConnectState) => renderUi(<Earlier state={state} nodes={nodes} act={vi.fn(async () => true)} busy={false} onReview={vi.fn()} />);

  it("folds the finished tasks on one line, under the open ones", async () => {
    const { user } = show(room({ before: [task("a"), task("b", { state: "expired" }), task("c"), task("open", { state: "toResume" })] }));
    const line = screen.getByText("3 finished");
    const fold = line.closest("details")!;
    expect(fold.open).toBe(false);
    expect(within(fold).getAllByRole("listitem")).toHaveLength(3);
    expect(within(fold).queryByText("Task open")).toBeNull();
    expect(screen.getByText("Task open").compareDocumentPosition(fold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(line);
    expect(fold.open).toBe(true);
  });

  it("names a chat as the links beside it do", () => {
    const state = room({ team: { ...team, proposers: { p: 0 } }, before: [task("a", { state: "toResume" })], proposals: [proposal] });
    show(state);
    expect(screen.getByText("Claude chat 1 → #2 Tests")).toBeTruthy();
    expect(screen.getByText("Claude chat 1")).toBeTruthy();
    renderUi(<TeamRestore state={state} nodes={nodes} act={vi.fn()} busy={false} />);
    expect(within(screen.getByRole("list", { name: "Chats" })).getAllByRole("listitem").map((li) => li.firstChild!.textContent))
      .toEqual(["Claude chat 1 · Orchestrator", "#2 Tests", "Claude chat 2"]);
  });
});

describe("the links from last time", () => {
  const show = (extra: Partial<ConnectState>) => renderUi(<TeamRestore ws="w-walk" state={room({ team, ...extra })} nodes={nodes} act={vi.fn()} busy={false} />);

  it("speaks of tasks to resume only while there is one", () => {
    const words = /Tasks wait for you to resume them/;
    show({ before: [task("a", { state: "toResume" })] }).unmount();
    show({ before: [task("a")] });
    expect(screen.queryByText(words)).toBeNull();
    show({ before: [task("a", { state: "toResume" })] });
    expect(screen.getByText(words)).toBeTruthy();
  });

  it("names the button the grid shows now, and Resume… once it is gone", () => {
    useReopen.setState({ byWorkspace: { "w-walk": [{}, {}] as never } });
    for (const enabled of [true, false]) {
      const r = show({ enabled });
      expect(screen.getByText(/go back to the grid and choose Reopen them\./i)).toBeTruthy();
      expect(screen.queryByText(/Resume…/)).toBeNull();
      r.unmount();
    }
    useReopen.setState({ byWorkspace: {} });
    show({});
    expect(screen.getByText(/New → Resume…/)).toBeTruthy();
    expect(screen.queryByText(/Reopen them/)).toBeNull();
  });
});

it("says that the cards were created, with the way to the Board", async () => {
  useWorkspaces.setState({ workspaces: [ws], activeId: ws.id });
  useAreas.setState({ views: { [ws.id]: { areas: [], held: null } as never }, failed: {} });
  useUi.getState().setCenterMode(ws.id, "terminals");
  const onClose = vi.fn();
  const { user, tauri } = renderUi(<ProposalSheet ws={ws.id} first={proposal} live={proposal} who="Lead" act={vi.fn()} onClose={onClose} />,
    { fixtures: { connect_cards_create: { created: ["c1", "c2"], failed: null, following: 0, waiting: 0 } } });
  tauri.allowUnhandled();
  await user.click(screen.getByRole("button", { name: "Create 2 cards" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  const [toast] = useToasts.getState().toasts;
  expect([toast.title, toast.action?.label]).toEqual(["2 cards created", "Open the Board"]);
  toast.action!.onClick();
  expect(effectiveCenterMode(useUi.getState().centerMode, ws.id)).toBe("board");
});

describe("in Terminals", () => {
  const env = { path: "", shell: "/bin/zsh", claudePath: "/c", claudeVersion: "2.1.358", codexPath: "/x", codexVersion: "0.180.0", codexHealthy: true,
    gitPath: "/g", gitVersion: "2", ghPath: null, ghVersion: null, supportsStreamJson: true, probeError: null } as ShellEnvInfo;
  const peer = (id: string, provider: string, extra: Partial<Peer> = {}): Peer =>
    ({ id, pty: "pty-" + id, provider, account: null, cwd: "/p", ready: true, capable: true, paused: false, ...extra }) as Peer;
  function mount(state: ConnectState, never: string[] = []) {
    resetCopiesListenerForTests();
    useWorkspaces.setState({ workspaces: [ws], activeId: ws.id });
    useUi.getState().setCenterMode(ws.id, "terminals");
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const claude = useTiles.getState().addClaudeTile(ws.id, ws.cwd, { label: "Lead", cliSessionId: "c1", account: "main" });
    useTiles.getState().setPtyId(claude.id, "pty-a");
    const codex = useTiles.getState().addCodexTile(ws.id, ws.cwd);
    useTiles.getState().setPtyId(codex.id, "pty-d");
    const sent: (ConnectAction | StateBeat)[] = [];
    const r = renderUi(<TileGrid env={env} workspace={ws} />, { fixtures: {
      terminal_conversations: [], ai_accounts_list: [], tile_screen_block: null,
      connect_control: ({ action, version }: { action: ConnectAction | StateBeat; version: number | null }) => {
        if (action.op === "view") return version === state.version ? null : { ...state };
        sent.push(action);
        if (never.includes(action.op)) return new Promise(() => {});
        return action.op === "states" ? null : state;
      },
    } });
    r.tauri.allowUnhandled();
    const pass = () => act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    return { ...r, sent, pass };
  }

  it("tells a Codex chat's state before there is a team, and nobody else's", async () => {
    const r = mount(room({ nodes: [peer("a", "Claude"), peer("d", "Codex", { ready: false })] }));
    await r.user.click(screen.getByTitle("Coordinate terminal sessions in this workspace"));
    await r.pass();
    expect(r.sent.find((a) => a.op === "states")).toEqual({ op: "states", states: { d: "unknown" } });
  });

  it("reads the team and tells the chats' states at the backend's tick, while the page's own timers stand still", async () => {
    const r = mount(room({ nodes: [peer("a", "Claude", { orchestrator: true }), peer("d", "Codex")] }));
    await r.user.click(screen.getByTitle("Coordinate terminal sessions in this workspace"));
    await r.pass();
    const ops = () => r.tauri.callsOf("connect_control").map((c) => (c.args.action as { op: string }).op);
    const count = (op: string) => ops().filter((x) => x === op).length;
    const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
    const later = Date.now() + 60_000;
    vi.spyOn(Date, "now").mockImplementation(() => later);
    await settle();
    const before = [count("view"), count("states")];
    await settle();
    expect([count("view"), count("states")]).toEqual(before);
    act(() => r.tauri.emit(TICK, null));
    await settle();
    expect([count("view"), count("states")]).toEqual(before.map((n) => n + 1));
  });

  it("says by itself that a chat of the team hasn't moved for some minutes", async () => {
    const slot = (id: string, part: string) => ({ slot: id, provider: id === "a" ? "Claude" : "Codex", part, role: null, byLead: false, copyId: null, place: "project", state: "on", why: null, pty: "pty-" + id, chat: id });
    const run = { id: "run-1", state: "on", why: null, goal: "Do it", startedAt: 1, until: null, limits: { extra: 0, wakes: 20, hours: 4, rounds: 2 }, used: { extra: 0, wakes: 0, ms: 0 },
      place: "project", checks: false, trials: {}, slots: [slot("a", "lead"), slot("d", "worker")], todo: [], after: [], ready: false, look: [], finishing: [], spent: false } as unknown as TeamRun;
    const open = { id: "t1", kind: "task", from: "a", to: ["d"], text: "Do it", status: "accepted", created: 1, received: ["d"], origin: "agent" } as unknown as ConnectState["items"][number];
    const there = room({ nodes: [peer("a", "Claude", { orchestrator: true }), peer("d", "Codex")], items: [open], run });
    const r = mount(there);
    await r.user.click(screen.getByTitle("Coordinate terminal sessions in this workspace"));
    await r.pass();
    expect(screen.queryByText(STILL)).toBeNull();
    // The backend's own state brings it, with nothing else changed here.
    Object.assign(there, { version: 2, run: { ...run, still: [{ slot: "d", what: "open" }] } });
    await r.pass();
    expect(screen.getAllByText(STILL).length).toBeGreaterThan(0);
  });

  it.each([["on", null, true], ["over", "used", false]] as const)("says that pausing ends the permission to wake: %s", async (_, stopped, said) => {
    const r = mount(room({ nodes: [peer("a", "Claude", { orchestrator: true })], waking: { a: { left: 1, of: 3, until: Date.now() + 1e6, stopped } } }));
    await r.user.click(screen.getByTitle("Coordinate terminal sessions in this workspace"));
    await r.pass();
    await r.user.click(screen.getByRole("button", { name: "Pause all" }));
    expect(screen.getByText(/Pause all links\?/).textContent!.includes("Plyloft also stops waking chats, until you allow it again.")).toBe(said);
  });

  it("takes the permission to wake back while another action runs", async () => {
    const waking = { a: { left: 1, of: 3, until: Date.now() + 1e6, stopped: null } };
    const edges = [{ id: "e", from: "a", to: "d", both: true, paused: false, topic: "Work", tasksTo: "d", delegate: null }];
    const r = mount(room({ nodes: [peer("a", "Claude", { orchestrator: true }), peer("d", "Codex")], edges, waking }), ["enable"]);
    await r.user.click(screen.getByTitle("Coordinate terminal sessions in this workspace"));
    await r.pass();
    await r.user.click(screen.getByRole("button", { name: /^Team/ }));
    await r.user.click(screen.getByRole("button", { name: "Turn off" }));
    await r.user.click(screen.getByRole("button", { name: "Clear and turn off" }));
    expect(r.sent[r.sent.length - 1].op).toBe("enable");
    await r.user.click(screen.getByRole("button", { name: /^Stop waking/ }));
    expect(r.sent[r.sent.length - 1]).toEqual({ op: "stopWaking", id: "a" });
    // The first one still runs and holds the rest, but never what takes something back.
    expect(screen.getByRole("button", { name: "Pause all" })).toHaveProperty("disabled", false);
    expect(screen.getByRole("button", { name: "Clear and turn off" })).toHaveProperty("disabled", true);
  });
});

// Measured in a browser with these files: jsdom lays nothing out.
describe("the layout", () => {
  it("never breaks a chat's name inside a word", () => {
    const name = rule("components/ux/connectPanel.css", ".ux-connect-pair-title span");
    expect(name).toMatch(/overflow-wrap: normal/);
    expect(name).toMatch(/text-overflow: ellipsis/);
    expect(rule("components/ux/connectPanel.css", ".ux-connect-pair-title")).toMatch(/flex-wrap: wrap/);
  });
  it("draws the focus of a tab inside it", () => {
    expect(rule("components/ux/connectPanel.css", ".ux-connect-tabs > .cbtn:focus-visible")).toMatch(/outline-offset: calc\(-1 \*/);
  });
  it("gives all that is said above the canvas one part of the height", () => {
    expect(rule("components/ux/connectWorkspace.css", ".ux-connect-notices")).toMatch(/max-height: 40%/);
  });
  it("gives them all the height they need on the Wall, where the page scrolls", () => {
    // A part of a height that isn't given squeezed Open the card and Stop to a line.
    const own = rule("components/ux/connectWorkspace.css", ".wall-sheet .ux-connect-notices");
    expect(own).toMatch(/max-height: none/);
    expect(own).toMatch(/overflow: visible/);
    // The linked chats' page has nothing else that scrolls.
    expect(rule("components/wallPage/teamMap.css", ".wall-map:has(> .wall-map-pairs)")).toMatch(/overflow: auto/);
  });
  it("keeps what a scrolled panel holds inside it, and the window still", () => {
    for (const [file, box] of [["connectWorkspace", ".ux-connect-inspector"], ["connectWorkspace", ".ux-connect-notices"], ["connectRestore", ".ux-connect-restore"]]) {
      expect(rule(`components/ux/${file}.css`, box), box).toMatch(/position: relative/);
    }
    expect(rule("App.css", "#root")).toMatch(/overflow: clip/);
  });
});
