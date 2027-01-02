import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectState, TeamRun } from "../lib/connectIpc";
import { copyShown, doneName, endedNames } from "../lib/teamCopyNames";
import { useConnectView } from "../store/connectView";
import { useCopies } from "../store/copiesStore";
import { useSettings } from "../store/settingsStore";
import { nameEndedTeam } from "../store/teamCopyNames";
import { useTiles } from "../store/tileStore";
import { DEFAULT_SETTINGS } from "../lib/settingsShape";
import { connectName } from "../components/connect/Workspace";
import { teamNameNow } from "../store/teamNames";
import { startTileTitles } from "../store/tileTitles";
import { tauri } from "./tauri";

const slot = (id: string, part: string, extra = {}) => ({ slot: id, provider: "Claude", part, role: null, byLead: false, copyId: `c-${id}`, place: "copies", state: "on", why: null, pty: `pty-${id}`, chat: `chat-${id}`, ...extra });
const team = (extra = {}) => ({
  id: "eeb153aa", state: "on", goal: "Two short files\nin the folder", startedAt: 1, ready: true, look: [], limits: {}, used: {}, place: "copies", checks: false,
  slots: [slot("lead", "lead", { copyId: null }), slot("a", "worker"), slot("b", "worker"), slot("r", "reviewer")],
  after: [["t1", "a"], ["t2", "b"]].map(([task, at]) => ({ task, slot: at, round: 0, stage: "done", now: null, base: null, commit: null, checks: null, notRun: [], checksOk: null, review: "approve", resumed: false, told: true })),
  ...extra,
}) as unknown as TeamRun;
const item = (id: string, to: string, text: string) => ({ id, from: "chat-lead", to: [to], text, kind: "task", status: "completed", created: 1, reviews: [], received: [] });
const items = [item("t1", "chat-a", "ALPHA.md\nWrite one line."), item("t2", "chat-b", "BETA.md")] as unknown as ConnectState["items"];
const state = { items, before: [], nodes: [] } as unknown as ConnectState;
const copy = (id: string, n: number, name = `Team eeb153 Claude ${n}`) => ({ id, name, path: `/p/.copies/${id}`, createdAt: new Date(2027, 0, 1, 14, 5).getTime(), state: "active" });

describe("what a team's chats are called when it is over", () => {
  const named = (run: TeamRun, taken: string[] = [], its = state) => [...endedNames(run, its, new Set(taken)).values()];
  it("is the place and the task it did, or the team where no task is known", () => {
    expect(named(team())).toEqual(["Planner · Two short files", "Worker 1 · ALPHA.md", "Worker 2 · BETA.md", "Reviewer · Two short files"]);
    expect(named(team({ after: [] }), [], { ...state, items: [] }).slice(1, 3)).toEqual(["Worker 1 · Two short files", "Worker 2 · Two short files"]);
  });
  it("says a task only where its text is known and it is done", () => {
    const run = team();
    expect(doneName(run, { ...state, items: [] }, run.slots[1])).toBe("Worker 1");
    run.after[0].stage = "working";
    expect(doneName(run, state, run.slots[1])).toBe("Worker 1");
    run.after = [...team().after, { ...team().after[1], slot: "a" }];
    expect(doneName(run, state, run.slots[1])).toBe("Worker 1 · ALPHA.md and 1 more");
  });
  it("tells two teams apart, also with the same tasks and the same goal", () => {
    const first = named(team()), second = named(team(), first), third = named(team(), [...first, ...second]);
    expect(second[1]).toBe("Worker 1 · ALPHA.md · Two short files");
    expect(new Set([...first, ...second, ...third]).size).toBe(12);
  });
  it("leaves out a chat the person named, and never is longer than Terminals keeps", () => {
    const run = team({ goal: "x".repeat(300), slots: [slot("lead", "lead"), slot("a", "worker", { called: "Prices" })] });
    expect([...endedNames(run, state, new Set()).keys()]).toEqual(["lead"]);
    const long = { ...state, items: [item("t1", "chat-a", "y".repeat(300))] as unknown as ConnectState["items"] };
    const one = named(team({ goal: "x".repeat(300) }), [], long), two = named(team({ goal: "x".repeat(300) }), one, long);
    expect(Math.max(...[...one, ...two].map((n) => [...n].length))).toBeLessThanOrEqual(60);
    expect(new Set([...one, ...two]).size).toBe(8);
  });
});

