// 1.179.0 (C1): Settings › AI and models › Claude accounts. Main alone is a
// quiet row and the Add button; Add makes the folder through
// `ai_account_add`, then runs Setup's `login-account.claude` for the new id
// in the guided terminal; Rename, Use for new sessions and Show folder go
// through their commands; Remove signs out first (`logout-account.claude`,
// then `ai_account_remove` with signOut) or doesn't. Rust's refusals are
// shown as it returns them.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClaudeAccountsSection } from "../components/settings/ClaudeAccountsSection";
import { setPlatformForTests } from "../lib/platform";
import type { ClaudeAccountRemoved, ClaudeAccountRow, SetupProgressEvent, SetupStarted } from "../ipc";
import { act, renderUi, screen, waitFor, within } from "./render";
import { tauri } from "./tauri";

// xterm draws on a canvas jsdom does not have.
vi.mock("@xterm/xterm", () => {
  const noop = () => ({ dispose() {} });
  class FakeTerm {
    cols = 80;
    rows = 24;
    options: Record<string, unknown> = {};
    constructor() {
      return new Proxy(this, {
        get(target, prop, receiver) {
          if (prop in target) return Reflect.get(target, prop, receiver);
          return noop;
        },
      });
    }
    write(_data: unknown, done?: () => void) {
      done?.();
    }
  }
  return { Terminal: FakeTerm };
});
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} dispose() {} proposeDimensions() { return undefined; } } }));

afterEach(() => {
  setPlatformForTests(null);
});

const MAIN: ClaudeAccountRow = { id: null, name: "Main", signedIn: "yes", isCurrent: true, folder: "/Users/someone/.claude" };
const WORK: ClaudeAccountRow = {
  id: "acct01",
  name: "Work",
  signedIn: "no",
  isCurrent: false,
  folder: "/Users/someone/Library/Application Support/com.mbadv.ply/ai-accounts/claude/acct01",
};

const INTRO_MAC =
  "Use more than one Claude subscription on this Mac. Each account signs in with Claude's own login and keeps its own folder. New sessions start on the account you choose; a running session keeps its account unless you continue it on another.";
const INTRO_PC =
  "Use more than one Claude subscription on this PC. Each account signs in with Claude's own login and keeps its own folder. New sessions start on the account you choose; a running session keeps its account unless you continue it on another.";

const LOGIN_RUN: SetupStarted = {
  runId: "run-login",
  actionId: "login-account.claude",
  ptyId: "pty-login",
  display: "claude auth login",
  watch: { kind: "claude-sign-in" },
};
const LOGOUT_RUN: SetupStarted = {
  runId: "run-logout",
  actionId: "logout-account.claude",
  ptyId: "pty-logout",
  display: "claude auth logout",
  watch: { kind: "exit-code" },
};

function progress(run: SetupStarted, over: Partial<SetupProgressEvent>): SetupProgressEvent {
  return {
    runId: run.runId,
    actionId: run.actionId,
    ptyId: run.ptyId,
    phase: "running",
    outcome: null,
    exitCode: null,
    reprobed: false,
    tail: [],
    ...over,
  };
}

/** The fixtures every test needs; `rows` is what the list answers. */
function fixtures(rows: () => ClaudeAccountRow[], extra: Record<string, unknown> = {}) {
  return {
    ai_accounts_list: () => rows(),
    setup_active: null,
    pty_resize: null,
    ...extra,
  };
}

const rowOf = (name: string) => screen.getByText(name, { selector: ".ux-row *" }).closest(".ux-row") as HTMLElement;

async function openMenu(user: ReturnType<typeof renderUi>["user"], name: string) {
  await user.click(within(rowOf(name)).getByRole("button", { name: "More" }));
  return screen.getByRole("menu");
}

const menuLabels = (menu: HTMLElement) => within(menu).getAllByRole("menuitem").map((b) => b.textContent);

