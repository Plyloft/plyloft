// The Claude account of one card's Builder and Reviewer, beside their models:
// chosen on the card, said before the start, asked about where it can't be used.
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CardDetailPanel } from "../components/CardDetailPanel";
import type { KanbanCard } from "../ipc";
import { PrReviewPanel } from "../components/PrReviewPanel";
import { cardLiveFrom, cardLiveSourcesNow } from "../hooks/useCardLive";
import { presentCard } from "../lib/cardPresentation";
import { cardRowWords } from "../lib/inboxReconcile";
import { movesTo, REVIEW_ACCOUNT_STOP, REVIEW_LIMIT_MS, REVIEW_USAGE_LIMIT, reviewAccountName, reviewLimits } from "../lib/cardAccounts";
import { FOLDER_TRUST_REFUSAL } from "../lib/claudeReviewTrust";
import { useBuilder } from "../store/builderStore";
import { useClaudeAccounts } from "../store/claudeAccountsStore";
import { useKanban } from "../store/kanbanStore";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useUi } from "../store/uiStore";
import { BOARD_WS, boardCard, seedBoard } from "./boardFixtures";
import { act, renderUi, screen, waitFor, within } from "./render";

vi.mock("../components/BuilderSession", () => ({ BuilderSession: () => { useEffect(() => {}, []); return <div />; } }));
vi.mock("../components/CardReviewPanel", () => ({ CardReviewPanel: () => <div /> }));
vi.mock("../components/IntakeConversation", () => ({ IntakeConversation: () => <div /> }));
vi.mock("../components/OutcomeScreen", () => ({
  OutcomeScreen: ({ onPresentationChange }: { onPresentationChange?: (s: object) => void }) => {
    // After the card's own first effects, as the real screen's read lands.
    useEffect(() => {
      const t = setTimeout(() => onPresentationChange?.({ loading: false, filesChanged: 3, shipBusy: false }));
      return () => clearTimeout(t);
    }, [onPresentationChange]);
    return <div />;
  },
}));

const account = (id: string | null, name: string, extra: object = {}) => ({ id, name, signedIn: "yes", isCurrent: false, folder: null, continueOnExplained: true, ...extra });
const main = account(null, "Main", { isCurrent: true });
const work = account("aaaa1111", "Work");
const now = () => within(screen.getByRole("region", { name: "Now" }));
const start = () => now().getByRole<HTMLButtonElement>("button", { name: "Start build" });
const saved = () => useKanban.getState().byWorkspace[BOARD_WS]!.cards[0]!;

async function show(extra: Partial<KanbanCard>, rows: object[], builder: "claude" | "codex" = "claude") {
  act(() => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, builderVendor: builder } }, loaded: true }));
  const card = boardCard("c1", { notes: "Do it", ...extra });
  seedBoard([card]);
  useClaudeAccounts.setState({ rows: null });
  useUi.setState({ selectedCardId: { [BOARD_WS]: card.id }, centerMode: { [BOARD_WS]: "board" } });
  const r = renderUi(<CardDetailPanel workspaceId={BOARD_WS} />, {
    withToasts: true,
    fixtures: {
      card_overlap_check: [], reviewer_list: [], verify_status: null, improvement_proposal_state: null, improvement_proposal_trust_stopped: null,
      ship_pending_release: { release: null, unreadable: null }, card_review_tip: null, builder_review_again: 1, ai_accounts_list: () => rows,
      kanban_card_set_account: (a: Record<string, string | null>) => ({ ...saved(), accounts: { [a.vendor!]: { ...saved().accounts?.claude, [a.role!]: a.account } } }),
    },
  });
  r.tauri.allowUnhandled();
  await waitFor(() => expect(useClaudeAccounts.getState().rows).toHaveLength(rows.length));
  await waitFor(() => expect(document.activeElement?.classList.contains("ux-callout-title")).toBe(true));
  return r;
}
const pickers = () => {
  if (!document.querySelector("[data-ply-card-pickers]")) act(() => document.querySelector<HTMLElement>("[data-ply-card-change]")!.click());
  return within(document.querySelector<HTMLElement>("[data-ply-card-pickers]")!);
};
const sentence = () => screen.getByText(/builds it in a copy of your project/).textContent;

