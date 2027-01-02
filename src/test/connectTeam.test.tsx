import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectGraph, type GraphNode } from "../components/connect/Graph";
import { ConnectPanel } from "../components/connect/Panel";
import { ConnectRestore, TeamRestore } from "../components/connect/Restore";
import { TileGrid } from "../components/TileGrid";
import { exchangeWaits, isOutstanding, nextStep, outstanding, summarizeWaits } from "../lib/connectActivity";
import type { ConnectAction, ConnectState, Edge, Item, Peer, StateBeat, TeamOffer, TeamRun } from "../lib/connectIpc";
import { approvalLimits, chatState, offeredNames, orchestratorInstructions, taskInstructions } from "../lib/connectTeam";
import { registerTileScreen } from "../lib/tileScreen";
import { setPlatformForTests } from "../lib/platform";
import { connectRows, useConnectAttention } from "../store/connectAttention";
import { useConnectReports } from "../store/connectReports";
import { openConnectRequest } from "../store/openWaitingSession";
import { useConnectRestores } from "../store/connectRestore";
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
  it("has one tick per chat, keeps existing links and confirms once", async () => {
    const { p, user } = panel(room({ edges: [edge("d", "a", { topic: "Mine" }), edge("a", "f")] }), "a");
    await user.click(screen.getByText("Make this the orchestrator"));
    const chats = within(screen.getByRole("list", { name: "Chats that take tasks" }));
    const box = (name: string) => chats.getByRole<HTMLInputElement>("checkbox", { name: new RegExp("^" + name) });
    expect(chats.getAllByRole("checkbox")).toHaveLength(3);
    // Linked already, and still not a chat that takes tasks.
    expect(box("Tests").checked || box("Tests").disabled).toBe(false);
    expect(box("Docs").checked).toBe(false);
    await user.click(box("Tests"));
    await user.click(box("Docs"));
    await user.click(screen.getByRole("button", { name: "Make orchestrator and create 1 link" }));
    expect(p.act).toHaveBeenCalledTimes(1);
    expect(p.act).toHaveBeenCalledWith({
      op: "orchestrate", id: "a", topic: "Team work", links: [{ id: "b", tasks: true }, { id: "d", tasks: true }, { id: "f", tasks: false }],
    });
  });

  it("keeps the topic open while it is typed again", async () => {
    const { user } = panel(room(), "a");
    await user.click(screen.getByText("Make this the orchestrator"));
    await user.click(screen.getByRole("checkbox", { name: /^Tests/ }));
    await user.click(screen.getByText("Topic · Team work"));
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Topic of the new links" });
    await user.clear(field);
    await user.type(field, "Ship");
    expect(field.closest("details")!.open).toBe(true);
    expect(field.value).toBe("Ship");
  });

  it("leaves out chats that can't join and refuses tasks on a one-way link", async () => {
    const { user } = panel(room({
      nodes: [peer("a"), peer("b", { capable: false }), peer("d"), peer("f", { pending_resume: true })],
      edges: [edge("a", "d", { both: false })],
    }), "a");
    await user.click(screen.getByText("Make this the orchestrator"));
    expect(screen.getByText("Not available now: Docs, Release.")).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /^Tests/ }).disabled).toBe(true);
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
    // The one for every chat that takes tasks is here too, once.
    expect(section.getAllByRole("button", { name: "Copy tasks message" })).toHaveLength(1);
    lead.unmount();
    panel(team(), "d");
    expect(screen.getByText("Takes tasks from Lead")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy tasks message" })).toBeTruthy();
    expect(taskInstructions).toMatch(/^I allow this chat to take tasks/);
    expect(taskInstructions).toContain("permission prompts still apply");
    expect(orchestratorInstructions).toContain("Never approve anything for me");
  });

  it("gives an orchestrator that also takes tasks both messages", () => {
    const both = team({ nodes: [peer("a", { orchestrator: true }), peer("b"), peer("d", { orchestrator: true }), peer("f")],
      edges: [edge("a", "d", { tasksTo: "d" }), edge("d", "f", { tasksTo: "f" })] });
    panel(both, "d");
    expect(screen.getByText("Takes tasks from Lead")).toBeTruthy();
    // Its own, and the one for the chats that take tasks from it.
    expect(screen.getAllByRole("button", { name: "Copy tasks message" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Copy orchestrator message" })).toBeTruthy();
  });

  it("says what unticking cancels and undoes the mark in two steps", async () => {
    const { p, user } = panel(team({ items: [task("accepted")] }), "a");
    await user.click(screen.getByRole("button", { name: "Choose chats…" }));
    await user.click(screen.getByRole("checkbox", { name: /^Tests/ }));
    expect(screen.getByText("Saving cancels 1 open task for Tests.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Stop being the orchestrator…" }));
    expect(p.act).not.toHaveBeenCalled();
    expect(screen.getByText("The links stay. 1 open task is cancelled.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Stop orchestrating" }));
    expect(p.act).toHaveBeenCalledWith({ op: "stopOrchestrating", id: "a" });
  });

  it("doesn't deny a delegation the chat already holds", () => {
    const now = Date.now();
    const held = team({ edges: [edge("a", "d", { tasksTo: "d", delegate: "1".repeat(40), until: now + 60_000 })] });
    expect(approvalLimits(team(), "a", now)).toBe("It can’t approve for you or give permissions.");
    expect(approvalLimits(held, "a", now + 60_001)).toBe("It can’t approve for you or give permissions.");
    panel(held, "a");
    const section = within(screen.getByRole("region", { name: "Orchestrator" }));
    expect(section.queryByText(/can’t approve for you/)).toBeNull();
    expect(section.getByText(/You already delegated review decisions on one of its links/)).toBeTruthy();
  });

  it("says that a wait ends, and that a normal end is no failure", () => {
    const lead = panel(team(), "a");
    expect(screen.getByText(/After 35 minutes with nothing new a chat stops listening\. Team says so/)).toBeTruthy();
    lead.unmount();
    panel(team(), "d");
    expect(screen.getByText(/After 35 minutes with nothing new a chat stops listening/)).toBeTruthy();
    for (const text of [taskInstructions, orchestratorInstructions]) {
      expect(text).toContain("If receive ends with Wait expired, nothing went wrong");
      expect(text).toContain("I will send this message again");
    }
    expect(taskInstructions.indexOf("Wait expired")).toBeLessThan(taskInstructions.indexOf("or a ply_connect call fails in any other way"));
    expect(orchestratorInstructions).toContain("Only a message with taskReport is a report on a task");
  });

  it("warns when a tick turns a task route round", async () => {
    const { p, user } = panel(team({
      edges: [edge("a", "f", { tasksTo: "f" })], items: [task("accepted", { to: ["f"] })],
    }), "f");
    await user.click(screen.getByText("Make this another orchestrator"));
    expect(screen.queryByText(/no longer give tasks/)).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: /^Lead/ }));
    expect(screen.getByText("Lead will no longer give tasks to this chat. 1 open task is cancelled.")).toBeTruthy();
    expect(p.act).not.toHaveBeenCalled();
  });

  it("moves the focus into the step and back", async () => {
    const { user } = panel(team(), "a");
    await user.click(screen.getByRole("button", { name: "Choose chats…" }));
    expect(screen.getByRole("list", { name: "Chats that take tasks" }).contains(document.activeElement)).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Choose chats…" }));
  });

  it("is offered on Windows too, never to a muted chat or without tools", () => {
    for (const change of [{ capable: false }, { paused: true }, { pending_resume: true }]) {
      const r = panel(room({ nodes: [peer("a", change), peer("d")] }), "a");
      expect(screen.queryByText("Make this the orchestrator")).toBeNull();
      r.unmount();
    }
    setPlatformForTests("windows");
    panel(room(), "a");
    expect(screen.getByText("Make this the orchestrator")).toBeTruthy();
  });

  it("marks the card in words, short enough for a small card", () => {
    renderUi(<ConnectGraph nodes={[node("a", "Lead", { orchestrator: true, sessionNumber: 1, account: "Main" }), node("d", "Tests")]} edges={[]}
      selected={null} selectedEdge={null} onSelect={vi.fn()} onEdge={vi.fn()} onLink={vi.fn()} onFocus={vi.fn()} />);
    expect(screen.getAllByText(/Orchestrator/)).toHaveLength(1);
    const title = screen.getByRole("button", { name: "Select Lead" });
    expect(title.querySelector("small")!.textContent).toBe("Orchestrator #1");
    // What the short line leaves out is still in the description and tooltip.
    expect(title.getAttribute("aria-description")).toContain("Orchestrator · Claude · Main");
    expect(title.title).toContain("Claude · Main");
  });

  it("stays short on the selected card while the canvas is zoomed out", async () => {
    const { user } = renderUi(<ConnectGraph nodes={[node("a", "Lead", { orchestrator: true, sessionNumber: 1, account: "Main" }), node("d", "Tests")]} edges={[]}
      selected="a" selectedEdge={null} onSelect={vi.fn()} onEdge={vi.fn()} onLink={vi.fn()} onFocus={vi.fn()} />);
    const line = () => screen.getByRole("button", { name: "Select Lead" }).querySelector("small")!.textContent;
    expect(line()).toBe("Orchestrator · Claude #1 · Main");
    await user.dblClick(screen.getByRole("button", { name: "Zoom out" }));
    expect(line()).toBe("Orchestrator #1");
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

  it("names a real report, whatever a plain message claims", () => {
    const note = (extra: Partial<Item>) => task("sent", { id: "n", kind: "note", from: "d", to: ["a"], text: "Task report · completed", ...extra });
    const real = panel(team({ items: [note({ report: { task: "t1", state: "completed" } })] }), null, { messageSelection: 1 });
    expect(screen.getByText(/Agent · Task report/)).toBeTruthy();
    real.unmount();
    panel(team({ items: [note({})] }), null, { messageSelection: 1 });
    expect(screen.getByText(/Agent · Message/)).toBeTruthy();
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
    expect(chatState({ ...tile, readiness: { ...idle, background: true } }, undefined, at), "a server left on").toBe("background");
    expect(chatState({ ...tile, readiness: { ...idle, matcherIdle: false, background: true } }, undefined, at)).toBe("working");
    expect(chatState({ ...tile, readiness: { ...idle, matcherIdle: null, background: true } }, undefined, at)).toBe("working");
    expect(chatState({ ...tile, readiness: { ...idle, waiting: true } }, undefined, at)).toBe("asksPerson");
    expect(chatState({ ...tile, question: "decision" }, undefined, at)).toBe("asksPerson");
    expect(chatState({ ...tile, menuInView: true }, undefined, at)).toBe("asksPerson");
    expect(chatState(tile, "setup", at)).toBe("asksPerson");
    expect(chatState({ ...tile, question: "usageLimit" }, undefined, at)).toBe("usageLimit");
    for (const unsure of [
      { ...tile, readiness: undefined }, { ...tile, lastOutputAt: undefined }, { ...tile, status: "done" as const },
      { ...tile, readiness: { ...idle, viewingUsage: true } }, { ...tile, pendingClose: true }, { ...tile, kind: "shell" as const },
      { ...tile, readiness: { ...idle, matcherIdle: false } }, // silent for minutes, yet not at its prompt
      { ...tile, readiness: { ...idle, matcherIdle: null } }, // the matcher can't answer: the header only guesses
    ]) expect(chatState(unsure, undefined, at)).toBe("unknown");
    expect(chatState(tile, "starting", at)).toBe("unknown");
    // What the screen itself shows still counts without the matcher.
    expect(chatState({ ...tile, readiness: { ...idle, matcherIdle: null, running: true } }, undefined, at)).toBe("working");
    expect(chatState({ ...tile, readiness: { ...idle, matcherIdle: null, waiting: true } }, undefined, at)).toBe("asksPerson");
  });
});

