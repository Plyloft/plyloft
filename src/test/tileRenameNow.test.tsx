// Terminals block P2 walk: a member's tile name reaches Claude as `/rename`
// as soon as its prompt is idle and empty — not at the session's next
// output (in the walk that was after a `/clear`, and named the new
// conversation). After a `/clear` the name is queued again for the new one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { Terminal } from "../components/Terminal";
import { setPlatformForTests } from "../lib/platform";
import { passNameToCli } from "../lib/cliRename";
import { liveScreenFacts, registerTileScreen, tileScreenNow, type TileScreenNow } from "../lib/tileScreen";
import type { CompareAnswer } from "../lib/compareIpc";
import { deliveryGate } from "../lib/compareView";
import { factsOfTile } from "../store/compareActions";
import questions from "./fixtures/agentQuestions.json";
import { Tile as TileView } from "../components/Tile";
import { useTiles, type Tile } from "../store/tileStore";
import { lookForTileTitles, lookSoon, stopTileTitlesForTests } from "../store/tileTitles";
import { act, renderUi, screen, waitFor } from "./render";

let termRows = 4;
let screenRows: string[] = ["❯ "];
/** What the terminal parses, for a test whose screens follow the bytes. */
let drawnBy: ((text: string) => void) | undefined;
let memberKey: ((text: string) => void) | undefined;
// 1.181.0: rows whose cells the test draws (the input row's), each cell dim
// (Claude's grey suggestion) or plain (the member's typing). Other rows have
// no cell API, as before: the text alone decides there.
let screenCells: Record<number, Array<{ ch: string; dim: boolean; inverse?: boolean }>> = {};
vi.mock("@xterm/xterm", () => {
  // Anything the component calls that the test does not care about is a
  // callable no-op whose properties are no-ops too.
  const deep = (): unknown =>
    new Proxy(function () {}, {
      get: (_t, prop) => (prop === "dispose" ? () => {} : deep()),
      apply: () => deep(),
    });
  class FakeTerm {
    cols = 100;
    rows = termRows;
    options: Record<string, unknown> = {};
    buffer = {
      active: {
        baseY: 0,
        get length() {
          return screenRows.length;
        },
        getLine: (i: number) => {
          const cells = screenCells[i];
          if (!cells) return { translateToString: () => screenRows[i] ?? "" };
          return {
            translateToString: () => screenRows[i] ?? "",
            length: cells.length,
            getCell: (x: number) => {
              const c = cells[x];
              if (!c) return undefined;
              return {
                getChars: () => c.ch,
                isDim: () => (c.dim ? 1 : 0),
                isInverse: () => (c.inverse ? 1 : 0),
                isFgDefault: () => true,
                isFgRGB: () => false,
                getFgColor: () => 0,
              };
            },
          };
        },
      },
    };
    constructor() {
      return new Proxy(this, {
        get(target, prop, receiver) {
          if (prop in target) return Reflect.get(target, prop, receiver);
          if (prop === "then") return undefined;
          return deep();
        },
      });
    }
    onData(handler: (data: string) => void) {
      memberKey = handler;
      return { dispose() { memberKey = undefined; } };
    }
    write(data: string | Uint8Array, done?: () => void) {
      drawnBy?.(typeof data === "string" ? data : new TextDecoder().decode(data));
      done?.();
    }
  }
  return { Terminal: FakeTerm };
});
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} dispose() {} proposeDimensions() { return undefined; } } }));
vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: class { dispose() {} onContextLoss() { return { dispose() {} }; } } }));
vi.mock("@xterm/addon-search", () => ({ SearchAddon: class { dispose() {} } }));
vi.mock("@xterm/addon-image", () => ({ ImageAddon: class { dispose() {} } }));

const IDLE = ["────────────", "❯ ", "────────────", "? for shortcuts"];
const bytes = (text: string) => Array.from(new TextEncoder().encode(text));

afterEach(() => {
  termRows = 4;
  screenCells = {};
  drawnBy = undefined;
  stopTileTitlesForTests();
  act(() => useTiles.setState({ byWorkspace: {} }));
  vi.restoreAllMocks();
});

function tile(): Tile {
  return {
    id: "t1",
    workspaceId: "ws",
    kind: "claude",
    ptyId: "pty-1",
    label: "claude",
    cwd: "/code",
    startedAt: Date.now() - 60_000,
    status: "running",
    pendingClose: false,
    expanded: false,
  } as Tile;
}

const typed = (view: ReturnType<typeof renderUi>) =>
  view.tauri.callsOf("pty_write").map((c) => new TextDecoder().decode(new Uint8Array(c.args.data as number[])));

