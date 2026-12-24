// Terminals block P2: Claude and Codex tiles take their conversation's
// name; a name the member gives wins, is passed to the CLI only at an empty
// input line, and a label another tile has gets " · 2".
import { afterEach, describe, expect, it, vi } from "vitest";
import { codexStatusCheck } from "../lib/codexStatusCheck";
import { useTiles } from "../store/tileStore";
import { checkTransferredClaude, passNameAfterContinueOn, checkResumedCodex, lookForTileTitles, stopTileTitlesForTests } from "../store/tileTitles";
import { act, renderUi } from "./render";

const WS = "ws-1";
afterEach(() => {
  stopTileTitlesForTests();
  act(() => useTiles.setState({ byWorkspace: {} }));
});

function seed() {
  const s = useTiles.getState();
  s.addClaudeTile(WS, "/p");
  s.addClaudeTile(WS, "/p");
  s.addShellTile(WS, "/p");
  const tiles = useTiles.getState().byWorkspace[WS].tiles;
  tiles.forEach((t, i) => {
    s.setPtyId(t.id, `pty-${i}`);
  });
  act(() =>
    useTiles.setState((st) => ({
      byWorkspace: {
        ...st.byWorkspace,
        [WS]: { ...st.byWorkspace[WS], tiles: st.byWorkspace[WS].tiles.map((t) => ({ ...t, status: "running" as const })) },
      },
    })),
  );
  return useTiles.getState().byWorkspace[WS].tiles;
}

const labels = () => useTiles.getState().byWorkspace[WS].tiles.map((t) => t.label);

describe("automatic tile names (P2)", () => {
  it("rechecks just the moved Claude when its prompt appears and bounds retries for a slow copy", async () => {
    const { tauri } = renderUi(<div />, { fixtures: { terminal_tile_title: null } });
    const [a, b] = seed();
    passNameAfterContinueOn(a.id);
    await lookForTileTitles();
    checkTransferredClaude(b);
    await act(async () => { checkTransferredClaude(a); });
    expect(tauri.callsOf("terminal_tile_title").map(c => c.args.ptyId)).toEqual(["pty-0", "pty-1", "pty-0"]);
    for (let i = 0; i < 5; i++) await lookForTileTitles();
    expect(tauri.callsOf("terminal_tile_title").map(c => c.args.ptyId)).toEqual(["pty-0", "pty-1", "pty-0", "pty-0", "pty-0"]);
  });

  it("queues prompt verification behind an in-flight lookup and stops after the copy appears", async () => {
    let finish!: (value: unknown) => void;
    const pending = new Promise((resolve) => { finish = resolve; });
    let count = 0;
    renderUi(<div />, { fixtures: {
      terminal_tile_title: ({ ptyId }: Record<string, unknown>) => ptyId !== "pty-0" ? null :
        ++count === 1 ? pending : { rowId: "new", cliSessionId: "copy", followed: true, continued: true },
    } });
    const [a] = seed();
    passNameAfterContinueOn(a.id);
    const reading = lookForTileTitles();
    checkTransferredClaude(a);
    expect(count).toBe(1);
    finish({ rowId: "old", cliSessionId: "old" });
    await act(async () => { await reading; });
    expect(useTiles.getState().getTileByPtyId("pty-0")?.cliSessionId).toBe("copy");
    await lookForTileTitles();
    expect(count).toBe(2);
  });

  it("ignores an earlier title reply after a pencil edit and keeps the number on Continue on", async () => {
    let finish!: (value: unknown) => void;
    const pending = new Promise((resolve) => { finish = resolve; });
    renderUi(<div />, { fixtures: {
      terminal_tile_title: ({ ptyId }: Record<string, unknown>) => ptyId === "pty-0" ? pending : null,
    } });
    const [a] = seed();
    const reading = lookForTileTitles();
    act(() => {
      const store = useTiles.getState();
      store.renameTile(WS, a.id, "Release review");
      store.markUserLabel(a.id, "Release review");
      finish({ rowId: "first", title: "Old CLI title", titleSource: "user", cliSessionId: "convo" });
    });
    await act(async () => { await reading; });
    expect(labels()[0]).toBe("Release review");
    act(() => {
      useTiles.setState((s) => ({ byWorkspace: { [WS]: { ...s.byWorkspace[WS],
        tiles: s.byWorkspace[WS].tiles.map((t) => t.id === a.id ? { ...t, status: "done" as const } : t) } } }));
      useTiles.getState().restartTile(a.id, "continue", { account: "other", cliSessionId: "convo" });
    });
    expect(useTiles.getState().byWorkspace[WS].tiles[0]).toMatchObject({
      label: "Release review", pendingCliRename: "Release review", sessionNumber: a.sessionNumber,
    });
  });

  it("takes each conversation's title, a shell keeps its own, the same title twice gets · 2", async () => {
    const { tauri } = renderUi(<div />, {
      fixtures: {
        terminal_tile_title: ({ ptyId }: Record<string, unknown>) =>
          ptyId === "pty-2" ? null : { rowId: String(ptyId), title: "Fix the footer", titleSource: "first-message" },
      },
    });
    const [, , shell] = seed();
    await act(async () => {
      await lookForTileTitles();
    });
    expect(labels()).toEqual(["Fix the footer", "Fix the footer · 2", shell.label]);
    expect(tauri.callsOf("terminal_tile_title").map((c) => c.args.ptyId)).toEqual(["pty-0", "pty-1"]);
  });

  it("a member's name wins over later titles and waits for an empty input line to reach the CLI", async () => {
    renderUi(<div />, {
      fixtures: { terminal_tile_title: { rowId: "r", title: "Claude's title", titleSource: "cli" } },
    });
    const [a] = seed();
    act(() => {
      expect(useTiles.getState().renameTile(WS, a.id, "My work").ok).toBe(true);
      useTiles.getState().markUserLabel(a.id, "My work");
    });
    act(() => useTiles.getState().setTitleLabel(a.id, "Claude's title", "auto"));
    expect(labels()[0]).toBe("My work");
    // Renamed inside the CLI: that is the member's too.
    act(() => useTiles.getState().setTitleLabel(a.id, "Renamed in Claude", "user"));
    expect(labels()[0]).toBe("Renamed in Claude");
    // The pending /rename is taken once.
    expect(useTiles.getState().takePendingCliRename("pty-0")).toBe("My work");
    expect(useTiles.getState().takePendingCliRename("pty-0")).toBeNull();
    // A shell gets no /rename.
    const shell = useTiles.getState().byWorkspace[WS].tiles[2];
    act(() => useTiles.getState().markUserLabel(shell.id, "builds"));
    expect(useTiles.getState().takePendingCliRename("pty-2")).toBeNull();
  });
});

