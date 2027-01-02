// 1.180.0 (E5): Continue on {name} on a Claude tile — the chip's menu
// (S2, S3, S4), the first-time sheet (S5–S8), the steps in order on an
// ended tile, the tile's lines when a step fails (S17, S18, S15 after the
// end) and their buttons pressed, two presses on one project, the Compare
// pair following the tile, and `restartTile` with an account.
import { afterEach, describe, expect, it, vi } from "vitest";
import { TileGrid } from "../components/TileGrid";
import { useTiles } from "../store/tileStore";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { useCompare } from "../store/compareStore";
import { continueOn, continueOrResume, useContinueOn } from "../store/continueOnActions";
import type { ClaudeAccountRow, ShellEnvInfo } from "../ipc";
import { liveScreenFacts, registerTileScreen, type TileScreenNow } from "../lib/tileScreen";
import { act, fireEvent, renderUi, screen, waitFor, within } from "./render";
import { setPlatformForTests } from "../lib/platform";
import { sessionRows } from "../lib/sessionRows";
import { lookForTileTitles, passNameAfterContinueOn, stopTileTitlesForTests } from "../store/tileTitles";

// The terminal body is xterm and a PTY: only what the tile hands it matters.
const seen = vi.hoisted(() => ({ props: [] as Array<{ args?: string[]; account?: string }> }));
vi.mock("../components/Terminal", () => ({
  Terminal: (p: { args?: string[]; account?: string }) => {
    seen.props.push({ args: p.args, account: p.account });
    return <div data-testid="terminal" />;
  },
}));
vi.mock("../components/CodexSession", () => ({ CodexSession: () => <div data-testid="codex" /> }));

const ws: Workspace = {
  id: "w1",
  name: "Lark",
  cwd: "/Users/someone/code/lark",
  createdAt: 1,
  lastOpenedAt: 1,
  openFiles: [],
  activeFile: null,
};

const env: ShellEnvInfo = {
  path: "/usr/bin",
  shell: "/bin/zsh",
  claudePath: "/usr/local/bin/claude",
  claudeVersion: "2.1.335",
  codexPath: null,
  codexVersion: null,
  codexHealthy: false,
  gitPath: "/usr/bin/git",
  gitVersion: "2.50.1",
  ghPath: null,
  ghVersion: null,
  supportsStreamJson: true,
  probeError: null,
};

const MAIN = { id: null, name: "Main", signedIn: "unknown", isCurrent: true, folder: null, primary: true };
// Work's first-time sheet was confirmed before (1.180.1), so a press asks
// nothing of its own; `WORK_NEW` is the same account before that.
const WORK = { id: "acct0001", name: "Work", signedIn: "yes", isCurrent: false, folder: "/w", primary: false, continueOnExplained: true };
const WORK_NEW = { ...WORK, continueOnExplained: false };
const MAX = { id: "acct0002", name: "Second Max", signedIn: "no", isCurrent: false, folder: "/m", primary: false };

const tiles = () => useTiles.getState().byWorkspace[ws.id]?.tiles ?? [];

/** A Claude tile on Main, in conversation conv-1, ended or still running. */
function claudeTile(how: "ended" | "live" = "ended"): string {
  let id = "";
  act(() => {
    const t = useTiles.getState().addClaudeTile(ws.id, ws.cwd, { cliSessionId: "conv-1", account: "main" });
    id = t.id;
    useTiles.getState().setPtyId(t.id, "pty-1");
    if (how === "ended") useTiles.getState().markExited(t.id, 0);
  });
  return id;
}

function grid(fixtures: Record<string, unknown> = {}) {
  act(() => useWorkspaces.setState({ workspaces: [ws], activeId: ws.id }));
  const r = renderUi(<TileGrid env={env} workspace={ws} />, {
    withToasts: true,
    fixtures: {
      terminal_conversations: [],
      ai_accounts_list: [MAIN, WORK, MAX],
      continue_on_has_conversation: true,
      continue_on_resume_check: { reachable: true },
      ...fixtures,
    },
  });
  r.tauri.allowUnhandled();
  return r;
}

async function openMenu() {
  const chip = await waitFor(() => {
    const el = document.querySelector<HTMLButtonElement>("[data-ply-tile-account]");
    expect(el?.textContent).toBe("Claude · Main");
    return el!;
  });
  fireEvent.click(chip);
  return waitFor(() => screen.getByRole("menu"));
}

afterEach(() => {
  act(() => {
    useTiles.setState({ byWorkspace: {} });
    useCompare.setState({ byWorkspace: {} });
    useContinueOn.setState({ byTile: {} });
  });
  seen.props = [];
});

const CHECKED = { conversationId: "conv-1", firstTime: false, from: null };
const S15 = "This conversation is open in another session. Close it there first.";

