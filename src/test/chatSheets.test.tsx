// What the ⋯ of a tile opens on the Map: its role, Timed listening, and the
// permission to wake a team made by hand. The same actions as Connect's panel.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ListenSheet, RoleSheet, WakeSheet } from "../components/wallPage/ChatSheets";
import type { ConnectAction, ConnectState, Edge, Peer } from "../lib/connectIpc";
import { listeningInstructions } from "../lib/connectListening";
import { listensTo } from "../lib/wallLinks";
import { renderUi, screen, waitFor } from "./render";

const act = vi.fn(async (_: ConnectAction) => true), onClose = vi.fn(), onFocus = vi.fn();
beforeEach(() => vi.clearAllMocks());
const peer = (id: string, extra: Partial<Peer> = {}) => ({ id, pty: id, provider: id === "c" ? "Codex" : "Claude", ready: true, capable: true, paused: false, ...extra }) as Peer;
const edge = (from: string, to: string, extra: Partial<Edge> = {}) => ({ id: `${from}-${to}`, from, to, both: true, topic: "t", paused: false, delegate: null, ...extra }) as Edge;
const room = (extra: Partial<ConnectState> = {}) => ({ enabled: true, paused: false, version: 1, nodes: [peer("a"), peer("b"), peer("c")], edges: [edge("a", "c"), edge("c", "b", { both: false })], items: [], ...extra }) as ConnectState;
const its = (state = room()) => ({ state, act, onClose, busy: false, name: (id: string) => `Chat ${id}` });
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("the role of a chat", () => {
  it("is saved, and taken away when it is emptied", async () => {
    const { user, unmount } = renderUi(<RoleSheet {...its()} peer={peer("a")} />);
    expect(button("Save").disabled).toBe(true);
    await user.type(screen.getByRole("textbox", { name: "What is it here for?" }), " Checks words {Enter}");
    expect(act).toHaveBeenCalledWith({ op: "role", id: "a", role: "Checks words" });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    unmount();
    const two = renderUi(<RoleSheet {...its()} peer={peer("a", { role: "Old" })} />);
    await two.user.clear(screen.getByRole("textbox"));
    await two.user.click(button("Save"));
    expect(act).toHaveBeenLastCalledWith({ op: "role", id: "a", role: null });
  });
  it("counts bytes, as Connect does", async () => {
    const { user } = renderUi(<RoleSheet {...its()} peer={peer("a")} />);
    await user.click(screen.getByRole("textbox"));
    await user.paste("è".repeat(100));
    expect(screen.getByRole("alert").textContent).toBe("This role is too long. Shorten it.");
    expect(button("Save").disabled).toBe(true);
  });
});

describe("Timed listening", () => {
  it("is offered only to a ready Codex chat somebody can write to", () => {
    expect(listensTo(room(), "c")).toEqual(["a"]);
    expect(listensTo(room(), "a")).toEqual([]);
    expect(listensTo(room({ paused: true }), "c")).toEqual([]);
    expect(listensTo(room({ edges: [edge("a", "c", { paused: true })] }), "c")).toEqual([]);
    expect(listensTo(room({ nodes: [peer("a", { ready: false }), peer("c")] }), "c")).toEqual([]);
  });
  it("starts with a press, then asks for the message in the chat", async () => {
    const one = renderUi(<ListenSheet {...its()} peer={peer("c")} onFocus={onFocus} />);
    expect(screen.getByText(/It waits for messages from “Chat a”: up to 6, for 35 minutes/)).toBeTruthy();
    await one.user.click(button("Let it listen"));
    expect(act).toHaveBeenCalledWith({ op: "standby", id: "c", enabled: true });
    one.unmount();
    const state = room({ standby: { c: { until: Date.now() + 60_000, remaining: 6, started: false, waiting: false, sources: ["a"] } } });
    const two = renderUi(<ListenSheet {...its(state)} peer={peer("c")} onFocus={onFocus} />);
    await two.user.click(button("Copy the message"));
    expect(await navigator.clipboard.readText()).toBe(listeningInstructions);
    await two.user.click(button("Stop listening"));
    expect(act).toHaveBeenLastCalledWith({ op: "standby", id: "c", enabled: false });
    await two.user.click(button("Open the chat"));
    expect(onFocus).toHaveBeenCalledWith(["c"]);
  });
  it("isn't started twice", () => {
    renderUi(<ListenSheet {...its(room({ listening: ["c"] }))} peer={peer("c")} onFocus={onFocus} />);
    expect(button("Let it listen").disabled).toBe(true);
  });
});

describe("waking the stopped chats of a team", () => {
  it("is off until the press, with the limits the person chose", async () => {
    const { user } = renderUi(<WakeSheet {...its()} lead="a" />);
    expect(act).not.toHaveBeenCalled();
    await user.selectOptions(screen.getByRole("combobox", { name: "How many times" }), "6");
    await user.selectOptions(screen.getByRole("combobox", { name: "For how long" }), "4");
    await user.click(button("Allow"));
    expect(act).toHaveBeenCalledWith({ op: "allowWaking", id: "a", wakes: 6, hours: 4 });
  });
  it("says what is left, and stops", async () => {
    const { user } = renderUi(<WakeSheet {...its(room({ waking: { a: { left: 2, of: 3, until: Date.now() + 60_000, stopped: null } } }))} lead="a" />);
    expect(screen.getByText(/2 of 3 wakes left/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    await user.click(button("Stop waking them"));
    expect(act).toHaveBeenCalledWith({ op: "stopWaking", id: "a" });
  });
});
