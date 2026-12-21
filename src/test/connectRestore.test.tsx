import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectRestore } from "../components/connect/Restore";
import type { GraphNode } from "../components/connect/Graph";
import type { ConnectAction, ConnectState } from "../lib/connectIpc";
import { discardPreviousLinks, rememberPreviousLinks, useConnectRestores } from "../store/connectRestore";
import type { Tile } from "../store/tileStore";
import { renderUi, screen, waitFor } from "./render";

const nodes: GraphNode[] = [
  { id: "new", name: "Coordinator", provider: "Claude", account: "Work", ready: true, paused: false, status: "Ready", detail: "" },
  { id: "d", name: "Builder", provider: "Codex", account: "", ready: true, paused: false, status: "Ready", detail: "" },
  { id: "f", name: "Reviewer", provider: "Claude", account: "Main", ready: true, paused: false, status: "Ready", detail: "" },
];
const state: ConnectState = {
  enabled: true, paused: false, version: 5, edges: [], items: [],
  nodes: nodes.map((n) => ({ id: n.id, pty: `pty-${n.id}`, account: n.id === "new" ? "work" : null, cwd: "/project", provider: n.provider, capable: true, ready: true, paused: false })),
  restores: [{ id: "offer", source: "old", target: { id: "new" }, links: [
    { id: "old-d", counterpart: "d", outgoing: false, both: true, topic: "Integration" },
    { id: "old-f", counterpart: "f", outgoing: true, both: false, topic: "Review" },
  ] }],
};
const tile = { id: "tile-new", ptyId: "pty-new", workspaceId: "ws", account: "work", status: "running", pendingClose: false } as Tile;

function props(overrides: Partial<React.ComponentProps<typeof ConnectRestore>> = {}) {
  return { ws: "ws", state, nodes, tiles: [tile], act: vi.fn(async () => true), busy: false, ...overrides };
}
function associate() {
  useConnectRestores.getState().associate(tile.id, "ws", "offer", "work");
}
afterEach(() => useConnectRestores.setState({ byTile: {} }));

describe("previous Connect links after Continue on", () => {
  it("previews the original directions and topics and restores only on the explicit press", async () => {
    associate();
    const p = props();
    const { user } = renderUi(<ConnectRestore {...p} />);
    expect(screen.getByText("Builder ↔ Coordinator · Work")).toBeTruthy();
    expect(screen.getByText("Coordinator · Work → Reviewer · Main")).toBeTruthy();
    expect(screen.getByText("Integration")).toBeTruthy();
    expect(screen.getByText("Review")).toBeTruthy();
    expect(p.act).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Restore links" }));
    expect(p.act).toHaveBeenCalledExactlyOnceWith({ op: "restoreLinks", id: "offer", target: "new" });
    expect(screen.queryByRole("region", { name: "Previous links" })).toBeNull();
  });

  it("holds the explicit button until the copy is verified, and dismisses without restoring", async () => {
    associate();
    const p = props({ state: { ...state, nodes: state.nodes.map((n) => n.id === "new" ? { ...n, pending_resume: true } : n) } });
    const { user } = renderUi(<ConnectRestore {...p} />);
    expect((screen.getByRole("button", { name: "Restore links" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(p.act).toHaveBeenCalledExactlyOnceWith({ op: "dismissRestore", id: "offer" });
  });

  it.each([
    { state: { ...state, enabled: false } },
    { state: { ...state, paused: true } },
    { tiles: [{ ...tile, ptyId: "different" }] },
    { tiles: [{ ...tile, id: "different" }] },
    { nodes: nodes.filter((n) => n.id !== "f") },
    { state: { ...state, nodes: state.nodes.map((n) => ({ ...n, account: "different" })) } },
  ])("hides incomplete or stale previews %#", (overrides) => {
    associate();
    const p = props(overrides);
    renderUi(<ConnectRestore {...p} />);
    expect(screen.queryByRole("button", { name: "Restore links" })).toBeNull();
    expect(p.act).not.toHaveBeenCalled();
  });
});


describe("abandoning a previous links offer", () => {
  const before = { ...state, restores: [], edges: [{ id: "old-d", from: "new", to: "d", both: true, paused: false, topic: "Integration", delegate: null }] };
  const captured = { ...before, version: 6, restores: [{ ...state.restores![0], source: "new", target: null }] };

  it("a late room read after capture is aborted cannot create an offer", async () => {
    let release: (room: ConnectState) => void = () => {};
    const r = renderUi(<div />, { fixtures: {
      connect_control: () => new Promise<ConnectState>((resolve) => { release = resolve; }),
    } });
    const abort = new AbortController();
    const remember = rememberPreviousLinks(tile, null, abort.signal);
    await waitFor(() => expect(r.tauri.callsOf("connect_control")).toHaveLength(1));
    abort.abort();
    release(before);
    await expect(remember).resolves.toBeNull();
    expect(r.tauri.callsOf("connect_control")).toHaveLength(1);
  });

  it("discards only the captured offer when its answer arrives late", async () => {
    const abort = new AbortController();
    let room: ConnectState = before;
    let release: (value: ConnectState) => void = () => {};
    const r = renderUi(<div />, { fixtures: {
      connect_control: ({ action }: { action: ConnectAction }) => {
        if (action.op === "view") return room;
        if (action.op === "rememberLinks") return new Promise<ConnectState>((resolve) => { release = resolve; });
        if (action.op === "dismissRestore") {
          room = { ...room, restores: (room.restores ?? []).filter((offer) => offer.id !== action.id) };
          return room;
        }
        throw new Error("Unexpected Connect action");
      },
    } });
    const remember = rememberPreviousLinks(tile, null, abort.signal);
    await waitFor(() => expect(r.tauri.callsOf("connect_control")).toHaveLength(2));
    abort.abort();
    room = { ...captured, restores: [...captured.restores, { ...captured.restores[0], id: "another" }] };
    release(captured);
    await expect(remember).resolves.toBeNull();
    await waitFor(() => expect((room.restores ?? []).map((offer) => offer.id)).toEqual(["another"]));
  });

  it("rechecks the version when dismissal races with room activity", async () => {
    let room = captured;
    let attempts = 0;
    const r = renderUi(<div />, { fixtures: {
      connect_control: ({ action, version }: { action: ConnectAction; version: number | null }) => {
        if (action.op === "view") return room;
        if (action.op === "dismissRestore") {
          expect(version).toBe(room.version);
          attempts++;
          if (attempts === 1) {
            room = { ...room, version: room.version + 1 };
            return Promise.reject("Connect changed.");
          }
          room = { ...room, restores: [] };
          return room;
        }
        throw new Error("Unexpected Connect action");
      },
    } });
    await discardPreviousLinks("ws", "offer");
    expect(r.tauri.callsOf("connect_control").map((call) => call.args.version)).toEqual([null, 6, null, 7]);
    expect(room.restores).toHaveLength(0);
  });
});
