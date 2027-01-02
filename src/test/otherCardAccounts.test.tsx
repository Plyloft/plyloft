// The other places Claude works for a card — its plan, the plan with two AIs,
// the discussion, the chat, the checks — follow the account of the role.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatPanel } from "../components/ChatPanel";
import { DiscussionModal } from "../components/DiscussionModal";
import { VerifyPanel } from "../components/VerifyPanel";
import type { KanbanCard } from "../ipc";
import { roleOf } from "../lib/cardAccounts";
import { FOLDER_TRUST_REFUSAL } from "../lib/claudeReviewTrust";
import { useClaudeAccounts } from "../store/claudeAccountsStore";
import { useDoctor } from "../store/doctorStore";
import { useKanban } from "../store/kanbanStore";
import { useWorkspaces } from "../store/workspaceStore";
import { BOARD_WS, boardCard, seedBoard } from "./boardFixtures";
import { act, fireEvent, renderUi, screen, waitFor, within } from "./render";

vi.mock("@xterm/xterm", () => ({ Terminal: class {} }));

const account = (id: string | null, name: string, extra: object = {}) => ({ id, name, signedIn: "yes", isCurrent: false, folder: null, continueOnExplained: true, ...extra });
const main = account(null, "Main", { isCurrent: true });
const work = account("aaaa1111", "Work");
const out = { ...work, signedIn: "no" };
const OUT_BUILDER = "Work isn’t signed in. Sign in to it in Settings, or choose another account for the Builder.";
const USAGE = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, reasoningTokens: 0 };
const onWork = (role: "builder" | "challenger"): Partial<KanbanCard> => ({ accounts: { claude: { [role]: "aaaa1111" } } });
const saved = () => useKanban.getState().byWorkspace[BOARD_WS]!.cards[0]!;
const chat = (extra: object = {}) => ({ workspaceId: BOARD_WS, cardId: "c1", vendor: "claude", status: "idle", messages: [], usage: USAGE, attachments: [], ...extra });
const answered = [
  { id: "1", role: "user", text: "Why?", attachmentIds: [], done: true, isError: false, at: 1 },
  { id: "2", role: "assistant", text: "Because.", attachmentIds: [], done: true, isError: false, at: 2 },
];

function put(extra: Partial<KanbanCard>, rows: object[]) {
  seedBoard([boardCard("c1", { notes: "Do it", ...extra })]);
  useClaudeAccounts.setState({ rows: rows as never });
  return {
    ai_accounts_list: () => rows,
    kanban_card_set_account: (a: Record<string, string | null>) => ({ ...saved(), accounts: { claude: { ...saved().accounts?.claude, [a.role!]: a.account } } }),
  };
}

beforeEach(() => {
  useWorkspaces.setState({ workspaces: [{ id: BOARD_WS, name: "Ply", cwd: "/tmp/ply" } as never], activeId: BOARD_WS });
  useDoctor.setState({ report: { tools: [{ id: "claude", found: true }, { id: "codex", found: true, versionOk: true, auth: { signedIn: true } }] } } as never);
});
afterEach(() => act(() => useClaudeAccounts.setState({ rows: null })));

describe("Ask about this card", () => {
  async function ask(extra: Partial<KanbanCard>, rows: object[], snapshot = chat()) {
    const r = renderUi(<ChatPanel workspaceId={BOARD_WS} cardId="c1" />, { fixtures: { ...put(extra, rows), chat_messages: snapshot } });
    r.tauri.allowUnhandled();
    await screen.findByRole("textbox", { name: /Message to/ });
    return r;
  }
  const send = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Send/ });

  it("says nothing of accounts with one", async () => {
    await ask({}, [main]);
    expect(document.body.textContent).not.toMatch(/Main|account/);
  });

  it("names the Builder's account once chosen", async () => {
    await ask(onWork("builder"), [main, work]);
    expect(screen.getByText(/Ask Claude \(Work\) anything/)).toBeTruthy();
  });

  it("asks before the first message, and sends nothing until then", async () => {
    const r = await ask(onWork("builder"), [main, out]);
    expect(screen.getByText(OUT_BUILDER)).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: /Message to/ }), { target: { value: "Why?" } });
    expect(send().disabled).toBe(true);
    fireEvent.keyDown(screen.getByRole("textbox", { name: /Message to/ }), { key: "Enter" });
    expect(r.tauri.callsOf("chat_send")).toHaveLength(0);
    await r.user.selectOptions(screen.getByRole("combobox", { name: "Account of the Builder" }), "main");
    await waitFor(() => expect(send().disabled).toBe(false));
  });

  it("says when a begun chat stays on its own account, and asks nothing", async () => {
    await ask(onWork("builder"), [main, out], chat({ messages: answered }));
    expect(screen.getByText("This chat stays on Main, the account it began on.")).toBeTruthy();
    expect(screen.queryByText(OUT_BUILDER)).toBeNull();
  });
});

