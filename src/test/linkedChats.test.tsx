// Chats linked with no team (5.9): the pairs in the place of the Map, and the
// first link from a chat on the Wall, with Connect off too.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NewLinkSheet } from "../components/wallPage/LineSheets";
import { LinkFromWall } from "../components/wallPage/LinkedChats";
import { TeamMap, type TeamMapProps } from "../components/wallPage/TeamMap";
import type { GraphNode } from "../components/connect/Graph";
import type { ConnectAction, ConnectState, Edge, Item, Peer } from "../lib/connectIpc";
import { NOT_LISTENING } from "../lib/connectListening";
import { showPairs, useWallLink } from "../store/wallLink";
import { renderUi, screen, waitFor, within } from "./render";

const NOW = 60 * 60_000;
const act = vi.fn(async (_: ConnectAction) => true), onOpen = vi.fn(), onFocus = vi.fn(), turnOn = vi.fn(), onClose = vi.fn(), onMade = vi.fn();
beforeEach(() => { vi.clearAllMocks(); useWallLink.setState({ from: {}, pairs: {}, on: {} }); });
const peer = (id: string, extra: Partial<Peer> = {}) => ({ id, pty: id, provider: "Claude", ready: true, capable: true, identified: true, paused: false, ...extra }) as Peer;
const edge = (from: string, to: string, extra: Partial<Edge> = {}) => ({ id: `${from}-${to}`, from, to, both: true, topic: "Opening hours", paused: false, delegate: null, ...extra }) as Edge;
const nodes = ["a", "b", "c", "d"].map((id) => ({ id, name: `Chat ${id}`, provider: "Claude", account: "", status: "", detail: "", paused: false, ready: true }) as GraphNode);
const room = (extra: Partial<ConnectState> = {}) => ({ enabled: true, paused: false, version: 1, run: null, nodes: nodes.map((n) => peer(n.id)), edges: [edge("a", "b"), edge("a", "c")], items: [], ...extra }) as ConnectState;
const none = vi.fn();
const show = (state = room(), extra: Partial<TeamMapProps> = {}) => renderUi(<TeamMap ws="w" state={state} run={null} nodes={nodes} now={NOW} listening={NOT_LISTENING} wakeHeld={[]} onReview={none} runAct={vi.fn(async () => null)} onListen={vi.fn(async () => [])} act={vi.fn(async () => true)} connect={act} busy={false} onFocus={onFocus} onOpen={onOpen} onSlot={none} onMap={none} onDetails={none} onEnd={none} onPauseAll={none} onTurnOff={none} onChats={none} onOpenCopies={none} {...extra} />, { fixtures: { copy_list: [], connect_run_tools: null, terminal_sessions_history_all: { sessions: [] } } });
const press = (name: string | RegExp) => screen.getByRole("button", { name });

describe("the linked chats", () => {
  it("have a row a pair, which opens its line", async () => {
    const { user } = show();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("2 pairs of chats are linked.");
    await user.click(press(/“Chat a” and “Chat b”/));
    const sheet = within(screen.getByRole("dialog"));
    expect(sheet.getByText(/Nothing is on its way/)).toBeTruthy();
    await user.click(sheet.getByRole("button", { name: "Rules" }));
    expect(screen.getByRole("dialog", { name: "Rules of this line" })).toBeTruthy();
  });
  it("say what waits for the person, and lead to it", async () => {
    const item = { id: "q", from: "a", to: ["b"], kind: "ask", text: "Is Sunday open?", revision: "", status: "manual", reviews: [], received: [], created: NOW - 60_000, delegated: false } as unknown as Item;
    const { user } = show(room({ items: [item] }));
    expect(press(/“Chat a” and “Chat b”/).textContent).toContain("Waits for you");
    await user.click(press(/“Chat a” and “Chat b”/));
    await user.click(press("See it in all messages"));
    expect(onOpen).toHaveBeenCalledWith("q");
  });
  it("say who waits for an answer, and whose words the last ones are", async () => {
    const item = { id: "q", from: "a", to: ["b"], kind: "ask", text: "Is Sunday open?", revision: "", status: "waiting", reviews: [], received: [], created: NOW - 120_000, delegated: false } as unknown as Item;
    const { user } = show(room({ items: [item, { ...item, id: "n", kind: "note", from: "c", to: ["a"], text: "Closed at noon.", status: "sent", origin: "member" } as Item] }));
    expect(press(/“Chat a” and “Chat b”/).textContent).toContain("Waiting for an answer · 2 min");
    await user.click(press(/“Chat a” and “Chat b”/));
    expect(screen.getByRole("figure").textContent).toBe("Chat aIs Sunday open?");
    await user.click(press("Close"));
    await user.click(press(/“Chat a” and “Chat c”/));
    expect(screen.getByRole("figure").textContent).toBe("You, for “Chat c”Closed at noon.");
  });
  it("say what a chat still needs", async () => {
    const { user } = show(room({ nodes: [peer("a"), peer("b", { ready: false }), peer("c", { capable: false, version: "9.9", trialAvailable: true }), peer("d")] }));
    await user.click(press(/“Chat a” and “Chat b”.*Not ready yet/));
    await user.click(press("Copy the message"));
    expect(await navigator.clipboard.readText()).toContain("ply_connect peers once");
    await user.click(press("Close"));
    await user.click(press(/“Chat a” and “Chat c”.*By copy and paste/));
    await user.click(press("Try this version…"));
    expect(act).not.toHaveBeenCalled();
    await user.click(press("Try this version"));
    expect(act).toHaveBeenCalledWith({ op: "trial", id: "c", version: "9.9" });
  });
  it("are one of the Map's teams, when there is a team too", async () => {
    const state = room({ nodes: nodes.map((n) => peer(n.id, { orchestrator: n.id === "a" })), edges: [edge("a", "b", { tasksTo: "b" }), edge("c", "d")] });
    const { user } = show(state);
    await user.click(press(/Team of “Chat a”/));
    await user.click(screen.getByRole("menuitemradio", { name: "Linked chats" }));
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("1 pair of chats is linked.");
    await user.click(press("Linked chats"));
    await user.click(screen.getByRole("menuitemradio", { name: /Team of “Chat a”/ }));
    expect(screen.queryByText("1 pair of chats is linked.")).toBeNull();
    expect(useWallLink.getState().pairs.w).toBe(false);
  });
  it("go back on after a pause of all", async () => {
    const { user } = show(room({ paused: true }));
    await user.click(press("Resume links"));
    expect(act).toHaveBeenCalledWith({ op: "pause", id: "*", paused: false });
  });
});

