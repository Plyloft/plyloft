// 1.186.0: the Inbox reopens the sessions of the last quit, for every
// project, one at a time, only on a press, and can be stopped.
import { TICK } from "../lib/connectTick";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ReopenAllOffer } from "../components/ReopenAllOffer";
import type { ShellEnvInfo, TerminalSession } from "../ipc";
import { useDoctor } from "../store/doctorStore";
import { reopenProjects, resetReopenAllForTests, takeTurn, UP_WAIT_MS, useReopenAll, useWarmAsk } from "../store/reopenAll";
import { resetReopenForTests, useReopen } from "../store/reopenStore";
import { useTiles } from "../store/tileStore";
import { useToasts } from "../store/toastStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces } from "../store/workspaceStore";
import { boardWorkspace } from "./boardFixtures";
import { act, renderUi, screen, waitFor } from "./render";

const env = { path: "/usr/bin", shell: "/bin/zsh", claudePath: "/usr/local/bin/claude", codexPath: "/usr/local/bin/codex", codexHealthy: true } as unknown as ShellEnvInfo;
const row = (id: string, title: string, over: Partial<TerminalSession> = {}): TerminalSession =>
  ({ id, kind: "claude", cwd: "/x", cliSessionId: `c-${id}`, startedAt: 1, endedAt: 9, title, titleSource: "cli", openAtQuit: 9, live: false, ...over }) as TerminalSession;
const names = () => Object.values(useTiles.getState().byWorkspace).flatMap((w) => w.tiles.map((t) => t.label));

/** The tile's terminal is up: it spawned and stands at its prompt. */
function up(label: string, over: object = { ptyId: `p-${label}`, promptBoxIdle: true }): void {
  act(() =>
    useTiles.setState((s) => ({
      byWorkspace: Object.fromEntries(
        Object.entries(s.byWorkspace).map(([id, w]) => [id, { ...w, tiles: w.tiles.map((t) => (t.label === label ? { ...t, ...over } : t)) }]),
      ),
    })),
  );
}
function show(offers: Record<string, TerminalSession[]>, options: { fakeTimers?: boolean; check?: unknown; connect?: (a: { workspaceId: string }) => object } = {}) {
  act(() => {
    useReopen.setState({ byWorkspace: offers, since: Date.now() - 5 });
  });
  const r = renderUi(<ReopenAllOffer />, {
    fakeTimers: options.fakeTimers,
    fixtures: { terminal_resume_check: (options.check ?? { kind: "ready" }) as never, terminal_reopen_dismiss: null, connect_control: (options.connect ?? null) as never },
  });
  r.tauri.allowUnhandled();
  return r;
}

beforeEach(() => {
  resetReopenForTests();
  resetReopenAllForTests();
  act(() => {
    useDoctor.setState({ env } as never);
    useToasts.setState({ toasts: [] } as never);
    useWorkspaces.setState({ workspaces: ["a", "b"].map((id) => ({ ...boardWorkspace, id, name: `Project ${id}` })), activeId: "a" });
  });
});

