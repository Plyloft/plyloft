import { afterEach, describe, expect, it, vi } from "vitest";
import type { GraphNode } from "../components/connect/Graph";
import { ConnectPanel } from "../components/connect/Panel";
import { FocusMessages, StartTeam } from "../components/connect/StartTeam";
import { TeamView } from "../components/connect/Team";
import { chatFactWords, sharedWords, taskFactWords } from "../lib/connectFacts";
import type { ChatFacts, ConnectState, Edge, Item, Peer, TaskFacts, TeamFacts } from "../lib/connectIpc";
import { taskInstructions } from "../lib/connectTeam";
import { HELD, type WakeNext } from "../lib/connectWaking";
import { setPlatformForTests } from "../lib/platform";
import { waitingWords } from "../lib/needsYou";
import { connectReminders, connectRows, CONNECT_DELAY } from "../store/connectAttention";
import { unreadReports, useConnectReports } from "../store/connectReports";
import { renderUi, screen, within } from "./render";

const HOUR = 60 * 60_000;
const peer = (id: string, extra: Partial<Peer> = {}): Peer => ({
  id, pty: `pty-${id}`, provider: "Codex", account: null, cwd: "/p", ready: true, capable: true, paused: false, ...extra,
});
const node = (id: string, name: string, extra: Partial<GraphNode> = {}): GraphNode => ({
  id, name, provider: "Codex", account: "", status: "Connected", detail: "", paused: false, ready: true, ...extra,
});
const edge = (to: string): Edge => ({ id: "a" + to, from: "a", to, both: true, topic: "Team work", paused: false, delegate: null, tasksTo: to });
const alone = { sharingKnown: true, sameAs: [], others: 0 };
const facts = (extra: Partial<TaskFacts> = {}): TaskFacts => ({
  folder: "shop", branch: "main", commit: "1234567890", change: "seen", files: 3, ...alone, ...extra,
});
const chat = (extra: Partial<ChatFacts> = {}): ChatFacts => ({
  folder: "/work/shop", git: true, branch: "main", commit: "1234567890", changed: 2, ...alone, ...extra,
});
const task = (id: string, to: string, status: Item["status"], extra: Partial<Item> = {}): Item => ({
  id, from: "a", to: [to], text: "Task " + id, revision: "", kind: "task", status, reviews: [], received: [], created: 0,
  delegated: false, origin: "agent", ...extra,
});
const ended = (id: string, to: string, status: "completed" | "blocked", at: number, extra: Partial<Item> = {}) =>
  task(id, to, status, { received: [to], progress: [{ stage: status, text: "Report " + id, at, note: "" }], facts: facts(), ...extra });
const nodes = [node("a", "Lead", { orchestrator: true }), node("d", "Tests"), node("f", "Docs"), node("g", "Site")];
const team = (extra: Partial<ConnectState> = {}): ConnectState => ({
  enabled: true, paused: false, version: 1, items: [],
  nodes: [peer("a", { orchestrator: true, role: "Leads" }), peer("d"), peer("f"), peer("g")],
  edges: ["d", "f", "g"].map(edge), ...extra,
});
const view = async (state: ConnectState, read: TeamFacts = { chats: {}, tasks: {} }, names = nodes) => {
  const p = {
    ws: "w", shown: true, state, nodes: names, selected: null, selectedEdge: null, draft: null, busy: false, now: 2 * HOUR,
    act: vi.fn(async () => true), onSelect: vi.fn(), onEdge: vi.fn(), onDraft: vi.fn(), onFocus: vi.fn(),
  };
  const r = renderUi(<ConnectPanel {...p} />, { fixtures: { connect_team_facts: read } });
  await r.user.click(screen.getByRole("button", { name: /^Team/ }));
  return { p, ...r };
};
const member = (name: string) => within(within(screen.getByRole("region", { name: "Team" }))
  .getByRole("button", { name: `Open chat: ${name}` }).closest("li")!);
const waits = () => within(screen.getByRole("region", { name: "Waits for you" }));

afterEach(() => {
  setPlatformForTests(null);
  useConnectReports.setState({ seen: new Set() });
});