/** Press Continue on Work in the chip's menu. */
async function pressWork() {
  const menu = await openMenu();
  const work = within(menu).getByRole("menuitem", { name: "Continue on Work" });
  await waitFor(() => expect((work as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(work);
}

/** The tile's line after a step failed. */
function failedLine() {
  return waitFor(() => {
    const el = document.querySelector<HTMLElement>('[data-ply-continue-on="failed"]');
    expect(el).toBeTruthy();
    return el!;
  });
}

describe("the account chip's menu", () => {
  it("offers every other account, with S2 on top and S3 under one not signed in", async () => {
    claudeTile();
    grid();
    const menu = await openMenu();
    expect(menu.textContent).toContain("Same conversation, on another of your Claude accounts.");
    const work = within(menu).getByRole("menuitem", { name: "Continue on Work" });
    await waitFor(() => expect((work as HTMLButtonElement).disabled).toBe(false));
    const max = within(menu).getByRole("menuitem", { name: "Continue on Second Max" });
    expect((max as HTMLButtonElement).disabled).toBe(true);
    expect(menu.textContent).toContain("Second Max isn't signed in.");
    expect(within(menu).queryByRole("menuitem", { name: "Continue on Main" })).toBeNull();
  });

  it("greys every line with S4 while the session has no conversation yet", async () => {
    claudeTile();
    grid({ continue_on_has_conversation: false });
    const menu = await openMenu();
    await waitFor(() => expect(menu.textContent).toContain("This session has no conversation yet."));
    const work = within(menu).getByRole("menuitem", { name: "Continue on Work" });
    expect((work as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("a press", () => {
  it("asks S5–S8 the first time, and Cancel changes nothing", async () => {
    claudeTile();
    const r = grid({ ai_accounts_list: [MAIN, WORK_NEW, MAX], continue_on_check: { ...CHECKED, firstTime: true } });
    const menu = await openMenu();
    const work = within(menu).getByRole("menuitem", { name: "Continue on Work" });
    await waitFor(() => expect((work as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(work);
    await waitFor(() => expect(screen.getByText("Continue this conversation on Work?")).toBeTruthy());
    expect(document.body.textContent).toContain(
      "Plyloft closes this session and opens the same conversation on Work, here. From then on it uses Work's subscription. Claude may ask you to confirm: choose “Copy to …”.",
    );
    expect(document.body.textContent).toContain("Plyloft keeps a safety copy before each switch.");
    // S57 (1.180.1).
    expect(document.body.textContent).toContain(
      "For this, Main and Work share the conversations of the projects you use Work in: they are kept in Main's folder.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("Continue this conversation on Work?")).toBeNull());
    expect(r.tauri.callsOf("continue_on_close")).toHaveLength(0);
    expect(r.tauri.callsOf("continue_on_mark_explained")).toHaveLength(0);
  });

  it("adds S56 to the first-time sheet when the check says the conversation goes on alone, and not otherwise", async () => {
    const S56 =
      "Work has other sessions open, so only this conversation is shared for now; until they are closed, it uses Work's own memory for this project.";
    claudeTile();
    grid({ continue_on_check: { ...CHECKED, firstTime: true, alone: true } });
    await pressWork();
    await waitFor(() => expect(screen.getByText("Continue this conversation on Work?")).toBeTruthy());
    expect(document.body.textContent).toContain(S56);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("Continue this conversation on Work?")).toBeNull());
  });

  it("leaves S56 out of the first-time sheet when the conversation doesn't go on alone", async () => {
    claudeTile();
    grid({ ai_accounts_list: [MAIN, WORK_NEW, MAX], continue_on_check: { ...CHECKED, firstTime: true, alone: false } });
    await pressWork();
    await waitFor(() => expect(screen.getByText("Continue this conversation on Work?")).toBeTruthy());
    expect(document.body.textContent).toContain("Plyloft keeps a safety copy before each switch.");
    expect(document.body.textContent).not.toContain("only this conversation is shared for now");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("Continue this conversation on Work?")).toBeNull());
  });

  describe("1.180.1: the first-time sheet once per secondary", () => {
    const SHEET = "Continue this conversation on Work?";
    const moved = (r: ReturnType<typeof grid>) =>
      waitFor(() => expect(r.tauri.callsOf("continue_on_link")).toHaveLength(1));

    it("shows for a secondary not explained yet even when its folders are already linked, and records it on confirm", async () => {
      claudeTile();
      const r = grid({
        ai_accounts_list: [MAIN, WORK_NEW, MAX],
        continue_on_check: CHECKED,
        continue_on_close: CHECKED,
        continue_on_link: null,
        continue_on_mark_explained: [MAIN, WORK, MAX],
      });
      await pressWork();
      await waitFor(() => expect(screen.getByText(SHEET)).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: "Continue on Work" }));
      await moved(r);
      expect(r.tauri.callsOf("continue_on_mark_explained").map((c) => c.args)).toEqual([{ accounts: ["acct0001"] }]);
      await waitFor(() => expect(document.body.textContent).toContain("Work selected"));
    });

    it("doesn't show once the secondary is explained, even for a first link", async () => {
      claudeTile();
      const r = grid({
        continue_on_check: { ...CHECKED, firstTime: true },
        continue_on_close: CHECKED,
        continue_on_link: null,
      });
      await pressWork();
      await moved(r);
      expect(screen.queryByText(SHEET)).toBeNull();
      expect(r.tauri.callsOf("continue_on_mark_explained")).toHaveLength(0);
    });

    it("shows when the conversation goes on alone (S56), even for a secondary explained before", async () => {
      claudeTile();
      const r = grid({ continue_on_check: { ...CHECKED, alone: true }, continue_on_close: CHECKED, continue_on_link: null });
      await pressWork();
      await waitFor(() => expect(screen.getByText(SHEET)).toBeTruthy());
      expect(document.body.textContent).toContain("Work has other sessions open, so only this conversation is shared for now");
      fireEvent.click(screen.getByRole("button", { name: "Continue on Work" }));
      await moved(r);
      // Already explained: nothing more to record.
      expect(r.tauri.callsOf("continue_on_mark_explained")).toHaveLength(0);
    });

    it("a mark that fails doesn't stop the move", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        claudeTile();
        const r = grid({
          ai_accounts_list: [MAIN, WORK_NEW, MAX],
          continue_on_check: CHECKED,
          continue_on_close: CHECKED,
          continue_on_link: null,
          continue_on_mark_explained: () => Promise.reject("settings not saved"),
        });
        await pressWork();
        await waitFor(() => expect(screen.getByText(SHEET)).toBeTruthy());
        fireEvent.click(screen.getByRole("button", { name: "Continue on Work" }));
        await moved(r);
        await waitFor(() => expect(tiles()[0].account).toBe("acct0001"));
        await waitFor(() => expect(warn).toHaveBeenCalled());
      } finally {
        warn.mockRestore();
      }
    });
  });

  it("checks, closes, links, then resumes the same conversation on the target in the same place", async () => {
    const old = claudeTile();
    act(() => useCompare.getState().choose(ws.id, "claude", old));
    stopTileTitlesForTests();
    const r = grid({
      continue_on_check: CHECKED,
      continue_on_close: { ...CHECKED, conversationId: "conv-2" },
      continue_on_link: null,
      // 1.181.0: Claude goes on in its copy; the tile kept its title.
      terminal_tile_title: { rowId: "r-copy", title: "Lark PPC", titleSource: "first-message", cliSessionId: "conv-3", followed: true, conversationNamed: false, continued: true, account: "acct0001" },
      terminal_tile_rename: null,
    });
    act(() => useTiles.getState().setTitleLabel(old, "Lark PPC", "auto"));
    const menu = await openMenu();
    const work = within(menu).getByRole("menuitem", { name: "Continue on Work" });
    await waitFor(() => expect((work as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(work);
    await waitFor(() => expect(tiles()[0].id).not.toBe(old));
    const order = r.tauri.calls.map((c) => c.cmd).filter((c) => c.startsWith("continue_on_") && c !== "continue_on_has_conversation");
    expect(order).toEqual(["continue_on_check", "continue_on_close", "continue_on_link"]);
    // An ended tile sends no session to end; the link carries what close read.
    expect(r.tauri.callsOf("continue_on_close")[0].args.request).toMatchObject({ ptyId: null, from: null, to: "acct0001" });
    expect(r.tauri.callsOf("continue_on_link")[0].args.request).toMatchObject({ conversationId: "conv-2", to: "acct0001" });
    const now = tiles()[0];
    expect(tiles()).toHaveLength(1);
    expect(now.account).toBe("acct0001");
    expect(now.args).toEqual(["--resume", "conv-2"]);
    expect(now.cliSessionId).toBe("conv-2");
    expect(useCompare.getState().byWorkspace[ws.id]?.claudeId).toBe(now.id);
    await waitFor(() => expect(document.body.textContent).toContain("Work selected"));
    expect(document.body.textContent).toContain("Opening the conversation on your Claude account Work. If Claude asks something in its terminal, answer it before continuing.");
    await waitFor(() => expect(seen.props.some((p) => p.account === "acct0001" && p.args?.[1] === "conv-2")).toBe(true));
    // 1.181.0 (owner, 2026-12-09): the name it had, one the conversation gave,
    // is passed to Claude's copy (`/rename`, typed by the guarded path).
    act(() => useTiles.getState().setPtyId(now.id, "pty-9"));
    await act(async () => {
      await lookForTileTitles();
    });
    const after = tiles()[0];
    expect([after.label, after.labelSource, after.pendingCliRename]).toEqual(["Lark PPC", "auto", "Lark PPC"]);
    stopTileTitlesForTests();
  });

  it("shows a refusal's own words and goes no further", async () => {
    claudeTile();
    const r = grid({ continue_on_check: () => Promise.reject("This conversation is open in another session. Close it there first.") });
    const menu = await openMenu();
    const work = within(menu).getByRole("menuitem", { name: "Continue on Work" });
    await waitFor(() => expect((work as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(work);
    await waitFor(() =>
      expect(document.body.textContent).toContain("This conversation is open in another session. Close it there first."),
    );
    expect(r.tauri.callsOf("continue_on_close")).toHaveLength(0);
  });

  it("says S17 on the tile and offers Continue on the account it was on when the link fails", async () => {
    const old = claudeTile();
    grid({
      continue_on_check: CHECKED,
      continue_on_close: CHECKED,
      continue_on_link: () => Promise.reject("Plyloft couldn't share this project's conversations with Work. Nothing was moved."),
    });
    const menu = await openMenu();
    const work = within(menu).getByRole("menuitem", { name: "Continue on Work" });
    await waitFor(() => expect((work as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(work);
    const line = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-ply-continue-on="failed"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(line.textContent).toContain("Plyloft couldn't share this project's conversations with Work. Nothing was moved.");
    expect(within(line).getByRole("button", { name: "Continue on Main" })).toBeTruthy();
    expect(within(line).queryByRole("button", { name: "Try Work again" })).toBeNull();
    expect(tiles()[0].id).toBe(old);
  });

  it("says S18 when Claude on the target ends at once, with both ways on", async () => {
    claudeTile();
    grid({ continue_on_check: CHECKED, continue_on_close: CHECKED, continue_on_link: null });
    const menu = await openMenu();
    const work = within(menu).getByRole("menuitem", { name: "Continue on Work" });
    await waitFor(() => expect((work as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(work);
    await waitFor(() => expect(tiles()[0].account).toBe("acct0001"));
    act(() => {
      useTiles.getState().setPtyId(tiles()[0].id, "pty-2");
      useTiles.getState().markExited(tiles()[0].id, 1);
    });
    const line = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-ply-continue-on="failed"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(line.textContent).toContain("Claude didn't open this conversation on Work. It is still kept, and you can go back.");
    expect(within(line).getByRole("button", { name: "Try Work again" })).toBeTruthy();
    expect(within(line).getByRole("button", { name: "Continue on Main" })).toBeTruthy();
  });

  it.each(["interrupted", "opened", "unknown", "replaced"])(
    "after the quick-exit window only an interrupted setup offers recovery (%s)",
    async (outcome) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      let unregister: (() => void) | undefined;
      try {
        claudeTile();
        const { tauri } = grid({
          continue_on_check: CHECKED, continue_on_close: CHECKED, continue_on_link: null,
          terminal_tile_title: { rowId: "copy", cliSessionId: "moved", followed: true, continued: true, account: WORK.id },
        });
        await pressWork();
        await waitFor(() => expect(tiles()[0].account).toBe("acct0001"));
        const id = tiles()[0].id;
        let rows = outcome === "unknown" ? ["Launching"] : [
          "This session belongs to another account", "  ❯ Exit Claude Code", "    Change login",
          "    Copy to Work and continue", "  enter to confirm · esc to exit",
        ];
        unregister = registerTileScreen(id, () => ({
          ...liveScreenFacts("claude", rows, null), overlay: false,
          lastOutputAt: Date.now(), lastInputAt: 0, holds: () => null,
        }));
        act(() => useTiles.getState().setPtyId(id, "pty-2"));
        await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
        if (outcome !== "unknown") expect(document.body.textContent).toContain("Finish Claude setup");
        if (outcome !== "unknown") expect(sessionRows(tiles(), [])[0]).toMatchObject({
          tone: "asks", dot: "warn", spokenState: "Claude setup needs you",
        });
        // The scan's own reading names the question.
        if (outcome !== "unknown") {
          act(() => useTiles.getState().markQuestion("pty-2", "account"));
          expect(document.body.textContent).toContain("Claude asks before it continues on another account. Choose “Copy to …” to go on here.");
          expect(document.body.textContent).toContain("Asks: account");
          expect(document.body.textContent).not.toContain("Finish Claude setup");
          act(() => useTiles.getState().markQuestion("pty-2", null));
        }
        rows = outcome === "opened" ? ["────────────────────────────────", "❯ ", "────────────────────────────────", "  ? for shortcuts"] : [];
        if (outcome === "replaced") act(() => useTiles.getState().setPtyId(id, "pty-3"));
        await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
        expect(sessionRows(tiles(), [])[0].spokenState).not.toBe("Claude setup needs you");
        expect(tauri.callsOf("terminal_tile_title")).toHaveLength(outcome === "opened" ? 1 : 0);
        if (outcome === "opened") expect(tiles()[0].cliSessionId).toBe("moved");
        await act(async () => { useTiles.getState().markExited(id, 0); });
        const line = document.querySelector<HTMLElement>('[data-ply-continue-on="failed"]');
        if (outcome !== "interrupted") {
          expect(line).toBeNull();
          return;
        }
        expect(line).toBeTruthy();
        expect(within(line!).getByRole("button", { name: "Try Work again" })).toBeTruthy();
        fireEvent.click(within(line!).getByRole("button", { name: "Continue on Main" }));
        await waitFor(() => expect(tiles()[0].account).toBe("main"));
        expect(tiles()[0].args).toEqual(["--resume", "conv-1"]);
      } finally {
        unregister?.();
        vi.useRealTimers();
      }
    },
  );

  it("after S17, pressing Continue on Main resumes the conversation on Main in the same place, with no new move", async () => {
    const old = claudeTile();
    const r = grid({
      continue_on_check: CHECKED,
      continue_on_close: { ...CHECKED, conversationId: "conv-3" },
      continue_on_link: () => Promise.reject("Plyloft couldn't share this project's conversations with Work. Nothing was moved."),
    });
    await pressWork();
    const line = await failedLine();
    fireEvent.click(within(line).getByRole("button", { name: "Continue on Main" }));
    await waitFor(() => expect(tiles()[0].id).not.toBe(old));
    expect(tiles()[0].account).toBe("main");
    expect(tiles()[0].args).toEqual(["--resume", "conv-3"]);
    expect(r.tauri.callsOf("continue_on_check")).toHaveLength(1);
    expect(r.tauri.callsOf("continue_on_close")).toHaveLength(1);
    expect(document.querySelector("[data-ply-continue-on]")).toBeNull();
  });

  it("after S18, pressing Try Work again resumes it on Work; Continue on Main moves it back", async () => {
    claudeTile();
    const r = grid({ continue_on_check: CHECKED, continue_on_close: CHECKED, continue_on_link: null });
    await pressWork();
    await waitFor(() => expect(tiles()[0].account).toBe("acct0001"));
    const onWork = tiles()[0].id;
    act(() => {
      useTiles.getState().setPtyId(onWork, "pty-2");
      useTiles.getState().markExited(onWork, 1);
    });
    let line = await failedLine();
    fireEvent.click(within(line).getByRole("button", { name: "Try Work again" }));
    await waitFor(() => expect(tiles()[0].id).not.toBe(onWork));
    expect(tiles()[0].account).toBe("acct0001");
    expect(tiles()[0].args).toEqual(["--resume", "conv-1"]);
    expect(r.tauri.callsOf("continue_on_check")).toHaveLength(1);
    // It ends at once again; this time the way back.
    const again = tiles()[0].id;
    act(() => {
      useTiles.getState().setPtyId(again, "pty-3");
      useTiles.getState().markExited(again, 1);
      useContinueOn.getState().set(again, {
        failed: {
          words: "Claude didn't open this conversation on Work. It is still kept, and you can go back.",
          from: { account: "main", name: "Main" },
          retry: { account: "acct0001", name: "Work" },
          conversationId: "conv-1",
        },
      });
    });
    line = await failedLine();
    fireEvent.click(within(line).getByRole("button", { name: "Continue on Main" }));
    await waitFor(() => expect(r.tauri.callsOf("continue_on_check")).toHaveLength(2));
    expect(r.tauri.callsOf("continue_on_check")[1].args.request).toMatchObject({ from: "acct0001", to: "main" });
  });

  it("the way back is checked first: S15 again keeps the line and starts nothing", async () => {
    const old = claudeTile();
    const r = grid({
      continue_on_check: CHECKED,
      continue_on_close: { ...CHECKED, stopped: S15 },
      continue_on_resume_check: () => Promise.reject(S15),
    });
    await pressWork();
    const line = await failedLine();
    fireEvent.click(within(line).getByRole("button", { name: "Continue on Main" }));
    await waitFor(() => expect(r.tauri.callsOf("continue_on_resume_check")).toHaveLength(1));
    expect(r.tauri.callsOf("continue_on_resume_check")[0].args.request).toMatchObject({ conversationId: "conv-1", to: "main" });
    const still = await failedLine();
    expect(still.textContent).toContain(S15);
    expect(within(still).getByRole("button", { name: "Continue on Main" })).toBeTruthy();
    expect(tiles()).toHaveLength(1);
    expect(tiles()[0].id).toBe(old);
  });

  it("Try Work again when Work's folder no longer reaches the conversation offers Main instead", async () => {
    claudeTile();
    let reachable = true;
    const r = grid({
      continue_on_check: CHECKED,
      continue_on_close: CHECKED,
      continue_on_link: null,
      continue_on_resume_check: () => ({ reachable }),
    });
    await pressWork();
    await waitFor(() => expect(tiles()[0].account).toBe("acct0001"));
    const onWork = tiles()[0].id;
    reachable = false;
    act(() => {
      useTiles.getState().setPtyId(onWork, "pty-2");
      useTiles.getState().markExited(onWork, 1);
    });
    const line = await failedLine();
    fireEvent.click(within(line).getByRole("button", { name: "Try Work again" }));
    await waitFor(() => expect(within(document.querySelector<HTMLElement>('[data-ply-continue-on="failed"]')!).queryByRole("button", { name: "Try Work again" })).toBeNull());
    const now = await failedLine();
    expect(within(now).getByRole("button", { name: "Continue on Main" })).toBeTruthy();
    expect(tiles()[0].id).toBe(onWork);
    // Pressing it goes back to Main, where the conversation is kept.
    fireEvent.click(within(now).getByRole("button", { name: "Continue on Main" }));
    await waitFor(() => expect(tiles()[0].account).toBe("main"));
    expect(r.tauri.callsOf("continue_on_check")[1].args.request).toMatchObject({ from: "acct0001", to: "main" });
    expect(tiles()[0].args).toEqual(["--resume", "conv-1"]);
  });

  it("a resume on the way back that Claude ends at once says S18, not a silent ended tile", async () => {
    claudeTile();
    grid({
      continue_on_check: CHECKED,
      continue_on_close: CHECKED,
      continue_on_link: () => Promise.reject("Plyloft couldn't share this project's conversations with Work. Nothing was moved."),
    });
    await pressWork();
    const line = await failedLine();
    fireEvent.click(within(line).getByRole("button", { name: "Continue on Main" }));
    await waitFor(() => expect(document.querySelector("[data-ply-continue-on]")).toBeNull());
    const back = tiles()[0].id;
    act(() => {
      useTiles.getState().setPtyId(back, "pty-4");
      useTiles.getState().markExited(back, 1);
    });
    const s18 = await failedLine();
    expect(s18.textContent).toContain("Claude didn't open this conversation on Main.");
    // Both sides are Main here: one button, not two naming the same account.
    expect(within(s18).getAllByRole("button")).toHaveLength(1);
  });

  it("S15 found once the session was ended is said on the tile, with the way back, and nothing is linked", async () => {
    claudeTile();
    const r = grid({ continue_on_check: CHECKED, continue_on_close: { ...CHECKED, stopped: S15 }, continue_on_link: null });
    await pressWork();
    const line = await failedLine();
    expect(line.textContent).toContain(S15);
    expect(within(line).getByRole("button", { name: "Continue on Main" })).toBeTruthy();
    expect(r.tauri.callsOf("continue_on_link")).toHaveLength(0);
    expect(tiles()[0].account).toBe("main");
  });

  it("two tiles pressed at once in one project shared for the first time: the second waits, never two links at once", async () => {
    const a = claudeTile();
    const b = claudeTile();
    const log: string[] = [];
    let releaseLink: () => void = () => {};
    let checks = 0;
    grid({
      continue_on_check: () => {
        log.push("check");
        checks += 1;
        return { ...CHECKED, firstTime: checks === 1 };
      },
      continue_on_close: () => {
        log.push("close");
        return CHECKED;
      },
      continue_on_link: () => {
        log.push("link");
        return new Promise((resolve) => {
          releaseLink = () => {
            log.push("linked");
            resolve(null);
          };
        });
      },
    });
    // Not explained yet: the first press asks; once confirmed, the second
    // doesn't (1.180.1: once per secondary).
    const rows = [MAIN, WORK_NEW, MAX] as unknown as ClaudeAccountRow[];
    const work = { account: "acct0001", name: "Work" };
    const tileA = tiles().find((t) => t.id === a)!;
    const tileB = tiles().find((t) => t.id === b)!;
    let first: Promise<string | null> = Promise.resolve(null);
    let second: Promise<string | null> = Promise.resolve(null);
    act(() => {
      first = continueOn(tileA, work, rows);
      second = continueOn(tileB, work, rows);
    });
    // The first time: S5–S8, then yes.
    fireEvent.click(await screen.findByRole("button", { name: "Continue on Work" }));
    await waitFor(() => expect(log).toContain("link"));
    expect(log).toEqual(["check", "close", "link"]);
    act(() => releaseLink());
    await act(async () => {
      await first;
    });
    await waitFor(() => expect(log.filter((l) => l === "link")).toHaveLength(2));
    act(() => releaseLink());
    await act(async () => {
      await second;
    });
    expect(log).toEqual(["check", "close", "link", "linked", "check", "close", "link", "linked"]);
  });

  describe("W2: the sheet on a live tile with text typed", () => {
    /** Claude finished (`working: false`) or still answering, with or
     *  without the member's unsent text in the box. */
    function liveTile(working: boolean, draft: boolean): void {
      const id = claudeTile("live");
      act(() => {
        useTiles.getState().markPromptBox("pty-1", !working, !draft, draft);
        useTiles.setState((s) => ({
          byWorkspace: {
            ...s.byWorkspace,
            [ws.id]: {
              ...s.byWorkspace[ws.id],
              tiles: s.byWorkspace[ws.id].tiles.map((t) =>
                t.id === id
                  ? { ...t, readiness: { lastOutputAt: Date.now() - 10_000, matcherIdle: !working, leftReadyAt: 0 } }
                  : t,
              ),
            },
          },
        }));
      });
    }

    async function sheetFor(working: boolean, draft: boolean) {
      liveTile(working, draft);
      const r = grid({ continue_on_check: CHECKED, continue_on_close: CHECKED, continue_on_link: null });
      await pressWork();
      await screen.findByRole("button", { name: "Not now" });
      return r;
    }

    it("Claude finished, text typed: S5's title and S11 alone", async () => {
      const r = await sheetFor(false, true);
      expect(screen.getByText("Continue this conversation on Work?")).toBeTruthy();
      expect(screen.getByText("What you typed in the box isn't sent.")).toBeTruthy();
      expect(screen.queryByText("Claude is still working. Continue on Work now?")).toBeNull();
      expect(document.body.textContent).not.toContain("The answer it is writing stops");
      expect(screen.getByRole("button", { name: "Continue on Work" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Not now" }));
      await waitFor(() => expect(screen.queryByText("Continue this conversation on Work?")).toBeNull());
      expect(r.tauri.callsOf("continue_on_close")).toHaveLength(0);
    });

    it("Claude working, text typed: today's sheet with S11", async () => {
      await sheetFor(true, true);
      expect(screen.getByText("Claude is still working. Continue on Work now?")).toBeTruthy();
      expect(document.body.textContent).toContain("The answer it is writing stops");
      expect(screen.getByText("What you typed in the box isn't sent.")).toBeTruthy();
    });

    it("Claude working, nothing typed: today's sheet without S11", async () => {
      await sheetFor(true, false);
      expect(screen.getByText("Claude is still working. Continue on Work now?")).toBeTruthy();
      expect(screen.queryByText("What you typed in the box isn't sent.")).toBeNull();
    });

    /** The tile's live screen while Claude answers: its box drawn (or not),
     *  with the member's text in it (or not). */
    function liveScreen(boxDrawn: boolean, draft: boolean): TileScreenNow {
      return {
        tail: "",
        blockTail: "",
        promptIdle: false,
        draft,
        working: true,
        decision: false,
        overlay: false,
        boxDrawn,
        lastOutputAt: Date.now(),
        lastInputAt: Date.now(),
        holds: () => null,
      };
    }

    async function sheetWithScreen(boxDrawn: boolean, draft: boolean) {
      // The store's flag is from before the member typed (the settled scan
      // runs only once output stops); the live screen shows the box now.
      liveTile(true, false);
      const id = tiles()[0].id;
      grid({ continue_on_check: CHECKED, continue_on_close: CHECKED, continue_on_link: null });
      const unregister = registerTileScreen(id, () => liveScreen(boxDrawn, draft));
      try {
        await pressWork();
        await screen.findByRole("button", { name: "Not now" });
      } finally {
        unregister();
      }
    }

    it("Claude still answering, text typed since the last scan: the live screen adds S11", async () => {
      await sheetWithScreen(true, true);
      expect(screen.getByText("Claude is still working. Continue on Work now?")).toBeTruthy();
      expect(screen.getByText("What you typed in the box isn't sent.")).toBeTruthy();
    });

    it("a half-drawn box on the live screen is no draft known: no S11", async () => {
      await sheetWithScreen(false, true);
      expect(screen.getByText("Claude is still working. Continue on Work now?")).toBeTruthy();
      expect(screen.queryByText("What you typed in the box isn't sent.")).toBeNull();
    });

    /** W2 walk (Windows): Claude shows one of its own numbered menus
     *  (`❯ 1. Yes, try it`). The settled scan reads the marked row as typed
     *  text, so the store's draft flag is true; nothing was typed. */
    async function sheetOnMenu(how: "menu" | "question" | "screen") {
      liveTile(false, true);
      const id = tiles()[0].id;
      act(() => {
        if (how === "menu") useTiles.getState().markMenu("pty-1", true);
        if (how === "question") useTiles.getState().markQuestion("pty-1", "decision");
      });
      grid({ continue_on_check: CHECKED, continue_on_close: CHECKED, continue_on_link: null });
      const unregister = registerTileScreen(id, () => ({
        ...liveScreen(true, true),
        working: false,
        decision: how === "screen" ? true : false,
      }));
      try {
        await pressWork();
        await screen.findByRole("button", { name: "Not now" });
      } finally {
        unregister();
      }
    }

    it.each(["menu", "question"] as const)("Claude's %s is up, nothing typed: the working sheet without S11", async (how) => {
      await sheetOnMenu(how);
      expect(screen.getByText("Claude is still working. Continue on Work now?")).toBeTruthy();
      expect(screen.queryByText("Continue this conversation on Work?")).toBeNull();
      expect(screen.queryByText("What you typed in the box isn't sent.")).toBeNull();
    });

    it("the live screen shows a menu: no S11 in any sheet", async () => {
      await sheetOnMenu("screen");
      expect(screen.getByText("Claude is still working. Continue on Work now?")).toBeTruthy();
      expect(screen.queryByText("What you typed in the box isn't sent.")).toBeNull();
    });
  });

  it("shows S13 while a live session is closed, and sends its PTY", async () => {
    const id = claudeTile("live");
    let release: (v: unknown) => void = () => {};
    const r = grid({
      continue_on_check: CHECKED,
      continue_on_close: () => new Promise((resolve) => (release = resolve)),
      continue_on_link: null,
    });
    const menu = await openMenu();
    const work = within(menu).getByRole("menuitem", { name: "Continue on Work" });
    await waitFor(() => expect((work as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(work);
    // A running tile may ask S9–S12 first; say yes when it does.
    await waitFor(() => {
      const sheet = screen.queryByText("Claude is still working. Continue on Work now?");
      if (sheet) fireEvent.click(screen.getByRole("button", { name: "Continue on Work" }));
      expect(document.body.textContent).toContain("Closing the session on Main…");
    });
    expect(r.tauri.callsOf("continue_on_close")[0].args.request).toMatchObject({ ptyId: "pty-1" });
    // The PTY's exit reaches the tile, as after the backend confirmed it gone.
    act(() => {
      useTiles.getState().markExited(id, 0);
      release(CHECKED);
    });
    await waitFor(() => expect(tiles()[0].account).toBe("acct0001"));
  });
});

// 1.180.1 (Windows walk): on Windows the old session, ended by Continue on,
// exits with code 1. Until the tile restarts (or the move fails) that end is
// the move's own: no "Stopped unexpectedly", no Continue / Start fresh.
describe("the old session's end while Continue on moves the tile", () => {
  afterEach(() => setPlatformForTests(null));

  const restartButtons = () => [
    screen.queryByRole("button", { name: "Continue" }),
    screen.queryByRole("button", { name: "Start fresh" }),
  ];

  /** A live tile pressed onto Work, held in S13 "Closing…" until `release`. */
  async function holdInClose(link: unknown = null) {
    setPlatformForTests("windows");
    const id = claudeTile("live");
    let release: (v: unknown) => void = () => {};
    grid({
      continue_on_check: CHECKED,
      continue_on_close: () => new Promise((resolve) => (release = resolve)),
      continue_on_link: link,
    });
    await pressWork();
    await waitFor(() => {
      const sheet = screen.queryByText("Claude is still working. Continue on Work now?");
      if (sheet) fireEvent.click(screen.getByRole("button", { name: "Continue on Work" }));
      expect(document.body.textContent).toContain("Closing the session on Main…");
    });
    return { id, release: (v: unknown) => release(v) };
  }

  it("shows no crash and no Continue / Start fresh while the move is at work, then the tile restarts on Work", async () => {
    const { id, release } = await holdInClose();
    act(() => useTiles.getState().markExited(id, 1));
    expect(tiles()[0].status).toBe("crashed");
    expect(document.body.textContent).not.toContain("Stopped unexpectedly");
    expect(restartButtons()).toEqual([null, null]);
    // The sidebar row reads as the header does.
    const row = sessionRows([{ ...tiles()[0], moving: true }], [])[0];
    expect(row.state).not.toContain("stopped unexpectedly");
    expect(row.dot).not.toBe("crashed");
    act(() => release(CHECKED));
    await waitFor(() => expect(tiles()[0].account).toBe("acct0001"));
    expect(document.body.textContent).not.toContain("Stopped unexpectedly");
  });

  it("gives the ended tile its ways back, as today, once the move failed (S17)", async () => {
    const { id, release } = await holdInClose(() =>
      Promise.reject("Plyloft couldn't share this project's conversations with Work. Nothing was moved."),
    );
    act(() => useTiles.getState().markExited(id, 1));
    expect(document.body.textContent).not.toContain("Stopped unexpectedly");
    act(() => release(CHECKED));
    const line = await failedLine();
    expect(within(line).getByRole("button", { name: "Continue on Main" })).toBeTruthy();
    await waitFor(() => expect(document.body.textContent).toContain("Stopped unexpectedly"));
    const [cont, fresh] = restartButtons();
    expect(cont).not.toBeNull();
    expect(fresh).not.toBeNull();
    expect(tiles()[0].id).toBe(id);
  });

  it("an ordinary crash, with no move, still says Stopped unexpectedly with Continue and Start fresh", async () => {
    setPlatformForTests("windows");
    const id = claudeTile("live");
    grid();
    act(() => useTiles.getState().markExited(id, 1));
    await waitFor(() => expect(document.body.textContent).toContain("Stopped unexpectedly"));
    const [cont, fresh] = restartButtons();
    expect(cont).not.toBeNull();
    expect(fresh).not.toBeNull();
    const row = sessionRows([tiles()[0]], [])[0];
    expect(row.state).toBe("stopped unexpectedly");
  });
});

describe("the stores", () => {
  it("restartTile continues on the account and conversation asked for", () => {
    let id = "";
    act(() => {
      const t = useTiles.getState().addClaudeTile(ws.id, ws.cwd, { cliSessionId: "conv-1", account: "acct0001" });
      id = t.id;
      useTiles.getState().markExited(t.id, 0);
    });
    const next = useTiles.getState().restartTile(id, "continue", { account: "main", cliSessionId: "conv-7" });
    const t = tiles().find((x) => x.id === next)!;
    expect(t.account).toBe("main");
    expect(t.args).toEqual(["--resume", "conv-7"]);
    expect(t.cliSessionId).toBe("conv-7");
  });

  it("a closed tile's line goes with it", () => {
    const id = claudeTile();
    act(() => useContinueOn.getState().set(id, { working: "Opening it on Work…" }));
    act(() => useTiles.getState().removeTile(id));
    expect(useContinueOn.getState().byTile[id]).toBeUndefined();
  });

  it("follow moves a pair to the tile's new id and drops only that tile's held answers", () => {
    act(() => {
      useCompare.getState().setOn(ws.id, true);
      useCompare.getState().choose(ws.id, "claude", "old");
      useCompare.getState().choose(ws.id, "codex", "cx");
    });
    act(() => useCompare.getState().follow(ws.id, "old", "new"));
    const w = useCompare.getState().byWorkspace[ws.id]!;
    expect(w.claudeId).toBe("new");
    expect(w.codexId).toBe("cx");
    // Nothing to follow: the state stays the same object.
    const before = useCompare.getState().byWorkspace;
    act(() => useCompare.getState().follow(ws.id, "nope", "other"));
    expect(useCompare.getState().byWorkspace).toBe(before);
  });
});

// 1.181.0: Claude goes on in a copy of the conversation (a new id that
// starts with its summary) on the other account. The backend follows the
// tile into it and keeps its title (`terminal_sessions::refresh_title`):
// the tile keeps its name, there and back, whoever gave it.
describe("the name after Continue on", () => {
  const NAME = "Filone 1 - Lark PPC";
  afterEach(() => stopTileTitlesForTests());

  for (const source of ["auto", "user"] as const) {
    it(`stays the same over several moves there and back (${source === "auto" ? "given by itself" : "given by the person"})`, async () => {
      stopTileTitlesForTests();
      let id = "";
      act(() => {
        const t = useTiles.getState().addClaudeTile(ws.id, ws.cwd, { cliSessionId: "conv-1", account: "main" });
        id = t.id;
        useTiles.getState().setTitleLabel(t.id, NAME, source);
        useTiles.getState().markExited(t.id, 0);
      });
      let look: Record<string, unknown> = {};
      const { tauri } = renderUi(<div />, { fixtures: { terminal_tile_title: () => look, terminal_tile_rename: null } });
      tauri.allowUnhandled();
      const hops = [
        { account: "acct0001", from: "conv-1", copy: "conv-2" },
        { account: "main", from: "conv-2", copy: "conv-3" },
        { account: "acct0001", from: "conv-3", copy: "conv-4" },
      ];
      for (const [i, hop] of hops.entries()) {
        let next = "";
        act(() => {
          next = useTiles.getState().restartTile(id, "continue", { account: hop.account, cliSessionId: hop.from })!;
          // As Continue on's own restart does (`continueOnActions`).
          passNameAfterContinueOn(next);
          useTiles.getState().setPtyId(next, `pty-${i}`);
        });
        expect(tiles().find((x) => x.id === next)?.label).toBe(NAME);
        look = {
          rowId: `row-${i}`,
          title: NAME,
          titleSource: source === "user" ? "user" : "first-message",
          cliSessionId: hop.copy,
          followed: true,
          conversationNamed: false,
          continued: true,
          account: hop.account === "main" ? null : hop.account,
        };
        await act(async () => {
          await lookForTileTitles();
        });
        const t = tiles().find((x) => x.id === next)!;
        expect([t.label, t.labelSource, t.cliSessionId]).toEqual([NAME, source, hop.copy]);
        // The name is passed to the copy (`/rename`, once idle), so Claude's
        // own list shows it too — owner, 2026-12-09: a name the conversation
        // gave as well, after Continue on only.
        expect(t.pendingCliRename).toBe(NAME);
        expect(t.labelSource).toBe(source);
        act(() => {
          useTiles.getState().takePendingCliRename(`pty-${i}`);
          useTiles.getState().markExited(next, 0);
        });
        id = next;
      }
      expect(tauri.callsOf("terminal_tile_title")).toHaveLength(hops.length);
      // Passed by Plyloft, never recorded as a name the person gave.
      expect(tauri.callsOf("terminal_tile_rename")).toHaveLength(0);
    });
  }

  it("passes a name the conversation gave only into Claude's copy after Continue on, never otherwise", async () => {
    stopTileTitlesForTests();
    const ids: string[] = [];
    act(() => {
      for (const [i, cli] of ["conv-a", "conv-b", "conv-c"].entries()) {
        const t = useTiles.getState().addClaudeTile(ws.id, ws.cwd, { cliSessionId: cli, account: "main" });
        useTiles.getState().setTitleLabel(t.id, `${NAME} ${i}`, "auto");
        useTiles.getState().setPtyId(t.id, `pty-n${i}`);
        ids.push(t.id);
      }
    });
    // a: moved by Continue on, but Claude's next conversation is a /clear (not a copy).
    // b: moved, Claude kept the same conversation (no follow) — then, later, a copy.
    // c: never moved; a /resume inside Claude into a copy.
    passNameAfterContinueOn(ids[0]);
    passNameAfterContinueOn(ids[1]);
    const looks: Record<string, Record<string, unknown>> = {
      "pty-n0": { rowId: "r0", title: "Fresh work", titleSource: "first-message", followed: true, conversationNamed: false, continued: false },
      "pty-n1": { rowId: "r1", title: `${NAME} 1`, titleSource: "first-message" },
      "pty-n2": { rowId: "r2", title: `${NAME} 2`, titleSource: "first-message", followed: true, conversationNamed: false, continued: true },
    };
    const { tauri } = renderUi(<div />, {
      fixtures: { terminal_tile_title: ({ ptyId }: Record<string, unknown>) => looks[ptyId as string], terminal_tile_rename: null },
    });
    tauri.allowUnhandled();
    let clock = Date.now();
    const spy = vi.spyOn(Date, "now").mockImplementation(() => clock);
    const pending = () => ids.map((id) => tiles().find((t) => t.id === id)?.pendingCliRename ?? null);
    await act(async () => {
      await lookForTileTitles();
    });
    expect(pending()).toEqual([null, null, null]);
    // b's copy shows up at a later look: its name goes to it, once.
    looks["pty-n1"] = { ...looks["pty-n1"], followed: true, conversationNamed: false, continued: true };
    looks["pty-n0"] = { ...looks["pty-n0"], followed: true, continued: true };
    clock += 60_000;
    await act(async () => {
      await lookForTileTitles();
    });
    expect(pending()).toEqual([null, `${NAME} 1`, null]);
    act(() => {
      useTiles.getState().takePendingCliRename("pty-n1");
    });
    clock += 60_000;
    await act(async () => {
      await lookForTileTitles();
    });
    expect(pending()).toEqual([null, null, null]);
    spy.mockRestore();
  });

  it("drops an automatic name still waiting when Claude moves to a conversation that isn't the copy (/clear)", async () => {
    stopTileTitlesForTests();
    let id = "";
    act(() => {
      const t = useTiles.getState().addClaudeTile(ws.id, ws.cwd, { cliSessionId: "conv-1", account: "acct0001" });
      id = t.id;
      useTiles.getState().setTitleLabel(t.id, NAME, "auto");
      useTiles.getState().setPtyId(t.id, "pty-w");
      passNameAfterContinueOn(t.id);
    });
    let look: Record<string, unknown> = { rowId: "r1", title: NAME, titleSource: "first-message", cliSessionId: "conv-2", followed: true, conversationNamed: false, continued: true };
    const { tauri } = renderUi(<div />, { fixtures: { terminal_tile_title: () => look, terminal_tile_rename: null } });
    tauri.allowUnhandled();
    let clock = Date.now();
    const spy = vi.spyOn(Date, "now").mockImplementation(() => clock);
    await act(async () => {
      await lookForTileTitles();
    });
    // Queued; the member is typing, so it waits.
    expect(tiles().find((t) => t.id === id)?.pendingCliRename).toBe(NAME);
    // They send `/clear`: a new conversation, not the copy.
    look = { rowId: "r2", title: null, titleSource: null, cliSessionId: "conv-3", followed: true, conversationNamed: false, continued: false };
    clock += 60_000;
    await act(async () => {
      await lookForTileTitles();
    });
    expect(tiles().find((t) => t.id === id)?.pendingCliRename).toBeUndefined();
    spy.mockRestore();
  });
});

describe("a press never ends in silence", () => {
  const rows = [MAIN, WORK, MAX] as unknown as ClaudeAccountRow[];
  const work = { account: "acct0001", name: "Work" };
  const main = { account: "main", name: "Main" };
  const NOT_CLOSED = "Plyloft couldn't close the session on Main, so nothing changed. It is still running here.";

  /** No line the store keeps has empty words. */
  function noEmptyWords() {
    for (const state of Object.values(useContinueOn.getState().byTile)) {
      if (state.failed) expect(state.failed.words.trim()).not.toBe("");
    }
  }

  it("round trip: on to Work, then back to Main from the new tile", async () => {
    claudeTile();
    let links = 0;
    let releaseLink: () => void = () => {};
    const r = grid({
      continue_on_check: CHECKED,
      continue_on_close: CHECKED,
      continue_on_link: () => {
        links += 1;
        if (links === 1) return null;
        return new Promise((resolve) => {
          releaseLink = () => resolve(null);
        });
      },
    });
    let first: Promise<string | null> = Promise.resolve(null);
    act(() => {
      first = continueOn(tiles()[0], work, rows);
    });
    let onWork: string | null = null;
    await act(async () => {
      onWork = await first;
    });
    expect(onWork).not.toBeNull();
    expect(tiles()[0].id).toBe(onWork);
    expect(tiles()[0].account).toBe("acct0001");
    // The session on Work is running: its PTY has started.
    act(() => useTiles.getState().setPtyId(onWork!, "pty-2"));
    // Back to Main, pressed on the NEW tile.
    let second: Promise<string | null> = Promise.resolve(null);
    act(() => {
      second = continueOn(tiles()[0], main, rows);
    });
    // A running tile may ask S9–S12 first; say yes when it does.
    await waitFor(() => {
      const sheet = screen.queryByText("Claude is still working. Continue on Main now?");
      if (sheet) fireEvent.click(screen.getByRole("button", { name: "Continue on Main" }));
      expect(r.tauri.callsOf("continue_on_close")).toHaveLength(2);
    });
    // The PTY's exit reaches the tile, as after the backend confirmed it gone.
    act(() => useTiles.getState().markExited(onWork!, 0));
    await waitFor(() => {
      const line = document.querySelector<HTMLElement>('[data-ply-continue-on="working"]');
      expect(line?.textContent).toContain("Opening it on Main…");
    });
    act(() => releaseLink());
    let backId: string | null = null;
    await act(async () => {
      backId = await second;
    });
    expect(backId).not.toBeNull();
    expect(backId).not.toBe(onWork);
    expect(tiles()).toHaveLength(1);
    expect(tiles()[0].account).toBe("main");
    expect(r.tauri.callsOf("continue_on_check")).toHaveLength(2);
    expect(r.tauri.callsOf("continue_on_check")[1].args.request).toMatchObject({ from: "acct0001", to: "main" });
    expect(document.querySelector("[data-ply-continue-on]")).toBeNull();
  });

  it("a late close without a link preview never promises the old session is still running", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const id = claudeTile("live");
      const r = grid({
        connect_control: null,
        continue_on_check: CHECKED,
        continue_on_close: () => new Promise(() => {}),
      });
      await pressWork();
      await waitFor(() => {
        if (screen.queryByText("Claude is still working. Continue on Work now?")) {
          fireEvent.click(screen.getByRole("button", { name: "Continue on Work" }));
        }
        expect(r.tauri.callsOf("continue_on_close")).toHaveLength(1);
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(useContinueOn.getState().byTile[id]?.closeFailed).toBe("unverified");
      expect(document.body.textContent).not.toContain(NOT_CLOSED);
      expect(document.body.textContent).toContain("Check the original session");
      expect(r.tauri.callsOf("continue_on_link")).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a check that never answers gives up after its limit, says so, and frees the project", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      claudeTile();
      let checks = 0;
      grid({
        continue_on_check: () => {
          checks += 1;
          return checks === 1 ? new Promise(() => {}) : CHECKED;
        },
        continue_on_close: CHECKED,
        continue_on_link: null,
      });
      let first: Promise<string | null> = Promise.resolve(null);
      act(() => {
        first = continueOn(tiles()[0], work, rows);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      await expect(first).resolves.toBeNull();
      await waitFor(() => expect(document.body.textContent).toContain(NOT_CLOSED));
      expect(document.querySelector("[data-ply-continue-on]")).toBeNull();
      // The project's turn was let go: the next press goes through.
      let second: Promise<string | null> = Promise.resolve(null);
      act(() => {
        second = continueOn(tiles()[0], work, rows);
      });
      let next: string | null = null;
      await act(async () => {
        next = await second;
      });
      expect(next).not.toBeNull();
      expect(tiles()[0].account).toBe("acct0001");
    } finally {
      vi.useRealTimers();
    }
  });

  describe("a tile that doesn't restart, and lines with no words of their own", () => {
    const realRestart = useTiles.getState().restartTile;
    afterEach(() => act(() => useTiles.setState({ restartTile: realRestart })));

    const cases: Array<{
      name: string;
      fixtures: Record<string, unknown>;
      noRestart: boolean;
      press: (id: string) => Promise<string | null>;
      words: string;
    }> = [
      {
        name: "run(): restartTile returns null after the links",
        fixtures: { continue_on_check: CHECKED, continue_on_close: CHECKED, continue_on_link: null },
        noRestart: true,
        press: (id) => continueOn(tiles().find((t) => t.id === id)!, work, rows),
        words: "Claude didn't open this conversation on Work. It is still kept, and you can go back.",
      },
      {
        name: "resumeHere(): restartTile returns null",
        fixtures: {},
        noRestart: true,
        press: (id) => continueOrResume(tiles().find((t) => t.id === id)!, main, rows, "conv-1"),
        words: "Claude didn't open this conversation on Main. It is still kept, and you can go back.",
      },
      {
        name: "resumeHere(): the check fails with no words and no line before",
        fixtures: { continue_on_resume_check: () => Promise.reject(new Error("broken")) },
        noRestart: false,
        press: (id) => continueOrResume(tiles().find((t) => t.id === id)!, main, rows, "conv-1"),
        words: "Claude didn't open this conversation on Main. It is still kept, and you can go back.",
      },
      {
        name: "resumeHere(): not reachable with no line before",
        fixtures: { continue_on_resume_check: { reachable: false } },
        noRestart: false,
        press: (id) => continueOrResume(tiles().find((t) => t.id === id)!, main, rows, "conv-1"),
        words: "Plyloft couldn't share this project's conversations with Main. Nothing was moved.",
      },
    ];

    for (const c of cases) {
      it(c.name, async () => {
        const id = claudeTile();
        grid(c.fixtures);
        if (c.noRestart) act(() => useTiles.setState({ restartTile: () => null }));
        let pressed: Promise<string | null> = Promise.resolve(null);
        act(() => {
          pressed = c.press(id);
        });
        let result: string | null = "unset";
        await act(async () => {
          result = await pressed;
        });
        expect(result).toBeNull();
        const line = await failedLine();
        expect(line.textContent).toContain(c.words);
        expect(useContinueOn.getState().byTile[id]?.failed?.words).toBe(c.words);
        expect(useContinueOn.getState().byTile[id]?.working).toBeUndefined();
        noEmptyWords();
      });
    }
  });
});
