// What the Wall's Map does on a line (5.7): linking with the +, writing and
// pausing where the line is pressed.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TeamMap, type TeamMapProps } from "../components/wallPage/TeamMap";
import type { GraphNode } from "../components/connect/Graph";
import type { ConnectAction, ConnectState, Edge, Item, Peer, RunAfter, RunSlot, TeamRun } from "../lib/connectIpc";
import { NOT_LISTENING } from "../lib/connectListening";
import { showMapPage } from "../store/wallMap";
import { renderUi, screen, waitFor, within } from "./render";

const NOW = 60 * 60_000, MIN = 60_000;
const slot = (id: string, part: RunSlot["part"] = "worker") => ({ slot: id, provider: "Claude", part, role: null, byLead: false, copyId: null, place: "copies", state: "on", why: null, pty: `pty-${id}`, chat: id }) as RunSlot;
const SLOTS = [slot("lead", "lead"), slot("a"), slot("b"), slot("r", "reviewer")];
const after = (task: string, at: string, extra: Partial<RunAfter> = {}) => ({ task, slot: at, round: 0, stage: "working", now: null, base: "b", commit: "c", checks: null, notRun: [], checksOk: null, review: null, resumed: false, told: true, ...extra }) as RunAfter;
const task = (id: string, to: string, status: Item["status"], extra: Partial<Item> = {}) => ({ id, from: "lead", to: [to], text: id, revision: "", kind: "task", status, reviews: [], received: [], created: 1, receivedAt: NOW - 2 * MIN, delegated: false, ...extra }) as Item;
const edge = (from: string, to: string, extra: Partial<Edge> = {}): Edge => ({ id: `${from}-${to}`, from, to, both: true, topic: "Words", paused: false, delegate: null, ...extra });
const review = (id: string, extra: Partial<Item> = {}) => task(id, "r", "accepted", { text: "Read what changed", origin: "plyloft" as Item["origin"], ...extra });

const connect = vi.fn(async (_: ConnectAction) => true), onFocus = vi.fn();
beforeEach(() => { vi.clearAllMocks(); showMapPage("w", null); });
function map({ reviews = ["Dates"], edges = [], others = ["x", "y"], paused = [], state = {} }: { reviews?: string[]; edges?: Edge[]; others?: string[]; paused?: string[]; state?: Partial<ConnectState> } = {}) {
  const run = { id: "run-1", state: "on", why: null, goal: "Calendar", startedAt: 1, until: null, limits: { extra: 0, wakes: 40, hours: 4, rounds: 2 }, used: { extra: 0, wakes: 4, ms: 0 }, place: "copies", checks: true, trials: {}, slots: SLOTS, todo: [], ready: false, look: [], finishing: [], spent: false,
    after: ["Dates", "Menus"].map((t, i) => after(t, "ab"[i], reviews.includes(t) ? { stage: "reviewing", now: `rev-${t}` } : {})) } as unknown as TeamRun;
  const ids = [...SLOTS.map((s) => s.chat!), ...others];
  const peers = ids.map((id) => ({ id, pty: `pty-${id}`, provider: "Claude", ready: true, capable: true, identified: true, paused: paused.includes(id), orchestrator: id === "lead" }) as Peer);
  const own = ["a", "b", "r"].map((id) => edge("lead", id, { tasksTo: id })).filter((e) => !edges.some((x) => x.id === e.id));
  const items = ["Dates", "Menus"].map((t, i) => task(t, "ab"[i], reviews.includes(t) ? "completed" : "accepted")).concat(reviews.map((t) => review(`rev-${t}`)));
  const its = { enabled: true, paused: false, version: 1, nodes: peers, items, run, edges: [...own, ...edges], ...state } as ConnectState;
  const nodes = ids.map((id) => ({ id, name: `Chat ${id}`, provider: "Claude", account: "", status: "", detail: "", paused: false, ready: true, chat: "yourTurn" }) as GraphNode);
  const none = vi.fn();
  const props: TeamMapProps = { ws: "w", state: its, run, nodes, now: NOW, listening: NOT_LISTENING, wakeHeld: [], onReview: none, runAct: vi.fn(async () => null), onListen: vi.fn(async () => []), act: vi.fn(async () => true), connect, busy: false, onFocus, onOpen: none, onSlot: none, onMap: none, onDetails: none, onEnd: none, onPauseAll: none, onTurnOff: none, onChats: none, onOpenCopies: none };
  return <TeamMap {...props} />;
}
const show = (...args: Parameters<typeof map>) => renderUi(map(...args), { fixtures: { copy_list: [], connect_run_tools: null, terminal_sessions_history_all: { sessions: [] } } });
const tile = (id: string) => within(document.querySelector<HTMLElement>(`[data-map-tile="${id}"]`)!);
const press = (name: string | RegExp) => screen.getByRole("button", { name });