describe("facts in words", () => {
  const name = (id: string) => ({ f: "Docs" })[id] ?? id;
  it("speaks of the folder, never of who did it, and admits what it doesn't know", () => {
    expect(taskFactWords(facts(), true)).toBe("3 files changed in its folder since it got the task");
    expect(taskFactWords(facts({ change: "none", files: 0 }), true)).toBe("No change seen in its folder since it got the task");
    expect(taskFactWords(facts({ change: "none", files: 0 }), false)).toBe("No change in its folder yet");
    expect(taskFactWords(facts({ files: null }), true)).toContain("can’t count");
    for (const unknown of [undefined, facts({ change: "unknown", files: null })])
      expect(taskFactWords(unknown, true)).toContain("not known");
    expect(sharedWords(facts(), name)).toBeNull();
    expect(sharedWords(facts({ sameAs: ["f"], others: 2 }), name)).toBe("Same folder as Docs, 2 other sessions. Plyloft can’t say who changed what.");
    expect(sharedWords(facts({ sharingKnown: false }), name)).toContain("can’t tell");
    expect(chatFactWords(chat())).toBe("shop · main · 1234567 · 2 files not committed");
    expect(chatFactWords(chat({ branch: null, changed: 0 }))).toBe("shop · no branch · 1234567 · all committed");
    expect(chatFactWords(chat({ git: false }))).toContain("No git here");
    for (const unknown of [undefined, chat({ git: null })]) expect(chatFactWords(unknown)).toBe("Not known");
  });
});

