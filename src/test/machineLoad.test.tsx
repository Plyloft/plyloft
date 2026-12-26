import { afterEach, describe, expect, it, vi } from "vitest";
import { MachineLoadRows } from "../components/MachineLoad";
import type { KanbanCard } from "../ipc";
import { busySign, coresWords, loadWords, memoryWords, namedLoad, everythingElseWords, type LoadNames, type MachineLoad, type SessionLoad } from "../lib/machineLoad";
import { useMachineLoad } from "../store/machineLoadStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces } from "../store/workspaceStore";
import { act, fireEvent, renderUi, screen } from "./render";

const GB = 1024 ** 3;
const session = (id: string, over: Partial<SessionLoad> = {}): SessionLoad => ({
  id, kind: "provider-tile", workspaceId: "w", cardId: null, cores: 1, memoryBytes: GB, programs: [], ...over,
});
const load = (over: Partial<MachineLoad> = {}): MachineLoad => ({
  cores: 10, busyCores: 5, endedCores: 0, busy: false, says: null, heaviest: null, reading: false, sessions: [], plyloft: null, unplaced: null, ...over,
});
const card = (over: object) => ({ id: "c1", title: "Fix the totals", ...over }) as unknown as KanbanCard;
const names: LoadNames = {
  workspaces: [{ id: "w", name: "Shop" }, { id: "cold", name: "Site" }],
  tiles: { w: { tiles: [{ id: "t1", label: "Claude 1", ptyId: "p1" }, { id: "t2", label: "Codex 1", ptyId: null }] } },
  boards: { w: { cards: [card({ builder: { ptyId: "p2" } }), card({ id: "c2", title: "Both", buildBoth: { lanes: [{ lane: "a", ptyId: "p3" }, { lane: "b", ptyId: "p4" }] } })] } },
};

describe("the words", () => {
  it("counts cores, never a percentage over 100", () => {
    expect([0, 0.1, 0.16, 0.4, 1, 2.57, 9.8, 12].map((n) => coresWords(n, 10))).toEqual([
      "hardly any CPU", "hardly any CPU", "less than half a core", "about half a core", "about 1 of 10 cores", "about 3 of 10 cores", "almost all 10 cores", "almost all 10 cores",
    ]);
  });

  it("says memory in round figures", () => {
    expect([0, 351 * 1024 ** 2, 1023 * 1024 ** 2, 7.25 * GB, 9.97 * GB, 23.4 * GB].map(memoryWords)).toEqual([
      "10 MB", "350 MB", "1.0 GB", "7.3 GB", "10 GB", "23 GB",
    ]);
  });

  it("puts them in one line with the names of the programs", () => {
    expect(loadWords({ cores: 3.1, memoryBytes: 7.2 * GB, programs: ["qemu", "Python"] }, 10)).toBe(
      "About 3 of 10 cores, about 7.2 GB of memory · qemu, Python",
    );
    expect(loadWords({ cores: null, memoryBytes: GB, programs: [] }, 10)).toBe("About 1.0 GB of memory");
    const part = (cores: number) => ({ cores, memoryBytes: GB, programs: [] });
    expect(everythingElseWords(load({ busyCores: 9, sessions: [session("p1", { cores: 3 })], plyloft: part(1), unplaced: part(2) }))).toBe("About 3 of 10 cores");
    // What a check that has just ended used isn't of something else.
    expect(everythingElseWords(load({ busyCores: 9, endedCores: 3, sessions: [session("p1", { cores: 3 })] }))).toBe("About 3 of 10 cores");
    expect(everythingElseWords(load({ busyCores: null }))).toBeNull();
  });
});

describe("whose it is", () => {
  const of = (s: SessionLoad) => {
    const { name, project, row, target } = namedLoad(s, names);
    return { name, project, row, target };
  };
  it("finds tiles, a Codex chat's own id, Builders and each of two builds", () => {
    expect(of(session("p1"))).toEqual({ name: "Claude 1", project: "Shop", row: "tile-t1", target: { kind: "tile", tileId: "t1" } });
    expect(of(session("t2", { kind: "codex-app", workspaceId: null })).name).toBe("Codex 1");
    expect(of(session("p2"))).toEqual({ name: "Fix the totals", project: "Shop", row: "builder-c1", target: { kind: "card", cardId: "c1", session: true } });
    expect(of(session("p4")).target).toEqual({ kind: "card", cardId: "c2", lane: "b", session: true });
  });
  it("names a card's checks and what has no page", () => {
    expect(of(session("checks:w:c1", { kind: "checks", cardId: "c1" }))).toEqual({
      name: "Checks · Fix the totals", project: "Shop", row: null, target: { kind: "card", cardId: "c1", session: false },
    });
    expect(of(session("p9", { workspaceId: "cold", cardId: "x", kind: "provider-tile" }))).toMatchObject({ name: "A card", project: "Site" });
    expect(of(session("checks:77", { kind: "checks", workspaceId: null }))).toEqual({ name: "Checks", project: "", row: null, target: null });
    expect(of(session("p8", { kind: "internal", workspaceId: null })).name).toBe("Work in the background");
  });
});