afterEach(() => act(() => { useClaudeAccounts.setState({ rows: null }); useBuilder.getState().setSessionBlocks({}); }));

describe("the account of a card's Builder and Reviewer", () => {
  it("shows nothing about accounts with one", async () => {
    const r = await show({}, [main]);
    await r.user.click(pickers().getByRole("button", { name: /Builder model/ }));
    expect(screen.queryByText("Account")).toBeNull();
    expect(start().disabled).toBe(false);
    expect(document.body.textContent).not.toMatch(/Main/);
  });

  it("is chosen beside the model, then said in the chip and before the start", async () => {
    const r = await show({}, [main, work]);
    expect(sentence()).toMatch(/^Claude builds it/);
    await r.user.click(pickers().getByRole("button", { name: /Builder model/ }));
    const field = screen.getByRole<HTMLSelectElement>("combobox", { name: "Account of the Builder for this card" });
    expect(field.value, "none chosen: where new chats start").toBe("main");
    await r.user.selectOptions(field, "aaaa1111");
    await waitFor(() => expect(r.tauri.callsOf("kanban_card_set_account").map((c) => c.args)).toEqual([
      { workspaceId: BOARD_WS, cardId: "c1", vendor: "claude", role: "builder", account: "aaaa1111" },
    ]));
    expect(pickers().getByRole("button", { name: /Builder model \(Claude\): .* · Work/ })).toBeTruthy();
    expect(sentence()).toMatch(/^Claude \(Work\) builds it/);
    // Back to where new chats start.
    await r.user.click(screen.getByRole("button", { name: "Use the workspace's" }));
    await waitFor(() => expect(sentence()).toMatch(/^Claude builds it/));
    expect(r.tauri.callsOf("kanban_card_set_account")[1].args.account).toBeNull();
    expect(r.tauri.callsOf("kanban_card_set_models"), "no model was chosen").toHaveLength(0);
  });

  it("offers one for the Reviewer only when Claude reviews", async () => {
    const r = await show({}, [main, work]);
    await r.user.click(pickers().getByRole("button", { name: /Reviewer model \(Codex\)/ }));
    expect(screen.queryByRole("combobox", { name: /^Account of/ })).toBeNull();
  });

  it("names the Reviewer's in the sentence and its chip", async () => {
    const r = await show({ accounts: { claude: { challenger: "aaaa1111" } } }, [main, work], "codex");
    expect(sentence()).toMatch(/Claude \(Work\) reviews it/);
    await r.user.click(pickers().getByRole("button", { name: /Reviewer model \(Claude\): .* · Work/ }));
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Account of the Reviewer for this card" }).value).toBe("aaaa1111");
  });

  it("waits for another one when the chosen one was removed", async () => {
    const r = await show({ accounts: { claude: { builder: "gone0000" } } }, [main, work]);
    expect(now().getByText("The account of the Builder was removed from Plyloft. Choose another one.")).toBeTruthy();
    expect(start().disabled).toBe(true);
    await r.user.selectOptions(now().getByRole("combobox", { name: "Account of the Builder" }), "main");
    await waitFor(() => expect(start().disabled).toBe(false));
  });

  it("waits for the sign-in, with the way to Settings", async () => {
    const open = vi.spyOn(useUi.getState(), "openSettingsSection").mockImplementation(() => {});
    const r = await show({ accounts: { claude: { challenger: "aaaa1111" } } }, [main, { ...work, signedIn: "no" }], "codex");
    expect(now().getByText("Work isn’t signed in. Sign in to it in Settings, or choose another account for the Reviewer.")).toBeTruthy();
    expect(start().disabled).toBe(true);
    await r.user.click(now().getByRole("button", { name: "Open Settings" }));
    expect(open).toHaveBeenCalledWith("claude-codex", { row: "Work" });
    open.mockRestore();
  });

  it("names the account in Plan it first, and holds it with the start", async () => {
    const r = await show({ accounts: { claude: { builder: "aaaa1111" } } }, [main, work]);
    await r.user.click(now().getByRole("button", { name: /Plan it first/ }));
    const item = () => screen.getByRole("menuitem", { name: "Plan it with Claude" });
    const off = () => item().getAttribute("aria-disabled") === "true" || (item() as HTMLButtonElement).disabled;
    expect(screen.getByText(/^Claude \(Work\) asks you questions/)).toBeTruthy();
    expect(off()).toBe(false);
    act(() => useClaudeAccounts.setState({ rows: [main, { ...work, signedIn: "no" }] as never }));
    await waitFor(() => expect(off()).toBe(true));
  });

  it("asks before an agent starts on the card, on the Builder's account", async () => {
    await show({ accounts: { claude: { builder: "aaaa1111" } }, agentConfigId: "a1" }, [main, { ...work, signedIn: "no" }]);
    expect(now().getByText(/^Work isn’t signed in\. .* for the Builder\.$/)).toBeTruthy();
  });

  it("asks about a limit, and only says one whose end isn't known", async () => {
    const at = vi.spyOn(Date, "now").mockReturnValue(new Date(2026, 9, 20, 14, 0).getTime());
    const blocked = (resetsAt: string | null) => act(() => useBuilder.getState().setSessionBlocks({ other: { kind: "usageLimit", vendor: "claude", account: "aaaa1111", resetsAt } } as never));
    const r = await show({ accounts: { claude: { builder: "aaaa1111" } } }, [main, work]);
    blocked("3pm");
    expect(await now().findByText("Work is at its usage limit until 3pm. Choose another account for the Builder, or use it anyway.")).toBeTruthy();
    expect(start().disabled).toBe(true);
    await r.user.click(now().getByRole("button", { name: "Use it anyway" }));
    expect(start().disabled).toBe(false);
    blocked(null);
    expect(await now().findByText("Work reached its usage limit, and Plyloft can’t tell when it resets. The Builder runs on it.")).toBeTruthy();
    expect(start().disabled).toBe(false);
    at.mockRestore();
  });
});