it("tracks a resumed Codex tile through the local status tabs without sending any extra keys", async () => {
  const id = "0194074a-5000-7000-8000-0123456789ab";
  screenRows = ["Resume a previous session", "  Synthetic", "enter resume · esc exit · ↑/↓ browse"];
  const codex: Tile = { ...tile(), kind: "codex", label: "Before", cliSessionId: id };
  act(() => useTiles.setState({ byWorkspace: { ws: { tiles: [codex], expandedTileId: null, detailTileId: null } } }));
  const current = () => useTiles.getState().getTileByPtyId("pty-1")!;
  const view = renderUi(<Terminal cmd="codex" cli="codex" workspaceId="ws" readiness="codex" />, {
    fixtures: { pty_spawn: "pty-1", cli_fresh_check: null, pty_resize: null, pty_write: null, tile_screen_block: null,
      terminal_tile_title: ({ statusSession }: Record<string, unknown>) => statusSession === id
        ? { rowId: "current", cliSessionId: id, title: "Recovered", titleSource: "user" } : null },
  });
  view.tauri.allowUnhandled();
  const draw = (rows: string[]) => act(() => {
    screenRows = rows;
    view.tauri.emit("pty://data", { id: "pty-1", data: bytes("redraw") });
  });
  await waitFor(() => expect(memberKey).toBeTypeOf("function"));
  act(() => memberKey!("\r"));
  expect(current().cliSessionId).toBeUndefined();
  draw(["› /statu"]); // The last letter has not been painted at Enter.
  act(() => { memberKey!("/status"); memberKey!("\r"); });
  const panel = (field: string) => ["Session status", "Overview Configuration Session", field,
    "←/→ tabs   ↑/↓ select   c copy all   u usage   esc close"];
  draw(panel("Workspace: " + id));
  await waitFor(() => expect(current().menuInView).toBe(true), { timeout: 3000 });
  expect(current().cliSessionId).toBeUndefined();
  act(() => { memberKey!("\x1b[C"); memberKey!("\x1b[C"); });
  draw(panel("Session: " + id));
  await waitFor(() => expect(current().label).toBe("Recovered"), { timeout: 3000 });
  expect(current().cliSessionId).toBe(id);
  expect(current().connectResumePty).toBe("pty-1");
  expect(current().submittedAt).toBeUndefined(); // a local panel cannot finish a turn
  act(() => memberKey!("\x1b"));
  draw(["› Ask Codex to do anything", "  GPT · ~/example", "  ? for shortcuts"]);
  await waitFor(() => expect(current().menuInView).toBe(false), { timeout: 3000 });
  expect(typed(view).join("")).toBe("\r/status\r\x1b[C\x1b[C\x1b");
  act(() => { memberKey!("real turn"); memberKey!("\r"); });
  expect(current().submittedAt).toBeTypeOf("number");
  act(() => { memberKey!("/status"); memberKey!("\r"); });
  draw(panel("Session: " + id));
  act(() => memberKey!("\x1b"));
  expect(current().submittedAt).toBeUndefined();
  expect(current().cliSessionId).toBe(id);
});

const IDLE_ROW = (text: string) => ["────────────", `❯ ${text}`, "────────────", "? for shortcuts"];
/** The CLI draws what is typed into its box, and empties it at the Enter. */
function drawTyped({ data }: Record<string, unknown>): null {
  const text = new TextDecoder().decode(new Uint8Array(data as number[]));
  screenCells = {};
  screenRows = IDLE_ROW(text === "\r" ? "" : text);
  return null;
}
const tileScreen = (rows: string[]): TileScreenNow => ({
  ...liveScreenFacts("claude", rows, null), overlay: false, lastOutputAt: 0, lastInputAt: 0, holds: () => null,
});

/** The person's own status line may have a clock: its row is written again and
 *  again, and the terminal is never silent. */