describe("the line while the computer is busy", () => {
  const named = (l: MachineLoad) => l.sessions.map((s) => namedLoad(s, names));
  it("is there only while it is busy and a session is open", () => {
    expect(busySign(null, [])).toBeNull();
    const calm = load({ sessions: [session("p1")] });
    expect(busySign(calm, named(calm))).toBeNull();
    expect(busySign(load({ busy: true }), [])).toBeNull();
  });
  const two = [session("p1", { cores: 3 }), session("p2", { cores: 1 })];
  it("names the session that weighs", () => {
    const l = load({ busy: true, says: "session", heaviest: "p1", busyCores: 10, sessions: two });
    expect(busySign(l, named(l))).toMatchObject({ what: "The computer is busy", who: "Claude 1", uses: "About 3 of 10 cores", opens: { id: "p1" } });
    expect(busySign(l, named(l))?.title).toMatch(/^Claude 1\. Of your sessions, this one uses the most\./);
    expect(busySign(l, named(l))?.title).toContain("All your sessions together: about 4 of 10 cores.");
  });
  it("names none when none stands out", () => {
    const l = load({ busy: true, says: "together", busyCores: 10, sessions: [session("p1", { cores: 0.9 }), session("p2", { cores: 0.8 })] });
    expect(busySign(l, named(l))).toMatchObject({ who: "Your sessions together", uses: "About 2 of 10 cores", opens: null });
  });
  it("says what started here and has no session it can name", () => {
    const l = load({ busy: true, says: "unplaced", busyCores: 10, sessions: two, unplaced: { cores: 4, memoryBytes: GB, programs: ["postgres"] } });
    expect(busySign(l, named(l))).toMatchObject({ who: "Started in Plyloft, session not known", uses: "About 4 of 10 cores", opens: null });
    expect(busySign(l, named(l))?.title).toContain("postgres");
  });
  it("never says the load isn't from a session: it can't know", () => {
    const l = load({ busy: true, says: "others", busyCores: 10, sessions: [session("p1", { cores: 0.4 })] });
    const sign = busySign(l, named(l));
    expect(sign).toMatchObject({ who: "What Plyloft sees your sessions use", uses: "About half a core", opens: null });
    expect(sign?.title).toContain("or from ones a session started that Plyloft can't follow");
    // What weighed most has just ended.
    expect(busySign({ ...l, says: null }, named(l))).toBeNull();
    // The named session ended a moment ago: no line, whoever it would blame.
    const gone = load({ busy: true, says: "session", heaviest: "p9", busyCores: 10, sessions: [session("p1")] });
    expect(busySign(gone, named(gone))).toBeNull();
  });
});

