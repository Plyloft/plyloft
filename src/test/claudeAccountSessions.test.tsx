// 1.179.0 (C2): with a second Claude account, a session names the account it
// runs on — the tile header, New’s account group, History's rows, the
// Inbox's usage limit — and with Main alone nothing of it shows. (The card's
// Run step is in cardPage.test.tsx.)
import { describe, expect, it, vi } from "vitest";
import { TileGrid } from "../components/TileGrid";
import { HistorySessions } from "../components/HistorySessions";
import { useClaudeAccounts } from "../store/claudeAccountsStore";
import { useTiles } from "../store/tileStore";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { sessionBlocksFrom } from "../lib/sessionBlock";
import { waitingSessions, waitingWords } from "../lib/needsYou";
import type { ClaudeAccountRow, ShellEnvInfo, TerminalConversation, TerminalHistorySession, TerminalSession } from "../ipc";
import { resetReopenForTests, useReopen } from "../store/reopenStore";
import { act, renderUi, screen, waitFor, within } from "./render";

// The terminal body is xterm and a PTY: only what the tile hands it matters.
const seen = vi.hoisted(() => ({ props: [] as Array<{ cli?: string; account?: string }> }));
vi.mock("../components/Terminal", () => ({
  Terminal: (p: { cli?: string; account?: string }) => {
    seen.props.push({ cli: p.cli, account: p.account });
    return <div data-testid="terminal" />;
  },
}));
vi.mock("../components/CodexSession", () => ({ CodexSession: () => <div data-testid="codex" /> }));

const ws: Workspace = {
  id: "w1",
  name: "Lyra",
  cwd: "/Users/someone/code/lyra",
  createdAt: 1,
  lastOpenedAt: 1,
  openFiles: [],
  activeFile: null,
};