describe("ClaudeAccountsSection", () => {
  it("with only Main: one quiet row, its mark, and the Add button", async () => {
    const r = renderUi(<ClaudeAccountsSection />, { fixtures: fixtures(() => [MAIN]) });
    expect(await screen.findByText("Main")).toBeTruthy();
    expect(screen.getByText("Claude accounts")).toBeTruthy();
    expect(screen.getByText(INTRO_MAC)).toBeTruthy();
    expect(screen.getByText("The account Claude uses on its own.")).toBeTruthy();
    expect(screen.getByText("Signed in")).toBeTruthy();
    expect(within(rowOf("Main")).getByText("New sessions")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add a Claude account…" })).toBeTruthy();
    // Nothing alarming: no error, no state of another account.
    expect(document.querySelector(".ux-status--aborted")).toBeNull();
    expect(screen.queryByText("Not signed in")).toBeNull();
    // Main can be neither removed nor signed in again here, and is already
    // the one new sessions use.
    expect(menuLabels(await openMenu(r.user, "Main"))).toEqual(["Rename…", "Show folder", "Safety copies…"]);
    // With Main alone, no Primary mark and no word about secondaries.
    expect(screen.queryByText("Primary")).toBeNull();
  });

  it("says each state in its own words; unknown is never Not signed in", async () => {
    renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => [{ ...MAIN, signedIn: "unknown" }, WORK]),
    });
    expect(await screen.findByText("Plyloft can't tell whether this account is signed in.")).toBeTruthy();
    expect(within(rowOf("Work")).getByText("Not signed in")).toBeTruthy();
    expect(within(rowOf("Main")).queryByText("Not signed in")).toBeNull();
  });

  it("says the machine as a PC on Windows", async () => {
    setPlatformForTests("windows");
    renderUi(<ClaudeAccountsSection />, { fixtures: fixtures(() => [MAIN]) });
    expect(await screen.findByText(INTRO_PC)).toBeTruthy();
  });

  it("adds an account: the folder first, then Claude's sign-in for its id in the guided terminal", async () => {
    let rows = [MAIN];
    const r = renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => rows, {
        ai_account_add: ({ name }: Record<string, unknown>) => {
          rows = [MAIN, { ...WORK, name: String(name) }];
          return rows[1];
        },
        setup_run: () => {
          tauri().emit("setup://progress", progress(LOGIN_RUN, {}));
          return LOGIN_RUN;
        },
      }),
    });
    await r.user.click(await screen.findByRole("button", { name: "Add a Claude account…" }));
    const sheet = screen.getByRole("dialog", { name: "Add a Claude account" });
    expect(
      within(sheet).getByText(
        "Plyloft makes a folder for this account and opens Claude's own sign-in. Sign in with the subscription you want this account to use. Plyloft never sees your password or your login.",
      ),
    ).toBeTruthy();
    expect(
      within(sheet).getByText(
        "This account uses Main's skills, instructions and settings. Its sign-in and folder trust are its own.",
      ),
    ).toBeTruthy();
    expect(within(sheet).getByText("Name")).toBeTruthy();
    const field = within(sheet).getByRole("textbox") as HTMLInputElement;
    expect(field.placeholder).toBe("Work");
    await r.user.type(field, "Work");
    await r.user.click(within(sheet).getByRole("button", { name: "Make the folder and sign in" }));

    await waitFor(() => expect(r.tauri.callsOf("setup_run")).toHaveLength(1));
    // The name crosses once; the sign-in names the account by its id only.
    expect(r.tauri.callsOf("ai_account_add").map((c) => c.args)).toEqual([{ name: "Work" }]);
    expect(r.tauri.callsOf("setup_run")[0].args).toEqual({
      actionId: "login-account.claude",
      args: { account: "acct01" },
      cols: null,
      rows: null,
    });
    const order = r.tauri.calls.map((c) => c.cmd).filter((c) => c === "ai_account_add" || c === "setup_run");
    expect(order).toEqual(["ai_account_add", "setup_run"]);
    expect(await screen.findByRole("dialog", { name: "Sign in to Claude account Work" })).toBeTruthy();
    const listsBefore = r.tauri.callsOf("ai_accounts_list").length;

    rows = [MAIN, { ...WORK, signedIn: "yes" }];
    act(() => tauri().emit("setup://progress", progress(LOGIN_RUN, { phase: "done", outcome: "succeeded", exitCode: 0 })));
    expect(await screen.findByText("Work is signed in.")).toBeTruthy();
    // The row is read again once the sign-in ended.
    await waitFor(() => expect(r.tauri.callsOf("ai_accounts_list").length).toBeGreaterThan(listsBefore));
    await r.user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(within(rowOf("Work")).getByText("Signed in")).toBeTruthy());
  });

  it("says when no sign-in was seen, and Try again runs the sign-in again", async () => {
    const r = renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => [MAIN, WORK], {
        setup_run: () => {
          tauri().emit("setup://progress", progress(LOGIN_RUN, {}));
          return LOGIN_RUN;
        },
      }),
    });
    await screen.findByText("Work");
    await r.user.click(within(await openMenu(r.user, "Work")).getByRole("menuitem", { name: "Sign in again" }));
    await waitFor(() => expect(r.tauri.callsOf("setup_run")).toHaveLength(1));
    act(() => tauri().emit("setup://progress", progress(LOGIN_RUN, { phase: "done", outcome: "not-observed", exitCode: 0 })));
    expect(
      await screen.findByText(
        "Plyloft didn't see a sign-in for Work. Try again, or close the window if you signed in elsewhere.",
      ),
    ).toBeTruthy();
    await r.user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(r.tauri.callsOf("setup_run")).toHaveLength(2));
    expect(r.tauri.callsOf("setup_run")[1].args).toMatchObject({ actionId: "login-account.claude", args: { account: "acct01" } });
  });

  it("shows the name's refusal as Rust returns it, and starts no sign-in", async () => {
    const r = renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => [MAIN, WORK], {
        ai_account_add: () => {
          throw "You already have an account named Work.";
        },
        setup_run: LOGIN_RUN,
      }),
    });
    await r.user.click(await screen.findByRole("button", { name: "Add a Claude account…" }));
    const sheet = screen.getByRole("dialog", { name: "Add a Claude account" });
    await r.user.type(within(sheet).getByRole("textbox"), "work");
    await r.user.click(within(sheet).getByRole("button", { name: "Make the folder and sign in" }));
    expect(await within(sheet).findByText("You already have an account named Work.")).toBeTruthy();
    expect(r.tauri.callsOf("setup_run")).toHaveLength(0);
    expect(screen.getByRole("dialog", { name: "Add a Claude account" })).toBeTruthy();
  });

  it("renames Main by its null id", async () => {
    const r = renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => [MAIN], {
        ai_account_rename: ({ name }: Record<string, unknown>) => ({ ...MAIN, name }),
      }),
    });
    await screen.findByText("Main");
    await r.user.click(within(await openMenu(r.user, "Main")).getByRole("menuitem", { name: "Rename…" }));
    const sheet = screen.getByRole("dialog", { name: "Rename Main" });
    const field = within(sheet).getByRole("textbox") as HTMLInputElement;
    expect(field.value).toBe("Main");
    await r.user.clear(field);
    await r.user.type(field, "Personal");
    await r.user.click(within(sheet).getByRole("button", { name: "Rename" }));
    await waitFor(() =>
      expect(r.tauri.callsOf("ai_account_rename").map((c) => c.args)).toEqual([{ id: null, name: "Personal" }]),
    );
    expect(await screen.findByText("Personal")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Use for new sessions moves the mark to that account", async () => {
    const r = renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => [MAIN, WORK], {
        ai_account_use_for_new: () => [
          { ...MAIN, isCurrent: false },
          { ...WORK, isCurrent: true },
        ],
      }),
    });
    await screen.findByText("Work");
    expect(within(rowOf("Main")).getByText("New sessions")).toBeTruthy();
    expect(menuLabels(await openMenu(r.user, "Work"))).toEqual([
      "Use for new sessions",
      "Rename…",
      "Sign in again",
      "Use Main's skills and settings",
      "Show folder",
      "Remove…",
    ]);
    await r.user.click(screen.getByRole("menuitem", { name: "Use for new sessions" }));
    await waitFor(() => expect(within(rowOf("Work")).getByText("New sessions")).toBeTruthy());
    expect(within(rowOf("Main")).queryByText("New sessions")).toBeNull();
    expect(r.tauri.callsOf("ai_account_use_for_new").map((c) => c.args)).toEqual([{ id: "acct01" }]);
  });

  it("Show folder asks Rust to open it, by id", async () => {
    const r = renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => [MAIN, WORK], { ai_account_show_folder: null }),
    });
    await screen.findByText("Work");
    await r.user.click(within(await openMenu(r.user, "Work")).getByRole("menuitem", { name: "Show folder" }));
    await waitFor(() => expect(r.tauri.callsOf("ai_account_show_folder").map((c) => c.args)).toEqual([{ id: "acct01" }]));
  });

  async function openRemove(r: ReturnType<typeof renderUi>) {
    await screen.findByText("Work");
    await r.user.click(within(await openMenu(r.user, "Work")).getByRole("menuitem", { name: "Remove…" }));
    const sheet = screen.getByRole("dialog", { name: "Remove Work?" });
    expect(
      within(sheet).getByText(
        "Plyloft deletes this account's folder. Conversations it shares with Main stay in Main's folder; ones kept only here go with it. Signing out first lets Claude remove its own login for this account.",
      ),
    ).toBeTruthy();
    expect(within(sheet).getByRole("button", { name: "Cancel" })).toBeTruthy();
    return sheet;
  }

  const left = (loginLeft: ClaudeAccountRemoved["loginLeft"], signOut: boolean): ClaudeAccountRemoved => ({
    name: "Work",
    signOut,
    loginLeft,
  });

  it("removes without signing out, and says Claude's login is still saved on this Mac", async () => {
    let rows = [MAIN, WORK];
    const r = renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => rows, {
        ai_account_remove: ({ signOut }: Record<string, unknown>) => {
          rows = [MAIN];
          return left("yes", Boolean(signOut));
        },
      }),
    });
    const sheet = await openRemove(r);
    await r.user.click(within(sheet).getByRole("button", { name: "Remove without signing out" }));
    expect(await screen.findByText("Work is removed. Claude's own login for it is still saved on this Mac.")).toBeTruthy();
    expect(r.tauri.callsOf("ai_account_remove").map((c) => c.args)).toEqual([{ id: "acct01", signOut: false }]);
    expect(r.tauri.callsOf("setup_run")).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(screen.queryByText("Work")).toBeNull());
  });

  it("says this PC on Windows after a removal that left the login", async () => {
    setPlatformForTests("windows");
    const r = renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => [MAIN, WORK], { ai_account_remove: left("yes", false) }),
    });
    const sheet = await openRemove(r);
    await r.user.click(within(sheet).getByRole("button", { name: "Remove without signing out" }));
    expect(await screen.findByText("Work is removed. Claude's own login for it is still saved on this PC.")).toBeTruthy();
  });

  it("signs out first in the guided terminal, then removes with signOut", async () => {
    let rows = [MAIN, WORK];
    const r = renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => rows, {
        setup_run: () => {
          tauri().emit("setup://progress", progress(LOGOUT_RUN, {}));
          return LOGOUT_RUN;
        },
        ai_account_remove: () => {
          rows = [MAIN];
          return left("no", true);
        },
      }),
    });
    const sheet = await openRemove(r);
    await r.user.click(within(sheet).getByRole("button", { name: "Sign out and remove" }));
    await waitFor(() => expect(r.tauri.callsOf("setup_run")).toHaveLength(1));
    expect(r.tauri.callsOf("setup_run")[0].args).toEqual({
      actionId: "logout-account.claude",
      args: { account: "acct01" },
      cols: null,
      rows: null,
    });
    // Nothing is removed while Claude's sign-out runs.
    expect(r.tauri.callsOf("ai_account_remove")).toHaveLength(0);
    act(() => tauri().emit("setup://progress", progress(LOGOUT_RUN, { phase: "done", outcome: "succeeded", exitCode: 0 })));
    await waitFor(() =>
      expect(r.tauri.callsOf("ai_account_remove").map((c) => c.args)).toEqual([{ id: "acct01", signOut: true }]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Claude removed its own login: nothing more to say.
    expect(screen.queryByText(/is removed/)).toBeNull();
  });

  it("says before any press that sessions run on the account, and offers only Cancel", async () => {
    const r = renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => [MAIN, WORK], {
        ai_account_remove_blocked: "Close 1 session running on Work first.",
      }),
    });
    const sheet = await openRemove(r);
    expect(await within(sheet).findByText("Close 1 session running on Work first.")).toBeTruthy();
    expect(r.tauri.callsOf("ai_account_remove_blocked").map((c) => c.args)).toEqual([{ id: "acct01" }]);
    const only = within(sheet).getByRole("button", { name: "Remove without signing out" }) as HTMLButtonElement;
    const signOut = within(sheet).getByRole("button", { name: "Sign out and remove" }) as HTMLButtonElement;
    await waitFor(() => expect(only.disabled).toBe(true));
    expect(signOut.disabled).toBe(true);
    expect((within(sheet).getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(false);
    await r.user.click(only);
    await r.user.click(signOut);
    expect(r.tauri.callsOf("ai_account_remove")).toHaveLength(0);
    expect(r.tauri.callsOf("setup_run")).toHaveLength(0);
    expect(rowOf("Work")).toBeTruthy();
  });

  it("with no session running, the sheet is as before: both actions offered, nothing said", async () => {
    const r = renderUi(<ClaudeAccountsSection />, { fixtures: fixtures(() => [MAIN, WORK]) });
    const sheet = await openRemove(r);
    await waitFor(() => expect(r.tauri.callsOf("ai_account_remove_blocked")).toHaveLength(1));
    expect((within(sheet).getByRole("button", { name: "Remove without signing out" }) as HTMLButtonElement).disabled).toBe(false);
    expect((within(sheet).getByRole("button", { name: "Sign out and remove" }) as HTMLButtonElement).disabled).toBe(false);
    expect(within(sheet).queryByText(/running on Work/)).toBeNull();
  });

  it("shows Remove's refusal as Rust returns it, and keeps the account", async () => {
    const r = renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => [MAIN, WORK], {
        ai_account_remove: () => {
          throw "Close 2 sessions running on Work first.";
        },
      }),
    });
    const sheet = await openRemove(r);
    await r.user.click(within(sheet).getByRole("button", { name: "Remove without signing out" }));
    expect(await within(sheet).findByText("Close 2 sessions running on Work first.")).toBeTruthy();
    expect(rowOf("Work")).toBeTruthy();
  });

  // ── 1.180.0 (E4): primary and secondary ──────────────────────────────

  const PRIMARY: ClaudeAccountRow = { ...MAIN, primary: true, usesMain: false, sharedProjects: 0 };
  const SHARING: ClaudeAccountRow = { ...WORK, signedIn: "yes", primary: false, usesMain: true, sharedProjects: 3 };
  const OLD: ClaudeAccountRow = {
    id: "acct02",
    name: "Old one",
    signedIn: "yes",
    isCurrent: false,
    folder: "/x/acct02",
    primary: false,
    usesMain: null,
    sharedProjects: 0,
  };
  const DETACHED: ClaudeAccountRow = { ...OLD, id: "acct03", name: "Own one", folder: "/x/acct03", usesMain: false };

  it("marks the primary and the secondaries, and says what each uses", async () => {
    renderUi(<ClaudeAccountsSection />, { fixtures: fixtures(() => [PRIMARY, SHARING, OLD]) });
    await screen.findByText("Work");
    const main = rowOf("Main");
    expect(within(main).getByText("Primary")).toBeTruthy();
    expect(
      (within(main).getByText("Primary").closest("[title]") as HTMLElement).title,
    ).toBe(
      "The primary account is the one Claude itself uses on this Mac. To change which subscription that is, sign in with Claude's own login.",
    );
    expect(
      within(main).getByText(
        "The account Claude uses on its own. Secondary accounts use this account's skills and settings. Nothing a secondary account's own sync or settings do reaches it. Work you do while on a secondary account is kept here, as it would be on this account.",
      ),
    ).toBeTruthy();
    const work = rowOf("Work");
    expect(within(work).getByText("Secondary")).toBeTruthy();
    expect(within(work).getByText(/Uses Main's skills and settings\. Shares conversations with Main in 3 projects\./)).toBeTruthy();
    expect(
      within(work).getByText(
        /Work starts each session with a copy of Main's settings\. A setting you change on Work lasts until its next session\./,
      ),
    ).toBeTruthy();
    // An account from 1.179.0 is asked once, on its row.
    const old = rowOf("Old one");
    expect(within(old).getByText("Old one has its own skills and settings. It can use Main's instead.")).toBeTruthy();
    expect(within(old).getByRole("button", { name: "Use Main's skills and settings" })).toBeTruthy();
    expect(within(work).queryByRole("button", { name: "Use Main's skills and settings" })).toBeNull();
  });

  it("says this PC in the Primary tooltip on Windows", async () => {
    setPlatformForTests("windows");
    renderUi(<ClaudeAccountsSection />, { fixtures: fixtures(() => [PRIMARY, SHARING]) });
    await screen.findByText("Work");
    expect((within(rowOf("Main")).getByText("Primary").closest("[title]") as HTMLElement).title).toBe(
      "The primary account is the one Claude itself uses on this PC. To change which subscription that is, sign in with Claude's own login.",
    );
  });

  it("switches a 1.179.0 account to Main's skills and settings after the S30 sheet", async () => {
    const r = renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => [PRIMARY, OLD], {
        ai_account_use_main: () => [PRIMARY, { ...OLD, usesMain: true }],
      }),
    });
    await screen.findByText("Old one");
    await r.user.click(within(rowOf("Old one")).getByRole("button", { name: "Use Main's skills and settings" }));
    const sheet = screen.getByRole("dialog", { name: "Use Main's skills and settings on Old one?" });
    expect(
      within(sheet).getByText(
        "Old one then uses Main's skills, agents, commands, instructions, settings and plans. What Old one has of its own is set aside in its folder, not deleted, and comes back if you switch this off. Its sign-in and folder trust stay its own.",
      ),
    ).toBeTruthy();
    expect(within(sheet).getByRole("button", { name: "Cancel" })).toBeTruthy();
    await r.user.click(within(sheet).getByRole("button", { name: "Use Main's skills and settings" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(r.tauri.callsOf("ai_account_use_main").map((c) => c.args)).toEqual([{ id: "acct02", on: true }]);
    expect(within(rowOf("Old one")).getByText(/Uses Main's skills and settings\./)).toBeTruthy();
  });

  it("goes back to its own skills and settings from the ⋯, after the S31 sheet", async () => {
    const r = renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => [PRIMARY, SHARING], {
        ai_account_use_main: () => [PRIMARY, { ...SHARING, usesMain: false }],
      }),
    });
    await screen.findByText("Work");
    await r.user.click(within(await openMenu(r.user, "Work")).getByRole("menuitem", { name: "Use its own skills and settings" }));
    const sheet = screen.getByRole("dialog", { name: "Use Work's own skills and settings?" });
    expect(
      within(sheet).getByText("Work goes back to what it had before. The conversations it shares with Main stay shared."),
    ).toBeTruthy();
    await r.user.click(within(sheet).getByRole("button", { name: "Use its own skills and settings" }));
    await waitFor(() => expect(r.tauri.callsOf("ai_account_use_main").map((c) => c.args)).toEqual([{ id: "acct01", on: false }]));
    // Chosen its own: not asked again on its row; the ⋯ still offers S28.
    await waitFor(() => expect(within(rowOf("Work")).queryByText(/Uses Main's skills and settings\./)).toBeNull());
    expect(within(rowOf("Work")).queryByText(/Work has its own skills and settings/)).toBeNull();
    expect(within(rowOf("Work")).queryByRole("button", { name: "Use Main's skills and settings" })).toBeNull();
    expect(within(await openMenu(r.user, "Work")).getByRole("menuitem", { name: "Use Main's skills and settings" })).toBeTruthy();
  });

  it("asks a 1.179.0 account once, never one that chose its own or was found detached", async () => {
    const r = renderUi(<ClaudeAccountsSection />, { fixtures: fixtures(() => [PRIMARY, OLD, DETACHED]) });
    await screen.findByText("Own one");
    expect(within(rowOf("Old one")).getByText("Old one has its own skills and settings. It can use Main's instead.")).toBeTruthy();
    expect(within(rowOf("Old one")).getByRole("button", { name: "Use Main's skills and settings" })).toBeTruthy();
    const own = rowOf("Own one");
    expect(within(own).queryByText(/has its own skills and settings/)).toBeNull();
    expect(within(own).queryByRole("button", { name: "Use Main's skills and settings" })).toBeNull();
    expect(within(await openMenu(r.user, "Own one")).getByRole("menuitem", { name: "Use Main's skills and settings" })).toBeTruthy();
  });

  it("reads the rows again when the settings change elsewhere", async () => {
    let rows: ClaudeAccountRow[] = [PRIMARY, OLD];
    const r = renderUi(<ClaudeAccountsSection />, { fixtures: fixtures(() => rows) });
    await screen.findByText("Old one");
    rows = [PRIMARY, { ...OLD, usesMain: false }];
    act(() => r.tauri.emit("settings://changed", { aiAccounts: { claude: { accounts: [{ id: "acct02", usesMain: false }] } } }));
    await waitFor(() => expect(within(rowOf("Old one")).queryByText(/has its own skills and settings/)).toBeNull());
  });

  it("keeps the sheet open with Rust's refusal while sessions run on the account (S33)", async () => {
    const r = renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => [PRIMARY, OLD], {
        ai_account_use_main: () => {
          throw "Close 2 sessions running on Old one first.";
        },
      }),
    });
    await screen.findByText("Old one");
    await r.user.click(within(rowOf("Old one")).getByRole("button", { name: "Use Main's skills and settings" }));
    const sheet = screen.getByRole("dialog", { name: "Use Main's skills and settings on Old one?" });
    await r.user.click(within(sheet).getByRole("button", { name: "Use Main's skills and settings" }));
    expect(await within(sheet).findByText("Close 2 sessions running on Old one first.")).toBeTruthy();
    expect(within(rowOf("Old one")).getByText(/has its own skills and settings/)).toBeTruthy();
  });

  // ── Safety copies ────────────────────────────────────────────────────

  const at = (d: number, h: number, m: number) => new Date(new Date().getFullYear(), 11, d, h, m).toISOString();
  const COPY = {
    stamp: "20261203-104200000",
    version: 1,
    workspaceId: "ws",
    projectName: "plyloft",
    keys: ["-Users-me-plyloft"],
    account: "acct01",
    madeAt: at(3, 10, 42),
    reason: "continueOn",
    memory: ["-Users-me-plyloft"],
    skills: ["tidy"],
    bytes: 10,
  };

  async function openSafety(r: ReturnType<typeof renderUi>) {
    await screen.findByText("Work");
    await r.user.click(within(await openMenu(r.user, "Main")).getByRole("menuitem", { name: "Safety copies…" }));
    return screen.getByRole("dialog", { name: "Safety copies" });
  }

  it("Safety copies says when there are none yet", async () => {
    const r = renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => [PRIMARY, SHARING], { safety_copies_list: [] }),
    });
    const sheet = await openSafety(r);
    expect(
      within(sheet).getByText(
        "Before each Continue on to a secondary account, Plyloft keeps a copy of that project's memory and of Main's skills. Copies older than 30 days are deleted.",
      ),
    ).toBeTruthy();
    expect(await within(sheet).findByText("No safety copies yet.")).toBeTruthy();
    await r.user.click(within(sheet).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists each copy and puts one back after the S42 sheet, then says so (S48)", async () => {
    const r = renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => [PRIMARY, SHARING], {
        safety_copies_list: [
          COPY,
          { ...COPY, stamp: "20261202-180500000", projectName: "lyra-site", madeAt: at(2, 18, 5) },
          { ...COPY, stamp: "20261201-090000000", reason: "putBack", madeAt: at(1, 9, 0) },
        ],
        safety_copy_put_back: { kept: "20261203-120000000" },
      }),
      withToasts: true,
    });
    const sheet = await openSafety(r);
    expect(await within(sheet).findByText("plyloft · 3 Dec, 10:42 · before continuing on Work")).toBeTruthy();
    expect(within(sheet).getByText("lyra-site · 2 Dec, 18:05 · before continuing on Work")).toBeTruthy();
    expect(within(sheet).getByText("plyloft · 1 Dec, 09:00 · before putting a copy back")).toBeTruthy();
    const first = within(sheet).getByText("plyloft · 3 Dec, 10:42 · before continuing on Work").closest(".ux-row") as HTMLElement;
    await r.user.click(within(first).getByRole("button", { name: "Put back…" }));
    const ask = screen.getByRole("dialog", {
      name: "Put plyloft's memory and the skills in this copy back as they were on 3 Dec, 10:42?",
    });
    expect(within(ask).getByText("What they hold now is kept as a new safety copy first.")).toBeTruthy();
    await r.user.click(within(ask).getByRole("button", { name: "Put back" }));
    await waitFor(() => expect(r.tauri.callsOf("safety_copy_put_back").map((c) => c.args)).toEqual([{ stamp: COPY.stamp }]));
    expect(await screen.findByText("plyloft's memory and the skills in this copy are as they were on 3 Dec, 10:42.")).toBeTruthy();
    // Back to the list, read again.
    expect(await screen.findByRole("dialog", { name: "Safety copies" })).toBeTruthy();
    await waitFor(() => expect(r.tauri.callsOf("safety_copies_list").length).toBe(2));
  });

  it("keeps the S42 sheet with Rust's words when Put back can't", async () => {
    const r = renderUi(<ClaudeAccountsSection />, {
      fixtures: fixtures(() => [PRIMARY, SHARING], {
        safety_copies_list: [COPY],
        safety_copy_put_back: () => {
          throw "Plyloft couldn't put this safety copy back. Nothing was changed.";
        },
      }),
    });
    const sheet = await openSafety(r);
    await r.user.click(await within(sheet).findByRole("button", { name: "Put back…" }));
    const ask = screen.getByRole("dialog", { name: /^Put plyloft's memory/ });
    await r.user.click(within(ask).getByRole("button", { name: "Put back" }));
    expect(await within(ask).findByText("Plyloft couldn't put this safety copy back. Nothing was changed.")).toBeTruthy();
    expect(screen.queryByText(/are as they were on/)).toBeNull();
  });
});