const offer: TeamOffer = {
  links: [
    { from: 0, to: 1, both: true, topic: "Team work", tasksTo: 1, state: "ready" },
    { from: 2, to: 0, both: false, topic: "Docs review", tasksTo: null, state: "waiting" },
    { from: 1, to: 2, both: true, topic: "Guarded", tasksTo: null, state: "checks" },
  ],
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
    rerender(<TeamRestore state={room({ team: { ...offer, links: [offer.links[1]] } })} nodes={nodes} act={send} busy={false} />);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Recreate 1 link" }).disabled).toBe(true);
    rerender(<TeamRestore state={room({ team: null })} nodes={nodes} act={send} busy={false} />);
    expect(screen.queryByRole("region", { name: "Links from last time" })).toBeNull();
  });

  it("lists what the press authorizes: direction, topic and who takes tasks", () => {
    renderUi(<TeamRestore state={room({ team: { ...offer, links: [...offer.links.slice(0, 2),
      { from: 1, to: 2, both: true, topic: "On hold", tasksTo: null, state: "paused" }] } })} nodes={nodes} act={vi.fn()} busy={false} />);
    const links = within(screen.getByRole("list", { name: "Links" })).getAllByRole("listitem").map((li) => li.textContent);
    expect(links).toEqual([
      "Lead ↔ TestsTeam work · Tests takes tasks from Lead",
      "Claude chat → LeadDocs review · Waits for a chat above",
      "Tests ↔ Claude chatOn hold · Not recreated: paused",
    ]);
    expect(screen.getByText("1 link was paused. Create it again yourself.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Recreate 1 of 2 links" })).toBeTruthy();
  });

  it("says what to do first, above the lists, for Claude too", () => {
    const show = (chats: TeamOffer["chats"]) => renderUi(<TeamRestore nodes={nodes} act={vi.fn()} busy={false}
      state={room({ team: { chats, links: [offer.links[1]] } })} />);
    for (const provider of ["Claude", "Codex"]) {
      const r = show(offer.chats.map((c) => ({ ...c, provider, state: "unverified" as const })));
      const hint = screen.getByText(/For each chat not checked yet: select it on the canvas/);
      const list = screen.getByRole("list", { name: "Chats" });
      expect(hint.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(screen.queryByText(/to reopen a missing conversation/)).toBeNull();
      r.unmount();
    }
    show(offer.chats);
    expect(screen.queryByText(/not checked yet:/)).toBeNull();
    const hint = screen.getByText("Choose New → Resume… to reopen a missing conversation. If it is open without Connect, close it first.");
    expect(hint.compareDocumentPosition(screen.getByRole("list", { name: "Chats" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("names a chat that isn't open as the person named it", () => {
    renderUi(<TeamRestore nodes={nodes} act={vi.fn()} busy={false} state={room({ team: { ...offer,
      chats: [...offer.chats.slice(0, 2), { ...offer.chats[2], name: "Handbook" }] } })} />);
    expect(screen.getByText("Handbook → Lead")).toBeTruthy();
    expect(screen.queryByText(/Claude chat/)).toBeNull();
  });

  it("calls a chat without a name as Terminals does, and numbers only the ones that read the same", () => {
    const chat = { id: null, provider: "Claude", role: null, orchestrator: false, state: "missing" as const };
    const names = (...chats: Partial<TeamOffer["chats"][number]>[]) => offeredNames({ chats: chats.map((c) => ({ ...chat, ...c })) }, nodes);
    expect(names({ title: "Fix the login" }, {})).toEqual(["Fix the login", "Claude chat"]);
    expect(names({ title: "Fix the login" }, { title: "Fix the login" }, { name: "Lead", title: "x" })).toEqual(["Fix the login 1", "Fix the login 2", "Lead"]);
    expect(names({}, {})).toEqual(["Claude chat 1", "Claude chat 2"]);
  });

  it("offers the role and the tasks of a Continue on as a press of their own", async () => {
    const tile = { id: "t", ptyId: "pty-a", status: "running" } as never;
    const remember = () => useConnectRestores.setState({ byTile: { t: { workspaceId: "w", offerId: "o", account: null } } } as never);
    const link = { id: "l", counterpart: "d", outgoing: true, both: true, topic: "Team work" };
    const send = vi.fn(async () => true);
    const show = (offer: object, links = [link]) => {
      remember();
      return renderUi(<ConnectRestore ws="w" tiles={[tile]} nodes={nodes} act={send} busy={false}
        state={room({ restores: [{ id: "o", source: "old", target: { id: "a" }, links, ...offer }] })} />);
    };
    const led = { orchestrator: true, role: "Lead dev" };
    const first = show(led, [{ ...link, tasks: "counterpart" } as typeof link]);
    expect(screen.getByText("Tests takes tasks from Lead")).toBeTruthy();
    expect(screen.getByText(/Orchestrator\. Role: Lead dev\. .*Earlier tasks stay closed/)).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
    await first.user.click(screen.getByRole("button", { name: "Restore links, role and tasks" }));
    expect(send).toHaveBeenLastCalledWith({ op: "restoreLinks", id: "o", target: "a", team: true });
    first.unmount();
    const second = show(led);
    await second.user.click(screen.getByRole("button", { name: "Links only" }));
    expect(send).toHaveBeenLastCalledWith({ op: "restoreLinks", id: "o", target: "a" });
    second.unmount();
    show({ orchestrator: false, role: null });
    expect(screen.getByRole("button", { name: "Restore links" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /role and tasks/ })).toBeNull();
    useConnectRestores.setState({ byTile: {} });
  });
});

describe("in Terminals", () => {
  const ws: Workspace = { id: "w-team", name: "Orders", cwd: "/p", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null };
  const env = {
    path: "/usr/bin", shell: "/bin/zsh", claudePath: "/c", claudeVersion: "2.1.358", codexPath: null, codexVersion: null, codexHealthy: false,
    gitPath: "/g", gitVersion: "2.50.1", ghPath: null, ghVersion: null, supportsStreamJson: true, probeError: null,
  } as ShellEnvInfo;
  function mount(first: ConnectState, hangs?: ConnectAction["op"]) {
    resetCopiesListenerForTests();
    useWorkspaces.setState({ workspaces: [ws], activeId: ws.id });
    useUi.getState().setCenterMode(ws.id, "terminals");
    let state = first;
    const sent: (ConnectAction | StateBeat)[] = [];
    const r = renderUi(<TileGrid env={env} workspace={ws} />, {
      fixtures: {
        terminal_conversations: [], ai_accounts_list: [], tile_screen_block: null, session_skill_drift: null,
        connect_control: ({ action, version }: { action: ConnectAction | StateBeat; version: number | null }) => {
          if (action.op === "view") return version === state.version ? null : state;
          if (action.op === hangs) return new Promise(() => {});
          if (action.op !== "states" && !action.op.endsWith("Run") && version !== state.version) throw "Connect changed.";
          sent.push(action);
          if (action.op === "states") return null;
          if (action.op === "enable") state = { ...state, enabled: action.enabled, version: state.version + 1 };
          if (action.op === "orchestrate") state = { ...state, version: state.version + 1,
            nodes: state.nodes.map((p) => (p.id === action.id ? { ...p, orchestrator: true } : p)),
            edges: action.links.map((l) => edge(action.id, l.id, { tasksTo: l.tasks ? l.id : null })) };
          return state;
        },
      },
    });
    return { ...r, sent, set: (next: Partial<ConnectState>) => { state = { ...state, ...next, version: state.version + 1 }; } };
  }
  afterEach(() => {
    vi.useRealTimers();
    useTiles.setState({ byWorkspace: {} });
  });

  it("asks to turn Connect on before the chats come back, and does nothing alone", async () => {
    const r = mount({ ...room({ team: { ...offer, links: [offer.links[1]] } }), enabled: false, version: 0, nodes: [] });
    const line = await screen.findByRole("region", { name: "Connect links from last time" });
    expect(line.textContent).toContain("Connect linked 3 chats here last time.");
    expect(r.sent).toEqual([]);
    r.set({}); // a tile opened meanwhile, and nothing polls while Connect is off
    await r.user.click(within(line).getByRole("button", { name: "Turn on Connect" }));
    await waitFor(() => expect(r.sent).toEqual([{ op: "enable", enabled: true }]));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Connect links from last time" })).toBeNull());
  });

  const run = (extra: Partial<TeamRun> = {}): TeamRun => ({
    id: "r", state: "on", why: null, goal: "Add a search box", startedAt: 1, until: null, limits: { extra: 0, wakes: 20, hours: 4, rounds: 2 },
    used: { extra: 0, wakes: 1, ms: 0 }, place: "copies", checks: false, trials: {}, todo: [], after: [], ready: false, look: [], finishing: [], spent: false,
    slots: [{ slot: "s", provider: "Claude", part: "lead", role: null, byLead: false, copyId: null, place: "project", state: "on", why: null, pty: null, chat: "a" }],
    ...extra,
  });

  it("offers the team of last time in one row, in place of its links, and begins nothing alone", async () => {
    const r = mount({ ...room({ team: { ...offer, links: [offer.links[1]] }, run: run({ state: "paused", why: "quit" }),
      before: [{ id: "t", from: "a", to: "d", text: "x", state: "toResume", slot: "s" }] as unknown as ConnectState["before"] }), enabled: false, version: 0, nodes: [] });
    r.tauri.allowUnhandled();
    const row = await screen.findByRole("region", { name: "Your team from last time" });
    expect(row.textContent).toContain("Your team was working on “Add a search box”. 1 task is open.");
    expect(screen.queryByRole("region", { name: "Connect links from last time" })).toBeNull();
    expect(r.sent).toEqual([]);
    await r.user.click(within(row).getByRole("button", { name: "Resume team" }));
    await waitFor(() => expect(r.sent).toContainEqual({ op: "resumeRun" }));
  });

  it("names a team the person had stopped before they quit, not one stopped just now", async () => {
    const mounted = (chat: string | null) => mount({ ...room({ run: run({ state: "paused", why: "person", slots: [{ slot: "lead", part: "lead", provider: "Claude", role: "", place: "project", state: chat ? "on" : "gone", why: chat ? null : "closed", pty: null, chat, copyId: null, byLead: false }] }) }), enabled: false, version: 0, nodes: [] });
    const r = mounted("a");
    r.tauri.allowUnhandled();
    await waitFor(() => expect(r.sent).toBeDefined());
    expect(screen.queryByRole("region", { name: "Your team from last time" })).toBeNull();
    r.unmount();
    mounted(null).tauri.allowUnhandled();
    expect(await screen.findByRole("region", { name: "Your team from last time" })).toBeTruthy();
  });

  it("asks one thing after a restart: Resume, not the links too, and counts tasks still being checked", async () => {
    const checking = (task: string) => ({ task, slot: "s", round: 0, stage: "checking", now: null, base: null, commit: null, checks: null, notRun: [], checksOk: null, review: null, resumed: false, told: false }) as TeamRun["after"][number];
    const slots = [{ slot: "s", provider: "Claude", part: "lead", role: null, byLead: false, copyId: null, place: "project", state: "toOpen", why: null, pty: null, chat: null }] as TeamRun["slots"];
    const r = mount({ ...room({ team: offer, run: run({ state: "paused", why: "person", slots, after: [checking("t1"), checking("t2")] }) }), enabled: false, version: 0, nodes: [] });
    r.tauri.allowUnhandled();
    expect((await screen.findByRole("region", { name: "Your team from last time" })).textContent).toContain("2 tasks are open.");
    await r.user.click(screen.getByTitle("Coordinate terminal sessions in this workspace"));
    expect(await screen.findByRole("region", { name: "Your team" })).toBeTruthy();
    expect(screen.queryByText(/last time/)).toBeNull();
    expect(screen.queryByText(/recreate/)).toBeNull();
  });

  it("stops a team, and can pause everything, while another change still runs", async () => {
    const r = mount(room({ nodes: [peer("a", { orchestrator: true })], run: run() }), "enable");
    r.tauri.allowUnhandled();
    await r.user.click(screen.getByTitle("Coordinate terminal sessions in this workspace"));
    await screen.findByRole("region", { name: "Your team" });
    // The tasks come first, the map and its buttons on a press.
    expect(screen.queryByRole("button", { name: "Turn off" })).toBeNull();
    await r.user.click(screen.getByRole("button", { name: "Show the map" }));
    await r.user.click(screen.getByRole("button", { name: "Turn off" }));
    await r.user.click(screen.getByRole("button", { name: "Clear and turn off" }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Clear and turn off" }).disabled).toBe(true);
    await r.user.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(r.sent).toContainEqual({ op: "pauseRun" }));
    await r.user.click(screen.getByRole("button", { name: "Pause all" }));
    await r.user.click(screen.getByRole("button", { name: "Confirm pause" }));
    await waitFor(() => expect(r.sent).toContainEqual({ op: "pause", id: "*", paused: true }));
  });

  it("doesn't ask to turn it on before chats that are open again", async () => {
    const r = mount({ ...room({ team: { ...offer, links: [offer.links[1]] } }), enabled: false, version: 0, nodes: [] });
    const line = await screen.findByRole("region", { name: "Connect links from last time" });
    act(() => void useTiles.getState().addShellTile(ws.id, ws.cwd));
    expect(line.textContent).toContain("Turn it on before you reopen them.");
    act(() => {
      const tile = useTiles.getState().addClaudeTile(ws.id, ws.cwd);
      useTiles.getState().setPtyId(tile.id, "pty-again");
    });
    expect(line.textContent).toContain("here last time. Turn it on, then close and reopen the chats already open.");
    expect(line.textContent).not.toContain("before");
    expect(r.sent).toEqual([]);
  });

  it("says while Connect is off that tasks are kept, or that they could not be read", async () => {
    const kept = { id: "t", from: { id: null, name: null, provider: "Claude" }, to: { id: null, name: null, provider: "Codex" }, text: "Fix it",
      state: "toResume" as const, received: true, created: 1, at: 1, report: null, facts: null, needs: "chats" as const };
    mount({ ...room({ before: [kept], trouble: { why: "damaged", file: "kept.json" } }), enabled: false, version: 0, nodes: [] });
    const line = await screen.findByRole("region", { name: "Connect links from last time" });
    expect(line.textContent).toContain("Connect kept 1 task or proposal from last time.");
    expect(screen.getByRole("status", { name: "Tasks from last time" }).textContent).toContain("kept.json");
  });

  describe("what is kept, with Connect off", () => {
    const kept = (id: string, state: "toResume" | "completed") => ({ id, from: { id: null, name: null, provider: "Claude" }, to: { id: null, name: null, provider: "Codex" },
      text: "Fix it", state, received: true, created: 1, at: 1, report: null, facts: null, needs: null });
    const off = (extra: Partial<ConnectState>) => ({ ...room({ before: [kept("t", "completed")], ...extra }), enabled: false, version: 0, nodes: [] });

    it("says it of finished tasks too, and forgets them only when asked twice", async () => {
      const r = mount(off({}));
      const line = await screen.findByRole("region", { name: "Connect links from last time" });
      expect(line.textContent).toContain("Connect kept 1 task or proposal from last time.");
      await r.user.click(within(line).getByRole("button", { name: "Forget them" }));
      expect(r.sent).toEqual([]);
      const sheet = await screen.findByRole("dialog");
      expect(sheet.textContent).toMatch(/copy of a damaged file/);
      expect(sheet.textContent).toMatch(/other projects’ texts/);
      await r.user.click(within(sheet).getByRole("button", { name: "Forget them" }));
      await waitFor(() => expect(r.sent).toEqual([{ op: "forgetWork" }]));
    });

    it("isn't said again once it was put away, and can still be forgotten where Connect is turned on", async () => {
      const r = mount(off({}));
      const line = await screen.findByRole("region", { name: "Connect links from last time" });
      await r.user.click(within(line).getByRole("button", { name: "Not now" }));
      await waitFor(() => expect(r.sent).toEqual([{ op: "hushWork" }]));
      r.unmount();
      const again = mount(off({ hushed: true }));
      again.tauri.allowUnhandled();
      await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
      expect(screen.queryByRole("region", { name: "Connect links from last time" })).toBeNull();
      await again.user.click(screen.getByTitle("Coordinate terminal sessions in this workspace"));
      expect(await screen.findByText(/stay on this computer for up to 30 days/)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Forget them" })).toBeTruthy();
    });
  });

  it("on Windows speaks of a trial only for a version not proved there", async () => {
    setPlatformForTests("windows");
    for (const [asksTrial, words] of [
      [["Claude"], /your version of Claude Code\. In each workspace it asks you to try it, again after every restart/],
      [["Claude", "Codex"], /Claude Code and Codex\. In each workspace it asks you to try them/],
    ] as const) {
      const r = mount({ ...room({}), enabled: false, version: 0, nodes: [], asksTrial: [...asksTrial] });
      r.tauri.allowUnhandled();
      await r.user.click(screen.getByTitle("Coordinate terminal sessions in this workspace"));
      expect((await screen.findByText("On Windows.")).closest("p")!.textContent).toMatch(words);
      r.unmount();
    }
  });

  it("shows it on Windows too, and says above the button what isn’t there", async () => {
    setPlatformForTests("windows");
    const r = mount({ ...room({ team: offer }), enabled: false, version: 0, nodes: [] });
    r.tauri.allowUnhandled();
    expect(await screen.findByRole("region", { name: "Connect links from last time" })).toBeTruthy();
    await r.user.click(screen.getByTitle("Coordinate terminal sessions in this workspace"));
    const limits = (await screen.findByText("On Windows.")).closest("p")!;
    expect(limits.textContent).toContain("Wake notices for reviews are on Mac only.");
    expect(limits.textContent).toMatch(/^On Windows\. A chat inside WSL/);
    expect(limits.textContent).not.toMatch(/proved/); // the version is, here
    const enable = screen.getByRole("button", { name: "Enable Connect here" });
    expect(limits.compareDocumentPosition(enable) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("tells the backend closed words, and only while there is an orchestrator", async () => {
    // The room is read again every 1.5 s. The test moves that clock itself.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const tile = useTiles.getState().addClaudeTile(ws.id, ws.cwd, { label: "Secret title", cliSessionId: "c1", account: "main" });
    useTiles.getState().setPtyId(tile.id, "pty-a");
    const r = mount(room({ nodes: [peer("a")], edges: [] }));
    r.tauri.allowUnhandled(); // the tile's own reads
    await r.user.click(screen.getByTitle("Coordinate terminal sessions in this workspace"));
    await pass(10_000); // two beats, had there been anybody to tell
    expect(r.sent.some((a) => a.op === "states")).toBe(false);
    r.set({ nodes: [peer("a", { orchestrator: true })] });
    await pass(1500);
    expect(r.sent.some((a) => a.op === "states")).toBe(true);
    const states = r.sent.find((a) => a.op === "states")!;
    expect(Object.keys(states).sort()).toEqual(["op", "states"]);
    expect(states).toEqual({ op: "states", states: { a: "unknown" } });
  });

  it("tells which chats at their prompt hold the person's text, and only that they do", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const tile = useTiles.getState().addClaudeTile(ws.id, ws.cwd, { label: "Lead", cliSessionId: "c1", account: "main" });
    useTiles.getState().setPtyId(tile.id, "pty-a");
    useTiles.getState().markPromptBox("pty-a", true, true, false);
    useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [ws.id]: { ...s.byWorkspace[ws.id], tiles: s.byWorkspace[ws.id].tiles.map((t) =>
      ({ ...t, startedAt: 1, lastOutputAt: 1, readiness: { lastOutputAt: 1, matcherIdle: true, leftReadyAt: 1 } })) } } }) as never);
    let draft = true;
    const off = registerTileScreen(tile.id, () => ({ tail: "Secret", blockTail: "", promptIdle: true, draft, working: false, decision: false, overlay: false,
      boxDrawn: true, readyBox: true, lastOutputAt: 0, lastInputAt: 0, holds: () => null }));
    const r = mount(room({ nodes: [peer("a", { orchestrator: true })], edges: [] }));
    r.tauri.allowUnhandled();
    await r.user.click(screen.getByTitle("Coordinate terminal sessions in this workspace"));
    const last = () => r.sent.filter((a) => a.op === "states").slice(-1)[0];
    const beat = () => act(async () => void (await vi.advanceTimersByTimeAsync(5000)));
    await beat();
    expect(last()).toEqual({ op: "states", states: { a: "yourTurn" }, drafts: ["a"] });
    draft = false;
    await beat();
    expect(last()).toEqual({ op: "states", states: { a: "yourTurn" } });
    off();
  });

  it("keeps the new orchestrator open, with its message to copy", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    for (const [label, pty] of [["Lead", "pty-a"], ["Tests", "pty-d"]]) {
      const tile = useTiles.getState().addClaudeTile(ws.id, ws.cwd, { label, cliSessionId: pty, account: "main" });
      useTiles.getState().setPtyId(tile.id, pty);
    }
    const r = mount(room({ nodes: [peer("a"), peer("d")] }));
    r.tauri.allowUnhandled();
    await r.user.click(screen.getByTitle("Coordinate terminal sessions in this workspace"));
    await pass(1500);
    // Nobody pressed a chat: with no link yet the first one is shown.
    await r.user.click(screen.getByText("Make this the orchestrator"));
    await r.user.click(within(screen.getByRole("list", { name: "Chats that take tasks" })).getByRole("checkbox", { name: /Tests/ }));
    await r.user.click(screen.getByRole("button", { name: "Make orchestrator and create 1 link" }));
    await pass(1500);
    expect(within(screen.getByRole("region", { name: "Orchestrator" })).getByRole("button", { name: "Copy orchestrator message" })).toBeTruthy();
  });

  it("opens a report left by a team that has no orchestrator any more", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const tile = useTiles.getState().addClaudeTile(ws.id, ws.cwd, { label: "Tests", cliSessionId: "pty-d", account: "main" });
    useTiles.getState().setPtyId(tile.id, "pty-d");
    const report = (id: string, from: string, to: string) =>
      task("completed", { id, from, to: [to], received: [to], progress: [{ stage: "completed", text: "All green " + id, at: 2, note: "n" }] });
    const r = mount(room({ nodes: [peer("d")], edges: [], items: [report("r1", "a", "d"), report("r2", "a", "gone")] }));
    r.tauri.allowUnhandled();
    const button = () => screen.getByTitle("Coordinate terminal sessions in this workspace");
    await r.user.click(button());
    await pass(1500);
    await r.user.click(screen.getByRole("button", { name: "Back to grid" }));
    expect(button().textContent).toContain("1 report");
    expect((useConnectAttention.getState().byWorkspace[ws.id] ?? []).map((x) => x.where)).toEqual(["Tests → Closed chat"]);
    await r.user.click(button());
    await pass(0);
    // Team is there only to start one: the report opens in Messages.
    expect(screen.getByRole("button", { name: /^Team/ }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByText("All green r1")).toBeTruthy();
    expect(button().textContent).not.toContain("report");
    expect(useConnectAttention.getState().byWorkspace[ws.id] ?? []).toEqual([]);
    useConnectReports.setState({ seen: new Set() });
  });

  it("opens proposed cards only on a press, also from the Inbox, and keeps them on screen if the chat goes", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const tile = useTiles.getState().addClaudeTile(ws.id, ws.cwd, { label: "Lead", cliSessionId: "pty-a", account: "main" });
    useTiles.getState().setPtyId(tile.id, "pty-a");
    const proposals = [{ id: "plan", from: "a", at: 1, stage: "open" as const, cleaned: false,
      cards: [{ id: "c1", title: "Fix the test", text: "How", area: null, created: false }] }];
    const r = mount(room({ nodes: [peer("a", { orchestrator: true })], edges: [], proposals }));
    r.tauri.allowUnhandled();
    const button = () => screen.getByTitle("Coordinate terminal sessions in this workspace");
    await r.user.click(button());
    await pass(1500);
    await r.user.click(screen.getByRole("button", { name: "Back to grid" }));
    expect(button().textContent).toContain("1 proposal");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect((useConnectAttention.getState().byWorkspace[ws.id] ?? []).map((x) => x.connect.label)).toEqual(["Proposes 1 card"]);
    act(() => openConnectRequest(ws.id, "plan"));
    await pass(0);
    expect(screen.getByRole("dialog", { name: "1 card proposed by Lead" })).toBeTruthy();
    r.set({ proposals: [], nodes: [peer("a")] });
    await pass(1500);
    expect(within(screen.getByRole("dialog")).getByText(/Nothing was created/)).toBeTruthy();
    expect(useConnectAttention.getState().byWorkspace[ws.id] ?? []).toEqual([]);
    expect(r.tauri.callsOf("connect_cards_create")).toEqual([]);
  });

  it("keeps an open sheet, with what was typed, when the last chat closes", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const tile = useTiles.getState().addClaudeTile(ws.id, ws.cwd, { label: "Lead", cliSessionId: "pty-a", account: "main" });
    useTiles.getState().setPtyId(tile.id, "pty-a");
    const proposals = [{ id: "last", from: "a", at: 1, stage: "open" as const, cleaned: false,
      cards: [{ id: "c1", title: "Fix the test", text: "How", area: null, created: false }] }];
    const r = mount(room({ nodes: [peer("a", { orchestrator: true })], edges: [], proposals }));
    r.tauri.allowUnhandled();
    await r.user.click(screen.getByTitle("Coordinate terminal sessions in this workspace"));
    await pass(1500);
    await r.user.click(screen.getByRole("button", { name: "Back to grid" }));
    act(() => openConnectRequest(ws.id, "last"));
    await pass(0);
    const text = () => within(screen.getByRole("dialog")).getByRole<HTMLTextAreaElement>("textbox", { name: "Text of card 1" });
    await r.user.type(text(), " mine");
    const field = text();
    act(() => useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [ws.id]: { ...s.byWorkspace[ws.id], tiles: [] } } })));
    r.set({ proposals: [], nodes: [] });
    await pass(1500);
    expect(text()).toBe(field); // the same sheet, not another one
    expect(text().value).toBe("How mine");
    await r.user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says when a proposal went away by itself, in the Inbox and in Connect, until it is dismissed", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const tile = useTiles.getState().addClaudeTile(ws.id, ws.cwd, { label: "Lead", cliSessionId: "pty-a", account: "main" });
    useTiles.getState().setPtyId(tile.id, "pty-a");
    const proposals = [{ id: "plan2", from: "a", at: 1, stage: "open" as const, cleaned: false,
      cards: [{ id: "c1", title: "Fix the test", text: "How", area: null, created: false }] }];
    const r = mount(room({ nodes: [peer("a", { orchestrator: true })], edges: [], proposals }));
    r.tauri.allowUnhandled();
    const rows = () => useConnectAttention.getState().byWorkspace[ws.id] ?? [];
    await r.user.click(screen.getByTitle("Coordinate terminal sessions in this workspace"));
    await pass(1500);
    const lost = (extra = {}) => ({ id: "plan2", from: "a", name: null, provider: "Claude", at: 2, cards: 3, unverified: false, ...extra });
    // Continue on: another chat in the same terminal.
    act(() => useTiles.getState().setPtyId(tile.id, "pty-a2"));
    r.set({ proposals: [], nodes: [peer("z", { pty: "pty-a2" })], lost: [lost()] });
    await pass(1500);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({ where: "Lead", target: { tileId: tile.id }, connect: { request: "plan2", label: "3 proposed cards are gone" } });
    const note = () => screen.getByRole("status", { name: "A proposal is gone" });
    expect(note().textContent).toContain("The chat “Lead” ended or was continued as a new one before you decided on 3 cards it proposed. They weren’t created. Ask the orchestrator for them again.");
    await r.user.click(screen.getByRole("button", { name: "Back to grid" }));
    act(() => openConnectRequest(ws.id, "plan2"));
    await pass(0);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(note()).toBeTruthy();
    r.set({ lost: [lost({ unverified: true, cards: 1, name: "Lead" })] });
    await pass(1500);
    expect(note().textContent).toContain("Plyloft couldn’t verify the chat “Lead” any more before you decided on 1 card it proposed. It wasn’t created. Ask the orchestrator for it again.");
    await r.user.click(within(note()).getByRole("button", { name: "Dismiss" }));
    expect(r.sent).toContainEqual({ op: "dismissProposal", id: "plan2" });
    // A terminal the person closed leaves no row behind.
    act(() => useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [ws.id]: { ...s.byWorkspace[ws.id], tiles: [] } } })));
    await pass(1500);
    expect(rows()).toEqual([]);
  });

  it("counts a report once on the button, not again for the note that carries it", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    for (const [label, pty] of [["Lead", "pty-a"], ["Tests", "pty-d"]]) {
      const tile = useTiles.getState().addClaudeTile(ws.id, ws.cwd, { label, cliSessionId: pty, account: "main" });
      useTiles.getState().setPtyId(tile.id, pty);
    }
    const done = task("completed", { id: "r9", received: ["d"], progress: [{ stage: "completed", text: "All green", at: 2, note: "n9" }] });
    const note = task("sent", { id: "n9", kind: "note", from: "d", to: ["a"], created: Date.now(), report: { task: "r9", state: "completed" } });
    const other = task("sent", { id: "n8", kind: "note", from: "d", to: ["a"], created: Date.now() });
    const r = mount(team({ nodes: [peer("a", { orchestrator: true }), peer("d")], edges: [edge("a", "d", { tasksTo: "d" })], items: [done, note] }));
    r.tauri.allowUnhandled();
    const button = () => screen.getByTitle("Coordinate terminal sessions in this workspace");
    await r.user.click(button());
    await pass(1500);
    expect(button().textContent).toBe("Connect1 report");
    r.set({ items: [done, note, other] });
    await pass(1500);
    expect(button().textContent).toBe("Connect (1)1 report");
    useConnectReports.setState({ seen: new Set() });
  });

  it("opens a report from the Inbox and stops counting it, and reads folders only with the canvas on screen", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    for (const [label, pty] of [["Lead", "pty-a"], ["Tests", "pty-d"]]) {
      const tile = useTiles.getState().addClaudeTile(ws.id, ws.cwd, { label, cliSessionId: pty, account: "main" });
      useTiles.getState().setPtyId(tile.id, pty);
    }
    const rows = () => useConnectAttention.getState().byWorkspace[ws.id] ?? [];
    const done = task("completed", { id: "r1", received: ["d"], progress: [{ stage: "completed", text: "All green", at: 2, note: "n" }] });
    const r = mount(team({ nodes: [peer("a", { orchestrator: true }), peer("d")], edges: [edge("a", "d", { tasksTo: "d" })], items: [done] }));
    r.tauri.allowUnhandled();
    await r.user.click(screen.getByTitle("Coordinate terminal sessions in this workspace"));
    await pass(1500);
    await r.user.click(screen.getByRole("button", { name: "Back to grid" }));
    expect(rows().map((x) => x.connect.label)).toEqual(["Reported completed"]);
    const reads = () => r.tauri.callsOf("connect_team_facts").length;
    act(() => openConnectRequest(ws.id, "r1"));
    await pass(0);
    expect(screen.getByText("All green")).toBeTruthy();
    expect(rows()).toEqual([]);
    expect(reads()).toBe(0);
    await r.user.click(screen.getByRole("button", { name: /^Team/ }));
    await pass(0);
    expect(reads()).toBe(1);
    // Back in the grid the panel stays mounted, and coming back reads again:
    // while it was away nothing did.
    await r.user.click(screen.getByRole("button", { name: "Back to grid" }));
    await pass(1500);
    expect(reads()).toBe(1);
    useConnectReports.setState({ seen: new Set() });
  });
});