describe("Plan with two AIs", () => {
  async function plan(extra: Partial<KanbanCard>, rows: object[], current: object | null = null) {
    const r = renderUi(
      <ChatPanel workspaceId={BOARD_WS} cardId="c1" plan={{ offered: true, preferred: "claude", dispatchPromptEditedAt: null, archived: false, heldReason: null }} />,
      { fixtures: { ...put(extra, rows), chat_messages: chat(), plan_exchange_get: { workspaceId: BOARD_WS, cardId: "c1", current, earlier: [], readOnly: false, runningElsewhere: null, lanes: [], waitingForPrompt: false } } },
    );
    r.tauri.allowUnhandled();
    if (!current) await r.user.click(await screen.findByRole("radio", { name: /Plan with two AIs/ }).catch(() => screen.getByRole("button", { name: /Plan with two AIs/ })));
    return r;
  }

  it("names the one that proposes and waits for its account", async () => {
    await plan(onWork("builder"), [main, work]);
    expect(await screen.findByText(/^Claude \(Work\) proposes \(this card's Builder\), Codex critiques\./)).toBeTruthy();
  });

  it("keeps Start off while the account can't be used", async () => {
    await plan(onWork("builder"), [main, out]);
    expect(await screen.findByText(OUT_BUILDER)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /^Start/ }).disabled).toBe(true);
  });

  it("offers the account on a pause it caused, and only then", async () => {
    const paused = (reason: string) => ({
      id: "ex", createdAt: 1, updatedAt: 1, proposer: "claude", critic: "codex", ask: "", attachmentIds: [], roundsDefault: 2, roundsMax: 3, roundsDone: 0, roundsTarget: 2,
      note: null, status: "paused", pause: { kind: "error", reason }, turns: [], outcome: null,
      proposerConversation: { vendor: "claude", messages: [], usage: USAGE }, criticConversation: { vendor: "codex", messages: [], usage: USAGE },
    });
    const r = await plan(onWork("builder"), [main, out], paused(OUT_BUILDER));
    expect(await screen.findByRole("combobox", { name: "Account of the Builder" })).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Retry this turn" }).disabled).toBe(true);
    r.unmount();
    await plan(onWork("builder"), [main, out], paused("Claude stopped answering."));
    expect((await screen.findByRole<HTMLButtonElement>("button", { name: "Retry this turn" })).disabled).toBe(false);
    expect(screen.queryByRole("combobox", { name: "Account of the Builder" })).toBeNull();
  });
});

describe("a plan whose two sides are both Claude", () => {
  const stopped = (reason: string, role: "critique" | "revise") => ({
    id: "ex", createdAt: 1, updatedAt: 1, proposer: "claude", critic: "claude", ask: "", attachmentIds: [], roundsDefault: 2, roundsMax: 3, roundsDone: 0, roundsTarget: 2,
    note: null, status: "paused", pause: { kind: reason === FOLDER_TRUST_REFUSAL ? "trust" : "error", reason }, outcome: null,
    turns: [
      { n: 0, round: 0, role: "propose", vendor: "claude", sent: "full", sentMessageId: "s0", answerMessageId: "a0", answer: "Plan", verdict: null, startedAt: 1, endedAt: 2, outcome: "answered" },
      { n: 1, round: 1, role, vendor: "claude", sent: "full", sentMessageId: "s1", answerMessageId: null, answer: null, verdict: null, startedAt: 2, endedAt: 3, outcome: "failed" },
    ],
    proposerConversation: { vendor: "claude", messages: [], usage: USAGE }, criticConversation: { vendor: "claude", messages: [], usage: USAGE },
  });
  // The one that proposes still has its terminal.
  const lanes = [
    { role: "proposer", vendor: "claude", status: "ready", usage: USAGE, ptyId: "p1" },
    { role: "critic", vendor: "claude", status: "ready", usage: USAGE, ptyId: null },
  ];
  async function show(extra: Partial<KanbanCard>, rows: object[], current: object) {
    const r = renderUi(
      <ChatPanel workspaceId={BOARD_WS} cardId="c1" plan={{ offered: true, preferred: "claude", dispatchPromptEditedAt: null, archived: false, heldReason: null }} />,
      { fixtures: {
        ...put(extra, rows), chat_messages: chat(),
        plan_exchange_get: { workspaceId: BOARD_WS, cardId: "c1", current, earlier: [], readOnly: false, runningElsewhere: null, lanes, waitingForPrompt: false },
        claude_review_trust_status: ({ account }: { account?: string }) => ({ folder: "/s", trusted: account !== "aaaa1111" }),
      } },
    );
    r.tauri.allowUnhandled();
    await screen.findByRole("button", { name: "Retry this turn" });
    return r;
  }

  it("asks for the trust of the account of the side that stopped", async () => {
    await show({ accounts: { claude: { builder: "main", challenger: "aaaa1111" } } }, [main, work], stopped(FOLDER_TRUST_REFUSAL, "critique"));
    expect(await screen.findByText("Claude needs to trust Plyloft's review folder on Work.")).toBeTruthy();
  });

  it("asks only about the account of the side that stopped", async () => {
    const both = { accounts: { claude: { builder: "aaaa1111", challenger: "aaaa1111" } } };
    const r = await show(both, [main, out], stopped(OUT_BUILDER.replace("the Builder", "the Reviewer"), "critique"));
    expect(screen.getByRole("combobox", { name: "Account of the Reviewer" })).toBeTruthy();
    r.unmount();
    await show(both, [main, out], stopped(OUT_BUILDER, "revise"));
    expect(screen.getByRole("combobox", { name: "Account of the Builder" })).toBeTruthy();
  });
});

describe("the plan's discussion", () => {
  it("gives Claude the role it has on the card", () => {
    expect(roleOf({ builder: { vendor: "codex" } }, "claude", "claude")).toBe("challenger");
    expect(roleOf({ builderVendorPref: "claude" }, "claude", "codex")).toBe("builder");
    expect(roleOf(null, "claude", null)).toBe("builder");
  });

  it("names Claude's account and waits for it before Prepare", async () => {
    const fixtures = put({ ...onWork("challenger"), builderVendorPref: "codex" }, [main, out]);
    const r = renderUi(<DiscussionModal workspaceId={BOARD_WS} initialCardId="c1" initialProblem="Which?" onClose={() => {}} />, { fixtures: { ...fixtures, discussion_list: [] } });
    r.tauri.allowUnhandled();
    expect(await screen.findByText(/^Claude \(Work\) and Codex each answer/)).toBeTruthy();
    expect(screen.getByText("Work isn’t signed in. Sign in to it in Settings, or choose another account for the Reviewer.")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /Prepare/ }).disabled).toBe(true);
  });
});

