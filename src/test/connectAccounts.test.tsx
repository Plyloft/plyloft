/** Each chat of a team on its own account: the menu, the words, and what is
 *  said before Start and Resume. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetRunDrafts, RunSheet } from "../components/connect/RunSheet";
import { RunStatus } from "../components/connect/RunStatus";
import type { ClaudeAccountRow } from "../ipc";
import { accountTrouble, isAstray, lastRun, whereItRuns, type AccountLimit } from "../lib/connectAccounts";
import type { RunSlot, TeamRun } from "../lib/connectIpc";
import { runNeeds, teamSentence } from "../lib/connectRunView";
import { FALLBACK_CATALOG } from "../lib/modelCatalog";
import { limitResetAt } from "../lib/limitReset";
import { moveClosedConversation } from "../store/continueOnActions";
import { useBuilder } from "../store/builderStore";
import { useChecksConsent } from "../store/checksConsentStore";
import { useClaudeAccounts } from "../store/claudeAccountsStore";
import { useDoctor } from "../store/doctorStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { act, renderUi, screen, waitFor, within } from "./render";

const LONG = "Studio Bianchi & Associati, Milano";
const main: ClaudeAccountRow = { id: null, name: "Main", signedIn: "yes", isCurrent: true, folder: null };
const work: ClaudeAccountRow = { id: "aaaa1111", name: "Work", signedIn: "yes", isCurrent: false, folder: null, continueOnExplained: true };
const studio: ClaudeAccountRow = { id: "bbbb2222", name: LONG, signedIn: "yes", isCurrent: false, folder: null };
const OK = { Claude: { version: "2.1.358", state: "ok" }, Codex: { version: "0.180.0", state: "ok" } };
const claude = { provider: "Claude" as const }, codex = { provider: "Codex" as const };
const NOTHING = new Map<string, AccountLimit>();

beforeEach(() => {
  forgetRunDrafts();
  useClaudeAccounts.setState({ rows: null, asked: false, weekly: new Map(), explainedHere: [] });
  useUi.setState({ settingsOverlayOpen: false });
  useChecksConsent.setState({ byWorkspace: {} });
  useTiles.setState({ byWorkspace: {} });
  useBuilder.getState().setSessionBlocks({});
  useDoctor.setState({ report: null });
});
afterEach(() => vi.restoreAllMocks());

describe("before Start", () => {
  let rows: ClaudeAccountRow[];
  const at = (now: Date) => vi.spyOn(Date, "now").mockReturnValue(now.getTime());
  const show = async (list: ClaudeAccountRow[]) => {
    rows = list;
    const onStart = vi.fn(async (_: unknown): Promise<string | null> => null);
    const r = renderUi(<RunSheet ws="w" onStart={onStart} onClose={vi.fn()} />, { fixtures: {
      connect_run_tools: OK, copy_start_point: { target: "main", fromGitHub: true }, areas_view: null, ai_accounts_list: () => rows,
      checks_consent_view: { checks: { needsOk: false, firstTime: true, approved: [], current: [], hash: "h", who: null, changedAt: null }, install: { needsOk: false, approved: null, current: null, who: null, changedAt: null, waiting: null } },
    } });
    r.tauri.allowUnhandled();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("What do you want done?")));
    await r.user.keyboard("Go");
    await r.user.click(screen.getByRole("button", { name: "Change the team" }));
    return { ...r, onStart };
  };
  const menu = async (r: Awaited<ReturnType<typeof show>>, name: RegExp) => {
    await r.user.click(await screen.findByRole("button", { name }));
    return within(screen.getByRole("dialog", { name: /AI,.* model and effort/ }));
  };
  const start = () => screen.getByRole<HTMLButtonElement>("button", { name: "Start team" });
  const question = () => document.querySelector<HTMLElement>("[data-run-question]");

  it("shows no account with one account, and passes nothing", async () => {
    const r = await show([main]);
    const m = await menu(r, /^Plans the work: Claude, as you set it$/);
    expect(m.queryByRole("combobox")).toBeNull();
    await r.user.keyboard("{Escape}");
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ lead: claude, workers: [claude, claude], reviewer: codex }));
  });

  it("says once that Codex is signed out, for every chat on it", async () => {
    useDoctor.setState({ report: { tools: [{ id: "codex", auth: { signedIn: false } }] } as never });
    const r = await show([main]);
    for (const name of [/^Plans the work: /, /^Chat 1 that does the work: /]) {
      await r.user.click(within((await menu(r, name)).getByRole("group", { name: "Codex" })).getByRole("button", { name: /^As you set it/ }));
      await r.user.keyboard("{Escape}");
    }
    expect(question()!.textContent).toContain("Codex isn’t signed in. Sign in to it, or choose another AI for the chat that plans the work and chat 1.");
    expect([start().disabled, !!within(question()!).getByRole("button", { name: "Sign in" })]).toEqual([true, true]);
    await r.user.click(within(question()!).getByRole("button", { name: /^Plans the work: Codex/ }));
    await r.user.click(within(screen.getByRole("group", { name: "Claude" })).getByRole("button", { name: /^As you set it/ }));
    await r.user.keyboard("{Escape}");
    expect(question()).toBeNull();
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ lead: claude, workers: [claude, claude], reviewer: claude }));
  });

  it("lets one account plan and another build, copied to every chat and to one that is added", async () => {
    const r = await show([main, work, studio]);
    // New chats' own account stands there, and is passed as nothing.
    const plan = await menu(r, /^Plans the work: Claude, as you set it, on Main$/);
    const pick = plan.getByRole<HTMLSelectElement>("combobox", { name: "Account: Plans the work" });
    expect([pick.value, [...pick.options].map((o) => o.text)]).toEqual(["main", ["Main", "Work", LONG]]);
    await r.user.selectOptions(pick, "aaaa1111");
    await r.user.keyboard("{Escape}");
    const one = await menu(r, /^Chat 1 that does the work: /);
    await r.user.selectOptions(one.getByRole("combobox"), "bbbb2222");
    await r.user.click(one.getByRole("button", { name: "Use it for every chat that does the work" }));
    await r.user.click(screen.getByRole("button", { name: "Add a chat" }));
    expect(screen.getAllByRole("button", { name: new RegExp(`^Chat \\d that does the work: Claude, as you set it, on ${LONG}$`) })).toHaveLength(3);
    // Codex has one account: nothing to choose, nothing said.
    expect((await menu(r, /^Reviews it: Codex, as you set it$/)).queryByRole("combobox")).toBeNull();
    await r.user.keyboard("{Escape}");
    expect(screen.getByText(new RegExp(`^Claude \\(Work\\) plans the work, 3 Claude chats \\(${LONG}\\) do it and Codex reviews it\\.`))).toBeTruthy();
    await r.user.click(start());
    const built = { ...claude, account: "bbbb2222" };
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ lead: { ...claude, account: "aaaa1111" }, workers: [built, built, built], reviewer: codex }));
  });

  it("keeps in sight that the account chosen isn't signed in, whatever the name's length", async () => {
    const r = await show([main, { ...studio, signedIn: "no" }]);
    const m = await menu(r, /^Plans the work: /);
    expect(m.queryByText("Not signed in")).toBeNull();
    const pick = m.getByRole<HTMLSelectElement>("combobox");
    await r.user.selectOptions(pick, "bbbb2222");
    expect(m.getByText("Not signed in")).toBeTruthy();
    expect([pick.title, pick.options[1].text]).toEqual([LONG, `${LONG} (not signed in)`]);
  });

  it("passes nothing once the account of new chats is chosen again", async () => {
    const r = await show([main, work]);
    const m = await menu(r, /^Chat 1 that does the work: /);
    await r.user.selectOptions(m.getByRole("combobox"), "aaaa1111");
    await r.user.selectOptions(m.getByRole("combobox"), "main");
    expect(m.queryByRole("button", { name: /^Use it for every/ })).toBeNull();
    await r.user.keyboard("{Escape}");
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ workers: [claude, claude] }));
  });

  it("drops the account with the AI, and keeps it with another model", async () => {
    const r = await show([main, work]);
    const m = await menu(r, /^Plans the work: /);
    await r.user.selectOptions(m.getByRole("combobox"), "aaaa1111");
    await r.user.click(m.getAllByRole("button", { name: "As you set it in Claude" })[0]);
    expect(m.getByRole<HTMLSelectElement>("combobox").value).toBe("aaaa1111");
    await r.user.click(m.getByRole("button", { name: "As you set it in Codex" }));
    expect(m.queryByRole("combobox")).toBeNull();
    await r.user.keyboard("{Escape}");
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ lead: codex }));
  });

  it("says that an account is signed out or gone, for which chat, and never takes another", async () => {
    const r = await show([main, { ...work, signedIn: "no" }, studio]);
    const m = await menu(r, /^Chat 2 that does the work: /);
    await r.user.selectOptions(m.getByRole("combobox"), "aaaa1111");
    await r.user.keyboard("{Escape}");
    expect(question()!.textContent).toContain("Work isn’t signed in. Sign in to it in Settings, or choose another account for chat 2.");
    expect(start().disabled).toBe(true);
    // On that account's own row.
    await r.user.click(within(question()!).getByRole("button", { name: "Open Settings" }));
    expect(useUi.getState().settingsRow).toBe("Work");
    // Back from Settings, where it was removed.
    act(() => useUi.setState({ settingsOverlayOpen: true }));
    rows = [main, studio];
    act(() => useUi.setState({ settingsOverlayOpen: false }));
    await waitFor(() => expect(question()!.textContent).toContain("The account of chat 2 was removed from Plyloft. Choose another one."));
    const again = within(question()!);
    await r.user.click(again.getByRole("button", { name: /^Chat 2 that does the work: .*, on Removed account$/ }));
    await r.user.selectOptions(again.getByRole("combobox"), "bbbb2222");
    await r.user.keyboard("{Escape}");
    expect(question()).toBeNull();
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ workers: [claude, { ...claude, account: "bbbb2222" }] }));
  });

  it("says a limit it saw in another chat, and lets the person use it anyway", async () => {
    at(new Date(2026, 9, 20, 14, 0));
    const tile = useTiles.getState().addClaudeTile("other", "/p", { account: "main" });
    useTiles.getState().setPtyId(tile.id, "pty-1");
    useTiles.getState().markQuestion("pty-1", "usageLimit", "3pm");
    const r = await show([main, work]);
    await waitFor(() => expect(question()!.textContent).toContain("Main is at its usage limit until 3pm. Choose another account for the chat that plans the work, or use it anyway."));
    expect(start().disabled).toBe(true);
    await r.user.click(screen.getByRole("button", { name: "Use it anyway" }));
    expect(question()).toBeNull();
    expect(start().disabled).toBe(false);
  });

  const limited = (account: string | undefined, resets: string | null) => {
    const tile = useTiles.getState().addClaudeTile("other", "/p", account ? { account } : {});
    useTiles.getState().setPtyId(tile.id, "pty-1");
    useTiles.getState().markQuestion("pty-1", "usageLimit", resets);
  };
  it("forgets a limit seen in a forgotten terminal once its time has passed, with one account too", async () => {
    at(new Date(2026, 9, 20, 14, 0));
    limited("main", "3pm");
    at(new Date(2026, 9, 20, 15, 1));
    await show([main]);
    expect(question()).toBeNull();
    expect(screen.queryByText(/usage limit/)).toBeNull();
    expect(start().disabled).toBe(false);
  });
  it("doesn't take a limit seen again just after its time for tomorrow's", async () => {
    at(new Date(2026, 9, 20, 15, 2));
    limited("main", "3pm");
    await show([main]);
    expect(question()).toBeNull();
    expect(screen.queryByText(/usage limit/)).toBeNull();
    expect(start().disabled).toBe(false);
  });
  it("only says a limit whose end can't be told", async () => {
    limited("main", null);
    await show([main]);
    expect(await screen.findByText("Claude reached its usage limit, and Plyloft can’t tell when it resets. The chat that plans the work, chat 1 and chat 2 run on it.")).toBeTruthy();
    expect(question()).toBeNull();
    expect(start().disabled).toBe(false);
  });
  it("says nothing of a terminal while it isn't known which account it runs on", async () => {
    at(new Date(2026, 9, 20, 14, 0));
    limited(undefined, "3pm");
    await show([main, work]);
    expect(question()).toBeNull();
    const [tile] = useTiles.getState().byWorkspace.other.tiles;
    act(() => useTiles.getState().setTileAccount(tile.id, null));
    await waitFor(() => expect(question()!.textContent).toContain("Main is at its usage limit until 3pm."));
  });
  it("knows the limit a Builder reached, on its account, until it is over", async () => {
    at(new Date(2026, 9, 20, 14, 0));
    const block = { workspaceId: "w", vendor: "claude" as const, kind: "usageLimit" as const, resetsAt: "3pm" };
    useBuilder.getState().setSessionBlocks({ card: { ...block, account: "aaaa1111" } });
    const r = await show([main, work]);
    const m = await menu(r, /^Chat 1 that does the work: /);
    await r.user.selectOptions(m.getByRole("combobox"), "aaaa1111");
    await r.user.keyboard("{Escape}");
    expect(question()!.textContent).toContain("Work is at its usage limit until 3pm. Choose another account for chat 1, or use it anyway.");
    // Another Builder's news doesn't make this limit a new one.
    at(new Date(2026, 9, 20, 15, 1));
    act(() => useBuilder.getState().setSessionBlocks({ card: { ...block, account: "aaaa1111" }, other: { ...block, kind: "bypass", resetsAt: null } }));
    // Looked at again every half minute, and when the window comes to the front.
    act(() => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(question()).toBeNull());
  });

  it("keeps the readings of the week when it reads who is signed in again", async () => {
    const now = Date.now();
    useClaudeAccounts.setState({ rows: [main, work], asked: true, weekly: new Map([["main", { remaining: 0, observedAt: now, resetsAt: now + 86_400_000 }]]) });
    await show([main, work]);
    await waitFor(() => expect(question()!.textContent).toMatch(/^Main is at its usage limit until .+\. Choose another account/));
  });
});

describe("before Resume", () => {
  const C = "0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b13";
  const slot = (extra: Partial<RunSlot> = {}): RunSlot => ({
    slot: "s1", provider: "Claude", part: "worker", role: null, byLead: false, copyId: "c", place: "copies", state: "toOpen", why: null, pty: null, chat: null,
    conversation: C, account: "aaaa1111", ...extra,
  });
  const run = (slots: RunSlot[]): TeamRun => ({
    id: "r", state: "paused", why: "person", goal: "Go", startedAt: 1, until: null, limits: { extra: 0, wakes: 20, hours: 4, rounds: 2 },
    used: { extra: 0, wakes: 1, ms: 1 }, place: "copies", checks: false, trials: {}, slots, todo: [], after: [], ready: false, look: [], finishing: [], spent: false,
  });
  const record = (account: string | null) => ({ workspaceId: "w", id: "row", kind: "claude", cwd: "/c", cliSessionId: C, startedAt: 1, title: "x", live: false, resumable: true, ...(account ? { account } : {}) });
  const show = (slots: RunSlot[], rows: ClaudeAccountRow[], extra: Record<string, unknown> = {}) => {
    const did = vi.fn(async (_: unknown) => true);
    const r = renderUi(<><RunStatus run={run(slots)} act={did} onOpenChats={vi.fn()} onEnd={vi.fn()} /></>, { fixtures: {
      connect_run_tools: OK, ai_accounts_list: () => rows, terminal_sessions_history_all: { sessions: [record("aaaa1111")], unreadable: [] },
      continue_on_check: { conversationId: C, firstTime: true, from: "aaaa1111" }, continue_on_close: { conversationId: C, firstTime: true, from: "aaaa1111" },
      continue_on_link: null, continue_on_mark_explained: () => rows, continue_on_has_conversation: true, ...extra,
    } });
    r.tauri.allowUnhandled();
    return { ...r, did };
  };
  const resume = () => screen.getByRole<HTMLButtonElement>("button", { name: "Resume team" });
  const choose = async (r: ReturnType<typeof show>, id: string) => {
    await r.user.click(screen.getByRole("button", { name: /^Chat 1: / }));
    await r.user.selectOptions(screen.getByRole("combobox", { name: "Account: Chat 1" }), id);
    await r.user.keyboard("{Escape}");
  };
  const out = { ...work, signedIn: "no" as const };

  it("names the account a chat needs a sign-in to", () => {
    const at = (account: string | null) => ({ ...run([slot({ state: "held", why: "signIn", account })]), state: "on" }) as TeamRun;
    expect(runNeeds(at("aaaa1111"), [main, work]).map((x) => x.what)).toEqual(["Needs you to sign in to Work"]);
    expect(runNeeds(at(null), [main, work]).map((x) => x.what)).toEqual(["Needs you to sign in"]);
    expect(runNeeds(at("main"), [main]).map((x) => x.what)).toEqual(["Needs you to sign in"]);
  });
  it("asks nothing while every account is there", async () => {
    const r = show([slot()], [main, work, studio]);
    await waitFor(() => expect(r.tauri.callsOf("terminal_sessions_history_all")).toHaveLength(1));
    await r.user.click(resume());
    expect(r.did).toHaveBeenCalledWith({ op: "resumeRun" });
    expect(r.tauri.callsOf("continue_on_check")).toEqual([]);
  });

  it("moves the conversation as Continue on does, with its first-time sheet, before it resumes", async () => {
    const r = show([slot()], [main, out, studio]);
    await screen.findByText("Work isn’t signed in. Sign in to it in Settings, or choose another account for chat 1.");
    expect(resume().disabled).toBe(true);
    await r.user.click(screen.getByRole("button", { name: "Open Settings" }));
    expect(useUi.getState().settingsRow).toBe("Work");
    await choose(r, "bbbb2222");
    await r.user.click(resume());
    const sheet = within(await screen.findByRole("dialog", { name: `Continue this conversation on ${LONG}?` }));
    expect(r.tauri.callsOf("continue_on_close")).toEqual([]);
    await r.user.click(sheet.getByRole("button", { name: `Continue on ${LONG}` }));
    await waitFor(() => expect(r.did).toHaveBeenCalledWith({ op: "resumeRun", chosen: { s1: { provider: "Claude", account: "bbbb2222" } } }));
    expect(r.tauri.callsOf("continue_on_close")[0].args.request).toEqual({ workspaceId: "w", cwd: "/c", ptyId: null, conversationId: C, from: "aaaa1111", to: "bbbb2222" });
    // The record is told too: every way of opening it again goes by it.
    expect(r.tauri.callsOf("continue_on_link").map((c) => (c.args.request as { record?: boolean }).record)).toEqual([true]);
  });

  it("resumes nothing when the person says no, or when it can't be moved", async () => {
    const r = show([slot()], [main, out, studio], { continue_on_link: () => { throw "Another session has it open."; } });
    await screen.findByText(/isn’t signed in/);
    await choose(r, "bbbb2222");
    await r.user.click(resume());
    await r.user.click(within(await screen.findByRole("dialog", { name: /^Continue this/ })).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(resume().disabled).toBe(false));
    expect(r.tauri.callsOf("continue_on_close")).toEqual([]);
    await r.user.click(resume());
    await r.user.click(within(await screen.findByRole("dialog", { name: /^Continue this/ })).getByRole("button", { name: /^Continue on/ }));
    expect((await screen.findByRole("alert")).textContent).toBe("Chat 1: Another session has it open.");
    expect(r.did).not.toHaveBeenCalled();
  });

  it("goes by where Continue on took the chat, not by what the team had", async () => {
    // The team still has Work, signed out; the person moved it to the Studio.
    const r = show([slot()], [main, out, studio], { terminal_sessions_history_all: { sessions: [record("bbbb2222")], unreadable: [] } });
    await waitFor(() => expect(resume().disabled).toBe(false));
    expect(screen.queryByText(/isn’t signed in/)).toBeNull();
    await r.user.click(resume());
    expect(r.did).toHaveBeenCalledWith({ op: "resumeRun" });
  });

  it("says when a removed account took the conversation with it, and starts a new one", async () => {
    const r = show([slot()], [main], { continue_on_has_conversation: false });
    await screen.findByText("The account of chat 1 was removed from Plyloft. Choose another one. It starts a new conversation: the one it had can’t be opened any more.");
    await choose(r, "main");
    await r.user.click(resume());
    expect(r.did).toHaveBeenCalledWith({ op: "resumeRun", chosen: { s1: { provider: "Claude", account: "main", fresh: true } } });
    expect(r.tauri.callsOf("continue_on_check")).toEqual([]);
  });

  it("starts a new conversation at the person's press when it can't tell whether the old one is there", async () => {
    const r = show([slot()], [main], { continue_on_has_conversation: () => { throw "no"; } });
    await screen.findByText("The account of chat 1 was removed from Plyloft. Choose another one.");
    await choose(r, "main");
    await r.user.click(resume());
    expect((await screen.findByRole("alert")).textContent).toBe("Chat 1: Plyloft couldn’t check whether its conversation is still there. Try again, or start a new one.");
    expect(r.did).not.toHaveBeenCalled();
    await r.user.click(screen.getByRole("button", { name: "Start a new conversation" }));
    await r.user.click(resume());
    expect(r.did).toHaveBeenCalledWith({ op: "resumeRun", chosen: { s1: { provider: "Claude", account: "main", fresh: true } } });
  });

  it("chooses nothing for a chat whose terminal is open and asks something, account or model", async () => {
    const asks = slot({ state: "held", why: "trust", pty: "pty-1", model: "claude-gone-1" });
    const r = show([asks], [main, out, studio], { model_catalog_get: { ...FALLBACK_CATALOG, claude: { ...FALLBACK_CATALOG.claude, models: [{ id: "claude-opus-5-6", label: "Opus 5.6" }] } } });
    await waitFor(() => expect(r.tauri.callsOf("terminal_sessions_history_all")).toHaveLength(1));
    expect(resume().disabled).toBe(false);
    expect(screen.queryByRole("button", { name: /^Chat 1: / })).toBeNull();
    await r.user.click(resume());
    expect(r.did).toHaveBeenCalledWith({ op: "resumeRun" });
  });

  it("tries the record again after a failed read, and reads it once more at the press", async () => {
    let fails = true;
    let on: string | null = "aaaa1111";
    const r = show([slot({ account: "main" })], [main, work, { ...studio, signedIn: "no" }], {
      terminal_sessions_history_all: () => { if (fails) throw "busy"; return { sessions: [record(on)], unreadable: [] }; },
    });
    await waitFor(() => expect(r.tauri.callsOf("terminal_sessions_history_all")).toHaveLength(1));
    await r.user.click(resume());
    expect((await screen.findByRole("alert")).textContent).toBe("Plyloft couldn’t read where this team’s chats are. Try again in a moment.");
    expect(r.did).not.toHaveBeenCalled();
    const before = r.tauri.callsOf("terminal_sessions_history_all").length;
    fails = false;
    await waitFor(() => expect(r.tauri.callsOf("terminal_sessions_history_all").length).toBeGreaterThan(before), { timeout: 4500 });
    // Moved from its own terminal since, to one that is signed out.
    on = "bbbb2222";
    await r.user.click(resume());
    await screen.findByText(new RegExp(`^${LONG} isn’t signed in\\.`));
    expect(r.did).not.toHaveBeenCalled();
  }, 10_000);

  it("asks when the chat would open on another account than it ran on", async () => {
    const r = show([slot()], [main, work, studio], { terminal_sessions_history_all: { sessions: [{ ...record("aaaa1111"), resumeAccount: null, resumeLastRanOn: false }], unreadable: [] } });
    await screen.findByText("Plyloft can’t find this chat’s conversation on the account it last ran on. Choose another account.");
    expect(resume().disabled).toBe(true);
    await choose(r, "main");
    await r.user.click(resume());
    await waitFor(() => expect(r.did).toHaveBeenCalledWith({ op: "resumeRun", chosen: { s1: { provider: "Claude", account: "main" } } }));
    expect(r.tauri.callsOf("continue_on_link")[0].args.request).toMatchObject({ from: "aaaa1111", to: "main", record: true });
  });

  it("stops where something else took the conversation while it was being moved", async () => {
    const r = show([slot()], [main, work, studio], { continue_on_close: { conversationId: C, firstTime: false, from: "aaaa1111", stopped: "It is open in another session." } });
    const done = await moveClosedConversation({ workspaceId: "w", cwd: "/c", conversationId: C, from: "aaaa1111" }, { account: "main", name: "Main" }, [main, work]);
    expect(done).toBe("It is open in another session.");
    expect(r.tauri.callsOf("continue_on_link")).toEqual([]);
  });

  it("names a chat that is still open on an account at its limit, only while it knows until when", async () => {
    vi.spyOn(Date, "now").mockReturnValue(new Date(2026, 9, 20, 14, 0).getTime());
    const tile = useTiles.getState().addClaudeTile("w", "/c", { account: "aaaa1111" });
    useTiles.getState().setPtyId(tile.id, "pty-1");
    useTiles.getState().markQuestion("pty-1", "usageLimit", "3pm");
    show([slot({ state: "on", chat: "s1", pty: "pty-1" })], [main, work]);
    expect(await screen.findByText("Chat 1 is open on Work, which is at its usage limit until 3pm. To go on now, use Continue on in its terminal.")).toBeTruthy();
    expect(resume().disabled).toBe(false);
    act(() => useTiles.getState().markQuestion("pty-1", "usageLimit", null));
    await waitFor(() => expect(screen.queryByText(/usage limit/)).toBeNull());
  });

  it("reads the record again when the team says something else of a chat", async () => {
    const r = show([slot()], [main, work]);
    const reads = () => r.tauri.callsOf("terminal_sessions_history_all").length;
    const now = async (s: RunSlot) => {
      const before = reads();
      r.rerender(<><RunStatus run={run([s])} act={r.did} onOpenChats={vi.fn()} onEnd={vi.fn()} /></>);
      await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
      return reads() - before;
    };
    await now(slot());
    expect(await now(slot()), "nothing new").toBe(0);
    expect(await now(slot({ account: "main" })), "its account").toBe(1);
    expect(await now(slot({ account: "main", state: "held", why: "trust" })), "its state").toBe(1);
    expect(await now(slot({ account: "main", state: "held", why: "trust", pty: "pty-9" })), "its terminal").toBe(1);
  });

  it("says one sentence when it can't tell where a chat is", async () => {
    const r = show([slot()], [main, out, studio], { terminal_sessions_history_all: { sessions: [], unreadable: [] } });
    await screen.findByText(/isn’t signed in/);
    await choose(r, "bbbb2222");
    await r.user.click(resume());
    expect((await screen.findByRole("alert")).textContent).toBe("Plyloft couldn’t read where this team’s chats are. Try again in a moment.");
    expect(r.did).not.toHaveBeenCalled();
  });
});

describe("the words", () => {
  it("names accounts in the sentence only where one was chosen", () => {
    const c = { lead: claude, workers: [claude], reviewer: null, place: "project" as const, limits: { extra: 0, wakes: 20, hours: 4, rounds: 2 } };
    expect(teamSentence(c, undefined, FALLBACK_CATALOG, [main, work])).toMatch(/^Claude plans the work and 1 Claude chat does it\./);
    expect(teamSentence({ ...c, workers: [{ ...claude, account: "aaaa1111" }] }, undefined, FALLBACK_CATALOG, [main, work]))
      .toMatch(/^Claude \(Main\) plans the work and 1 Claude chat \(Work\) does it\./);
  });
  it("offers only what can be chosen at a limit", () => {
    const limit = { resets: "3pm", until: 1 };
    const at = new Map([["Codex main", limit], ["Claude main", limit]]);
    expect(accountTrouble([main, work], at, codex, "chat 1", "AI")?.words).toBe("Codex is at its usage limit until 3pm. Choose another AI for chat 1, or use it anyway.");
    expect(accountTrouble([main], at, claude, "chat 1", null)?.words).toBe("Chat 1 runs on Claude, which is at its usage limit until 3pm.");
    // Used anyway: this limit, not the next one on the same account.
    const key = accountTrouble([main], at, claude, "chat 1", null)!.key;
    expect(accountTrouble([main], at, claude, "chat 1", null, new Set([key]))).toBeNull();
    expect(accountTrouble([main], new Map([["Claude main", { resets: "8pm", until: 2 }]]), claude, "chat 1", null, new Set([key]))).not.toBeNull();
    expect(accountTrouble([{ ...main, signedIn: "no" }], NOTHING, claude, "chat 1", "AI"), "its own chat asks, as before").toBeNull();
    expect(accountTrouble(null, NOTHING, { ...claude, account: "gone" }, "chat 1", "AI"), "not read yet").toBeNull();
  });
  it("knows where a chat is from the newest row of any project, else from the team", () => {
    const row = (startedAt: number, account?: string) => ({ kind: "claude" as const, cliSessionId: "c", startedAt, account, resumeAccount: "b", resumeLastRanOn: true });
    expect(whereItRuns({ account: "a" }, lastRun([], "c"))).toBe("a");
    expect(whereItRuns({ account: "a" }, lastRun([row(1, "a"), row(2, "b")], "c"))).toBe("b");
    expect(whereItRuns({ account: "a" }, lastRun([row(3), row(2, "b")], "c"))).toBe("main");
    // Moved while closed: the row keeps where it ran, and says where it went.
    expect(whereItRuns({}, { account: "a", movedTo: "b" })).toBe("b");
    expect(whereItRuns({}, { account: "a", movedTo: "main" })).toBe("main");
    expect([isAstray({ ...row(1, "a"), movedTo: "b", resumeLastRanOn: false }), isAstray({ ...row(1, "a"), movedTo: "main", resumeLastRanOn: false })]).toEqual([false, true]);
    expect([isAstray(row(1, "b")), isAstray({ ...row(1, "a"), resumeLastRanOn: false }), isAstray({ ...row(1, "b"), resumeLastRanOn: false })]).toEqual([false, true, false]);
  });
  it("reads when a limit is over only where it can be told", () => {
    const seen = new Date(2026, 9, 20, 14, 0).getTime(); // a Tuesday
    const on = (day: number, hour: number, minute = 0) => new Date(2026, 9, day, hour, minute).getTime();
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const cases: [string | null, number | null][] = [
      ["3pm", on(20, 15)], ["1:30pm", on(20, 13, 30)], ["8pm", on(20, 20)], [`3pm (${zone})`, on(20, 15)], ["Oct 21, 1pm", on(21, 13)], ["Oct 19 at 1pm", on(19, 13)],
      ["Mon 9am", on(26, 9)], ["Tue 3pm", on(20, 15)], ["Tue 1pm", null],
      // A limit of some hours: over for less than six, or less than six ahead.
      ["9am", on(20, 9)], ["8am", null], ["12am", null], ["9pm", null],
      ["3pm (Mars/Base)", null], ["15:00", null], ["Feb 31, 1pm", null], ["soon", null], [null, null],
    ];
    for (const [words, at] of cases) expect(limitResetAt(words, seen), String(words)).toBe(at);
    // Over midnight it is the next day's.
    const late = on(20, 23);
    expect(["1am", "12am", "11:30pm", "10pm"].map((words) => limitResetAt(words, late))).toEqual([on(21, 1), on(21, 0), on(20, 23, 30), on(20, 22)]);
    expect(limitResetAt("11pm", on(21, 0, 20)), "seen again after midnight").toBe(on(20, 23));
    expect(limitResetAt("9pm", on(20, 9)), "read in the morning, it can be tonight's").toBeNull();
  });
});