describe("the Inbox's offer to reopen the sessions of the last quit", () => {
  it("opens nothing by itself, then one at a time across projects, without moving you", async () => {
    const r = show({ a: [row("1", "One"), row("2", "Two")], b: [row("3", "Three")] });
    expect(names()).toEqual([]);
    expect(r.tauri.callsOf("terminal_resume_check")).toHaveLength(0);
    const before = useUi.getState().centerMode.a;
    await r.user.click(screen.getByRole("button", { name: "Reopen all 3" }));
    await waitFor(() => expect(names()).toEqual(["One"]));
    expect(screen.getByRole("status").textContent).toBe("Reopening 1 of 3: One");
    // The next one waits for the first to be up.
    await new Promise((done) => setTimeout(done, 30));
    expect(names()).toEqual(["One"]);
    up("One");
    await waitFor(() => expect(names()).toEqual(["One", "Two"]));
    expect(document.body.textContent).toContain("2 sessions");
    up("Two", { ptyId: "p2", question: "trust" });
    await waitFor(() => expect(names()).toEqual(["One", "Two", "Three"]));
    // A project not opened yet is asked for in the background.
    expect(useWarmAsk.getState().ids).toContain("b");
    up("Three", { status: "exited" });
    await waitFor(() => expect(useReopenAll.getState().run).toBeNull());
    expect(useToasts.getState().toasts.slice(-1)[0].title).toBe("Reopened 3 sessions in 2 projects");
    expect(useReopen.getState().byWorkspace).toEqual({});
    expect(useWorkspaces.getState().activeId).toBe("a");
    expect(useUi.getState().centerMode.a).toBe(before);
  });

  it("Stop lets the one starting finish and keeps the rest on offer", async () => {
    const r = show({ a: [row("1", "One"), row("2", "Two")], b: [row("3", "Three")] });
    await r.user.click(screen.getByRole("button", { name: "Reopen all 3" }));
    await waitFor(() => expect(names()).toEqual(["One"]));
    await r.user.click(screen.getByRole("button", { name: "Stop" }));
    up("One");
    await waitFor(() => expect(useReopenAll.getState().run).toBeNull());
    expect(names()).toEqual(["One"]);
    expect(r.tauri.callsOf("pty_kill")).toHaveLength(0);
    expect(useReopen.getState().byWorkspace.a.map((x) => x.title)).toEqual(["Two"]);
    // Only the one that runs leaves the record.
    expect(r.tauri.callsOf("terminal_reopen_dismiss").map((c) => c.args)).toEqual([{ workspaceId: "a", rows: ["1"] }]);
    // The one that came back doesn't put the rest away; a new session does.
    up("One", { lastOutputAt: Date.now() });
    expect(useReopen.getState().byWorkspace.a).toHaveLength(1);
    await new Promise((done) => setTimeout(done, 5));
    act(() => void useTiles.getState().addShellTile("a", "/x"));
    expect(useReopen.getState().byWorkspace.a).toBeUndefined();
    expect(useReopen.getState().byWorkspace.b).toHaveLength(1);
  });

  it("while it stops, another project's Reopen waits: nothing stopped starts again", async () => {
    const r = show({ a: [row("1", "One"), row("2", "Two")], b: [row("3", "Three")] });
    const button = (name: RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
    await r.user.click(button(/^Reopen them: Project a/));
    await waitFor(() => expect(names()).toEqual(["One"]));
    await r.user.click(button(/^Stop/));
    expect(button(/^Reopen it: Project b/).disabled).toBe(true);
    await act(async () => reopenProjects(["b"], env));
    up("One");
    await waitFor(() => expect(useReopenAll.getState().run).toBeNull());
    expect(names()).toEqual(["One"]);
    await r.user.click(button(/^Reopen it: Project b/));
    await waitFor(() => expect(names()).toEqual(["One", "Three"]));
    expect(useReopen.getState().byWorkspace.a.map((x) => x.title)).toEqual(["Two"]);
  });

  it("waits while a Connect team opens a chat, so two never start together", async () => {
    const giveBack = takeTurn()!;
    const r = show({ a: [row("1", "One")] });
    await r.user.click(screen.getByRole("button", { name: /^Reopen it/ }));
    await new Promise((done) => setTimeout(done, 30));
    expect(names()).toEqual([]);
    expect(takeTurn()).toBeNull();
    act(giveBack);
    await waitFor(() => expect(names()).toEqual(["One"]));
  });

  it("one that couldn't be checked this time stays offered", async () => {
    const r = show({ a: [row("1", "One")] }, { check: () => Promise.reject(new Error("busy")) });
    await r.user.click(screen.getByRole("button", { name: /^Reopen it/ }));
    await waitFor(() => expect(useToasts.getState().toasts).toHaveLength(1));
    expect(useReopen.getState().byWorkspace.a).toHaveLength(1);
    expect(r.tauri.callsOf("terminal_reopen_dismiss")).toHaveLength(0);
  });

  it("goes on with the window hidden, one at a time, also when only the backend's tick comes", async () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const r = show({ a: [row("1", "One"), row("2", "Two"), row("3", "Three")] }, { fakeTimers: true });
    await r.user.click(screen.getByRole("button", { name: /^Reopen them/ }));
    act(() => { hidden.mockReturnValue(true); document.dispatchEvent(new Event("visibilitychange")); });
    await act(async () => void (await vi.advanceTimersByTimeAsync(UP_WAIT_MS - 1000)));
    expect(names()).toEqual(["One"]);
    await act(async () => void (await vi.advanceTimersByTimeAsync(1100)));
    expect(names()).toEqual(["One", "Two"]);
    // Suspended: the clock goes on, no timer runs until the tick.
    vi.setSystemTime(Date.now() + UP_WAIT_MS);
    await act(async () => { r.tauri.emit(TICK, null); await Promise.resolve(); });
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    expect(names()).toEqual(["One", "Two", "Three"]);
    hidden.mockRestore();
  });

  it("goes on after a while when one never comes up", async () => {
    const r = show({ a: [row("1", "One"), row("2", "Two")] }, { fakeTimers: true });
    await r.user.click(screen.getByRole("button", { name: /^Reopen them/ }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(UP_WAIT_MS - 1000)));
    expect(names()).toEqual(["One"]);
    await act(async () => void (await vi.advanceTimersByTimeAsync(1100)));
    expect(names()).toEqual(["One", "Two"]);
  });

  it("one still being prepared when the line ends stays in the record", async () => {
    const r = show({ a: [row("1", "One")] }, { fakeTimers: true });
    const cleared = () => r.tauri.callsOf("terminal_reopen_dismiss").map((c) => c.args);
    await r.user.click(screen.getByRole("button", { name: /^Reopen it/ }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(UP_WAIT_MS + 1000)));
    expect(useReopenAll.getState().run).toBeNull();
    expect(useReopen.getState().byWorkspace.a).toBeUndefined();
    expect(cleared()).toEqual([]);
    up("One");
    expect(cleared()).toEqual([{ workspaceId: "a", rows: ["1"] }]);
  });

  it("a Codex session it can't tell stays, to be chosen in Terminals; one that failed is said", async () => {
    const r = show(
      { a: [row("1", "One"), row("2", "Security", { kind: "codex", cliSessionId: undefined })] },
      { check: { kind: "conversationGone" } },
    );
    await r.user.click(screen.getByRole("button", { name: /^Reopen it/ }));
    await waitFor(() => expect(useReopenAll.getState().run).toBeNull());
    expect(useToasts.getState().toasts.slice(-1)[0].title).toBe("That session couldn't be reopened");
    expect(r.tauri.callsOf("terminal_reopen_dismiss").map((c) => c.args)).toEqual([{ workspaceId: "a", rows: ["1"] }]);
    await r.user.click(screen.getByRole("button", { name: /^Choose in Terminals/ }));
    expect(useUi.getState().centerMode.a).toBe("terminals");
  });

  it("says to turn Connect on first where it linked the chats", async () => {
    const r = show({ a: [row("1", "One")], b: [row("3", "Three")] }, { connect: ({ workspaceId }) =>
      ({ enabled: false, team: workspaceId === "a" ? { chats: [], links: [] } : null }) });
    expect(await screen.findByText("Linked with Connect last time: turn it on in the project before you reopen")).toBeTruthy();
    expect(r.tauri.callsOf("connect_control").map((c) => c.args.action)).toEqual([{ op: "view" }, { op: "view" }]);
    expect(names()).toEqual([]);
  });

  it("Not now puts every project's away", async () => {
    const r = show({ a: [row("1", "One")], b: [row("3", "Three")] });
    await r.user.click(screen.getByRole("button", { name: "Not now" }));
    expect(useReopen.getState().byWorkspace).toEqual({});
    expect(r.tauri.callsOf("terminal_reopen_dismiss")).toHaveLength(2);
    expect(names()).toEqual([]);
  });
});
