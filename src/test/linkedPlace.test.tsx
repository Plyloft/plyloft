// Where the linked chats are shown, as Connect itself decides it.
import { afterEach, beforeEach, expect, it } from "vitest";
import { useConnect } from "../components/connect/Workspace";
import { forgetConnectPage, keepDraft, keptDraft } from "../store/connectDrafts";
import { useContinueOn } from "../store/continueOnActions";
import { useSettings } from "../store/settingsStore";
import { openTeamMap } from "../store/wallCopies";
import { askConnectOn, showPairs, useWallLink } from "../store/wallLink";
import { noteWallMapPlace, showMapMessages, showWallMap } from "../store/wallMap";
import type { Tile } from "../store/tileStore";
import { act, renderUi, screen, waitFor } from "./render";

const base = { enabled: true, paused: false, version: 7, nodes: [], edges: [], items: [] };
const chat = (name: string) => ({ id: null, name, provider: "Claude", role: null, orchestrator: false, state: "missing" });
const team = { chats: [chat("News"), chat("Prices")], links: [{ from: 0, to: 1, both: true, topic: "The prices", tasksTo: null, state: "waiting" }] };
function H({ tiles = [] }: { tiles?: Tile[] }) {
  return <>{useConnect("a", tiles, () => {}).sheet}</>;
}
let place: HTMLElement;
beforeEach(() => {
  place = document.body.appendChild(document.createElement("div"));
  useSettings.setState((s) => ({ settings: { ...s.settings, behavior: { ...s.settings?.behavior, wall: true } } }) as never);
  noteWallMapPlace("a", place);
});
afterEach(() => { forgetConnectPage("a"); noteWallMapPlace("a", null); place.remove(); });
const open = (state: object | (() => object), tiles?: Tile[]) => { const r = renderUi(<H tiles={tiles} />, { fixtures: { connect_control: typeof state === "function" ? state as never : () => state } }); r.tauri.allowUnhandled(); return r; };

