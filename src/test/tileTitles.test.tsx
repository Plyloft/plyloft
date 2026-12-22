// Terminals block P2: Claude and Codex tiles take their conversation's
// name; a name the member gives wins, is passed to the CLI only at an empty
// input line, and a label another tile has gets " · 2".
import { afterEach, describe, expect, it } from "vitest";
import { useTiles } from "../store/tileStore";
import { lookForTileTitles, stopTileTitlesForTests } from "../store/tileTitles";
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
    expect(tile().id).toBe(launch.id);
    expect(tile().args).toBe(launch.args);
    expect(tile().newConversation).toBe(true);
    expect(tile().connectResumePty).toBe("codex-pty");
  });

  it("recognises repeated /new, ignores redraws and never restarts with obsolete arguments", () => {
    const tile = running();
    const s = useTiles.getState();
    for (const id of ["first", "second"]) {
      s.setCliSession(tile().id, id);
      s.markCodexScreen("codex-pty", true, false);
      s.markCodexScreen("codex-pty", false, true);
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