describe("a box under which something always changes", () => {
  // The clock is the test's own from the start on: on a busy computer two
  // frames can last longer than the 700 ms that make a box free.
  afterEach(() => { vi.useRealTimers(); });
  const start = async (kind: "claude" | "codex") => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame", "Date"] });
    termRows = 12;
    act(() => useTiles.setState({ byWorkspace: { ws: { tiles: [{ ...tile(), kind }], expandedTileId: null, detailTileId: null } } }));
    const view = renderUi(<Terminal cmd={kind} cli={kind} workspaceId="ws" readiness={kind} screenTileId="t1" />, {
      fixtures: { pty_spawn: "pty-1", cli_fresh_check: null, pty_resize: null, pty_write: null, tile_screen_block: null, terminal_tile_title: null },
    });
    view.tauri.allowUnhandled();
    for (let i = 0; i < 100 && view.tauri.listeners("pty://data") !== 1; i++) await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(view.tauri.listeners("pty://data")).toBe(1);
    return view;
  };
  const current = () => useTiles.getState().getTileByPtyId("pty-1")!;
  const gate = (kind: "claude" | "codex") =>
    deliveryGate(kind, factsOfTile(current(), tileScreenNow("t1")), { conversation: "known", turn: "done" } as CompareAnswer, "send");
  /** Prints every `every` ms for `ms`; `rows` says what is drawn then. */
  const print = async (view: Awaited<ReturnType<typeof start>>, ms: number, rows: (n: number) => string[], every = 150) => {
    for (let n = 0; n * every < ms; n++) {
      act(() => {
        screenRows = rows(n);
        view.tauri.emit("pty://data", { id: "pty-1", data: bytes("clock") });
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(every); });
    }
  };
  const RULE = "─".repeat(40);
  const claude = (above: string[], box: string, foot: string) => [...above, RULE, `❯${box}`, RULE, foot, "  ⏵⏵ auto mode on (shift+tab to cycle)"];
  const DONE = ["⏺ Done.", "", "✻ Worked for 3s · done 9:20 AM", ""];

  it("is known to be free, for Claude and for Codex", async () => {
    let view = await start("claude");
    await print(view, 2400, (n) => claude(DONE, "", `  main  ${n}`));
    expect(current().promptBoxIdle).toBe(true);
    expect(gate("claude")).toBeNull();
    view.unmount();
    view = await start("codex");
    await print(view, 2400, (n) => ["─ Worked for 3s • 11:22", "", "› Ask Codex to do anything", "", `  gpt high · ~/a${" ".repeat(n % 3)} ⠂`, "  ? for shortcuts"]);
    expect(current().promptBoxIdle).toBe(true);
    expect(gate("codex")).toBeNull();
  }, 20_000);

  it("is not, while it is anything else or only for a moment", async () => {
    const view = await start("claude");
    const never: [string, (n: number) => string[]][] = [
      ["a turn", (n) => claude([`✳ Pondering… (${n}s · esc to interrupt)`, ""], "", "  main")],
      ["the person's words", (n) => claude(DONE, " my own words", `  main  ${n}`)],
      ["a question", () => [RULE, " Bash command", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", " Esc to cancel · Tab to amend"]],
      ["now and then", (n) => (n % 3 === 2 ? claude(["✳ Pondering… (3s)", ""], "", "  main") : claude(DONE, "", `  main  ${n}`))],
    ];
    for (const [what, rows] of never) {
      await print(view, 1650, rows);
      expect(current().promptBoxIdle, what).not.toBe(true);
    }
  }, 20_000);

  it("is not, where work is drawn between two looks at the screen", async () => {
    // A look every 300 ms at most: a frame of work can come and go unseen.
    for (const every of [60, 75, 90, 100, 120, 150, 200]) for (const of of [2, 3, 4, 5, 6]) for (const at of [0, 1]) {
      // Free for less than the 700 ms, every time.
      if ((of - 1) * every >= 700 || at >= of) continue;
      const view = await start("claude");
      let known = false;
      await print(view, 4000, (n) => {
        known ||= current().promptBoxIdle === true;
        return n % of === at ? claude(["✳ Pondering… (3s)", ""], "", "  main") : claude(DONE, "", `  main  ${n}`);
      }, every);
      expect(known || current().promptBoxIdle === true, `every ${every} ms, one of ${of}, from ${at}`).toBe(false);
      view.unmount();
    }
  }, 60_000);

  it("is not, where work is drawn over at once, or while the window hangs", async () => {
    const view = await start("claude");
    let known = false;
    drawnBy = (text) => { screenRows = text.endsWith("work") ? claude(["✳ Pondering… (3s)", ""], "", "  main") : claude(DONE, "", `  main  ${text}`); };
    const emit = (text: string) => view.tauri.emit("pty://data", { id: "pty-1", data: bytes(text) });
    // Both frames wait for the same drawing: only the second is ever on screen.
    for (let n = 0; n < 40; n++) {
      act(() => { if (n % 4 === 0) emit("work"); emit(`${n}`); });
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      known ||= current().promptBoxIdle === true;
    }
    // Two seconds in which the window draws nothing, with a turn in them.
    act(() => { emit("work"); vi.setSystemTime(Date.now() + 2000); emit("free"); });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(known || current().promptBoxIdle === true).toBe(false);
  }, 20_000);
});

it("what a new Claude draws counts as an answer once something was sent to it from elsewhere, not before", async () => {
  const rule = "─".repeat(60);
  const box = [rule, "❯", rule, "  ? for shortcuts"];
  termRows = 6;
  screenRows = ["Welcome back", "", ...box];
  act(() => useTiles.setState({ byWorkspace: { ws: { tiles: [tile()], expandedTileId: null, detailTileId: null } } }));
  const view = renderUi(<Terminal cmd="claude" cli="claude" workspaceId="ws" readiness="claude" screenTileId="t1" />, {
    fixtures: { pty_spawn: "pty-1", cli_fresh_check: null, pty_resize: null, pty_prompt_state: null, pty_prompt_idle: false, pty_write: null, tile_screen_block: null },
  });
  view.tauri.allowUnhandled();
  await waitFor(() => expect(view.tauri.listeners("pty://data")).toBe(1));
  const at = () => useTiles.getState().getTileByPtyId("pty-1")!.readiness!.lastOutputAt;
  const draws = async (row: string) => {
    act(() => {
      screenRows = [row, "", ...box];
      view.tauri.emit("pty://data", { id: "pty-1", data: bytes(row) });
    });
    await act(async () => new Promise((r) => setTimeout(r, 1_200)));
  };
  await draws("Welcome back");
  const first = at();
  await draws("Welcome back *");
  expect(at()).toBe(first);
  act(() => useTiles.getState().markSubmitted("pty-1"));
  const sentAt = useTiles.getState().getTileByPtyId("pty-1")!.submittedAt!;
  // Its answer never comes in the same millisecond.
  await new Promise((r) => setTimeout(r, 5));
  await draws("⏺ Blue.");
  expect(at()).toBeGreaterThan(sentAt);
}, 15_000);

describe("a member's tile name reaches the CLI", () => {
  it("is typed at an idle, empty prompt right away, with no output in between", async () => {
    screenRows = IDLE;
    act(() => useTiles.setState({ byWorkspace: { ws: { tiles: [tile()], expandedTileId: null, detailTileId: null } } }));
    const view = renderUi(<Terminal cmd="claude" cli="claude" workspaceId="ws" readiness="claude" screenTileId="t1" />, {
      fixtures: { pty_spawn: "pty-1", cli_fresh_check: null, pty_resize: null, pty_prompt_state: null, pty_prompt_idle: false, pty_write: drawTyped, tile_screen_block: null, terminal_tile_name_passed: null },
    });
    view.tauri.allowUnhandled();
    await waitFor(() => expect(view.tauri.listeners("pty://data")).toBe(1));
    act(() => view.tauri.emit("pty://data", { id: "pty-1", data: bytes("ready") }));
    await act(async () => new Promise((r) => setTimeout(r, 800)));
    expect(typed(view)).toEqual([]);
    // The member names the tile; Claude prints nothing after.
    act(() => useTiles.getState().markUserLabel("t1", "My work"));
    // The Enter is its own write (Codex 0.163 takes text + Enter in one write as a paste).
    await waitFor(() => expect(typed(view)).toEqual(["/rename My work", "\r"]), { timeout: 2000 });
    // Recorded as passed only once submitted.
    await waitFor(() => expect(view.tauri.callsOf("terminal_tile_name_passed").map((c) => c.args)).toEqual([{ ptyId: "pty-1", name: "My work" }]));
    expect(useTiles.getState().byWorkspace.ws.tiles[0].pendingCliRename).toBeUndefined();
  });

  it("keeps a guarded rename pending until the review ends, without replaying Enter", async () => {
    screenRows = IDLE;
    act(() => useTiles.setState({ byWorkspace: { ws: { tiles: [tile()], expandedTileId: null, detailTileId: null } } }));
    const current = () => useTiles.getState().getTileByPtyId("pty-1")!;
    let busy = true;
    const writes: string[] = [];
    const view = renderUi(<Terminal cmd="claude" cli="claude" workspaceId="ws" readiness="claude" screenTileId="t1" />, {
      fixtures: { pty_spawn: "pty-1", cli_fresh_check: null, pty_resize: null, tile_screen_block: null,
        terminal_tile_name_passed: null,
        pty_write: ({ data, automaticRename }: Record<string, unknown>) => {
          if (busy && automaticRename) throw "connect-rename-deferred";
          drawTyped({ data });
          writes.push(new TextDecoder().decode(new Uint8Array(data as number[])));
        } },
    });
    view.tauri.allowUnhandled();
    await waitFor(() => expect(view.tauri.listeners("pty://data")).toBe(1));
    act(() => useTiles.getState().markUserLabel("t1", "New title"));
    await waitFor(() => expect(typed(view).length).toBeGreaterThan(0), { timeout: 3000 });
    expect(writes).toEqual([]);
    expect(current().pendingCliRename).toBe("New title");
    expect(view.tauri.callsOf("terminal_tile_name_passed")).toHaveLength(0);
    busy = false;
    await waitFor(() => expect(writes).toEqual(["/rename New title", "\r"]), { timeout: 5000 });
    expect(view.tauri.callsOf("pty_write").every(c => c.args.automaticRename)).toBe(true);
    await waitFor(() => expect(current().pendingCliRename).toBeUndefined());
    expect(view.tauri.callsOf("terminal_tile_name_passed")).toHaveLength(1);
  });

  it("never retries a partial rename if a review opens between the two writes", async () => {
    let busy = false;
    const writes: string[] = [];
    const view = renderUi(<div />, { fixtures: {
      pty_write: ({ data, automaticRename }: Record<string, unknown>) => {
        if (busy && automaticRename) throw "connect-rename-deferred";
        writes.push(new TextDecoder().decode(new Uint8Array(data as number[])));
      },
    } });
    act(() => useTiles.setState({ byWorkspace: { ws: { tiles: [tile()], expandedTileId: null, detailTileId: null } } }));
    let rows = IDLE;
    const off = registerTileScreen("t1", () => tileScreen(rows));
    const result = await passNameToCli("pty-1", "New title", async () => { busy = true; rows = IDLE_ROW("/rename New title"); });
    off();
    expect(result).toBe("unsent");
    expect(writes).toEqual(["/rename New title"]);
    expect(typed(view)).toEqual(["/rename New title", "\r"]);
    expect(view.tauri.callsOf("terminal_tile_name_passed")).toHaveLength(0);
  });

  // 1.184.2: Plyloft answers no screen of an AI.
  it("types nothing at a question, and no Enter at one that came after the command", async () => {
    act(() => useTiles.setState({ byWorkspace: { ws: { tiles: [tile()], expandedTileId: null, detailTileId: null } } }));
    const view = renderUi(<div />, { fixtures: { pty_write: null, terminal_tile_name_passed: null } });
    const ask = questions.screens.filter((q) => q.vendor === "claude").map((q) => q.rows);
    let rows: string[] = [];
    const off = registerTileScreen("t1", () => tileScreen(rows));
    for (rows of ask) expect(await passNameToCli("pty-1", "New title", async () => {})).toBe("deferred");
    expect(typed(view)).toEqual([]);
    for (const question of ask) {
      rows = IDLE;
      await passNameToCli("pty-1", "New title", async () => { rows = question; });
    }
    expect(typed(view)).toEqual(ask.map(() => "/rename New title"));
    // A slow computer draws it late, under it 24 rows of commands: its Enter
    // still goes. Never drawn: unsent, and the name isn't forgotten.
    rows = IDLE;
    let looks = 0;
    const late = await passNameToCli("pty-1", "New title", async () => {
      looks += 1;
      if (looks === 6) rows = [...IDLE_ROW("/rename New title").slice(0, 3), ...Array(24).fill("  /rename     Rename the conversation")];
    });
    expect(late).toBeUndefined();
    expect(typed(view).slice(-2)).toEqual(["/rename New title", "\r"]);
    rows = IDLE;
    expect(await passNameToCli("pty-1", "New title", async () => {})).toBe("unsent");
    expect(typed(view).pop()).toBe("/rename New title");
    // Behind the person's own text it is no command: no Enter.
    const joined = await passNameToCli("pty-1", "New title", async () => { rows = IDLE_ROW("abc/rename New title"); });
    expect(joined).toBe("unsent");
    expect(typed(view).pop()).toBe("/rename New title");
    off();
    expect(await passNameToCli("pty-1", "New title", async () => {})).toBe("deferred");
  });

  // 1.181.0: a chat with turns behind it shows Claude's grey suggestion in
  // its input row, and the name used to wait for the next restart.
  const inputRow = (text: string, dim: boolean, inverseAt?: number) => [
    { ch: "❯", dim: false },
    { ch: " ", dim: false },
    ...[...text].map((ch, i) => ({ ch, dim, inverse: i === inverseAt })),
  ];
  const IDLE_WITH = IDLE_ROW;

  async function renamedOn(text: string, dim: boolean, name = "My work", inverseAt?: number) {
    screenRows = IDLE_WITH(text);
    screenCells = { 1: inputRow(text, dim, inverseAt) };
    act(() => useTiles.setState({ byWorkspace: { ws: { tiles: [tile()], expandedTileId: null, detailTileId: null } } }));
    const view = renderUi(<Terminal cmd="claude" cli="claude" workspaceId="ws" readiness="claude" screenTileId="t1" />, {
      fixtures: { pty_spawn: "pty-1", cli_fresh_check: null, pty_resize: null, pty_prompt_state: null, pty_prompt_idle: false, pty_write: drawTyped, tile_screen_block: null, terminal_tile_name_passed: null },
    });
    view.tauri.allowUnhandled();
    await waitFor(() => expect(view.tauri.listeners("pty://data")).toBe(1));
    act(() => view.tauri.emit("pty://data", { id: "pty-1", data: bytes("ready") }));
    await act(async () => new Promise((r) => setTimeout(r, 800)));
    act(() => useTiles.getState().markUserLabel("t1", name));
    return view;
  }

  // Review S1-2: never over anything that could be the member's.
  for (const [what, text, dim, inverseAt] of [
    ["a paste's placeholder drawn grey", "[Pasted text #1 +40 lines]", true, undefined],
    ["a paste's placeholder drawn plain", "[Pasted text #1 +40 lines]", false, undefined],
    ["an image's placeholder", "[Image #1]", true, undefined],
    ["one character under the cursor block", "x", true, 0],
  ] as const) {
    it(`is never typed over ${what}`, async () => {
      const view = await renamedOn(text, dim, "My work", inverseAt);
      await act(async () => new Promise((r) => setTimeout(r, 1200)));
      expect(typed(view)).toEqual([]);
      expect(useTiles.getState().byWorkspace.ws.tiles[0].pendingCliRename).toBe("My work");
    });
  }

  // Review S2-1: an automatic name is a conversation's first words; no
  // control character in it reaches the PTY as a key.
  it("types a name without its control characters, and nothing when none is left", async () => {
    const view = await renamedOn("run the tests", true, "\u001b[31mLark\u001b[0m\u0003 PPC\u007f");
    await waitFor(() => expect(typed(view)).toEqual(["/rename Lark PPC", "\r"]), { timeout: 2000 });
    await waitFor(() => expect(view.tauri.callsOf("terminal_tile_name_passed").map((c) => c.args)).toEqual([{ ptyId: "pty-1", name: "Lark PPC" }]));
  });

  it("types nothing for a name made only of control characters", async () => {
    const view = await renamedOn("run the tests", true, "\u001b\u0003\u007f");
    await act(async () => new Promise((r) => setTimeout(r, 1200)));
    expect(typed(view)).toEqual([]);
    expect(view.tauri.callsOf("terminal_tile_name_passed")).toHaveLength(0);
  });

  it("is typed over Claude's grey suggestion at an idle prompt, not left for the restart", async () => {
    const view = await renamedOn("run the tests", true);
    await waitFor(() => expect(typed(view)).toEqual(["/rename My work", "\r"]), { timeout: 2000 });
    expect(useTiles.getState().byWorkspace.ws.tiles[0].pendingCliRename).toBeUndefined();
  });

  it("is never typed over the member's own text, even beside a suggestion", async () => {
    const view = await renamedOn("my draft", false);
    await act(async () => new Promise((r) => setTimeout(r, 1200)));
    expect(typed(view)).toEqual([]);
    expect(useTiles.getState().byWorkspace.ws.tiles[0].pendingCliRename).toBe("My work");
  });

  it("waits, as before, when the input row's cells can't be read", async () => {
    screenRows = IDLE_WITH("run the tests");
    screenCells = {};
    act(() => useTiles.setState({ byWorkspace: { ws: { tiles: [tile()], expandedTileId: null, detailTileId: null } } }));
    const view = renderUi(<Terminal cmd="claude" cli="claude" workspaceId="ws" readiness="claude" screenTileId="t1" />, {
      fixtures: { pty_spawn: "pty-1", cli_fresh_check: null, pty_resize: null, pty_prompt_state: null, pty_prompt_idle: false, pty_write: drawTyped, tile_screen_block: null, terminal_tile_name_passed: null },
    });
    view.tauri.allowUnhandled();
    await waitFor(() => expect(view.tauri.listeners("pty://data")).toBe(1));
    act(() => view.tauri.emit("pty://data", { id: "pty-1", data: bytes("ready") }));
    await act(async () => new Promise((r) => setTimeout(r, 800)));
    act(() => useTiles.getState().markUserLabel("t1", "My work"));
    await act(async () => new Promise((r) => setTimeout(r, 1200)));
    expect(typed(view)).toEqual([]);
    expect(useTiles.getState().byWorkspace.ws.tiles[0].pendingCliRename).toBe("My work");
  });

  it("is queued again when the tile follows a new conversation after /clear, never into a /resumed one", async () => {
    let clock = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    let look: Record<string, unknown> = { rowId: "row-1", title: "My work", titleSource: "user" };
    const { tauri } = renderUi(<div />, {
      fixtures: {
        terminal_tile_title: ({ ptyId }: Record<string, unknown>) =>
          ptyId === "pty-1" ? look : { rowId: "row-b", title: "Footer", titleSource: "cli" },
        terminal_tile_rename: null,
      },
    });
    act(() =>
      useTiles.setState({
        byWorkspace: {
          ws: {
            tiles: [
              // The member's "My work", shown as "My work · 2" beside another tile's.
              { ...tile(), label: "My work · 2", labelSource: "user", userName: "My work" },
              { ...tile(), id: "t2", ptyId: "pty-2", label: "Footer", labelSource: "auto" },
            ],
            expandedTileId: null,
            detailTileId: null,
          },
        },
      }),
    );
    const pending = () => useTiles.getState().byWorkspace.ws.tiles.map((t) => t.pendingCliRename ?? null);
    const next = async (over: Record<string, unknown>) => {
      look = { ...look, ...over };
      clock += 60_000;
      await act(async () => {
        await lookForTileTitles();
      });
    };
    await next({});
    expect(pending()).toEqual([null, null]);
    // /resume inside Claude: even an unsent pencil edit must stay behind.
    act(() => useTiles.getState().markUserLabel("t1", "My work"));
    expect(pending()).toEqual(["My work", null]);
    await next({ rowId: "row-2", followed: true, conversationNamed: true });
    expect(pending()).toEqual([null, null]);
    // /clear: a fresh conversation takes the member's own name, as typed.
    await next({ rowId: "row-3", followed: true, conversationNamed: false });
    expect(pending()).toEqual(["My work", null]);
    expect(tauri.callsOf("terminal_tile_rename")).toHaveLength(0);
  });

  it("a restart keeps the member's name — on the tile, to the CLI, in the record — and resumes the conversation it is in", async () => {
    let clock = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    act(() =>
      useTiles.setState({
        byWorkspace: {
          ws: {
            tiles: [
              {
                ...tile(),
                label: "My work",
                labelSource: "user",
                userName: "My work",
                // Opened by Resume… on c-1, then a /clear moved it to c-2.
                args: ["--resume", "c-1"],
                cliSessionId: "c-2",
                status: "done",
              },
            ],
            expandedTileId: null,
            detailTileId: null,
          },
        },
      }),
    );
    act(() => useTiles.getState().restartTile("t1"));
    const fresh = useTiles.getState().byWorkspace.ws.tiles[0];
    expect([fresh.label, fresh.labelSource, fresh.pendingCliRename, fresh.args]).toEqual([
      "My work",
      "user",
      "My work",
      ["--resume", "c-2"],
    ]);
    // Its new row is named the member's way once it is looked at.
    act(() => useTiles.getState().setPtyId(fresh.id, "pty-9"));
    act(() =>
      useTiles.setState((st) => ({
        byWorkspace: { ws: { ...st.byWorkspace.ws, tiles: st.byWorkspace.ws.tiles.map((t) => ({ ...t, status: "running" as const })) } },
      })),
    );
    const { tauri } = renderUi(<div />, {
      fixtures: { terminal_tile_title: { rowId: "r9", title: "Claude's", titleSource: "cli", cliSessionId: "c-2" }, terminal_tile_rename: null },
    });
    clock += 60_000;
    await act(async () => {
      await lookForTileTitles();
    });
    expect(tauri.callsOf("terminal_tile_rename").map((c) => c.args)).toEqual([{ ptyId: "pty-9", title: "My work" }]);
    expect(useTiles.getState().byWorkspace.ws.tiles[0].label).toBe("My work");
  });

  it("Use the automatic name drops the member's name, in the record too, and looks again", async () => {
    act(() =>
      useTiles.setState({
        byWorkspace: {
          ws: {
            tiles: [{ ...tile(), label: "My work", labelSource: "user", userName: "My work", pendingCliRename: "My work" }],
            expandedTileId: null,
            detailTileId: null,
          },
        },
      }),
    );
    let title: Record<string, unknown> | null = null;
    const { tauri, user } = renderUi(<TileView tile={useTiles.getState().byWorkspace.ws.tiles[0]} env={null} workspaceCwd="/code" hidden={false} />, {
      fixtures: { terminal_tile_auto_name: { rowId: "r", title: null, titleSource: null }, terminal_tile_title: () => title },
    });
    tauri.allowUnhandled();
    await user.click(screen.getByRole("button", { name: "Use the automatic name" }));
    const t = useTiles.getState().byWorkspace.ws.tiles[0];
    expect([t.labelSource, t.userName, t.pendingCliRename]).toEqual([undefined, undefined, undefined]);
    // Challenger round 2: the default name at once, not the member's until a title turns up.
    expect(t.label).toBe("claude 1");
    await waitFor(() => expect(tauri.callsOf("terminal_tile_auto_name").map((c) => c.args)).toEqual([{ ptyId: "pty-1" }]));
    await waitFor(() => expect(tauri.callsOf("terminal_tile_title")).toHaveLength(1));
    expect(useTiles.getState().byWorkspace.ws.tiles[0].label).toBe("claude 1");
  });

  it("Use the automatic name shows the conversation's current title when the CLI has one", async () => {
    act(() =>
      useTiles.setState({
        byWorkspace: {
          ws: { tiles: [{ ...tile(), label: "My work", labelSource: "user", userName: "My work" }], expandedTileId: null, detailTileId: null },
        },
      }),
    );
    const { tauri, user } = renderUi(<TileView tile={useTiles.getState().byWorkspace.ws.tiles[0]} env={null} workspaceCwd="/code" hidden={false} />, {
      fixtures: {
        terminal_tile_auto_name: { rowId: "r", title: null, titleSource: null },
        terminal_tile_title: { rowId: "r", title: "Parser fix", titleSource: "cli" },
      },
    });
    tauri.allowUnhandled();
    await user.click(screen.getByRole("button", { name: "Use the automatic name" }));
    await waitFor(() => expect(useTiles.getState().byWorkspace.ws.tiles[0].label).toBe("Parser fix"));
    expect(useTiles.getState().byWorkspace.ws.tiles[0].labelSource).toBe("auto");
  });
});


describe("Codex's interim conversation title", () => {
  function seedTitle() {
    act(() => useTiles.setState({
      byWorkspace: { ws: { tiles: [{ ...tile(), kind: "codex", label: "First chat", labelSource: "auto", cliSessionId: "first" }], expandedTileId: null, detailTileId: null } },
    }));
    function CurrentTile() {
      const current = useTiles((s) => s.byWorkspace.ws?.tiles[0]);
      return current ? <TileView tile={current} env={null} workspaceCwd="/code" hidden={false} position={{ index: 0, count: 2 }} /> : null;
    }
    let title: Record<string, unknown> | null = null;
    const view = renderUi(<CurrentTile />, { fixtures: { terminal_tile_title: () => title } });
    view.tauri.allowUnhandled();
    const verify = async (id: string, name: string) => {
      title = { rowId: id, cliSessionId: id, title: name, titleSource: "cli" };
      lookSoon("pty-1");
      await act(async () => { await lookForTileTitles(); });
    };
    return { verify, user: view.user, tauri: view.tauri };
  }

  it("keeps the tile's identity and pencil name while a resumed conversation is unconfirmed, then shows successive verified names", async () => {
    const { verify, user, tauri } = seedTitle();
    const store = useTiles.getState();
    const hint = "Check chat with /status → Session";
    expect(screen.getByRole("slider", { name: "Position of First chat" })).toBeTruthy();
    expect(screen.queryByText(hint)).toBeNull();

    act(() => store.markSubmitted("pty-1", true));
    expect(screen.queryByText("First chat")).toBeNull();
    const fallback = store.getTileByPtyId("pty-1")!.label;
    const title = screen.getByRole("slider", { name: `Position of ${fallback}`, description: /waiting to identify the conversation selected in Codex/ });
    expect(title.textContent).toBe(fallback);
    expect(screen.getByText(hint).closest("details")?.open).toBe(false);
    expect(screen.getByText(hint).tagName).toBe("SUMMARY");
    expect(tauri.callsOf("pty_write")).toHaveLength(0);

    act(() => {
      expect(store.renameTile("ws", "t1", "My pencil name").ok).toBe(true);
      store.markUserLabel("t1", "My pencil name");
    });
    expect(screen.getByRole("slider", { name: "Position of My pencil name" }).textContent).toBe("My pencil name");
    await user.click(screen.getByText(hint));
    expect(screen.getByText("/status").closest("details")?.open).toBe(true);
    expect(screen.getByText(/terminal name is separate/).closest("details")?.open).toBe(true);
    expect(tauri.callsOf("pty_write")).toHaveLength(0);
    await verify("second", "Second chat");
    expect(screen.getByRole("slider", { name: "Position of My pencil name" })).toBeTruthy();
    expect(screen.queryByText(hint)).toBeNull();

    act(() => store.markSubmitted("pty-1", true));
    expect(screen.queryByText("My pencil name")).toBeNull();
    expect(screen.queryByText("Second chat")).toBeNull();
    expect(screen.getByText(hint)).toBeTruthy();
    await verify("third", "Third chat");
    expect(screen.getByRole("slider", { name: "Position of Third chat" })).toBeTruthy();
    expect(screen.queryByText(hint)).toBeNull();
  });

  it("keeps the history fallback on Windows without advertising the Mac Session check", async () => {
    setPlatformForTests("windows");
    try {
      const { user, tauri } = seedTitle();
      act(() => useTiles.getState().markSubmitted("pty-1", true));
      await user.click(screen.getByText("Reopen may ask you to choose this chat"));
      expect(screen.queryByText(/\/status/)).toBeNull();
      expect(screen.getByText(/choose the chat from history/)).toBeTruthy();
      expect(tauri.callsOf("pty_write")).toHaveLength(0);
    } finally {
      setPlatformForTests(null);
    }
  });

  it("explains a fresh prompt until its first message's conversation is identified, and clears the hint when the tile ends", async () => {
    const { verify } = seedTitle();
    const store = useTiles.getState();
    const startNew = () => act(() => {
      store.markCodexScreen("pty-1", true, false);
      store.markCodexScreen("pty-1", false, true);
    });
    startNew();
    const fallback = store.getTileByPtyId("pty-1")!.label;
    expect(screen.queryByText("First chat")).toBeNull();
    expect(screen.queryByText(/Check chat with|Reopen may ask you/)).toBeNull();
    expect(screen.getByRole("slider", { name: `Position of ${fallback}`, description: /after Codex records its first message/ }).textContent).toBe(fallback + "New conversation");
    await verify("new", "Fresh chat");
    expect(screen.getByRole("slider", { name: "Position of Fresh chat" })).toBeTruthy();
    expect(screen.queryByText("New conversation")).toBeNull();
    startNew();
    expect(screen.getByText("New conversation")).toBeTruthy();
    act(() => store.markExited("t1", 0));
    expect(screen.queryByText("New conversation")).toBeNull();
  });
});