describe("a press that would leave the account the work is on", () => {
  const closed = (chosen: string | null, account: string | null): Partial<KanbanCard> => ({
    columnId: "in_progress", worktreePath: "/tmp/wt/c1", branchName: "b",
    accounts: chosen ? { claude: { builder: chosen } } : null,
    builder: { vendor: "claude", bypass: false, sessionLost: false, startedAt: 1, ptyId: null, account, snapshots: [] } as never,
  });

  it("names the account Start fresh goes to, after Continue on", async () => {
    // Chosen Work, then moved to Main with Continue on.
    const r = await show(closed("aaaa1111", null), [main, work]);
    expect((await screen.findAllByRole("button", { name: "Start fresh on Work", hidden: true })).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Start fresh", hidden: true })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Start fresh on Work", hidden: true })[0]!.title).toContain("done on Main");
    r.unmount();
  });

  it.each([
    ["stays where the work is", closed("aaaa1111", "aaaa1111"), [main, work]],
    ["has one account", closed(null, null), [main]],
  ] as const)("is plain Start fresh when it %s", async (_why, card, rows) => {
    await show(card, [...rows]);
    expect((await screen.findAllByRole("button", { name: "Start fresh", hidden: true })).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Start fresh on/, hidden: true })).toBeNull();
  });

  it("knows it for a retry of either role, and names a finished review's account", () => {
    const rows = [main, work] as never;
    const card = { accounts: null, builder: { vendor: "claude", account: "aaaa1111", review: { provider: "claude" as const, account: "aaaa1111" } } };
    expect(movesTo(rows, card, "claude", "builder")).toEqual({ name: "Main", from: "Work", chosen: false });
    expect(movesTo(rows, card, "claude", "challenger")).toEqual({ name: "Main", from: "Work", chosen: false });
    expect(movesTo(rows, card, "codex", "builder")).toBeNull();
    expect(movesTo(rows, { ...card, accounts: { claude: { builder: "gone0000" } } }, "claude", "builder")).toBeNull();
    expect(movesTo(rows, { accounts: null, builder: { ...card.builder, review: { provider: "claude" } } }, "claude", "challenger"), "an older review says nothing").toBeNull();
    expect(reviewAccountName(rows, { account: "aaaa1111" })).toBe("Work");
    expect(reviewAccountName([main] as never, { account: "main" })).toBeNull();
  });
});