it("offers the links of last time there, with none linked yet", async () => {
  open({ ...base, team });
  await waitFor(() => expect(screen.getByText("Recreate the links from last time?")).toBeTruthy());
  expect(screen.getByText("No chats are linked now.")).toBeTruthy();
  expect(screen.getByText(/^Resume a missing chat from its tile on the Wall/)).toBeTruthy();
});
it("has no place for an offer whose terminal isn't here", async () => {
  const r = open({ ...base, restores: [{ id: "o", target: null, links: [] }] });
  await waitFor(() => expect(r.tauri.callsOf("connect_control").length).toBeGreaterThan(0));
  expect(screen.queryByText("No chats are linked now.")).toBeNull();
});
it("a team's Map opens on the team, also after two chats were linked", () => {
  showPairs("a", true);
  openTeamMap("a");
  expect(useWallLink.getState().pairs.a).toBe(false);
});
const tile = { id: "t1", ptyId: "p1", workspaceId: "a", kind: "claude", label: "News", cwd: "/p", status: "running", pendingClose: false } as unknown as Tile;
const other = { ...tile, id: "t2", ptyId: "p2", label: "Prices" } as Tile;
const peer = (id: string, pty: string) => ({ id, pty, provider: "Claude", account: null, cwd: "/p", ready: true, capable: true, paused: false });
const edge = { id: "e", from: "x", to: "y", both: true, topic: "The prices", paused: false, delegate: null };
it("says which chat left its links, and how to link it again", async () => {
  let state: object = { ...base, nodes: [peer("x", "p1"), peer("y", "p2")], edges: [edge] };
  open(() => state, [tile, other]);
  await waitFor(() => expect(screen.getByText("1 pair of chats is linked.")).toBeTruthy());
  state = { ...base, version: 8, nodes: [peer("y", "p2")], left: ["p1"] };
  await waitFor(() => expect(screen.getByText(/“News” went on to another conversation, so its links are closed/)).toBeTruthy(), { timeout: 8000 });
  expect(screen.getByRole("button", { name: "Open the chat" })).toBeTruthy();
}, 12_000);
it("says nothing of one that leaves and never had a link", async () => {
  const r = open({ ...base, left: ["p1"] }, [tile]);
  await waitFor(() => expect(r.tauri.callsOf("connect_control").length).toBeGreaterThan(0));
  await act(async () => {});
  expect([screen.queryByText(/went on to another conversation/), screen.queryByText("No chats are linked now.")]).toEqual([null, null]);
});
it("says that an account switch failed, with no link left", async () => {
  act(() => useContinueOn.setState({ byTile: { t1: { failed: true } } } as never));
  open(base, [tile]);
  await waitFor(() => expect(screen.getByText(/the account switch failed. Open the chat/)).toBeTruthy());
  act(() => useContinueOn.setState({ byTile: {} }));
});
it("has last time's tasks to resume, with no links kept, and what couldn't be read", async () => {
  const end = { id: null, name: "News", provider: "Claude" };
  const r = open({ ...base, before: [{ id: "k", from: end, to: end, text: "Write the news", state: "toResume", received: true, created: 1, at: 1, report: null, facts: null, needs: "chats" }] });
  await waitFor(() => expect(screen.getByText("Write the news")).toBeTruthy());
  expect(screen.getByText(/To resume/)).toBeTruthy();
  r.unmount();
  open({ ...base, enabled: false, trouble: { file: "x", why: "damaged" } });
  await waitFor(() => expect(screen.getByText(/couldn’t read the tasks and proposed cards of last time/)).toBeTruthy());
});
it("turns on from what the Wall says after a restart, once", async () => {
  const r = open({ ...base, enabled: false, team });
  await waitFor(() => expect(r.tauri.callsOf("connect_control").length).toBe(1));
  act(() => askConnectOn("a"));
  await waitFor(() => expect(r.tauri.callsOf("connect_control").filter((c) => JSON.stringify(c.args).includes('"enable"'))).toHaveLength(1));
});
it("says why it didn't turn on, where it can be tried again", async () => {
  const r = open(((args: { action: { op: string } }) => { if (args.action.op === "enable") throw "Another Plyloft has it."; return { ...base, enabled: false, team }; }) as never);
  await waitFor(() => expect(r.tauri.callsOf("connect_control").length).toBe(1));
  act(() => askConnectOn("a"));
  const sheet = await screen.findByRole("dialog", { name: "Link which chat?" });
  expect(sheet.textContent).toContain("Another Plyloft has it.");
  expect(screen.getByRole("button", { name: "Turn on Connect" })).toBeTruthy();
});
it.each([
  ["the Wall's tiles", () => { showWallMap("a", false); noteWallMapPlace("a", null); }, () => showWallMap("a", true)],
  ["the Board", () => noteWallMapPlace("a", null), () => {}],
])("keeps a message half written in the messages over a visit to %s", async (_, leave, back) => {
  const r = open({ ...base, nodes: [peer("x", "p1"), peer("y", "p2")], edges: [edge] }, [tile, other]);
  await waitFor(() => expect(screen.getByText("1 pair of chats is linked.")).toBeTruthy());
  act(() => { showWallMap("a", true); showMapMessages("a"); });
  await r.user.click(screen.getByRole("button", { name: /^Messages/ }));
  await r.user.selectOptions(screen.getByRole("combobox", { name: "From session" }), "x");
  await r.user.click(screen.getByRole("checkbox", { name: /Prices/ }));
  await r.user.type(screen.getByRole("textbox", { name: "Message" }), "half a sentence");
  act(leave);
  expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
  act(() => { back(); noteWallMapPlace("a", place); });
  act(() => showMapMessages("a"));
  expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe("half a sentence");
  expect((screen.getByRole("checkbox", { name: /Prices/ }) as HTMLInputElement).checked).toBe(true);
  expect(r.tauri.callsOf("connect_control").some((c) => JSON.stringify(c.args).includes('"post"'))).toBe(false);
});
it("a kept message loses who can't get it any more, keeps its words, and goes once sent", async () => {
  const chats = [peer("x", "p1"), peer("y", "p2")];
  keepDraft("a", { from: "x", to: ["y"], ask: false, text: "half a sentence", revision: "" });
  const show = async (edges: object[]) => {
    const r = open({ ...base, nodes: chats, edges, team }, [tile, other]);
    await waitFor(() => expect(screen.getByRole("heading", { level: 2 })).toBeTruthy());
    act(() => { showWallMap("a", true); showMapMessages("a"); });
    if (!screen.queryByRole("textbox", { name: "Message" })) await r.user.click(screen.getByRole("button", { name: /^Messages/ }));
    return r;
  };
  const field = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
  const first = await show([]);
  expect([field().value, (screen.getByRole("button", { name: "Post message" }) as HTMLButtonElement).disabled]).toEqual(["half a sentence", true]);
  first.unmount();
  keepDraft("a", { from: "x", to: ["y"], ask: false, text: "half a sentence", revision: "" });
  const r = await show([edge]);
  await r.user.click(screen.getByRole("button", { name: "Post message" }));
  await waitFor(() => expect(field().value).toBe(""));
  expect(keptDraft("a")).toBeUndefined();
});

it.each([true, false])("a message on its way isn't offered again when its page comes back (sent: %s)", async (sent) => {
  keepDraft("a", { from: "x", to: ["y"], ask: false, text: "half a sentence", revision: "" });
  const r = open({ ...base, nodes: [peer("x", "p1"), peer("y", "p2")], edges: [edge] }, [tile, other]);
  await waitFor(() => expect(screen.getByText("1 pair of chats is linked.")).toBeTruthy());
  act(() => { showWallMap("a", true); showMapMessages("a"); });
  if (!screen.queryByRole("textbox", { name: "Message" })) await r.user.click(screen.getByRole("button", { name: /^Messages/ }));
  const state = await r.tauri.callsOf("connect_control").length;
  let answer = () => {};
  r.tauri.fixture("connect_control", (args: Record<string, unknown>) => JSON.stringify(args).includes('"post"')
    ? new Promise((yes, no) => { answer = () => (sent ? yes({ ...base, nodes: [peer("x", "p1"), peer("y", "p2")], edges: [edge] }) : no("It couldn't be sent.")); })
    : { ...base, nodes: [peer("x", "p1"), peer("y", "p2")], edges: [edge] });
  await r.user.click(screen.getByRole("button", { name: "Post message" }));
  await waitFor(() => expect(r.tauri.callsOf("connect_control").length).toBeGreaterThan(state));
  const away = () => act(() => noteWallMapPlace("a", null)), back = () => act(() => noteWallMapPlace("a", place));
  away();
  back();
  expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe("");
  away();
  await act(async () => { answer(); await new Promise((go) => setTimeout(go, 0)); });
  back();
  // One that didn't go out is there to send again.
  expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe(sent ? "" : "half a sentence");
});
