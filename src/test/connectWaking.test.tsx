import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWaking, WakingRow } from "../components/connect/Waking";
import type { ConnectState, Peer } from "../lib/connectIpc";
import { DRAFT, HELD, WAKE_SENTENCE, type WakeNext } from "../lib/connectWaking";
import type { CompareAnswer } from "../lib/compareIpc";
import { TICK } from "../lib/connectTick";
import { setPlatformForTests } from "../lib/platform";
import { followDrawn } from "../lib/ptyDrawn";
import { registerTileScreen, type TileScreenNow } from "../lib/tileScreen";
import { useTiles, type Tile } from "../store/tileStore";
import { act, renderUi, screen } from "./render";

const on = { left: 3, of: 3, until: Date.now() + 3_600_000, stopped: null };
const room = (extra: Partial<ConnectState> = {}): ConnectState => ({
  enabled: true, paused: false, version: 1, items: [], edges: [],
  nodes: [{ id: "a", pty: "pty-a", provider: "Claude", account: null, cwd: "/p", ready: true, capable: true, paused: false, orchestrator: true } as Peer],
  waking: { a: on }, ...extra,
});
const idle = (extra: Partial<TileScreenNow> = {}): TileScreenNow => ({
  tail: "", blockTail: "", promptIdle: true, draft: false, working: false, decision: false, overlay: false, readyBox: true, boxDrawn: true,
  lastOutputAt: 0, lastInputAt: 0, holds: () => null, ...extra,
});
const due: WakeNext = { lead: "a", item: "task-1", to: "d", pty: "pty-d", held: null };

function Loop({ state }: { state: ConnectState }) {
  const held = useWaking("w", state, () => state);
  return <p data-testid="held" data-why={held.map((h) => `${h.to} ${h.why} ${h.item}`).join("|")}>{held.map((h) => `${h.lead} ${h.to}: ${h.words}`).join("|")}</p>;
}