describe("linking two chats with the +", () => {
  it("is two presses and a question, and opens no chat meanwhile", async () => {
    const { user } = show();
    await user.click(tile("Menus").getByRole("button", { name: "Link “Menus” to another chat" }));
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Link “Menus” to which chat?");
    expect(tile("Dates").getByText("Link here")).toBeTruthy();
    expect(tile("lead").getByText("Already linked")).toBeTruthy();
    expect(tile("lead").queryByRole("button")).toBeNull();
    await user.click(tile("Dates").getByRole("button"));
    expect(onFocus).not.toHaveBeenCalled();
    await user.type(screen.getByRole("textbox", { name: "What should they talk about?" }), "Same words{Enter}");
    expect(connect).toHaveBeenCalledWith({ op: "link", from: "b", to: "a", both: true, topic: "Same words", delegate: null });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
  it("offers the chats outside the team, and Esc goes back to the tile", async () => {
    const { user } = show({ paused: ["y"] });
    await user.click(tile("Menus").getByRole("button", { name: /^Link “Menus”/ }));
    expect(press("Link here: Chat x")).toBeTruthy();
    expect(screen.getByText("Chat y: Its messages are stopped")).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryAllByText("Link here")).toEqual([]);
    await waitFor(() => expect(document.activeElement?.closest("[data-map-tile]")?.getAttribute("data-map-tile")).toBe("Menus"));
    expect(connect).not.toHaveBeenCalled();
  });
  it("says so when the chat it starts from can't be linked any more", async () => {
    const { user, rerender } = show();
    await user.click(tile("Menus").getByRole("button", { name: /^Link “Menus”/ }));
    rerender(map({ paused: ["b"] }));
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("“Menus” can’t be linked now");
    expect(screen.queryAllByText("Link here")).toEqual([]);
    await user.click(document.body);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("heading", { level: 2 }).textContent).not.toContain("linked");
  });
  it("isn't there while everything is paused", () => {
    show({ state: { paused: true } });
    expect(screen.queryByRole("button", { name: /^Link “/ })).toBeNull();
  });
});