describe("in the sidebar", () => {
  const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const command = "machine_load";
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  const seed = () => {
    useWorkspaces.setState({ workspaces: [{ id: "w", name: "Shop", cwd: "/w" }, { id: "v", name: "Site", cwd: "/v" }] as never, activeId: "v" });
    useTiles.setState({ byWorkspace: { w: { tiles: [{ id: "t1", label: "Claude 1", ptyId: "p1", kind: "claude", status: "running" }], expandedTileId: null } } } as never);
  };
  const busy = load({ busy: true, says: "session", heaviest: "p1", busyCores: 10, sessions: [session("p1", { cores: 3, programs: ["Python"] })] });

  it("shows one line while it is busy, and a press goes to the session", async () => {
    const { tauri } = renderUi(<MachineLoadRows />, { fakeTimers: true, fixtures: { [command]: load({ sessions: [session("p1")] }), workspace_set_active: null } });
    act(seed);
    await tick();
    expect(screen.queryByText("The computer is busy")).toBeNull();
    expect(tauri.callsOf(command)[0].args).toEqual({ watching: false });
    tauri.fixture(command, busy);
    await tick(5000);
    const line = screen.getByRole("button", { name: /The computer is busy/ });
    expect(line.textContent).toBe("The computer is busyClaude 1About 3 of 10 cores");
    fireEvent.click(line);
    expect(useWorkspaces.getState().activeId).toBe("w");
    expect(useTiles.getState().byWorkspace.w?.expandedTileId).toBe("t1");
    expect(useUi.getState().centerMode.w).toBe("terminals");
    tauri.fixture(command, load({ sessions: [session("p1")] }));
    await tick(5000);
    expect(screen.queryByText("The computer is busy")).toBeNull();
  });

  it("lists every session with its programs, and nothing that stops one", async () => {
    const { tauri } = renderUi(<MachineLoadRows />, { fakeTimers: true, fixtures: { [command]: busy } });
    act(seed);
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "What your sessions use" }));
    await tick();
    expect(tauri.callsOf(command).slice(-1)[0]?.args).toEqual({ watching: true });
    const items = screen.getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual([
      "Claude 1 ShopAbout 3 of 10 cores, about 1.0 GB of memory · Python",
      "Everything elseAbout 7 of 10 cores",
    ]);
    expect((items[1] as HTMLButtonElement).disabled).toBe(true);
  });

  const list = async (answer: MachineLoad) => {
    const ui = renderUi(<MachineLoadRows />, { fakeTimers: true, fixtures: { [command]: answer } });
    act(seed);
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "What your sessions use" }));
    await tick();
    return { ...ui, rows: () => screen.getAllByRole("menuitem").map((i) => i.textContent) };
  };

  it("tells reading from no session", async () => {
    const { tauri, rows } = await list(load({ reading: true }));
    expect(rows()).toEqual(["Reading…"]);
    tauri.fixture(command, load());
    await tick(5000);
    expect(rows()).toEqual(["No session is open"]);
  });

  it("names Plyloft's own part, and says how many sessions it leaves out", async () => {
    const part = { cores: 1, memoryBytes: GB, programs: [] };
    const { rows } = await list(load({ busyCores: null, sessions: Array.from({ length: 10 }, (_, i) => session(`s${i}`)), plyloft: part, unplaced: part }));
    expect(rows().slice(8)).toEqual([
      "2 more, not shown",
      "Started in Plyloft, session not knownAbout 1 of 10 cores, about 1.0 GB of memory",
      "Plyloft itselfAbout 1 of 10 cores, about 1.0 GB of memory",
    ]);
  });

  it("keeps a long name whole in the tooltips", async () => {
    const long = "Move every order of the old shop to the new one without losing a single invoice";
    const { tauri } = await list(busy);
    act(() => useTiles.setState({ byWorkspace: { w: { tiles: [{ id: "t1", label: long, ptyId: "p1" }] } } } as never));
    tauri.fixture(command, busy);
    await tick(5000);
    expect(screen.getAllByRole("menuitem")[0].title).toContain(long);
    expect(screen.getByRole("button", { name: /The computer is busy/ }).title).toContain(long);
  });

  it("keeps the keyboard's place when the line goes", async () => {
    const { tauri } = renderUi(<MachineLoadRows />, { fakeTimers: true, fixtures: { [command]: busy } });
    act(seed);
    await tick();
    act(() => screen.getByRole("button", { name: /The computer is busy/ }).focus());
    tauri.fixture(command, load({ sessions: [session("p1")] }));
    await tick(5000);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "What your sessions use" }));
  });

  it("asks nothing while hidden, one question at a time, and forgets on a failure", async () => {
    let finish!: (l: MachineLoad) => void;
    const { tauri } = renderUi(<MachineLoadRows />, { fakeTimers: true, fixtures: { [command]: () => new Promise((r) => { finish = r; }) } });
    await tick(20_000);
    expect(tauri.callsOf(command)).toHaveLength(1);
    tauri.fixture(command, busy);
    finish(busy);
    await tick();
    expect(useMachineLoad.getState().load?.busy).toBe(true);
    // Never answered: the old figures don't stay for good.
    tauri.fixture(command, () => new Promise((r) => { finish = r; }));
    await tick(15_000);
    expect(useMachineLoad.getState().load?.busy).toBe(true);
    await tick(10_000);
    expect(useMachineLoad.getState().load).toBeNull();
    tauri.fixture(command, busy);
    finish(busy);
    await tick(5000);
    expect(useMachineLoad.getState().load?.busy).toBe(true);
    tauri.fixture(command, () => { throw new Error("offline"); });
    await tick(5000);
    expect(useMachineLoad.getState().load).toBeNull();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    const before = tauri.callsOf(command).length;
    await tick(30_000);
    expect(tauri.callsOf(command)).toHaveLength(before);
    hidden.mockReturnValue(false);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  });
});