describe("the wake loop", () => {
  let look = idle();
  let next: WakeNext[] = [due];
  let off = () => {};
  let answer: Partial<CompareAnswer> = {};
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    look = idle();
    next = [due];
    answer = {};
    useTiles.setState({ byWorkspace: { w: { tiles: [{
      id: "tile-d", ptyId: "pty-d", workspaceId: "w", kind: "claude", label: "Docs", cwd: "/p", status: "running", pendingClose: false, expanded: false,
      startedAt: 1, lastOutputAt: 1, promptBoxIdle: true, inputEmpty: true, inputDraft: false, question: null,
      readiness: { lastOutputAt: 0, matcherIdle: true, leftReadyAt: 0 },
    } as unknown as Tile] } } } as never);
    off = registerTileScreen("tile-d", () => look);
  });
  afterEach(() => {
    off();
    vi.restoreAllMocks();
    vi.useRealTimers();
    setPlatformForTests(null);
    useTiles.setState({ byWorkspace: {} });
  });
  const mount = (state = room()) => renderUi(<Loop state={state} />, { fixtures: {
    connect_wake_next: () => next, connect_wake: () => undefined, connect_wake_enter: () => undefined, tile_screen_block: () => null, pty_write: () => undefined,
    connect_refused: null,
    compare_tile_answer: () => ({ vendor: "claude", conversation: "known", turn: "done", answer: "Private answer", ...answer }) as CompareAnswer,
  } });
  const pass = () => act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
    await new Promise((done) => setTimeout(done, 20));
  });

  it("names the item and the chat, and gives no words of its own", async () => {
    const r = mount();
    await pass();
    expect(r.tauri.callsOf("connect_wake").map((c) => c.args)).toEqual([{ workspaceId: "w", item: "task-1", to: "d" }]);
    expect(r.tauri.callsOf("pty_write")).toEqual([]);
  });

  it("wakes at the backend's tick while the page's own timers stand still", async () => {
    const r = mount();
    const later = Date.now() + 60_000;
    vi.spyOn(Date, "now").mockImplementation(() => later);
    const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
    await settle();
    expect(r.tauri.callsOf("connect_wake")).toEqual([]);
    act(() => r.tauri.emit(TICK, null));
    await settle();
    expect(r.tauri.callsOf("connect_wake")).toHaveLength(1);
  });

  it.each<[string, () => void]>([
    ["a question is open", () => { look = idle({ decision: true }); }],
    ["something is typed", () => { look = idle({ draft: true }); }],
    ["the screen can't say", () => { look = idle({ promptIdle: null, readyBox: null, draft: null }); }],
    ["the backend holds it", () => { next = [{ ...due, held: "question" }]; }],
  ])("wakes nothing when %s, and says why", async (_, change) => {
    change();
    const r = mount();
    await pass();
    expect(r.tauri.callsOf("connect_wake")).toEqual([]);
    expect(screen.getByTestId("held").textContent).toMatch(/^a d: ./);
  });

  it("says so when a free chat's screen hasn't shown it for a minute, and never of one at work", async () => {
    // 2026-12-30: a task waited 8 minutes for a Codex, and the page said "Up next".
    let t = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => t);
    look = idle({ promptIdle: null, readyBox: null });
    const r = mount();
    const why = async (seconds = 0) => { t += seconds * 1000; await pass(); return screen.getByTestId("held").dataset.why; };
    expect(await why()).toBe("d null task-1");
    expect(await why(55)).toBe("d null task-1");
    expect(await why(10)).toBe("d unclear task-1");
    // The time is of this task, in a chat that is free all along.
    next = [{ ...due, item: "task-2" }];
    expect(await why()).toBe("d null task-2");
    next = [{ ...due, item: "task-2", held: "busy" }];
    expect(await why(300)).toBe("d busy task-2");
    next = [{ ...due, item: "task-2" }];
    expect(await why()).toBe("d null task-2");
    expect(await why(65)).toBe("d unclear task-2");
    // Another chat that is woken in the meantime doesn't start it again.
    next = [{ ...due, item: "task-3", to: "e", pty: "pty-e" }, { ...due, item: "task-2" }];
    expect(await why()).toContain("d unclear task-2");
    expect(r.tauri.callsOf("connect_wake")).toEqual([]);
    look = idle();
    expect(await why()).not.toContain("unclear");
    expect(r.tauri.callsOf("connect_wake").length).toBeGreaterThan(0);
  });

  it("counts that minute also where the backend doesn't know the chat's state, only while no turn is open", async () => {
    let t = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => t);
    const as = (held: WakeNext["held"]) => { next = [{ ...due, held }]; };
    as("unknown");
    const r = mount();
    const why = async (seconds = 0) => { t += seconds * 1000; await pass(); return screen.getByTestId("held").dataset.why; };
    expect(await why()).toBe("d unknown task-1");
    expect(await why(65)).toBe("d unclear task-1");
    // The two reasons are one wait.
    as(null);
    look = idle({ promptIdle: null, readyBox: null });
    expect(await why()).toBe("d unclear task-1");
    // Unknown now and then in the middle of a turn: the count starts again.
    for (const held of ["busy", "unknown", "busy", "unknown"] as const) {
      as(held);
      expect(await why(50)).toBe(`d ${held} task-1`);
    }
    // A turn silent for long, or one nobody can place, is never told as free.
    for (const doubt of [{ turn: "open" }, { conversation: "ambiguous" }, { conversation: "none" }] as Partial<CompareAnswer>[]) {
      answer = doubt;
      await why();
      expect(await why(300), JSON.stringify(doubt)).toBe("d unknown task-1");
    }
    answer = {};
    look = idle({ working: true });
    await why();
    expect(await why(300)).toBe("d unknown task-1");
    expect(r.tauri.callsOf("connect_wake")).toEqual([]);
  });

  it.each<[string, Partial<TileScreenNow>, WakeNext["held"], boolean]>([
    ["text in a free box", { draft: true }, null, true],
    ["text in a box the backend calls busy", { draft: true, working: null }, "busy", true],
    ["text in a box the backend knows nothing of", { draft: true, working: null }, "unknown", true],
    ["a grey suggestion of the AI", { draft: false }, "busy", false],
    ["text typed while it works", { draft: true, working: true, promptIdle: false }, "busy", false],
    ["a menu", { draft: true, decision: true }, "busy", false],
  ])("tells the person's text from a chat at work: %s", async (_, screenNow, held, draft) => {
    look = idle(screenNow);
    next = [{ ...due, held }];
    const r = mount();
    await pass();
    expect(r.tauri.callsOf("connect_wake")).toEqual([]);
    expect(screen.getByTestId("held").textContent).toBe(`a d: ${draft ? DRAFT : HELD.busy}`);
    look = idle();
    next = [due];
    await pass();
    expect(r.tauri.callsOf("connect_wake").length).toBe(1);
    expect(screen.getByTestId("held").textContent).toBe("");
  });

  // The batch and xterm's own timers are slow in a hidden window.
  it("types nothing over a menu that arrived and wasn't drawn yet", async () => {
    const menu = () => { look = idle({ decision: true, readyBox: null, boxDrawn: false }); };
    const stream = followDrawn("pty-d", () => void setTimeout(() => { menu(); stream.drew(40); }, 5));
    stream.arrived(40, 0);
    const r = mount();
    await pass();
    expect(r.tauri.callsOf("connect_wake")).toEqual([]);
    expect(screen.getByTestId("held").textContent).not.toBe("");
    // Answered: the number goes along, for the backend to compare.
    look = idle();
    await pass();
    expect(r.tauri.callsOf("connect_wake").map((c) => c.args)).toEqual([{ workspaceId: "w", item: "task-1", to: "d", drawn: 40 }]);
    stream.end();
  });

  it("goes on to the next chat when the first one isn't free", async () => {
    look = idle({ draft: true });
    const free = registerTileScreen("tile-b", () => idle());
    useTiles.setState((s) => ({ byWorkspace: { w: { ...s.byWorkspace.w, tiles: [...s.byWorkspace.w.tiles,
      { ...s.byWorkspace.w.tiles[0], id: "tile-b", ptyId: "pty-b" }] } } }));
    next = [{ ...due, item: "task-0", to: "x", pty: "pty-x", held: "busy" }, due, { ...due, item: "task-2", to: "b", pty: "pty-b" }];
    const r = mount();
    await pass();
    expect(r.tauri.callsOf("connect_wake").map((c) => c.args.item)).toEqual(["task-2"]);
    expect(screen.getByTestId("held").textContent).toMatch(/^a x: .*\|a d: ./);
    free();
  });

  it("says it when the backend refuses, and looks without a line in the log each time", async () => {
    const r = mount();
    r.tauri.fixture("connect_wake", () => { throw "Plyloft couldn’t read it."; });
    await pass();
    expect(screen.getByTestId("held").textContent).toBe("a d: Plyloft couldn’t read it.");
    expect(r.tauri.callsOf("compare_tile_answer").map((c) => c.args)).toEqual([{ ptyId: "pty-d", quiet: true }]);
  });

  it("asks nothing without a permission that is on", async () => {
    for (const state of [room({ waking: {} }), room({ paused: true }), room({ enabled: false }), room({ waking: { a: { ...on, stopped: "used" } } })]) {
      const r = mount(state);
      await pass();
      expect(r.tauri.callsOf("connect_wake_next")).toEqual([]);
      r.unmount();
    }
  });

  describe("on Windows", () => {
    const codex = () => useTiles.setState((s) => ({ byWorkspace: { w: { ...s.byWorkspace.w, tiles: s.byWorkspace.w.tiles.map((t) => ({ ...t, kind: "codex" as const })) } } }));
    const answers = { compare_tile_answer: () => ({ vendor: "codex", conversation: "known", turn: "done", answer: "Private answer" }) as CompareAnswer };
    const codexBox = (text: string) => ["─ Worked for 3s • 11:22", "", `› ${text}`, "", "  gpt-6 high · ~/repo", "  ? for shortcuts"].join("\n");
    /** The box holds the sentence from the write until its Enter. It draws
     *  after the write was answered (before it: the test further down). */
    const drawn = (extra: Partial<TileScreenNow> = {}) => {
      let held = false;
      return {
        wake: () => { setTimeout(() => { held = true; look = idle({ lastOutputAt: Date.now(), blockTail: codexBox(WAKE_SENTENCE), holds: () => held, ...extra }); }); },
        enter: () => { held = false; look = idle({ lastOutputAt: Date.now(), working: true, holds: () => false }); },
      };
    };
    /** One look of the loop, then until it did what is waited for, however
     *  busy the computer. The caller says what it saw. */
    const until = (seen: () => boolean) => act(async () => {
      for (const end = Date.now() + 20_000; !seen() && Date.now() < end;) await new Promise((done) => setTimeout(done, 20));
    });
    const look5 = () => act(() => vi.advanceTimersByTimeAsync(5000));
    /** Past the time an Enter not taken is sent again (`SUBMIT_CONFIRM_MS`). */
    const later = () => act(() => new Promise((done) => setTimeout(done, 2000)));
    const UNSENT = "a d: Plyloft’s sentence is in its box, not sent.";
    const said = () => screen.getByTestId("held").textContent;
    beforeEach(() => setPlatformForTests("windows"));

    it("wakes Claude as on a Mac, with one write", async () => {
      const r = mount();
      await pass();
      expect(r.tauri.callsOf("connect_wake").map((c) => c.args)).toEqual([{ workspaceId: "w", item: "task-1", to: "d" }]);
      expect(r.tauri.callsOf("connect_wake_enter")).toEqual([]);
    });

    it("sends Codex’s Enter apart, once the box shows the sentence", async () => {
      codex();
      const box = drawn();
      const r = mount();
      r.tauri.fixture("compare_tile_answer", answers.compare_tile_answer);
      r.tauri.fixture("connect_wake", box.wake);
      r.tauri.fixture("connect_wake_enter", box.enter);
      await look5();
      await until(() => r.tauri.callsOf("connect_wake_enter").length > 0);
      await later();
      expect(r.tauri.callsOf("connect_wake").length).toBe(1);
      expect(r.tauri.callsOf("connect_wake_enter").map((c) => c.args)).toEqual([{ workspaceId: "w", item: "task-1", to: "d" }]);
      expect(r.tauri.callsOf("pty_write")).toEqual([]);
    }, 30_000);

    it("counts what Codex drew before the write was answered, once all of the sentence is there", async () => {
      codex();
      let sent = false;
      const show = (text: string) => { look = idle({ lastOutputAt: Date.now(), blockTail: codexBox(text), holds: () => !sent && text !== "" }); };
      const r = mount();
      r.tauri.fixture("compare_tile_answer", answers.compare_tile_answer);
      // Its first words only, then nothing more for longer than the quiet.
      r.tauri.fixture("connect_wake", async () => {
        show(WAKE_SENTENCE.slice(0, 40));
        await new Promise((done) => setTimeout(done, 20));
      });
      r.tauri.fixture("connect_wake_enter", () => { sent = true; });
      await look5();
      await until(() => r.tauri.callsOf("connect_wake").length > 0);
      await later();
      expect(r.tauri.callsOf("connect_wake_enter")).toEqual([]);
      // The rest is there, and its drawing is still the one before the answer.
      const { lastOutputAt } = look;
      show(WAKE_SENTENCE);
      look = { ...look, lastOutputAt };
      await act(() => new Promise((done) => setTimeout(done, 1000)));
      expect(r.tauri.callsOf("connect_wake_enter").length).toBe(1);
      await later();
      expect(said()).toBe("");
    }, 30_000);

    // A busy computer: its first words, then nothing drawn. The clock goes
    // ten times as fast here.
    it.each<[string, number | null]>([
      ["sends one Enter when the rest comes after 30 s of silence", 30_000],
      ["gives up within its 50 s when the rest never comes", null],
    ])("%s", async (_, whole) => {
      codex();
      const real = Date.now.bind(Date);
      const from = real();
      vi.spyOn(Date, "now").mockImplementation(() => from + (real() - from) * 10);
      let sent = false;
      let wrote = 0;
      let entered = 0;
      let gaveUp = 0;
      const show = (text: string) => { look = idle({ lastOutputAt: Date.now(), blockTail: codexBox(text), holds: () => !sent && text === WAKE_SENTENCE }); };
      const r = mount();
      r.tauri.fixture("compare_tile_answer", answers.compare_tile_answer);
      r.tauri.fixture("connect_wake", () => {
        wrote = Date.now();
        setTimeout(() => show(WAKE_SENTENCE.slice(0, 60)), 20);
        if (whole) setTimeout(() => show(WAKE_SENTENCE), whole / 10);
      });
      r.tauri.fixture("connect_wake_enter", () => { sent = true; entered = Date.now(); });
      await look5();
      for (const end = real() + 15_000; !entered && !gaveUp && real() < end;) {
        await act(() => new Promise((done) => setTimeout(done, 20)));
        if (wrote && said() !== "") gaveUp = Date.now();
      }
      await later();
      expect(r.tauri.callsOf("connect_wake").length).toBe(1);
      expect(r.tauri.callsOf("connect_wake_enter").length).toBe(whole ? 1 : 0);
      expect(said()).toBe(whole ? "" : UNSENT);
      if (whole) expect(entered - wrote).toBeGreaterThanOrEqual(whole + 500);
      else {
        expect(gaveUp - wrote).toBeGreaterThan(45_000);
        expect(gaveUp - wrote).toBeLessThan(60_000);
      }
    }, 30_000);

    it.each<[string, Partial<TileScreenNow>]>([
      ["a question came", { decision: true }],
      ["the person typed there", { lastInputAt: Number.MAX_SAFE_INTEGER }],
      ["the box doesn’t show it", { holds: () => false }],
      ["the screen can’t say", { holds: () => null }],
    ])("sends no Enter when %s", async (_, change) => {
      codex();
      const r = mount();
      r.tauri.fixture("compare_tile_answer", answers.compare_tile_answer);
      r.tauri.fixture("connect_wake", drawn(change).wake);
      await look5();
      await until(() => said() !== "");
      await later();
      expect(r.tauri.callsOf("connect_wake").length).toBe(1);
      expect(r.tauri.callsOf("connect_wake_enter")).toEqual([]);
      expect(said()).toBe(UNSENT);
    }, 30_000);

    it("sends no Enter to a menu that came with the sentence and wasn't drawn yet", async () => {
      codex();
      const r = mount();
      const stream = followDrawn("pty-d", () => void setTimeout(() => { look = idle({ decision: true, boxDrawn: false, holds: () => false }); stream.drew(9); }, 5));
      r.tauri.fixture("compare_tile_answer", answers.compare_tile_answer);
      const box = drawn();
      r.tauri.fixture("connect_wake", () => { box.wake(); setTimeout(() => stream.arrived(9, 0), 100); });
      await look5();
      await until(() => said() !== "");
      await later();
      expect(r.tauri.callsOf("connect_wake").length).toBe(1);
      expect(r.tauri.callsOf("connect_wake_enter")).toEqual([]);
      stream.end();
    }, 30_000);

    const last = (stopped: "used" | "person" | "paused") =>
      stopped === "paused" ? room({ paused: true, waking: { a: { ...on, left: 0, stopped } } }) : room({ waking: { a: { ...on, left: 0, stopped } } });
    /** The window reads the room again between the sentence and its Enter. */
    const meanwhile = async (stopped: "used" | "person" | "paused", ended: (r: ReturnType<typeof mount>) => boolean) => {
      codex();
      const box = drawn();
      const r = mount();
      r.tauri.fixture("compare_tile_answer", answers.compare_tile_answer);
      r.tauri.fixture("connect_wake", box.wake);
      r.tauri.fixture("connect_wake_enter", box.enter);
      await look5();
      await until(() => r.tauri.callsOf("connect_wake").length > 0);
      expect([r.tauri.callsOf("connect_wake").length, r.tauri.callsOf("connect_wake_enter").length]).toEqual([1, 0]);
      r.rerender(<Loop state={last(stopped)} />);
      await until(() => ended(r));
      await later();
      return r;
    };

    it("sends the Enter of the last wake, which ended the permission", async () => {
      const r = await meanwhile("used", (r) => r.tauri.callsOf("connect_wake_enter").length > 0);
      expect(r.tauri.callsOf("connect_wake_enter").length).toBe(1);
      expect(screen.getByTestId("held").textContent).toBe("");
    }, 30_000);

    it.each(["person", "paused"] as const)("sends no Enter once it is stopped (%s), and says so until the box is empty", async (stopped) => {
      const r = await meanwhile(stopped, () => said() !== "");
      expect(r.tauri.callsOf("connect_wake_enter")).toEqual([]);
      expect(said()).toBe(UNSENT);
      // Nothing waits there any more, for the backend.
      next = [];
      await pass();
      await pass();
      expect(said()).toBe(UNSENT);
      look = idle({ holds: () => false });
      await pass();
      expect(screen.getByTestId("held").textContent).toBe("");
    }, 30_000);
  });
});