describe("the Team view", () => {
  it("is there only with an orchestrator, on Windows too, where no chat is woken", async () => {
    const show = (state: ConnectState) => renderUi(<ConnectPanel state={state} nodes={nodes} selected={null} selectedEdge={null} draft={null}
      busy={false} act={vi.fn()} onSelect={vi.fn()} onEdge={vi.fn()} onDraft={vi.fn()} onFocus={vi.fn()} />);
    const none = show(team({ nodes: ["a", "d", "f", "g"].map((id) => peer(id)), edges: [] }));
    expect(screen.queryByRole("button", { name: /^Team/ })).toBeNull();
    none.unmount();
    setPlatformForTests("windows");
    const { user } = show(team());
    await user.click(screen.getByRole("button", { name: /^Team/ }));
    expect(screen.getByText(/^Plyloft can’t wake a stopped chat on Windows yet\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Allow waking/ })).toBeNull();
  });

  it("shows each chat's task, its state, since when and what Plyloft read", async () => {
    await view(team({
      listening: ["f"],
      items: [
        task("2", "d", "sent"),
        task("1", "d", "accepted", { received: ["d"], receivedAt: HOUR, progress: [{ stage: "accepted", text: "", at: HOUR + 30 * 60_000, note: "" }] }),
      ],
    }), { chats: { d: chat({ sameAs: ["f"] }), f: chat({ sameAs: ["d"] }) }, tasks: { 1: facts({ files: 1, sameAs: ["f"] }) } });
    const tests = member("Tests");
    expect(tests.getByText("Task 1")).toBeTruthy(); // the one it works on, not the queued one
    expect(tests.getByText(/^Working on it · 30m · 1 more open$/)).toBeTruthy();
    expect(await tests.findByText("Read by Plyloft · 1 file changed in its folder since it got the task")).toBeTruthy();
    expect(tests.getAllByText("Same folder as Docs. Plyloft can’t say who changed what.")).toHaveLength(1);
    expect(tests.getByText(/Folder now · shop · main/)).toBeTruthy();
    expect(member("Docs").getByText("Listening")).toBeTruthy();
    expect(member("Docs").getByText("No task yet")).toBeTruthy();
    expect(member("Lead").getByText("2 of its tasks open")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/verified/i);
  });

  it("puts on top what waits for the person, blocked reports first, and a press reads one", async () => {
    const { p, user } = await view(team({
      listening: ["d", "f"],
      items: [
        ended("done", "d", "completed", HOUR, { facts: facts({ change: "none", files: 0 }) }),
        ended("stuck", "f", "blocked", HOUR + 60_000),
        task("queued", "g", "sent"),
      ],
    }), undefined, nodes.map((n) => (n.id === "a" ? { ...n, attention: "Asks you something" } : n)));
    const rows = () => waits().getAllByRole("listitem").map((li) => li.textContent);
    expect(rows()).toHaveLength(4);
    expect(rows()[0]).toContain("Asks you something");
    expect(rows()[1]).toContain("Reported blocked");
    expect(rows()[2]).toContain("Reported completed");
    expect(rows()[3]).toContain("isn’t listening");
    expect(member("Tests").getByText(/No change seen in its folder since it got the task/)).toBeTruthy();
    await user.click(waits().getByRole("button", { name: "Open chat: Site" }));
    expect(p.onFocus).toHaveBeenCalledWith(["g"]);
    await user.click(waits().getByRole("button", { name: "Read: Tests" }));
    // Shown where it is kept, with the chat's word and Plyloft's apart.
    expect(screen.getByText("Report done")).toBeTruthy();
    expect(screen.getByText(/Read by Plyloft · No change seen/)).toBeTruthy();
    expect(useConnectReports.getState().seen).toEqual(new Set(["done"]));
    await user.click(screen.getByRole("button", { name: /^Team/ }));
    expect(rows()).toHaveLength(3);
    expect(p.act).not.toHaveBeenCalled();
  });

  it("marks several reports as read at once", async () => {
    const { user } = await view(team({ listening: ["d", "f"], items: [ended("1", "d", "completed", 1), ended("2", "f", "blocked", 2)] }));
    await user.click(screen.getByRole("button", { name: "Mark reports as read" }));
    expect(screen.getByText("Nothing waits for you in this team.")).toBeTruthy();
  });

  it("keeps Start or restart as the person left it, and opens it while somebody still needs a message", async () => {
    const all = { listening: ["d", "f", "g"] };
    const p = { ws: "w", nodes, now: HOUR, onFocus: vi.fn(), onOpen: vi.fn() };
    const r = renderUi(<TeamView {...p} state={team({ listening: ["d", "f"] })} />);
    const start = () => screen.getByText("Start or restart the chats").closest("details")!;
    expect(start().open).toBe(true);
    // The last chat listens: now the orchestrator's own message is needed.
    r.rerender(<TeamView {...p} state={team(all)} />);
    expect(start().open).toBe(true);
    await r.user.click(screen.getByText("Start or restart the chats"));
    r.rerender(<TeamView {...p} state={team({ ...all, version: 2 })} />);
    expect(start().open).toBe(false);
    r.unmount();
    // Only the orchestrator isn't listening.
    const lead = renderUi(<TeamView {...p} state={team(all)} />);
    expect(start().open).toBe(true);
    lead.unmount();
    renderUi(<TeamView {...p} state={team({ listening: ["a", "d", "f", "g"] })} />);
    expect(start().open).toBe(false);
  });

  it("leaves out decisions of chats outside the team", async () => {
    const ask = (id: string, from: string, to: string) => task(id, to, "manual", { kind: "ask", from });
    await view(team({ nodes: [...team().nodes, peer("x"), peer("y")], items: [ask("1", "x", "y"), ask("2", "x", "d")] }), undefined,
      [...nodes, node("x", "Out"), node("y", "Side")]);
    expect(waits().getAllByRole("listitem").map((li) => li.textContent)).toEqual(["OutNeeds your decisionDecide"]);
  });

  it("says when the orchestrator has a report to pick up and isn't listening", async () => {
    const note = task("n", "a", "sent", { kind: "note", from: "d", report: { task: "1", state: "completed" } });
    const row = "LeadHas a report to pick up and isn’t listening. Send it the orchestrator messageOpen chat";
    const items = [note, ended("1", "d", "completed", 1)];
    const show = async (extra: Partial<ConnectState>, names = nodes) => {
      const r = await view(team({ items, ...extra }), undefined, names);
      const rows = waits().getAllByRole("listitem").map((li) => li.textContent);
      r.unmount();
      return rows;
    };
    expect(await show({})).toContain(row);
    expect(await show({ listening: ["a"] })).not.toContain(row);
    expect(await show({}, nodes.map((n) => (n.id === "a" ? { ...n, chat: "working" as const } : n)))).not.toContain(row);
  });

  it("gives one advice for a task that waits, and none where Plyloft wakes the chat itself", () => {
    const ADVICE = "TestsHas a task waiting and isn’t listening. Send it the tasks messageOpen chat";
    const waking = { a: { left: 3, of: 3, until: 9 * HOUR, stopped: null } };
    const show = (extra: Partial<ConnectState>, why?: WakeNext["held"], chat?: GraphNode["chat"], now = HOUR) => {
      const held = why === undefined ? [] : [{ lead: "a", to: "d", why, words: why ? HELD[why] : "Something is typed there." }];
      const r = renderUi(<TeamView nodes={nodes.map((n) => (n.id === "d" ? { ...n, chat } : n))} now={now} onFocus={vi.fn()} onOpen={vi.fn()} act={vi.fn(async () => true)}
        state={team({ items: [task("1", "d", "sent")], ...extra })} wakeHeld={held} />);
      const said = waits().queryAllByRole("listitem").map((li) => li.textContent);
      const all = document.body.textContent ?? "";
      r.unmount();
      return { said, all };
    };
    expect(show({}).said).toEqual([ADVICE]);
    expect(show({}, undefined, "working").said).toEqual([]);
    // Only a message from the person helps, and there is one of them.
    for (const why of ["changed", "unverified"] as const) {
      const { said, all } = show({ waking }, why, "yourTurn");
      expect(said).toEqual([ADVICE]);
      expect(all).toContain(`Something waits for Tests. ${HELD[why]}`);
      expect(all).not.toMatch(/ask it once/);
    }
    for (const why of ["busy", "question", "review", "closed", null] as const) expect(show({ waking }, why).said).toEqual([]);
    // It has one task already, and another waits: the same message.
    const both = { items: [task("2", "d", "sent"), task("1", "d", "accepted", { received: ["d"] })] };
    const OPEN = "TestsAt its prompt with a task still openOpen chat";
    for (const why of ["changed", "unverified"] as const) {
      expect(show({ ...both, waking }, why, "yourTurn").said).toEqual([ADVICE]);
      expect(show({ ...both, waking }, why, "working").said).toEqual([]);
      // Nothing new waits for it.
      expect(show({ items: [both.items[1]], waking }, why, "yourTurn").said).toEqual([OPEN]);
    }
    expect(show({ ...both, waking }, "busy", "yourTurn").said).toEqual([OPEN]);
    expect(show(both, undefined, "yourTurn").said).toEqual([OPEN]);
    // About to be woken; woken once, and still waiting.
    expect(show({ waking }, undefined, "yourTurn", 10_000).said).toEqual([]);
    expect(show({ waking }, undefined, "yourTurn", 60_000).said).toEqual([ADVICE]);
    expect(show({ waking: { a: { ...waking.a, stopped: "time" } } }, undefined, "yourTurn", 10_000).said).toEqual([ADVICE]);
  });

  it("names its number and its buttons as they read", async () => {
    await view(team({ items: [ended("1", "d", "completed", 1), ended("2", "f", "blocked", 2)] }));
    expect(screen.getByRole("button", { name: "Team 2 reports" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Open chat: Tests" }).length).toBeGreaterThan(0);
  });

  it("reads nothing while the canvas is hidden, though the panel stays there", async () => {
    const tauri = renderUi(<TeamView ws="w" shown={false} state={team()} nodes={nodes} now={HOUR} onFocus={vi.fn()} onOpen={vi.fn()} />).tauri;
    await Promise.resolve();
    expect(tauri.callsOf("connect_team_facts")).toEqual([]);
  });

  it("reads folders only while it is on screen", async () => {
    const { tauri, user } = await view(team());
    const calls = () => tauri.callsOf("connect_team_facts").length;
    expect(calls()).toBe(1);
    await user.click(screen.getByRole("button", { name: /^Links/ }));
    await user.click(screen.getByRole("button", { name: /^Messages/ }));
    expect(calls()).toBe(1);
  });
});

describe("starting a team", () => {
  it("has one message for all, says who listens and opens the ones that don't together", async () => {
    const focus = vi.fn();
    const { user } = renderUi(<StartTeam peer={team().nodes[0]} state={team({ listening: ["d"] })} nodes={nodes} onFocus={focus} />);
    expect(screen.getAllByRole("button", { name: "Copy tasks message" })).toHaveLength(1);
    const rows = within(screen.getByRole("list", { name: "Chats that take tasks" })).getAllByRole("listitem").map((li) => li.textContent);
    expect(rows).toEqual(["TestsListeningOpen chat", "DocsNot listeningOpen chat", "SiteNot listeningOpen chat"]);
    await user.click(screen.getByRole("button", { name: "Open all 2" }));
    expect(focus).toHaveBeenLastCalledWith(["f", "g"]);
    expect(taskInstructions).not.toMatch(/Lead|Tests|Docs/);
  });

  it("keeps the messages at hand beside the chats they are for", () => {
    const show = (ids: string[], state = team({ listening: ["d"] })) => renderUi(<FocusMessages state={state} nodes={nodes} ids={ids} />);
    const workers = show(["d", "f"]);
    expect(screen.getByText("1 of 2 listening or at work")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copy orchestrator message" })).toBeNull();
    workers.unmount();
    // Stopped at a question, or waiting only for a chat that gives no tasks.
    const standby = { f: { until: 1, remaining: 1, started: true, waiting: true, sources: ["g"] } };
    const asked = renderUi(<FocusMessages state={team({ listening: ["d"], standby })} ids={["d", "f"]}
      nodes={nodes.map((n) => (n.id === "d" ? { ...n, attention: "Asks you something" } : n))} />);
    expect(screen.getByText("0 of 2 listening or at work")).toBeTruthy();
    asked.unmount();
    const fromLead = show(["d", "f"], team({ standby: { f: { ...standby.f, sources: ["a"] } } }));
    expect(screen.getByText("1 of 2 listening or at work")).toBeTruthy();
    fromLead.unmount();
    const lead = show(["a"]);
    expect(screen.getByRole("button", { name: "Copy orchestrator message" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copy tasks message" })).toBeNull();
    lead.unmount();
    show(["a", "d"], team({ edges: [], nodes: team().nodes.map((n) => ({ ...n, orchestrator: false })) }));
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("reports in the Inbox", () => {
  const labels = new Map(["a", "d"].map((id) => [id, { tileId: "t-" + id, label: id.toUpperCase(), provider: "Codex" }]));
  const rows = (items: Item[], seen?: Set<string>, now = HOUR) => connectRows("w", items, labels, now, seen);
  it("waits there until opened, with none of its text, also when the chat has gone", () => {
    const [row] = rows([ended("1", "d", "blocked", 1000)]);
    expect(waitingWords(row).title).toBe("Connect · Reported blocked");
    expect(row).toMatchObject({ where: "D → A", since: 1000, target: { tileId: "t-d" } });
    expect(JSON.stringify(row)).not.toMatch(/Report 1|Task 1|shop/);
    expect(rows([ended("1", "gone", "completed", 1000)])[0]).toMatchObject({ where: "Closed chat → A", target: { tileId: "t-a" } });
    // The orchestrator has gone: the row leads to the chat that reported.
    expect(rows([ended("1", "d", "completed", 1000, { from: "gone" })])[0]).toMatchObject({ where: "D → Closed chat", target: { tileId: "t-d" } });
    // Both have: no row, and the count follows the same rule.
    const lost = ended("1", "gone", "completed", 1000, { from: "gone too" });
    expect(rows([lost])).toEqual([]);
    expect(unreadReports([lost, ended("2", "d", "completed", 1)], [peer("d")], new Set()).map((i) => i.id)).toEqual(["2"]);
    // The note that carries it is the same report, not a second one.
    const note = task("n", "a", "sent", { kind: "note", from: "d", created: HOUR - CONNECT_DELAY, report: { task: "1", state: "completed" } });
    const both = [note, ended("1", "d", "completed", 1000)];
    expect(rows(both).map((r) => r.connect.request)).toEqual(["1"]);
    expect(rows(both, new Set(["1"])).map((r) => r.connect.request)).toEqual(["n"]);
    expect(rows([ended("1", "d", "completed", 1000)], new Set(["1"]))).toEqual([]);
    // Closed by the person or by time: nothing was reported.
    expect(rows([task("1", "d", "cancelled"), task("2", "d", "expired")])).toEqual([]);
  });
  it("reminds once, after the same delay as anything else", () => {
    const remind = connectReminders();
    const row = rows([ended("1", "d", "blocked", 1000)]);
    expect(remind(row, 2000, null).size).toBe(0);
    expect(remind(row, 1000 + CONNECT_DELAY, null).get("w")).toBe(1);
    expect(remind(row, 2000 + CONNECT_DELAY, null).size).toBe(0);
  });
});