describe("Codex conversation changes in the same terminal", () => {
  function running() {
    const s = useTiles.getState();
    const t = s.addCodexTile(WS, "/p", { args: ["resume", "first"], cliSessionId: "first", label: "Review", labelSource: "user" });
    s.setPtyId(t.id, "codex-pty");
    s.markUserLabel(t.id, "Review");
    return () => useTiles.getState().getTileByPtyId("codex-pty")!;
  }

  it("drops delayed names and ids on selection while preserving the mounted terminal", async () => {
    let finish!: (value: unknown) => void;
    const pending = new Promise((resolve) => { finish = resolve; });
    renderUi(<div />, { fixtures: { terminal_tile_title: () => pending } });
    const tile = running();
    const launch = tile();
    const reading = lookForTileTitles();
    const s = useTiles.getState();
    s.markMenu("codex-pty", true);
    s.markMenu("codex-pty", false);
    expect(tile().cliSessionId).toBe("first");
    s.markSubmitted("codex-pty", true);
    finish({ rowId: "first", cliSessionId: "first", title: "Review", titleSource: "user" });
    await reading;
    expect(tile().cliSessionId).toBeUndefined();
    expect(tile().userName).toBeUndefined();
    expect(tile().pendingCliRename).toBeUndefined();
    expect(tile().label).not.toBe("Review");
    expect(tile().submittedAt).toBeUndefined();
    expect(tile().id).toBe(launch.id);
    expect(tile().args).toBe(launch.args);
    expect(tile().newConversation).toBe(true);
    expect(tile().connectResumePty).toBe("codex-pty");
  });

  it("binds a matching status to this selection only, without restoring Connect or overwriting a pencil edit", async () => {
    let finish!: (value: unknown) => void;
    const pending = new Promise((resolve) => { finish = resolve; });
    const { tauri } = renderUi(<div />, { fixtures: { terminal_tile_title: () => pending } });
    const tile = running();
    const s = useTiles.getState();
    s.markSubmitted("codex-pty", true);
    const stale = checkResumedCodex(tile(), "old");
    s.markSubmitted("codex-pty", true);
    finish({ rowId: "stale", cliSessionId: "old", title: "Not this one" });
    await stale;
    expect(tile().cliSessionId).toBeUndefined();
    await checkResumedCodex(tile(), "different");
    expect(tile().cliSessionId).toBeUndefined();
    const seen = checkResumedCodex(tile(), "old");
    s.renameTile(WS, tile().id, "Safety check");
    s.markUserLabel(tile().id, "Safety check");
    await seen;
    expect(tile().cliSessionId).toBe("old");
    expect(tile().label).toBe("Safety check");
    expect(tile().newConversation).toBe(true);
    expect(tile().connectResumePty).toBe("codex-pty");
    expect(tauri.callsOf("pty_write")).toHaveLength(0);
    expect(tauri.callsOf("terminal_tile_title")[2].args).toEqual({ ptyId: "codex-pty", generation: 2, statusSession: "old" });
  });

  it("asks again for the session /status showed while Codex still holds the earlier file, and stops at another selection", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let writer: string | null = null;
      const { tauri } = renderUi(<div />, { fixtures: {
        terminal_tile_title: () => ({ rowId: "current", cliSessionId: writer, title: null }),
      } });
      const tile = running();
      const s = useTiles.getState();
      const checks = () => tauri.callsOf("terminal_tile_title").filter(c => c.args.statusSession).length;
      s.markSubmitted("codex-pty", true);
      await checkResumedCodex(tile(), "old");
      await checkResumedCodex(tile(), "old");
      await act(() => vi.advanceTimersByTimeAsync(8_100));
      expect(checks()).toBe(4); // one chain, not two
      expect(tile().cliSessionId).toBeUndefined();
      writer = "old";
      await act(() => vi.advanceTimersByTimeAsync(4_000));
      expect(tile().cliSessionId).toBe("old");
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      expect(checks()).toBe(5);

      writer = null;
      s.markSubmitted("codex-pty", true);
      await checkResumedCodex(tile(), "old");
      s.markSubmitted("codex-pty", true); // another row picked
      writer = "old";
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      expect(checks()).toBe(6);
      expect(tile().cliSessionId).toBeUndefined();

      writer = null;
      await checkResumedCodex(tile(), "old");
      await act(() => vi.advanceTimersByTimeAsync(300_000));
      expect(checks()).toBe(6 + 30);
    } finally {
      vi.useRealTimers();
    }
  });

  it("restores the title after /new and /resume only with matching status and native evidence", async () => {
    const id = "0194074a-5000-7000-8000-0123456789ab";
    let writer = "different";
    const { tauri } = renderUi(<div />, { fixtures: {
      terminal_tile_title: () => ({ rowId: "current", cliSessionId: writer, title: "Project notes", titleSource: "user" }),
    } });
    const tile = running();
    const s = useTiles.getState();
    s.setStatus(tile().id, "running");
    s.setCliSession(tile().id, id);
    s.markCodexScreen("codex-pty", true, false);
    s.markCodexScreen("codex-pty", false, true);
    s.markSubmitted("codex-pty", true);
    const gen = tile().codexChange!.generation;
    expect(gen).toBe(2);
    const probe = codexStatusCheck();
    const rows = ["Session status", "Overview Configuration Session", "Session: " + id,
      "←/→ tabs   ↑/↓ select   c copy all   u usage   esc close"];
    for (const match of [false, true]) {
      if (match) writer = id;
      probe.input("/status", gen, 1, 80, 0, () => []);
      probe.input("\r", gen, 2, 80, 0, () => ["› /status"]);
      const shown = probe.observe(gen, 3, 80, () => [], rows);
      expect(shown).toBe(id);
      await checkResumedCodex(tile(), shown!);
      expect(tile().cliSessionId).toBe(match ? id : undefined);
      expect(tile().label).toBe(match ? "Project notes" : "codex 1");
      expect(tile().newConversation).toBe(true);
      expect(tile().connectResumePty).toBe("codex-pty");
    }
    expect(tauri.callsOf("pty_write")).toHaveLength(0);
  });

  it("recognises repeated /new, ignores redraws and never restarts with obsolete arguments", () => {
    const tile = running();
    const s = useTiles.getState();
    for (const id of ["first", "second"]) {
      s.setCliSession(tile().id, id);
      s.markCodexScreen("codex-pty", true, false);
      s.markSubmitted("codex-pty");
      const submitted = tile().submittedAt;
      s.markCodexScreen("codex-pty", false, true);
      expect(tile().codexChange?.freshSince).toBe(submitted);
      expect(tile().submittedAt).toBeUndefined();
      expect(tile().cliSessionId).toBeUndefined();
      const changed = tile();
      s.markCodexScreen("codex-pty", false, true);
      expect(tile()).toBe(changed);
    }
    const done = { ...tile(), status: "done" as const };
    useTiles.setState((st) => ({ byWorkspace: { [WS]: { ...st.byWorkspace[WS], tiles: [done] } } }));
    s.restartTile(done.id);
    expect(useTiles.getState().byWorkspace[WS].tiles[0].args).toBeUndefined();
  });
});