describe("the permission", () => {
  it("is off until the press, with a number of wakes and hours, and can be stopped", async () => {
    const send = vi.fn(async () => true);
    const row = (waking?: NonNullable<ConnectState["waking"]>[string]) =>
      <ul><WakingRow lead="a" who="#1 Plan" waking={waking} name={(id) => "Chat " + id} held={[{ lead: "a", to: "d", words: "It isn’t at a free prompt.", why: "busy" }, { lead: "z", to: "y", words: "Another team’s.", why: null }]} act={send} /></ul>;
    const r = renderUi(row());
    expect(screen.getByText("Off")).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
    await r.user.selectOptions(screen.getByRole("combobox", { name: "Wakes: #1 Plan" }), "6");
    await r.user.click(screen.getByRole("button", { name: "Allow waking: #1 Plan" }));
    expect(send).toHaveBeenLastCalledWith({ op: "allowWaking", id: "a", wakes: 6, hours: 1 });
    r.rerender(row({ ...on, left: 2 }));
    expect(screen.getByText(/2 of 3 wakes left/)).toBeTruthy();
    expect(screen.getByText(/Something waits for Chat d/)).toBeTruthy();
    expect(screen.queryByText(/Another team/)).toBeNull();
    await r.user.click(screen.getByRole("button", { name: "Stop waking: #1 Plan" }));
    expect(send).toHaveBeenLastCalledWith({ op: "stopWaking", id: "a" });
    r.rerender(row({ ...on, left: 0, stopped: "used" }));
    expect(screen.getByText("Stopped: every wake was used")).toBeTruthy();
    expect(screen.queryByText(/Something waits for/)).toBeNull();
    r.rerender(<ul><WakingRow lead="a" who="#1 Plan" waking={{ ...on, left: 0, stopped: "used" }} name={(id) => "Chat " + id}
      held={[{ lead: "a", to: "d", words: "Plyloft’s sentence is in its box, not sent.", why: "unsent" }]} act={send} /></ul>);
    expect(screen.getByText("Something waits for Chat d. Plyloft’s sentence is in its box, not sent.")).toBeTruthy();
  });
});

it("says why a Codex whose conversation isn't known isn't woken, and leaves what to do to the Team list", () => {
  expect(HELD.changed).toMatch(/can’t tell which conversation/);
  expect(HELD.changed).not.toMatch(/ask|send|use Connect/i);
});
