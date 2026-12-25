import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectPanel } from "../components/connect/Panel";
import { reviewOf } from "../components/connect/NextStep";
import type { ConnectState, Edge, Item, Peer } from "../lib/connectIpc";
import type { KanbanCard } from "../ipc";
import { setPlatformForTests } from "../lib/platform";
import { useKanban } from "../store/kanbanStore";
import { resetVerifyForTests } from "../store/verifyStore";
import { renderUi, screen, waitFor, within } from "./render";

const peer = (id: string, extra: Partial<Peer> = {}): Peer => ({
  id, pty: `pty-${id}`, provider: "Codex", account: null, cwd: "/p", ready: true, capable: true, paused: false, ...extra,
});
const edge = (from: string, to: string, extra: Partial<Edge> = {}): Edge =>
  ({ id: from + to, from, to, both: true, topic: "Team work", paused: false, delegate: null, tasksTo: null, ...extra });
const task = (extra: Partial<Item> = {}): Item => ({
  id: "t", from: "a", to: ["d"], text: "Fix the totals", revision: "", kind: "task", status: "completed", reviews: [], received: ["d"], created: 1, delegated: false,
  facts: { folder: "p", branch: "main", commit: "abc1234", change: "seen", files: 2, uncommitted: 0, sameAs: [], others: 0 } as unknown as Item["facts"], ...extra,
});
const room = (extra: Partial<ConnectState> = {}): ConnectState => ({
  enabled: true, paused: false, version: 1, items: [task()],
  nodes: [peer("a", { orchestrator: true, provider: "Claude" }), peer("d", { cwd: "/copies/one/src" }), peer("r")],
  edges: [edge("a", "d", { tasksTo: "d" }), edge("d", "r")], ...extra,
});
const card = { id: "c1", workspaceId: "w", title: "Totals", worktreePath: "/copies/one", archived: false, columnId: "inProgress", verifyStatus: "none", verifyHistory: [] } as unknown as KanbanCard;
const show = (state: ConnectState, act = vi.fn(async () => true)) => {
  const names: Record<string, string> = { a: "Lead", d: "Docs", r: "Second look" };
  const nodes = state.nodes.map((p) => ({ id: p.id, name: names[p.id], provider: p.provider, status: "" }));
  const r = renderUi(<ConnectPanel ws="w" state={state} nodes={nodes as never} selected={null} selectedEdge={null} draft={null} messageSelection={1} reveal={{ request: "t" }}
    onSelect={() => {}} onEdge={() => {}} onDraft={() => {}} onFocus={() => {}} act={act} busy={false} />, {
    fixtures: { verify_start: () => "run", verify_status: () => null, verify_list_inflight: () => [] },
  });
  return { ...r, act };
};
afterEach(() => {
  setPlatformForTests(null);
  resetVerifyForTests();
  useKanban.setState({ byWorkspace: {} } as never);
});

describe("after a task reported completed", () => {
  it("fills in a review request, and sends it only on the person's press", async () => {
    const r = show(room());
    const next = within(await screen.findByRole("group", { name: "Next step" }));
    await r.user.click(next.getByRole("button", { name: "Ask for a review" }));
    expect(r.act).not.toHaveBeenCalled();
    await r.user.click(next.getByRole("button", { name: "Request reviews" }));
    expect(r.act).toHaveBeenCalledWith({ op: "post", from: "d", to: ["r"], text: "Review the result of this task:\nFix the totals", revision: "abc1234", ask: true });
    await waitFor(() => expect(next.queryByRole("button", { name: "Request reviews" })).toBeNull());
  });

  it("chooses a reviewer only when there is no choice", () => {
    expect(reviewOf(room({ edges: [edge("a", "d")] }), task())?.to).toEqual(["a"]);
    expect(reviewOf(room({ edges: [edge("a", "d"), edge("d", "r"), edge("x", "d")] }), task())?.to).toEqual([]);
    expect(reviewOf(room({ edges: [edge("a", "d", { paused: true })] }), task())).toBeNull();
    expect(reviewOf(room({ edges: [edge("a", "d", { both: false })] }), task())).toBeNull();
    expect(reviewOf(room({ nodes: [peer("a")] }), task())).toBeNull();
  });

  it.each([[2, "2 files aren’t committed"], [null, "can’t tell whether everything is committed"]])("leaves the commit empty when it doesn't hold all of the work (%s)", async (uncommitted, words) => {
    const item = task({ facts: { ...task().facts!, uncommitted } });
    expect(reviewOf(room(), item)?.revision).toBe("");
    const r = show(room({ items: [item] }));
    const next = within(await screen.findByRole("group", { name: "Next step" }));
    await r.user.click(next.getByRole("button", { name: "Ask for a review" }));
    expect((next.getByLabelText("Exact revision") as HTMLInputElement).value).toBe("");
    expect(next.getByText(new RegExp(words))).toBeTruthy();
    expect((next.getByRole("button", { name: "Request reviews" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("doesn't open a request that a link with GitHub checks would refuse", async () => {
    const rule = { repo: "o/r", check: "ci" } as never;
    const only = room({ edges: [edge("a", "d", { tasksTo: "d", requirements: [rule] })] });
    expect(reviewOf(only, task())).toBeNull();
    expect(reviewOf(room({ edges: [edge("a", "d", { requirements: [rule] }), edge("d", "r")] }), task())?.to).toEqual(["r"]);
    show(only);
    const next = within(await screen.findByRole("group", { name: "Next step" }));
    expect((next.getByRole("button", { name: "Ask for a review" }) as HTMLButtonElement).disabled).toBe(true);
    expect(next.getByText(/needs GitHub checks/)).toBeTruthy();
  });

  it("runs the checks of the card whose copy the chat works in", async () => {
    useKanban.setState({ byWorkspace: { w: { cards: [card] } } } as never);
    const r = show(room());
    const next = within(await screen.findByRole("group", { name: "Next step" }));
    expect(r.tauri.callsOf("verify_start")).toEqual([]);
    await r.user.click(next.getByRole("button", { name: "Run the checks" }));
    expect(r.tauri.callsOf("verify_start").map((c) => c.args)).toEqual([{ request: { workspaceId: "w", cardId: "c1" } }]);
  });

  it("says why there are no checks to run without a card", async () => {
    useKanban.setState({ byWorkspace: { w: { cards: [{ ...card, worktreePath: "/copies/other" }] } } } as never);
    show(room());
    const next = within(await screen.findByRole("group", { name: "Next step" }));
    expect(next.queryByRole("button", { name: "Run the checks" })).toBeNull();
    expect(next.getByText(/Plyloft runs checks only for a card/)).toBeTruthy();
  });

  it("offers nothing on a task that is not completed", () => {
    show(room({ items: [task({ status: "accepted" })] }));
    expect(screen.queryByRole("group", { name: "Next step" })).toBeNull();
  });
});
