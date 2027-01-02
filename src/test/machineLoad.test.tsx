import { afterEach, describe, expect, it, vi } from "vitest";
import { MachineLoadRows } from "../components/MachineLoad";
import type { KanbanCard } from "../ipc";
import { busySign, cpuWords, doingWords, loadPanel, loadWords, memoryWords, namedLoad, verdict, type LoadNames, type MachineLoad, type SessionLoad } from "../lib/machineLoad";
import { useMachineLoad } from "../store/machineLoadStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces } from "../store/workspaceStore";
import { act, fireEvent, renderUi, screen, tauri } from "./render";

const GB = 1024 ** 3;
const session = (id: string, over: Partial<SessionLoad> = {}): SessionLoad => ({
  id, kind: "provider-tile", workspaceId: "w", cardId: null, cores: 1, memoryBytes: GB, programs: [], doing: [], ...over,
});
const load = (over: Partial<MachineLoad> = {}): MachineLoad => ({
  cores: 10, busyCores: 5, endedCores: 0, busy: false, says: null, heaviest: null, saidCores: null, memory: "good", memoryTotal: 16 * GB, live: true, trend: null, reading: false, sessions: [], plyloft: null, unplaced: null, beside: [], ...over,
});
const card = (over: object) => ({ id: "c1", title: "Fix the totals", ...over }) as unknown as KanbanCard;
const names: LoadNames = {
  workspaces: [{ id: "w", name: "Shop" }, { id: "cold", name: "Site" }],
  tiles: { w: { tiles: [{ id: "t1", label: "Claude 1", ptyId: "p1" }, { id: "t2", label: "Codex 1", ptyId: null }] } },
  boards: { w: { cards: [card({ builder: { ptyId: "p2" } }), card({ id: "c2", title: "Both", buildBoth: { lanes: [{ lane: "a", ptyId: "p3" }, { lane: "b", ptyId: "p4" }] } })] } },
};

describe("the words", () => {
  it("says a part of the whole computer, as Computer CPU does", () => {
    expect([0, 0.1, 0.4, 2.57, 9.8, 12].map((n) => cpuWords(n, 10))).toEqual([
      "hardly any CPU", "hardly any CPU", "about 5% of the CPU", "about 25% of the CPU", "about 100% of the CPU", "about 100% of the CPU",
    ]);
  });

  it("says memory in round figures", () => {
    expect([0, 351 * 1024 ** 2, 1023 * 1024 ** 2, 7.25 * GB, 9.97 * GB, 23.4 * GB].map(memoryWords)).toEqual([
      "10 MB", "350 MB", "1.0 GB", "7.3 GB", "10 GB", "23 GB",
    ]);
  });

  it("puts them in one line with the names of the programs", () => {
    expect(loadWords({ cores: 3.1, memoryBytes: 7.2 * GB, programs: ["qemu", "Python"] }, 10)).toBe(
      "About 30% of the CPU, about 7.2 GB of memory · qemu, Python",
    );
    expect(loadWords({ cores: null, memoryBytes: GB, programs: ["com.apple.WebKit.GPU"] }, 10)).toBe("About 1.0 GB of memory");
  });

  it("says what a session does only when a program says it", () => {
    expect(doingWords(["building", "testing", "browser"])).toBe("Building and running tests");
    expect(doingWords([])).toBeNull();
  });
});

describe("the first line", () => {
  const says = (over: Partial<MachineLoad>) => verdict(load(over));
  it("says the processor, memory, both or neither", () => {
    const at = (busyCores: number, memory: MachineLoad["memory"]) => says({ busyCores, memory })?.says;
    expect(at(9, "good")).toBe("The CPU is full, so everything takes longer");
    expect(at(8.9, "good")).toBe("The CPU has little room left");
    expect(at(3, "good")).toBe("CPU and memory are fine");
    expect(at(3, "little")).toBe("Little memory left");
    expect(at(8, "little")).toBe("CPU and memory have little room left");
    expect(at(3, "short")).toBe("Memory is running low");
    expect(at(9.5, "short")).toBe("The CPU is full and memory is running low");
    expect(at(3, "critical")).toBe("Memory is running out, so everything is slow");
    expect(at(9.5, "critical")).toBe("The CPU is full and memory is running out, so everything is slow");
  });
  it("calls nothing fine that isn't known to be", () => {
    expect(says({ busyCores: 3, memory: null })).toBeNull();
    expect(says({ busyCores: null, memory: "good" })).toBeNull();
    expect(says({ busy: true, busyCores: 3, memory: "little" })?.says).toBe("Little memory left");
  });
  it("doesn't call full what was", () => {
    expect(says({ busy: true, busyCores: 8 })?.says).toBe("The CPU has little room left");
    expect(says({ busy: true, busyCores: 3, trend: "down" })).toEqual({ says: "The CPU was full until a moment ago", trend: "Easing off" });
  });
});