describe("a review that stopped for its account", () => {
  const stopped = (id: string): Partial<KanbanCard> => ({
    columnId: "complete", verifyStatus: "passed", lastRunStatus: "success",
    accounts: { claude: { challenger: id } },
    builder: {
      vendor: "codex", bypass: false, sessionLost: false, startedAt: 1, ptyId: null, snapshots: [{ n: 1, sha: "s1", at: 2 }],
      review: { snapshotN: 1, provider: "claude", degraded: false, status: "failed", at: 3, error: "words", failureReason: REVIEW_ACCOUNT_STOP },
    } as never,
  });

  it("says why, and one press reviews on an account that is ready", async () => {
    const r = await show(stopped("gone0000"), [main, work], "codex");
    expect(await now().findByText(/The account of the Reviewer was removed from Plyloft/)).toBeTruthy();
    await r.user.click(now().getByRole("button", { name: "Review on Main" }));
    await waitFor(() => expect(r.tauri.callsOf("builder_review_again")).toHaveLength(1));
    expect(r.tauri.callsOf("kanban_card_set_account")[0].args).toMatchObject({ role: "challenger", account: "main" });
  });

  const limited = (account: string, chosen: string | null, at = Date.now()): Partial<KanbanCard> => {
    const c = stopped(account);
    Object.assign(c.builder!.review!, { failureReason: REVIEW_USAGE_LIMIT, account, at });
    return { ...c, accounts: chosen ? { claude: { challenger: chosen } } : null };
  };

  it("offers the other account when the review stopped at its limit", async () => {
    const r = await show(limited("aaaa1111", "aaaa1111"), [main, work], "codex");
    expect(await now().findByText(/Work reached its usage limit/)).toBeTruthy();
    await r.user.click(now().getByRole("button", { name: "Review on Main" }));
    await waitFor(() => expect(r.tauri.callsOf("builder_review_again")).toHaveLength(1));
    expect(r.tauri.callsOf("kanban_card_set_account")[0].args).toMatchObject({ role: "challenger", account: "main" });
  });

  it.each([
    ["with one account", limited("main", null), [main]],
    ["once the next review runs elsewhere", limited("main", "aaaa1111"), [main, work]],
    ["hours later", limited("aaaa1111", "aaaa1111", Date.now() - 6 * 3_600_000), [main, work]],
    ["when the other isn't signed in", limited("aaaa1111", "aaaa1111"), [{ ...main, signedIn: "no" }, work]],
  ] as const)("after a limit is Review again %s", async (_why, card, rows) => {
    await show(card, [...rows], "codex");
    expect(await now().findByRole("button", { name: "Review again" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Review on/ })).toBeNull();
  });

  it("counts for that account on every card, until a review finishes there", () => {
    const review = (account: string, at: number, status: "failed" | "done" = "failed") => ({ provider: "claude" as const, status, account, at, failureReason: status === "failed" ? REVIEW_USAGE_LIMIT : null });
    expect(reviewLimits([review("aaaa1111", 5), review("main", 1), review("main", 2, "done")])).toEqual([["aaaa1111", 5 + REVIEW_LIMIT_MS]]);
    expect(reviewLimits([{ ...review("main", 1), provider: "codex" }, { ...review("main", 1), failureReason: "x" }, null])).toEqual([]);
  });

  it("goes to Settings when no account is ready, and is Review again once it is solved", async () => {
    const open = vi.spyOn(useUi.getState(), "openSettingsSection").mockImplementation(() => {});
    const r = await show(stopped("aaaa1111"), [{ ...main, signedIn: "no" }, { ...work, signedIn: "no" }], "codex");
    await r.user.click(await now().findByRole("button", { name: "Open Settings" }));
    expect(open).toHaveBeenCalledWith("claude-codex", { row: "Work" });
    expect(r.tauri.callsOf("builder_review_again")).toHaveLength(0);
    act(() => useClaudeAccounts.setState({ rows: [main, work] as never }));
    expect(await now().findByRole("button", { name: "Review again" })).toBeTruthy();
    open.mockRestore();
  });

  it("waits for the person on the Board and in the Inbox, with its reason", async () => {
    await show(stopped("gone0000"), [main, work], "codex");
    const p = presentCard(saved(), cardLiveFrom(cardLiveSourcesNow(), saved()));
    expect([p.column, p.inbox.group]).toEqual(["needs-you", "needs_you"]);
    // The row's press opens the card, where one press solves it.
    expect(cardRowWords(p, "needs_you")).toEqual({ detail: "The last commit was not reviewed", action: "Review again" });
    expect(p.sentence).toContain(REVIEW_ACCOUNT_STOP);
  });

  const ofPr = (state: string, extra: Partial<KanbanCard> = stopped("gone0000")) => {
    const card = boardCard("c1", {
      ...extra, columnId: "in-progress", isolation: "worktree",
      prReview: { number: 12, url: "https://github.com/o/r/pull/12", title: "Retry", author: "octo", headRef: "retry", headSha: "a", baseRef: "main", baseSha: "b", crossRepository: false, state, mine: false, commitsAdded: 0, reviewedHead: null, reviewedAt: null, pushable: false, fixNote: null },
    } as never);
    seedBoard([card]);
    const r = renderUi(<PrReviewPanel card={card} onOpenSession={() => {}} />, {
      withToasts: true,
      fixtures: { pr_review_refresh: () => card, pr_review_start: () => card, kanban_load: () => [card], ai_accounts_list: () => [main, work], kanban_card_set_account: () => card, claude_review_trust_status: { folder: "/cfg/claude-sessions", trusted: false } },
    });
    r.tauri.allowUnhandled();
    return r;
  };

  it("is one press on a pull request's card too", async () => {
    const r = ofPr("open");
    await r.user.click(await screen.findByRole("button", { name: "Review on Main" }));
    await waitFor(() => expect(r.tauri.callsOf("pr_review_start")).toHaveLength(1));
    expect(r.tauri.callsOf("kanban_card_set_account")[0]!.args).toMatchObject({ role: "challenger", account: "main" });
  });

  it("opens the trust step on the account its review stopped on", async () => {
    const waiting = stopped("aaaa1111");
    Object.assign(waiting.builder!.review!, { error: FOLDER_TRUST_REFUSAL, failureReason: null, account: "aaaa1111" });
    const r = ofPr("open", waiting);
    expect(await screen.findByText("Claude needs to trust Plyloft's review folder on Work.")).toBeTruthy();
    expect(r.tauri.callsOf("claude_review_trust_status").slice(-1)[0]!.args).toEqual({ account: "aaaa1111" });
  });

  it("asks nothing once that pull request is closed", async () => {
    ofPr("closed");
    await waitFor(() => expect(screen.getByText("Pull request closed")).toBeTruthy());
    expect(screen.queryByText(/The account of the Reviewer/)).toBeNull();
  });
});