describe("Claude's step in the checks", () => {
  async function checks(kind: object, rows: object[], extra: Partial<KanbanCard> = {}) {
    const fixtures = put({ ...onWork("builder"), worktreePath: "/tmp/w", ...extra }, rows);
    const r = renderUi(<VerifyPanel card={saved()} />, { fixtures: { ...fixtures, project_config_get: { schemaVersion: 1, targetBranch: "main", versionFiles: [], verifyPipeline: [kind] }, verify_status: null } });
    r.tauri.allowUnhandled();
    return { r, run: () => within(screen.getByRole("region", { name: "Checks" })).getByRole<HTMLButtonElement>("button", { name: "Run the checks" }) };
  }
  const claude = { kind: "slash_command", name: "/ppvp", args: [] };

  it("waits for the account when one of the checks is Claude's", async () => {
    const { run } = await checks(claude, [main, out]);
    expect(await screen.findByText(OUT_BUILDER)).toBeTruthy();
    expect(run().disabled).toBe(true);
  });

  it("names the account in the press", async () => {
    const { run } = await checks(claude, [main, work]);
    await waitFor(() => expect(run().title).toMatch(/Claude's step runs on Work\.$/));
    expect(run().disabled).toBe(false);
  });

  const builtOn = (account: string | null, vendor = "claude") => ({ builder: { vendor, bypass: false, startedAt: 1, snapshots: [], account } }) as unknown as Partial<KanbanCard>;

  it("follows the account the Builder is on, not the one chosen before it moved", async () => {
    const moved = await checks(claude, [main, work], builtOn(null));
    await waitFor(() => expect(moved.run().title).toMatch(/Claude's step runs on Main\.$/));
    moved.r.unmount();
    // Chosen: Work, signed out. The Builder went on with Main.
    const free = await checks(claude, [main, out], builtOn(null));
    await waitFor(() => expect(free.run().title).toMatch(/runs on Main\.$/));
    expect(free.run().disabled).toBe(false);
    free.r.unmount();
    // A Codex Builder has none of Claude's: the card's choice.
    const codex = await checks(claude, [main, work], builtOn(null, "codex"));
    await waitFor(() => expect(codex.run().title).toMatch(/runs on Work\.$/));
  });

  it("asks about the Builder's own account, and says where another one is chosen", async () => {
    const { run } = await checks(claude, [main, out], { ...builtOn("aaaa1111"), accounts: { claude: { builder: "main" } } });
    expect(await screen.findByText(OUT_BUILDER)).toBeTruthy();
    expect(run().disabled).toBe(true);
    // A choice on the card would not move the Builder that is there.
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("The checks use the account the Builder is on. Another one is chosen where you continue the Builder or start it fresh.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Settings" })).toBeTruthy();
  });

  it("asks nothing when the checks are only scripts, and reads nothing with one account", async () => {
    const a = await checks({ kind: "script", path: "x.sh" }, [main, out]);
    await waitFor(() => expect(a.r.tauri.callsOf("project_config_get")).toHaveLength(1));
    expect(screen.queryByText(OUT_BUILDER)).toBeNull();
    a.r.unmount();
    const b = await checks(claude, [main]);
    expect(b.r.tauri.callsOf("project_config_get"), "none more").toHaveLength(1);
  });
});
