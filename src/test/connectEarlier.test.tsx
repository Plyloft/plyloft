import { describe, expect, it, vi } from "vitest";
import { Earlier, WorkTrouble } from "../components/connect/Earlier";
import type { GraphNode } from "../components/connect/Graph";
import type { ConnectState, KeptTask, Proposal } from "../lib/connectIpc";
import { connectRows } from "../store/connectAttention";
import { waitingWords } from "../lib/needsYou";
import { renderUi, screen, within } from "./render";

const node = (id: string, name: string): GraphNode => ({
  id, name, provider: "Codex", account: "", status: "Connected", detail: "", paused: false, ready: true, sessionNumber: 2,
});
const task = (id: string, extra: Partial<KeptTask> = {}): KeptTask => ({
  id, from: { id: null, name: "Lead", provider: "Claude" }, to: { id: "d", name: null, provider: "Codex" },
  text: "Task " + id, state: "toResume", received: false, created: 1, at: 1, report: null, facts: null, needs: null, ...extra,
});
const proposal: Proposal = {
  id: "p", from: "p", who: { name: null, provider: "Claude" }, at: 5, stage: "open", cleaned: false,
  cards: [{ id: "c", title: "First", text: "Do it", area: null, created: false }],
};
const room = (extra: Partial<ConnectState>): ConnectState => ({
  enabled: true, paused: false, version: 1, nodes: [], edges: [], items: [], ...extra,
});
const show = (state: ConnectState) => {
  const p = { state, nodes: [node("d", "Tests")], act: vi.fn(async () => true), busy: false, onReview: vi.fn() };
  return { p, ...renderUi(<Earlier {...p} />) };
};
const row = (text: string) => within(screen.getByText(text).closest("li")!);

describe("what is left of the last time", () => {
  it("shows nothing when nothing is left", () => {
    show(room({ before: [], proposals: [{ ...proposal, who: null }] }));
    expect(screen.queryByRole("region")).toBeNull();
  });

  it.each(["on", "paused"])("leaves out what a team has in hand: the team is %s", (state) => {
    const run = { state, slots: [], after: [{ task: "ours", now: null }] } as unknown as ConnectState["run"];
    show(room({ run, before: [task("ours", { needs: "chats" }), task("other")] }));
    expect(screen.queryByText("Task ours")).toBeNull();
    expect(screen.getByText("Task other")).toBeTruthy();
  });

  it("leaves out one that waits for a place of the team, and shows it when the team went on without that place", () => {
    const run = { state: "on", slots: [{ slot: "w1" }], after: [] } as unknown as ConnectState["run"];
    show(room({ run, before: [task("ours", { needs: "chats", slot: "w1" }), task("left", { needs: "chats", slot: null })] }));
    expect(screen.queryByText("Task ours")).toBeNull();
    expect(screen.getByText("Task left")).toBeTruthy();
  });

  it("sends no setup message to a chat that has no tools", () => {
    const manual = { id: "d", pty: "p", account: null, cwd: "/x", provider: "Codex", ready: false, capable: false, paused: false };
    show(room({ nodes: [manual], before: [task("closed", { needs: "chats" })] }));
    expect(row("Task closed").getByText(/Open without Connect\? Close it, then choose New → Resume… to reopen it/)).toBeTruthy();
    expect(screen.queryByText(/setup message/)).toBeNull();
  });

  it("resumes one task on its own press, and says what is missing first", async () => {
    const { p, user } = show(room({ before: [
      task("done", { state: "completed", report: "It works" }), task("ready"),
      task("closed", { needs: "chats" }), task("unlinked", { needs: "links" }), task("lost", { needs: "unknown" }),
    ] }));
    expect(p.act).not.toHaveBeenCalled();
    expect(row("Task ready").getByText("Lead → #2 Tests")).toBeTruthy();
    expect(row("Task closed").getByText(/Open Lead again first\. Already open\? Send it the setup message/)).toBeTruthy();
    expect((row("Task closed").getByRole("button", { name: /^Resume/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((row("Task unlinked").getByRole("button", { name: /^Resume/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(row("Task lost").queryByRole("button", { name: /^Resume/ })).toBeNull();
    expect(row("Task done").queryByRole("button", { name: /^Resume/ })).toBeNull();
    expect(row("Task done").getByText("It works")).toBeTruthy();
    await user.click(row("Task ready").getByRole("button", { name: "Resume: Task ready" }));
    expect(p.act).toHaveBeenCalledExactlyOnceWith({ op: "resumeTask", id: "ready" });
    await user.click(row("Task done").getByRole("button", { name: "Remove: Task done" }));
    expect(p.act).toHaveBeenLastCalledWith({ op: "dropTask", id: "done" });
  });

  it("clears all the finished ones at once", async () => {
    const { p, user } = show(room({ before: [task("a", { state: "completed" }), task("b", { state: "expired" })] }));
    await user.click(screen.getByRole("button", { name: "Remove finished tasks" }));
    expect(p.act).toHaveBeenCalledExactlyOnceWith({ op: "dropTask", id: "*" });
  });

  it("reviews a proposal whose chat isn't here, from Connect and from the Inbox", async () => {
    const state = room({ proposals: [proposal] });
    const { p, user } = show(state);
    expect(screen.getByText("Claude chat")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Review: Proposes 1 card" }));
    expect(p.onReview).toHaveBeenCalledExactlyOnceWith("p");
    const [waits] = connectRows("w", [], new Map(), 10, new Set(), state.proposals);
    expect(waitingWords(waits)).toEqual({ title: "Connect · Proposes 1 card", detail: "Claude chat" });
    // One whose chat only isn't shown yet stays out, as before.
    expect(connectRows("w", [], new Map(), 10, new Set(), [{ ...proposal, who: null }])).toEqual([]);
  });
});

describe("a file that couldn't be read", () => {
  it.each([
    ["damaged", "x.unreadable-1", /The file is kept as x\.unreadable-1 in Plyloft’s app data for 30 days/],
    ["partly", "x.unreadable-1", /A copy of the whole file is kept as x\.unreadable-1/],
    ["newer", null, /A newer Plyloft saved/],
    ["unread", null, /couldn’t open/],
  ] as const)("says it, %s, until the person dismisses it", async (why, file, words) => {
    const act = vi.fn(async () => true);
    const { user } = renderUi(<WorkTrouble state={room({ enabled: false, trouble: { why, file } })} act={act} busy={false} />);
    expect(screen.getByRole("status").textContent).toMatch(words);
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(act).toHaveBeenCalledExactlyOnceWith({ op: "dismissTrouble" });
  });
  it.each([
    ["damaged", "r.unreadable-1", /couldn’t read the team of last time, so it can’t be resumed\. The file is kept as r\.unreadable-1/],
    ["partly", "r.unreadable-1", /is missing here\. A copy of the whole file is kept as r\.unreadable-1/],
    ["newer", null, /A newer Plyloft saved the team/],
    ["unread", null, /couldn’t open the team/],
  ] as const)("says it of a team too, %s", (why, file, words) => {
    renderUi(<WorkTrouble state={room({ enabled: false, runTrouble: { why, file } })} act={vi.fn(async () => true)} busy={false} />);
    expect(screen.getByRole("status").textContent).toMatch(words);
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
});