const env: ShellEnvInfo = {
  path: "/usr/bin",
  shell: "/bin/zsh",
  claudePath: "/usr/local/bin/claude",
  claudeVersion: "2.1.232",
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

const MAIN: ClaudeAccountRow = { id: null, name: "Main", signedIn: "yes", isCurrent: true, folder: null };
const WORK: ClaudeAccountRow = { id: "acct0001", name: "Work", signedIn: "yes", isCurrent: false, folder: "/Users/someone/work" };
const TWO = { ai_accounts_list: [MAIN, WORK] };

const tiles = () => useTiles.getState().byWorkspace[ws.id]?.tiles ?? [];

function grid(fixtures: Record<string, unknown> = {}) {
  act(() => useWorkspaces.setState({ workspaces: [ws], activeId: ws.id }));
  const r = renderUi(<TileGrid env={env} workspace={ws} />, { fixtures: { terminal_conversations: [], ...fixtures } });
  r.tauri.allowUnhandled();
  return r;
}

describe("a Claude tile's header", () => {
  it("names its account after Claude, with the tooltip, when there are two", async () => {
    act(() => void useTiles.getState().addClaudeTile(ws.id, ws.cwd, { account: "acct0001" }));
    grid(TWO);
    const chip = await waitFor(() => {
      const el = document.querySelector<HTMLElement>("[data-ply-tile-account]");
      expect(el).toBeTruthy();
      return el!;
    });
    expect(chip.textContent).toBe("Claude · Work");
    expect(chip.closest(".tile-context")).toBeTruthy();
    expect(chip.getAttribute("aria-label")).toBe("Claude · Work");
    expect(chip.classList.contains("tile-chip--folder")).toBe(false);
    expect(chip.getAttribute("title")).toBe("This session runs on your Claude account Work.");
    // A tile on Main, once its title says so, names Main.
    act(() => {
      const t = useTiles.getState().addClaudeTile(ws.id, ws.cwd);
      useTiles.getState().setTileAccount(t.id, null);
    });
    await waitFor(() =>
      expect([...document.querySelectorAll("[data-ply-tile-account]")].map((e) => e.textContent)).toEqual([
        "Claude · Work",
        "Claude · Main",
      ]),
    );
  });

  it("names nothing with Main alone", async () => {
    act(() => {
      const t = useTiles.getState().addClaudeTile(ws.id, ws.cwd);
      useTiles.getState().setTileAccount(t.id, null);
    });
    const r = grid();
    await waitFor(() => expect(r.tauri.callsOf("ai_accounts_list").length).toBeGreaterThan(0));
    expect(document.querySelector("[data-ply-tile-account]")).toBeNull();
    expect(document.body.textContent).not.toContain("Claude · Main");
  });
});

describe("New › Claude accounts", () => {
  it("offers one entry per account and spawns the tile on the one picked", async () => {
    seen.props = [];
    const r = grid(TWO);
    await waitFor(() => expect(r.tauri.callsOf("ai_accounts_list").length).toBeGreaterThan(0));
    await r.user.click(screen.getByRole("button", { name: "New" }));
    const menu = screen.getByRole("menu", { name: "New session" });
    await waitFor(() => expect(within(menu).getByRole("menuitem", { name: /^Work/ })).toBeTruthy());
    expect(within(menu).getByRole("menuitem", { name: /^Main/ })).toBeTruthy();
    await r.user.click(within(menu).getByRole("menuitem", { name: /^Work/ }));
    await waitFor(() => expect(tiles()).toHaveLength(1));
    expect([tiles()[0].kind, tiles()[0].account]).toEqual(["claude", "acct0001"]);
    // What its spawn asks for (`pty_spawn`'s `account`).
    await waitFor(() => expect(seen.props).toContainEqual({ cli: "claude", account: "acct0001" }));
  });

  it("offers Claude on Main while Work is current, and spawns it on Main by its id (C3)", async () => {
    seen.props = [];
    const r = grid({ ai_accounts_list: [{ ...MAIN, isCurrent: false }, { ...WORK, isCurrent: true }] });
    await waitFor(() => expect(r.tauri.callsOf("ai_accounts_list").length).toBeGreaterThan(0));
    await r.user.click(screen.getByRole("button", { name: "New" }));
    const menu = screen.getByRole("menu", { name: "New session" });
    await waitFor(() => expect(within(menu).getByRole("menuitem", { name: /^Main/ })).toBeTruthy());
    expect(within(menu).getByRole("menuitem", { name: /^Work/ })).toBeTruthy();
    await r.user.click(within(menu).getByRole("menuitem", { name: /^Main/ }));
    await waitFor(() => expect(tiles()).toHaveLength(1));
    expect(tiles()[0].account).toBe("main");
    await waitFor(() => expect(seen.props).toContainEqual({ cli: "claude", account: "main" }));
  });

  it("puts the default first exactly once, with its shortcut, and preserves signed-out choices", async () => {
    seen.props = [];
    const r = grid({ ai_accounts_list: [
      { ...MAIN, isCurrent: false },
      { ...WORK, isCurrent: true },
      { ...WORK, id: "acct0002", name: "Studio", signedIn: "no" },
    ] });
    await r.user.click(screen.getByRole("button", { name: "New" }));
    const menu = screen.getByRole("menu", { name: "New session" });
    const accounts = within(await within(menu).findByRole("group", { name: "Claude accounts" }));
    const rows = accounts.getAllByRole("menuitem");
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toMatch(/^Work Default/);
    expect(rows[0].getAttribute("aria-keyshortcuts")).toBeTruthy();
    expect(rows[1].textContent).toBe("Main");
    expect(rows[2].textContent).toBe("Studio Signed out");
    expect(rows[2].hasAttribute("disabled")).toBe(false);
    expect(rows.slice(1).every((item) => !item.hasAttribute("aria-keyshortcuts"))).toBe(true);
    expect(within(menu).queryByRole("menuitem", { name: /^Claude/ })).toBeNull();
    expect(document.activeElement).toBe(rows[0]);
    await r.user.keyboard("{Enter}");
    await waitFor(() => expect(seen.props).toContainEqual({ cli: "claude", account: "acct0001" }));
    expect(tiles()).toHaveLength(1);
  });

  it("shows each recent weekly amount on its own profile, then clears on refresh", async () => {
    const r = grid(TWO);
    await r.user.click(screen.getByRole("button", { name: "New" }));
    const group = await screen.findByRole("group", { name: "Claude accounts" });
    const main = within(group).getByRole("menuitem", { name: /^Main/ });
    const work = within(group).getByRole("menuitem", { name: /^Work/ });
    const now = Date.now();
    const reading = { observedAt: now, resetsAt: now + 60_000, remaining: 0 };
    const accounts = useClaudeAccounts.getState();
    act(() => {
      accounts.noteWeekly("main", reading);
      accounts.noteWeekly("acct0001", { ...reading, remaining: 79 });
      accounts.noteWeekly("acct0001", { ...reading, remaining: 12, observedAt: now - 1000 });
      accounts.noteWeekly("missing", reading);
    });
    expect(main.textContent).toContain("0% left this week");
    expect(work.textContent).toContain("79% left this week");
    expect(useClaudeAccounts.getState().weekly.size).toBe(2);
    expect(document.activeElement).toBe(main);
    expect(document.getElementById(work.getAttribute("aria-describedby")!)?.textContent).toContain("79%");
    act(() => {
      accounts.setRows([MAIN, { ...WORK, signedIn: "no" }]);
      accounts.noteWeekly("acct0001", reading);
    });
    expect(group.textContent).not.toContain("%");
    expect(useClaudeAccounts.getState().weekly.size).toBe(0);
    expect(tiles()).toHaveLength(0);
  });

  it("drops the weekly amount at reset while New is open", async () => {
    const r = grid(TWO);
    await r.user.click(screen.getByRole("button", { name: "New" }));
    const group = await screen.findByRole("group", { name: "Claude accounts" });
    vi.useFakeTimers();
    try {
      const now = Date.now();
      act(() => useClaudeAccounts.getState().noteWeekly("main", {
        remaining: 55, observedAt: now, resetsAt: now + 500,
      }));
      expect(group.textContent).toContain("55%");
      act(() => { vi.advanceTimersByTime(500); });
      expect(group.textContent).not.toContain("%");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps keyboard navigation inside New when accounts arrive after opening", async () => {
    const r = grid();
    await r.user.click(screen.getByRole("button", { name: "New" }));
    const menu = screen.getByRole("menu", { name: "New session" });
    act(() => useClaudeAccounts.getState().setRows([MAIN, WORK]));
    expect(document.activeElement).toBe(menu);
    await r.user.keyboard("{Enter}");
    expect(tiles()).toHaveLength(0);
    await r.user.keyboard("{Home}{ArrowDown}");
    expect(document.activeElement?.textContent).toBe("Work");
    act(() => useClaudeAccounts.getState().setRows([MAIN, { ...WORK, name: "Studio" }]));
    expect(document.activeElement?.textContent).toBe("Studio");
    await r.user.keyboard("{Escape}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "New" }));
    expect(tiles()).toHaveLength(0);
  });

  it("has no account entries with Main alone", async () => {
    const r = grid();
    await waitFor(() => expect(r.tauri.callsOf("ai_accounts_list").length).toBeGreaterThan(0));
    await r.user.click(screen.getByRole("button", { name: "New" }));
    const menu = screen.getByRole("menu", { name: "New session" });
    expect(within(menu).queryByRole("group", { name: "Claude accounts" })).toBeNull();
    await r.user.click(within(menu).getByRole("menuitem", { name: /^Claude/ }));
    await waitFor(() => expect(tiles()).toHaveLength(1));
    expect(tiles()[0].account).toBeUndefined();
  });
});

describe("History › Sessions rows", () => {
  const row = (over: Partial<TerminalHistorySession>): TerminalHistorySession => ({
    id: "s-1",
    kind: "claude",
    cwd: ws.cwd,
    cliSessionId: "00000000-0000-4000-8000-000000000001",
    startedAt: Date.now() - 3_600_000,
    endedAt: Date.now() - 3_000_000,
    title: "Parser fix",
    titleSource: "cli",
    live: false,
    workspaceId: ws.id,
    resumable: true,
    ...over,
  });

  it("a row whose account was removed says so and offers no Resume; another names its account", async () => {
    act(() => useWorkspaces.setState({ workspaces: [ws], activeId: ws.id }));
    const r = renderUi(<HistorySessions env={env} reloadKey={0} />, {
      fixtures: {
        ...TWO,
        terminal_sessions_history_all: {
          sessions: [
            row({ id: "s-gone", title: "Old work", account: "acct0009", resumable: false, gone: "account" }),
            row({
              id: "s-work",
              cliSessionId: "00000000-0000-4000-8000-000000000002",
              title: "On work",
              account: "acct0001",
              endedAt: Date.now() - 60_000,
            }),
          ],
          unreadable: [],
        },
      },
    });
    r.tauri.allowUnhandled();
    const gone = await screen.findByRole("button", { name: "Resume Old work" });
    expect((gone as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText("Its account was removed from Plyloft.").length).toBeGreaterThan(0);
    const work = screen.getByRole("button", { name: "Resume On work" });
    expect((work as HTMLButtonElement).disabled).toBe(false);
    await waitFor(() => expect(work.getAttribute("title")).toBe("Resumes on Work, the account this conversation last ran on."));
    expect(screen.getByText("Claude · Work")).toBeTruthy();
  });

  // 1.180.0 (E3, D1): a row resumes on the account its conversation last
  // ran on (`resumeAccount`), not on its own; Q3: a removed account's
  // conversation kept in Main's folder resumes on Main and says Main, but
  // not S22 — it didn't last run on Main (`resumeLastRanOn: false`).
  it("resumes each row on the account its conversation last ran on, and a removed account's kept in Main on Main", async () => {
    act(() => useWorkspaces.setState({ workspaces: [ws], activeId: ws.id }));
    const r = renderUi(<HistorySessions env={env} reloadKey={0} />, {
      fixtures: {
        ai_accounts_list: [{ ...MAIN, isCurrent: false }, { ...WORK, isCurrent: true }],
        terminal_resume_check: { kind: "ready" },
        terminal_sessions_history_all: {
          sessions: [
            row({ id: "s-older", title: "Started on Main", resumeAccount: "acct0001", resumeLastRanOn: true }),
            row({
              id: "s-kept",
              cliSessionId: "00000000-0000-4000-8000-000000000003",
              title: "Kept in Main",
              account: "acct0009",
              resumeAccount: null,
              resumeLastRanOn: false,
              endedAt: Date.now() - 60_000,
            }),
          ],
          unreadable: [],
        },
      },
    });
    r.tauri.allowUnhandled();
    const older = await screen.findByRole("button", { name: "Resume Started on Main" });
    // Work is current and it resumes there: no note.
    await waitFor(() => expect(screen.getAllByText("Claude · Work").length).toBeGreaterThan(0));
    expect(older.getAttribute("title")).toBeNull();
    const kept = screen.getByRole("button", { name: "Resume Kept in Main" });
    expect((kept as HTMLButtonElement).disabled).toBe(false);
    await waitFor(() => expect(screen.getByText("Claude · Main")).toBeTruthy());
    // Main isn't current, but S22 would be false here: no note.
    expect(kept.getAttribute("title")).toBeNull();
    expect(screen.queryByText("Its account was removed from Plyloft.")).toBeNull();

    await r.user.click(older);
    await waitFor(() => expect(r.tauri.callsOf("terminal_resume_check")).toHaveLength(1));
    expect(r.tauri.callsOf("terminal_resume_check")[0].args).toMatchObject({ account: "acct0001" });
    await r.user.click(kept);
    await waitFor(() => expect(r.tauri.callsOf("terminal_resume_check")).toHaveLength(2));
    expect(r.tauri.callsOf("terminal_resume_check")[1].args).not.toHaveProperty("account");
  });
});

// 1.180.0 (E3, D1): Resume… and Reopen resume on `resumeAccount` (the
// account the conversation last ran on), not on the row's own `account`,
// and name that account.
describe("Resume… and Reopen resume on the account a conversation last ran on", () => {
  it("Resume… names resumeAccount, says S22 when true, and resumes there", async () => {
    act(() => useTiles.setState({ byWorkspace: {} }));
    const shared: TerminalConversation = {
      kind: "claude",
      cliSessionId: "c-1",
      title: "Dark mode",
      titleSource: "cli",
      updatedAt: Date.now() - 5 * 60_000,
      live: false,
      resumeAccount: "acct0001",
      resumeLastRanOn: true,
    };
    const r = grid({ ...TWO, terminal_conversations: [shared], terminal_resume_check: { kind: "ready" } });
    await waitFor(() => expect(r.tauri.callsOf("ai_accounts_list").length).toBeGreaterThan(0));
    await r.user.click(screen.getByRole("button", { name: "New" }));
    await r.user.click(screen.getByRole("menuitem", { name: /^Resume…/ }));
    const list = await screen.findByRole("listbox", { name: "Conversations" });
    await waitFor(() => expect(within(list).getAllByRole("option")[0].textContent).toContain("Claude · Work"));
    expect(document.querySelector("[data-ply-resume-account]")?.textContent).toBe(
      "Resumes on Work, the account this conversation last ran on.",
    );
    await r.user.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(r.tauri.callsOf("terminal_resume_check")).toHaveLength(1));
    expect(r.tauri.callsOf("terminal_resume_check")[0].args).toMatchObject({ account: "acct0001" });
    await waitFor(() => expect(tiles()).toHaveLength(1));
    expect(tiles()[0].account).toBe("acct0001");
  });

  it("Resume… says no S22 when the account it resumes on isn't the one it last ran on", async () => {
    act(() => useTiles.setState({ byWorkspace: {} }));
    const fallback: TerminalConversation = {
      kind: "claude",
      cliSessionId: "c-2",
      title: "Old nav",
      titleSource: "cli",
      updatedAt: Date.now() - 5 * 60_000,
      live: false,
      account: "acct0001",
      resumeAccount: "acct0001",
      resumeLastRanOn: false,
    };
    const r = grid({ ...TWO, terminal_conversations: [fallback] });
    await waitFor(() => expect(r.tauri.callsOf("ai_accounts_list").length).toBeGreaterThan(0));
    await r.user.click(screen.getByRole("button", { name: "New" }));
    await r.user.click(screen.getByRole("menuitem", { name: /^Resume…/ }));
    const list = await screen.findByRole("listbox", { name: "Conversations" });
    await waitFor(() => expect(within(list).getAllByRole("option")[0].textContent).toContain("Claude · Work"));
    expect(document.querySelector("[data-ply-resume-account]")).toBeNull();
  });

  it("Reopen names resumeAccount and resumes there, not on the row's own account", async () => {
    act(() => useTiles.setState({ byWorkspace: {} }));
    const row: TerminalSession = {
      id: "r1",
      kind: "claude",
      cwd: ws.cwd,
      cliSessionId: "c-1",
      startedAt: 1,
      endedAt: 9,
      title: "Dark mode",
      titleSource: "cli",
      openAtQuit: 9,
      live: false,
      resumeAccount: "acct0001",
      resumeLastRanOn: true,
    };
    act(() => useReopen.setState({ byWorkspace: { [ws.id]: [row] }, since: Date.now() }));
    const r = grid({ ...TWO, terminal_resume_check: { kind: "ready" }, terminal_reopen_dismiss: null });
    await waitFor(() => expect(r.tauri.callsOf("ai_accounts_list").length).toBeGreaterThan(0));
    const region = screen.getByRole("region", { name: "Sessions open when Plyloft quit" });
    const button = within(region).getByRole("button", { name: "Reopen it" });
    await waitFor(() => expect(button.getAttribute("title")).toBe("Claude · Work: Dark mode"));
    await r.user.click(button);
    await waitFor(() => expect(r.tauri.callsOf("terminal_resume_check")).toHaveLength(1));
    expect(r.tauri.callsOf("terminal_resume_check")[0].args).toMatchObject({ account: "acct0001" });
    await waitFor(() => expect(tiles()).toHaveLength(1));
    expect(tiles()[0].account).toBe("acct0001");
    resetReopenForTests();
  });
});

describe("the Inbox's usage limit row", () => {
  const blocks = sessionBlocksFrom([
    { key: "c1", workspaceId: ws.id, vendor: "claude", kind: "usageLimit", resetsAt: "6pm", account: "acct0001" },
  ]);
  const waiting = waitingSessions({
    tilesByWorkspace: {},
    builders: {},
    cardTitle: () => "Parser fix",
    now: Date.now(),
    sessionBlocks: blocks,
  });

  it("keeps the block's account", () => {
    expect(blocks.c1.account).toBe("acct0001");
    expect(waiting[0].account).toBe("acct0001");
  });

  it("says Claude (Work) usage limit · resets 6pm when accounts are named, as before otherwise", () => {
    expect(waitingWords(waiting[0], "Work").title).toBe("Claude (Work) usage limit · resets 6pm");
    expect(waitingWords(waiting[0]).title).toBe("Claude · Paused · your plan's limit resets at 6pm");
  });
});