describe("a line, pressed", () => {
  it("pauses every review of that chat, and says how many", async () => {
    const { user } = show({ reviews: ["Dates", "Menus"] });
    await user.click(tile("Dates").getByRole("button", { name: /^Being reviewed/ }));
    const line = within(document.querySelector<HTMLElement>(".wall-map-say")!);
    expect(line.queryByRole("button", { name: "Rules" })).toBeNull();
    await user.click(line.getByRole("button", { name: "Pause 2 reviews…" }));
    expect(connect).not.toHaveBeenCalled();
    await user.click(press("Pause 2 reviews"));
    expect(connect).toHaveBeenCalledWith({ op: "pause", id: "lead-r", paused: true });
  });
  it("has the line of who does the task once the review sent it back", async () => {
    const r = map();
    const run = r.props.run!, items = [...r.props.state.items, task("fix", "a", "accepted", { text: "Mind the month" })];
    const after = run.after.map((a: RunAfter) => (a.task === "Dates" ? { ...a, stage: "fixing" as const, now: "fix", review: "changes" as const } : a));
    const { user } = renderUi(<TeamMap {...r.props} run={{ ...run, after }} state={{ ...r.props.state, items, run: { ...run, after } }} />, { fixtures: { copy_list: [], connect_run_tools: null, terminal_sessions_history_all: { sessions: [] } } });
    await user.click(tile("Dates").getByRole("button", { name: /^Being fixed/ }));
    expect(press("Pause its tasks…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /reviews?…$/ })).toBeNull();
  });
  it("writes to the reviewer from who plans, and keeps what is half written", async () => {
    const { user } = show();
    const write = async () => {
      await user.click(tile("r").getByRole("button", { name: /^More for/ }));
      await user.click(screen.getByRole("menuitem", { name: "Write to it…" }));
    };
    await write();
    await user.type(screen.getByRole("textbox"), "Mind the ");
    await user.keyboard("{Escape}");
    expect(connect).not.toHaveBeenCalled();
    await write();
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Mind the ");
    await user.type(screen.getByRole("textbox"), "month");
    await user.click(press("Send"));
    expect(connect).toHaveBeenCalledWith({ op: "post", from: "lead", to: ["r"], text: "Mind the month", revision: "", ask: false });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await write();
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("");
  });
  it("stops a chat's tasks from its tile, and starts them again at once", async () => {
    const one = show();
    await one.user.click(tile("Menus").getByRole("button", { name: /^More for/ }));
    await one.user.click(screen.getByRole("menuitem", { name: "Pause its tasks…" }));
    expect(screen.getByRole("dialog").textContent).toContain("The task it has and any message on its way are cancelled");
    await one.user.click(press("Pause its tasks"));
    expect(connect).toHaveBeenLastCalledWith({ op: "pause", id: "lead-b", paused: true });
    one.unmount();
    const two = show({ edges: [edge("lead", "b", { tasksTo: "b", paused: true })] });
    await two.user.click(tile("Menus").getByRole("button", { name: /^More for/ }));
    expect(screen.queryByRole("menuitem", { name: "Write to it…" })).toBeNull();
    await two.user.click(screen.getByRole("menuitem", { name: "Resume its tasks" }));
    expect(connect).toHaveBeenLastCalledWith({ op: "pause", id: "lead-b", paused: false });
  });
  it("shows a link to a chat outside the team on its tile, with its rules", async () => {
    const { user } = show({ edges: [edge("b", "x")] });
    expect(tile("Menus").getByText(/Linked to “Chat x”/)).toBeTruthy();
    await user.click(tile("Menus").getByRole("button", { name: /^More for/ }));
    await user.click(screen.getByRole("menuitem", { name: "The line to “Chat x”…" }));
    expect(screen.getByText("“Menus” and “Chat x” are linked. Nothing is on its way.")).toBeTruthy();
    await user.click(press("Rules"));
    expect(screen.getByRole("dialog", { name: "Rules of this line" })).toBeTruthy();
  });
  it("lets the person choose who gets it on a link of their own, only where both can write", async () => {
    const { user } = show({ edges: [edge("a", "b")], reviews: [] });
    await user.click(press(/are linked\. Nothing is on its way/));
    await user.click(press("Write…"));
    await user.type(screen.getByRole("textbox"), "Hi");
    await user.click(screen.getByRole("radio", { name: "“Dates”" }));
    await user.click(press("Send"));
    expect(connect).toHaveBeenCalledWith({ op: "post", from: "b", to: ["a"], text: "Hi", revision: "", ask: false });
  });
  it("keeps a half-written message for the chat it was meant for", async () => {
    const both = [edge("a", "b")], open = async (user: ReturnType<typeof show>["user"]) => user.click(press("Write…"));
    const { user, unmount } = show({ edges: both, reviews: [] });
    await user.click(press(/are linked\. Nothing is on its way/));
    await open(user);
    await user.click(screen.getByRole("radio", { name: "“Dates”" }));
    await user.type(screen.getByRole("textbox"), "For Dates");
    await user.keyboard("{Escape}");
    await open(user);
    expect((screen.getByRole("radio", { name: "“Dates”" }) as HTMLInputElement).checked).toBe(true);
    await user.keyboard("{Escape}");
    unmount();
    // Now only Dates can write: it isn't offered to Menus.
    const one = show({ edges: [edge("a", "b", { both: false })], reviews: [] });
    await one.user.click(press(/are linked\. Nothing is on its way/));
    await open(one.user);
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("");
  });
});