describe("the first link, from a chat on the Wall", () => {
  const from = (chat: string | null, state = room({ edges: [] })) => <LinkFromWall from={chat} called="Prices" state={state} nodes={nodes} act={act} turnOn={turnOn} busy={false} onClose={onClose} onMade={onMade} />;
  it("turns Connect on only with the person's press, and says what it keeps", async () => {
    const { user } = renderUi(from(null, room({ enabled: false, nodes: [], edges: [] })));
    expect(screen.getByText(/stay on this computer for up to 30 days/)).toBeTruthy();
    expect(turnOn).not.toHaveBeenCalled();
    await user.click(press("Turn on Connect"));
    expect(turnOn).toHaveBeenCalledTimes(1);
  });
  it("is the other chat and one question", async () => {
    const { user } = renderUi(from("a", room({ edges: [edge("a", "b")] })));
    expect(screen.queryByRole("button", { name: /Chat b/ })).toBeNull();
    await user.click(press("Chat c"));
    await user.type(screen.getByRole("textbox"), "Prices{Enter}");
    expect(act).toHaveBeenCalledWith({ op: "link", from: "a", to: "c", both: true, topic: "Prices", delegate: null });
    await waitFor(() => expect(onMade).toHaveBeenCalled());
  });
  it("asks for both chats when it starts from none", async () => {
    const { user } = renderUi(from(""));
    await user.click(press("Chat a"));
    expect(screen.getByRole("dialog", { name: "Link “Chat a” to which chat?" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Chat a" })).toBeNull();
  });
  it("says why a chat can't be linked", () => {
    renderUi(from(null));
    expect(screen.getByText(/isn’t with Connect/)).toBeTruthy();
  });
});

it("showPairs is by project", () => { showPairs("w", true); expect(useWallLink.getState().pairs).toEqual({ w: true }); });

describe("what the linked chats have of their own", () => {
  const codex = room({ nodes: [peer("a"), peer("b", { provider: "Codex" }), peer("c"), peer("d")] });
  it("a role, a while of listening and their messages, behind one menu", async () => {
    const { user } = show(codex);
    await user.click(press(/“Chat a” and “Chat b”/));
    await user.click(press("More for these chats"));
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Open both chats", "Role of “Chat a”…", "Let “Chat a” give tasks…", "Stop the messages of “Chat a”…", "Role of “Chat b”…", "“Chat b” listens for a while…", "Let “Chat b” give tasks…", "Stop the messages of “Chat b”…"]);
    await user.click(screen.getByRole("menuitem", { name: "“Chat b” listens for a while…" }));
    await user.click(press("Let it listen"));
    expect(act).toHaveBeenLastCalledWith({ op: "standby", id: "b", enabled: true });
  });
  it("open side by side", async () => {
    const { user } = show(codex);
    await user.click(press(/“Chat a” and “Chat b”/));
    await user.click(press("More for these chats"));
    await user.click(screen.getByRole("menuitem", { name: "Open both chats" }));
    expect([onFocus.mock.calls, screen.queryByRole("dialog")]).toEqual([[[["a", "b"]]], null]);
  });
  it("let one give tasks to the chats the person ticks", async () => {
    const { user } = show(codex);
    await user.click(press(/“Chat a” and “Chat b”/));
    await user.click(press("More for these chats"));
    await user.click(screen.getByRole("menuitem", { name: "Let “Chat a” give tasks…" }));
    await user.click(screen.getByRole("checkbox", { name: /Chat b/ }));
    await user.click(press(/^Let it give tasks/));
    expect(act).toHaveBeenLastCalledWith({ op: "orchestrate", id: "a", topic: "Team work", links: expect.arrayContaining([{ id: "b", tasks: true }]) });
  });
  it("say whose messages were stopped, and resume them", async () => {
    const { user } = show(room({ nodes: [peer("a"), peer("b", { paused: true }), peer("c"), peer("d")] }));
    await user.click(press(/“Chat a” and “Chat b”.*Paused/));
    await user.click(press("Resume its messages"));
    expect(act).toHaveBeenLastCalledWith({ op: "pause", id: "b", paused: false });
  });
  it("say that one stopped listening, and start it again", async () => {
    const onListen = vi.fn(async () => []);
    const { user } = show(codex, { listening: { soon: [], stopped: [{ id: "b", at: NOW }] } as never, onListen });
    await user.click(press("Start listening"));
    expect(onListen).toHaveBeenCalled();
  });
});

describe("who reads what two chats write to each other", () => {
  const sheet = (nodes: Peer[], rows: { id: string | null; name: string }[] = []) => renderUi(
    <NewLinkSheet state={room({ nodes })} from="a" to="b" name={(id) => `Chat ${id}`} act={vi.fn(async () => true)} busy={false} onClose={none} />, { fixtures: { ai_accounts_list: () => rows } });
  it("names both companies, and only the one that gets it when one writes", async () => {
    const { user } = sheet([peer("a"), peer("b", { provider: "Codex" })]);
    const reaches = screen.getByText("What they write to each other reaches both Anthropic and OpenAI.");
    expect([reaches.closest(".ux-sheet-body"), reaches.closest(".ux-sheet-agree")?.nextElementSibling?.className]).toEqual([null, "ux-sheet-foot"]);
    await user.click(press("Change who can write"));
    await user.click(screen.getByRole("radio", { name: /Only “Chat a”/ }));
    expect(screen.getByText("What “Chat a” writes to the other chat reaches OpenAI.")).toBeTruthy();
  });
  it("names the accounts of the same one, and says nothing on one account", async () => {
    const r = sheet([peer("a", { account: null }), peer("b", { account: "w" })], [{ id: null, name: "Main" }, { id: "w", name: "Work" }]);
    await waitFor(() => expect(screen.getByText("What “Chat a” writes reaches the Claude account “Work”, and what “Chat b” writes reaches the Claude account “Main”.")).toBeTruthy());
    r.unmount();
    sheet([peer("a", { account: null }), peer("b", { account: "main" })]);
    expect(screen.queryByText(/reaches/)).toBeNull();
  });
});

describe("a chat opened without Connect", () => {
  const nodes = [peer("a"), peer("b", { capable: false, ready: false }), peer("c"), peer("d")];
  it("is said before the link, and after it that closing ends the link", async () => {
    const r = renderUi(<NewLinkSheet state={room({ nodes })} from="a" to="b" name={(id) => `Chat ${id}`} act={vi.fn(async () => true)} busy={false} onClose={none} />);
    expect(screen.getByText(/“Chat b” was opened without Connect.*before you link it: closing it later ends the link/)).toBeTruthy();
    expect(screen.queryByText(/“Chat a” was opened/)).toBeNull();
    r.unmount();
    const { user } = show(room({ nodes }));
    await user.click(press(/“Chat a” and “Chat b”/));
    expect(screen.getByText(/then link it again: closing it ends this link/)).toBeTruthy();
  });
  it("says the same once its version is on trial", async () => {
    const tried = room({ nodes: [peer("a"), peer("b", { capable: false, ready: false, version: "9.9", trialAvailable: true }), peer("c"), peer("d")], trials: { Claude: "9.9" } });
    const r = renderUi(<NewLinkSheet state={tried} from="a" to="b" name={(id) => `Chat ${id}`} act={vi.fn(async () => true)} busy={false} onClose={none} />);
    expect(screen.getByText(/was opened before the trial of its version/)).toBeTruthy();
    r.unmount();
    const { user } = show(tried);
    await user.click(press(/“Chat a” and “Chat b”/));
    expect(screen.getByText(/A chat you open now can use the trial.*closing it ends this link/)).toBeTruthy();
  });
});