describe("the list", () => {
  const named = (l: MachineLoad) => l.sessions.map((s) => namedLoad(s, names));
  const panel = (l: MachineLoad, details = false) => loadPanel(l, named(l), details);
  const row = ({ name, value, lines }: { name: string; value: string | null; lines: string[] }) => [name, value, ...lines];
  const part = (cores: number, memoryBytes = GB) => ({ cores, memoryBytes, programs: ["postgres", "com.apple.WebKit.GPU", "msedgewebview2"] });
  const full = load({
    busyCores: 9.5,
    sessions: [session("p1", { cores: 5, memoryBytes: 10 * GB, programs: ["node", "rustc"], doing: ["building", "testing"] }), session("p2", { cores: 0.1 })],
    plyloft: part(0.1), unplaced: part(0.02, 10 * 1024 ** 2),
    beside: [
      { kind: "simulator", name: null, cores: 1.2, memoryBytes: 3.4 * GB },
      { kind: "app", name: "Google Chrome", cores: 1, memoryBytes: GB },
      { kind: "searchIndex", name: null, cores: 0.6, memoryBytes: GB / 10 },
      { kind: "app", name: "Preview", cores: 0, memoryBytes: 1.3 * GB },
    ],
  });
  it("says what weighs and what it does, and adds up to the computer's figure", () => {
    const { measure, mine, outside } = panel(full);
    expect(measure).toBe("About how much of the CPU");
    expect(mine.map(row)).toEqual([["Claude 1", "50%", "Building and running tests"], ["Fix the totals", null, "Quiet"]]);
    expect(outside.map(row)).toEqual([
      ["iPhone simulator", "10%", "Plyloft can't tell whose it is"],
      ["Google Chrome", "10%"],
      ["macOS search index", "5%"],
      ["macOS and others", "15%"],
    ]);
  });
  it("keeps memory, programs and small things for a press, never the system's names", () => {
    const { mine, outside } = panel(full, true);
    expect(mine.map(row)).toEqual([
      ["Claude 1", "50%", "Building and running tests", "About 10 GB of memory · node, rustc"],
      ["Fix the totals", null, "Quiet", "About 1.0 GB of memory"],
      ["Started in Plyloft, session not known", null, "About 10 MB of memory · postgres"],
      ["Plyloft itself", null, "About 1.0 GB of memory · postgres"],
    ]);
    expect(outside.map((r) => r.name)).toEqual(["iPhone simulator", "Google Chrome", "macOS search index", "Preview", "macOS and others"]);
  });
  it("goes by memory when memory runs out", () => {
    const { measure, mine, outside } = panel({ ...full, memory: "short", plyloft: part(0.1, GB / 2) });
    expect(measure).toBe("About how much memory, of 16 GB");
    expect(mine.map(row)).toEqual([["Claude 1", "10 GB", "Building and running tests"], ["Fix the totals", "1.0 GB"], ["Plyloft itself", "510 MB"]]);
    expect(outside.map(row)).toEqual([["iPhone simulator", "3.4 GB", "Plyloft can't tell whose it is"], ["Preview", "1.3 GB"], ["Google Chrome", "1.0 GB"]]);
  });
  it("never adds up to more than the computer's figure", () => {
    const total = (l: MachineLoad) => {
      const { mine, outside } = panel(l);
      const figures = [...mine, ...outside].map((x) => parseInt(x.value ?? "0", 10));
      const of = Math.round((l.busyCores! / l.cores) * 100);
      expect(Math.max(...figures)).toBeLessThanOrEqual(of);
      expect(figures.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(of);
      return figures;
    };
    const three = [1.3, 1.3, 1.3].map((cores, i) => session(`s${i}`, { cores }));
    total(load({ busyCores: 3.9, sessions: three }));
    // Read a moment apart, the parts can be above the whole.
    total(load({ busyCores: 3.6, sessions: three, plyloft: part(0.4) }));
    expect(total(load({ busyCores: 9.7, sessions: [session("p1", { cores: 9.7 })] }))[0]).toBe(95);
    // Rounded, never made up: 2% stays without a figure.
    expect(panel(load({ busyCores: 2, sessions: [session("p1", { cores: 0.2 })] })).mine[0].value).toBeNull();
  });
  it("counts the quiet sessions in one row, and work that just ended as itself", () => {
    const l = load({ busyCores: 6, endedCores: 2, sessions: [session("p1", { cores: 3 }), ...["a", "b", "c"].map((id) => session(id, { cores: 0 }))] });
    expect(panel(l).mine.map(row)).toEqual([["Claude 1", "30%"], ["3 other sessions, quiet", null], ["Work that just ended", "20%"]]);
    expect(panel(l).outside.map(row)).toEqual([["macOS and others", "10%"]]);
    expect(panel(l, true).mine.slice(0, 4).map((r) => r.lines[0])).toEqual(["About 1.0 GB of memory", "Quiet", "Quiet", "Quiet"]);
  });
  it("doesn't call quiet what isn't measured yet, nor guess the rest", () => {
    const l = load({ busyCores: null, sessions: [session("p1", { cores: null })] });
    expect(panel(l).mine.map(row)).toEqual([["Claude 1", null]]);
    expect(panel(l).outside).toEqual([]);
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
    const l = load({ busy: true, says: "session", heaviest: "p1", saidCores: 3, busyCores: 10, sessions: two });
    expect(busySign(l, named(l))).toMatchObject({ what: "The computer is busy", who: "Claude 1", opens: { id: "p1" } });
    expect(busySign(l, named(l))?.title).toMatch(/^Claude 1\. Of your sessions, this one uses the most\./);
    expect(busySign(l, named(l))?.title).toContain("About 30% of the CPU in the last minute.");
  });
  it("names none when none stands out", () => {
    const l = load({ busy: true, says: "together", saidCores: 1.7, busyCores: 10, sessions: [session("p1", { cores: 0.9 }), session("p2", { cores: 0.8 })] });
    expect(busySign(l, named(l))).toMatchObject({ who: "Your sessions together", opens: null });
  });
  it("says what started here and has no session it can name", () => {
    const l = load({ busy: true, says: "unplaced", saidCores: 4, busyCores: 10, sessions: two, unplaced: { cores: 4, memoryBytes: GB, programs: ["postgres"] } });
    expect(busySign(l, named(l))).toMatchObject({ who: "Started in Plyloft, session not known", opens: null });
    expect(busySign(l, named(l))?.title).toContain("postgres");
  });
  it("never says the load isn't from a session: it can't know", () => {
    const l = load({ busy: true, says: "others", saidCores: 0.4, busyCores: 10, sessions: [session("p1", { cores: 0.4 })] });
    const sign = busySign(l, named(l));
    expect(sign).toMatchObject({ who: "Mostly not your sessions, as far as Plyloft sees", opens: null });
    expect(sign?.title).toContain("or from ones a session started that Plyloft can't follow");
    // What weighed most has just ended.
    expect(busySign({ ...l, says: null }, named(l))).toBeNull();
    // The named session ended a moment ago: no line, whoever it would blame.
    const gone = load({ busy: true, says: "session", heaviest: "p9", saidCores: 5, busyCores: 10, sessions: [session("p1")] });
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
  const busy = load({ busy: true, says: "session", heaviest: "p1", saidCores: 3, busyCores: 10, sessions: [session("p1", { cores: 3, programs: ["Python"] })] });

  it("shows one line while it is busy, and a press goes to the session", async () => {
    const { tauri } = renderUi(<MachineLoadRows />, { fakeTimers: true, fixtures: { [command]: load({ sessions: [session("p1")] }), workspace_set_active: null } });
    act(seed);
    await tick();
    expect(screen.queryByText("The computer is busy")).toBeNull();
    expect(tauri.callsOf(command)[0].args).toEqual({ watching: false });
    tauri.fixture(command, busy);
    await tick(5000);
    const line = screen.getByRole("button", { name: /The computer is busy/ });
    expect(line.textContent).toBe("The computer is busyClaude 1");
    fireEvent.click(line);
    expect(useWorkspaces.getState().activeId).toBe("w");
    expect(useTiles.getState().byWorkspace.w?.expandedTileId).toBe("t1");
    expect(useUi.getState().centerMode.w).toBe("terminals");
    tauri.fixture(command, load({ sessions: [session("p1")] }));
    await tick(5000);
    expect(screen.queryByText("The computer is busy")).toBeNull();
  });

  it("says what weighs, more on a press, and nothing that stops one", async () => {
    const { tauri } = renderUi(<MachineLoadRows />, { fakeTimers: true, fixtures: { [command]: busy, machine_cpu_percent: 98 } });
    act(seed);
    await tick();
    expect(screen.getByText("98%")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "What uses this computer" }));
    await tick();
    expect(tauri.callsOf(command).slice(-1)[0]?.args).toEqual({ watching: true });
    // The bar beside it is of the same seconds.
    expect(screen.getByText("100%")).toBeTruthy();
    const texts = () => screen.getAllByRole("menuitem").map((i) => i.textContent);
    expect(texts()).toEqual(["The CPU is full, so everything takes longer", "Claude 1 Shop30%", "macOS and others70%"]);
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Show memory and programs" }));
    expect(texts()[1]).toBe("Claude 1 ShopAbout 1.0 GB of memory · Python30%");
    expect(screen.getByRole("menuitem", { name: /^Claude 1\s*Shop\s*30%$/ })).toBeTruthy();
  });

  it("asks more often for as long as it is open, and no longer", async () => {
    const { tauri } = renderUi(<MachineLoadRows />, { fakeTimers: true, fixtures: { [command]: busy, machine_cpu_percent: 98 } });
    act(seed);
    await tick();
    const asked = async (ms: number) => {
      const before = tauri.callsOf(command).length;
      await tick(ms);
      return tauri.callsOf(command).slice(before).map((c) => c.args.watching);
    };
    expect(await asked(30_000)).toEqual(Array(6).fill(false));
    fireEvent.click(screen.getByRole("button", { name: "What uses this computer" }));
    await asked(3_000);
    // Long after a minute too.
    await asked(120_000);
    expect(await asked(30_000)).toEqual(Array(10).fill(true));
    fireEvent.click(screen.getByRole("button", { name: "What uses this computer" }));
    await tick();
    expect(await asked(30_000)).toEqual(Array(6).fill(false));
  });

  const list = async (answer: MachineLoad) => {
    const ui = renderUi(<MachineLoadRows />, { fakeTimers: true, fixtures: { [command]: answer } });
    act(seed);
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "What uses this computer" }));
    await tick();
    return { ...ui, rows: () => screen.getAllByRole("menuitem").map((i) => i.textContent) };
  };

  it("tells reading from no session", async () => {
    const { tauri, rows } = await list(load({ reading: true }));
    expect(rows()).toEqual(["Reading…"]);
    // The last look before it opened, and the first one, which has nothing
    // to be compared with.
    for (const early of [load({ live: false, sessions: [session("p1")] }), load({ busyCores: null, sessions: [session("p1", { cores: null })] })]) {
      tauri.fixture(command, early);
      await tick(5000);
      expect(rows()).toEqual(["Reading…"]);
    }
    // Memory that nobody can read isn't fine.
    tauri.fixture(command, load({ memory: null, sessions: [session("p1")] }));
    await tick(5000);
    expect(rows()[0]).toBe("Reading…");
    expect(rows()[1]).toContain("Claude 1");
    expect(screen.getByText("Everything else")).toBeTruthy();
    tauri.fixture(command, load());
    await tick(5000);
    expect(rows()).toEqual(["CPU and memory are fine", "No session is open", "macOS and others50%"]);
  });

  it("says how many sessions it leaves out", async () => {
    const { rows } = await list(load({ busyCores: 10, sessions: Array.from({ length: 10 }, (_, i) => session(`s${i}`)) }));
    expect(rows()[9]).toBe("2 more, not shown");
  });

  it("keeps a long name whole in the tooltips", async () => {
    const long = "Move every order of the old shop to the new one without losing a single invoice";
    const { tauri } = await list(busy);
    act(() => useTiles.setState({ byWorkspace: { w: { tiles: [{ id: "t1", label: long, ptyId: "p1" }] } } } as never));
    tauri.fixture(command, busy);
    await tick(5000);
    expect(screen.getAllByRole("menuitem")[1].title).toContain(long);
    expect(screen.getByRole("button", { name: /The computer is busy/ }).title).toContain(long);
  });

  it("keeps the keyboard's place when the line goes", async () => {
    const { tauri } = renderUi(<MachineLoadRows />, { fakeTimers: true, fixtures: { [command]: busy } });
    act(seed);
    await tick();
    act(() => screen.getByRole("button", { name: /The computer is busy/ }).focus());
    tauri.fixture(command, load({ sessions: [session("p1")] }));
    await tick(5000);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "What uses this computer" }));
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

describe("with the Wall on, only while it slows things", () => {
  const show = (over: Partial<MachineLoad>, onlySlow = true) => {
    tauri().fixture("machine_load", () => load(over));
    tauri().fixture("machine_cpu_percent", 95);
    act(() => useMachineLoad.setState({ load: load(over) }));
    return renderUi(<MachineLoadRows onlySlow={onlySlow} />);
  };
  it("is nothing while the computer keeps up, or that isn't known", () => {
    for (const over of [{}, { busyCores: 7.5 }, { memory: "little" }, { memory: null }] as const) {
      const { container, unmount } = show(over);
      expect(container.textContent, JSON.stringify(over)).toBe("");
      unmount();
    }
    expect(show({}, false).container.textContent).toContain("Computer CPU");
  });
  it("is there when the processor has been full, and says when it is memory", () => {
    const busy = show({ busy: true, busyCores: 9.5 });
    expect(busy.container.textContent).toContain("Computer CPU");
    busy.unmount();
    expect(show({ memory: "short", busyCores: 2 }).container.textContent).toContain("Memory is running low");
  });
});