describe("what a copy of a team is shown as", () => {
  const row = (title: string, titleSource: "user" | "cli", startedAt = 1, teamName?: string) => ({ cwd: "/p/.copies/c-a", title, titleSource, startedAt, teamName });
  it("is its chat: in the team, open, or in the record", () => {
    const its = copy("c-a", 2);
    expect(copyShown(its, team(), [], [])).toBe("Worker 1");
    expect(copyShown(its, null, [{ cwd: "/p/.copies/c-a/src", label: "Worker 1 · ALPHA.md" }], [row("Old", "user")])).toBe("Worker 1 · ALPHA.md");
    expect(copyShown(its, null, [], [row("Old", "user"), row("Its title", "cli", 2, "Worker 1 · ALPHA.md"), row("After a clear", "cli", 3)])).toBe("Worker 1 · ALPHA.md");
  });
  it("never guesses the place, and leaves the person's copies alone", () => {
    expect(copyShown(copy("c-a", 2), null, [], [row("A title", "cli")])).toBe("Claude 2 · team of 1 Jan, 14:05");
    expect(copyShown(copy("c-ab", 2), null, [{ cwd: "/p/.copies/c-abc", label: "Other" }], [])).toMatch(/^Claude 2/);
    expect(copyShown(copy("c-x", 1, "Team page"), null, [], [row("Old", "user")])).toBe("Team page");
  });
});

describe("the end of a team", () => {
  const tile = (id: string, extra = {}) => ({ id, workspaceId: "w1", kind: "claude", label: `claude ${id}`, cwd: `/p/.copies/c-${id}`, ptyId: `pty-${id}`, status: "running", startedAt: 1, ...extra });
  beforeEach(() => {
    tauri().fixture("copy_list", () => [copy("c-a", 2), copy("c-b", 3)]);
    tauri().fixture("terminal_sessions_history_all", () => ({ sessions: [] }));
    tauri().fixture("terminal_team_name", () => true);
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
    useTiles.setState({ byWorkspace: { w1: { tiles: [tile("a"), tile("b", { label: "Prices", labelSource: "user", userName: "Prices" })] } } } as never);
    useConnectView.setState({ byWorkspace: {}, goneAt: {} });
    useCopies.setState({ byWorkspace: {} });
  });
  afterEach(() => useTiles.setState({ byWorkspace: {} }));
  const at = () => useTiles.getState().byWorkspace.w1!.tiles;
  const copies = () => useCopies.getState().byWorkspace.w1?.map((c) => c.name);
  it("shows the names without giving them to the chats, and leaves one the person named", async () => {
    nameEndedTeam("w1", { ...state, run: team() });
    expect(at().map((t) => teamNameNow(t) ?? t.label)).toEqual(["Worker 1 · ALPHA.md", "Prices"]);
    await expect.poll(copies).toEqual(["Worker 1 · ALPHA.md", "Prices"]);
    const kept = tauri().callsOf("terminal_team_name").map((c) => [c.args.ptyId, c.args.name]);
    expect(kept).toContainEqual(["pty-a", "Worker 1 · ALPHA.md"]);
    expect(kept.map(([pty]) => pty)).not.toContain("pty-b");
    // Its title is its own: that is what /rename and Connect go by.
    expect([at()[0].label, at()[0].labelSource, connectName(at()[0])]).toEqual(["claude a", undefined, null]);
    expect(tauri().callsOf("terminal_tile_rename")).toEqual([]);
  });
  it("names a chat that is closed by its conversation: a team ended after a restart", async () => {
    useTiles.setState({ byWorkspace: {} });
    const run = team({ state: "paused", why: "quit" });
    run.slots = run.slots.map((s) => ({ ...s, pty: null, chat: null, conversation: `talk-${s.slot}` }));
    nameEndedTeam("w1", { ...state, items: [], before: [{ id: "t1", text: "ALPHA.md", state: "completed" }] as never, run });
    await expect.poll(() => tauri().callsOf("terminal_team_name").map((c) => [c.args.ptyId, c.args.conversation, c.args.name])).toContainEqual([null, "talk-a", "Worker 1 · ALPHA.md"]);
  });
  it("types nothing after a /clear, and the new conversation hasn't the old one's name", async () => {
    nameEndedTeam("w1", { ...state, run: team() });
    let got: object = { rowId: "1", title: "A title", titleSource: "cli", cliSessionId: "s1", teamName: "Worker 1 · ALPHA.md" };
    tauri().fixture("terminal_tile_title", ({ ptyId }: Record<string, unknown>) => (ptyId === "pty-a" ? got : null));
    vi.useFakeTimers();
    try {
      startTileTitles();
      await vi.advanceTimersByTimeAsync(40_000);
      expect([at()[0].label, teamNameNow(at()[0])]).toEqual(["A title", "Worker 1 · ALPHA.md"]);
      got = { rowId: "2", title: "New work", titleSource: "first-message", cliSessionId: "s2", followed: true, conversationNamed: false };
      await vi.advanceTimersByTimeAsync(40_000);
      expect([at()[0].label, teamNameNow(at()[0]), at()[0].pendingCliRename]).toEqual(["New work", null, undefined]);
    } finally {
      vi.useRealTimers();
    }
  });
});
