// The project's orchestrator (cards 5.1–5.3, 5.5): offered once, turned on
// only from its sheet, and opened with nothing but Plyloft's mark.
import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OrchestratorChats, OrchestratorLimit, OrchestratorMenu, OrchestratorNotes } from "../components/wallPage/Orchestrator";
import { WallPage } from "../components/wallPage/WallPage";
import { WorkspaceSidebar } from "../components/WorkspaceSidebar";
import { chatsItReads, consentWords, isLeftOut, limitWords, notAgreed, ORCHESTRATOR_MARK, type OrchestratorUsage, type OrchestratorView } from "../lib/orchestrator";
import { useClaudeAccounts } from "../store/claudeAccountsStore";
import { sendProposed } from "../store/connectSend";
import { continueOn } from "../store/continueOnActions";
import { useDoctor } from "../store/doctorStore";
import { useKanban } from "../store/kanbanStore";
import { askOrchestrator, turnOffOrchestrator, useOrchestrator } from "../store/orchestrator";
import { openChats as chatsToAsk } from "../store/wallAsk";
import { resumeConversation } from "../store/resumeConversation";
import { ORCHESTRATOR_READ_ONLY } from "../lib/terminalConversations";
import { HistorySessions } from "../components/HistorySessions";
import { usePaused } from "../store/pausedStore";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { useConnectView } from "../store/connectView";
import { showNewTeam, useWallMap } from "../store/wallMap";
import type { ProposedTeam } from "../lib/newTeam";
import { setWallOpen, wallChatOf } from "../store/wallOpen";
import { useTextZoom } from "../store/textZoomStore";
import { useWorkspaces } from "../store/workspaceStore";
import { boardCard } from "./boardFixtures";
import { renderUi } from "./render";
import { tauri } from "./tauri";

vi.mock("../store/connectSend", async (real) => ({ ...(await real<typeof import("../store/connectSend")>()), sendProposed: vi.fn() }));

const ROWS = [
  { id: null, name: "Personal", isCurrent: false, signedIn: "yes" },
  { id: "work", name: "Work", isCurrent: true, signedIn: "yes" },
] as never[];
const OFF: OrchestratorView = { noThanks: false, consent: null, conversation: null, pty: null, leftOut: [] };
let view: OrchestratorView;

const chat = (kind: "claude" | "codex", label: string, pty: string, account?: string) => {
  const s = useTiles.getState();
  const tile = kind === "claude" ? s.addClaudeTile("a", "/a", { label, labelSource: "user", account }) : s.addCodexTile("a", "/a", { label, labelSource: "user" });
  s.setPtyId(tile.id, pty);
  return tile.id;
};

beforeEach(() => {
  view = OFF;
  const t = tauri();
  t.allowUnhandled();
  t.fixture("drain_status", { draining: false, startedAt: null });
  t.fixture("ship_pending_count", 0);
  t.fixture("ship_pending_cards", null);
  t.fixture("ship_unverified_count", 0);
  t.fixture("wall_read", () => ({ cards: [], copies: [] }));
  t.fixture("wall_order_load", () => ({}));
  t.fixture("terminal_paused", () => ({}));
  t.fixture("release_scopes", () => []);
  t.fixture("ai_accounts_list", () => ({ claude: ROWS }));
  t.fixture("orchestrator_load", () => view);
  t.fixture("orchestrator_no_thanks", () => (view = { ...view, noThanks: true }));
  t.fixture("orchestrator_turn_on", ({ consent }: { consent: never }) => (view = { ...view, consent }));
  t.fixture("orchestrator_turn_off", () => (view = { ...OFF, noThanks: true }));
  act(() => {
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
    useUi.setState({ centerMode: { a: "wall" }, settingsOverlayOpen: false });
    useTiles.setState({ byWorkspace: {} });
    usePaused.setState({ byWorkspace: {} });
    useOrchestrator.setState({ byWorkspace: {}, asking: null, sheet: null, drafts: {} });
    useClaudeAccounts.setState({ rows: ROWS });
    useDoctor.setState({ env: { claudePath: "/c", codexPath: "/x" } } as never);
    useKanban.setState({ byWorkspace: { a: { cards: [], loaded: true } } as never });
    useWorkspaces.setState({ workspaces: [{ id: "a", name: "Notes", cwd: "/a", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null }], activeId: "a", loaded: true, cwdMissing: {} });
    setWallOpen("a", null);
  });
});

const tile = () => screen.queryByRole("article", { name: "Orchestrator" });
const opened = () => useTiles.getState().byWorkspace.a!.tiles.find((t) => t.orchestrator);

describe("the offer", () => {
  it("comes with two chats, last, and No thanks is for good, but for the project's menu", async () => {
    chat("claude", "Dark mode", "p1", "work");
    const { user } = renderUi(<><WallPage workspaceId="a" /><WorkspaceSidebar env={null} /></>);
    await waitFor(() => expect(tauri().callsOf("orchestrator_load").length).toBeGreaterThan(0));
    expect(tile()).toBeNull();
    act(() => void chat("codex", "Export", "p2"));
    await waitFor(() => expect(tile()).not.toBeNull());
    expect([...screen.getAllByRole("article")].pop()).toBe(tile());
    await user.click(within(tile()!).getByRole("button", { name: /No thanks/ }));
    await waitFor(() => expect(tile()).toBeNull());
    await user.click(screen.getByRole("button", { name: "More for Notes" }));
    await user.click(screen.getByRole("menuitem", { name: "Turn on the orchestrator…" }));
    screen.getByRole("dialog", { name: "Turn on the orchestrator" });
    expect(tauri().callsOf("orchestrator_turn_on")).toHaveLength(0);
  });
});

describe("turning it on", () => {
  it("names what the project has, and opens a chat with Plyloft's mark and nothing else", async () => {
    chat("claude", "Dark mode", "p1", "work");
    chat("claude", "Calendar", "p2", "main");
    chat("codex", "Export", "p3");
    const { user } = renderUi(<WallPage workspaceId="a" />);
    await waitFor(() => expect(tile()).not.toBeNull());
    await user.click(within(tile()!).getByRole("button", { name: /Turn on/ }));
    const sheet = screen.getByRole("dialog");
    expect(sheet.textContent).toContain("ProjectNotes");
    expect((within(sheet).getByRole("combobox", { name: "Runs on" }) as HTMLSelectElement).selectedOptions[0].textContent).toBe("Claude · Work");
    expect(within(within(sheet).getByRole("list", { name: "Chats it reads" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Dark modeClaude · Work", "CalendarClaude · Personal", "ExportCodex"]);
    expect(sheet.textContent).toContain("New chats here on Claude · Work, Claude · Personal and Codex are read too, until you leave them out.");
    expect(sheet.textContent).toContain("Anthropicyour questions, and the name, state and last answer of each chat it reads. Answers can hold parts of your code.");
    await user.click(within(sheet).getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(opened()).toBeTruthy());
    expect(tauri().callsOf("orchestrator_turn_on")[0].args).toMatchObject({ workspaceId: "a", consent: { account: "work", reads: [{ provider: "claude", account: "work" }, { provider: "claude", account: "main" }, { provider: "codex" }] } });
    expect(opened()).toMatchObject({ args: [ORCHESTRATOR_MARK], account: "work", label: "Orchestrator" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says why it didn't, and opens nothing", async () => {
    chat("claude", "Dark mode", "p1", "work");
    chat("codex", "Export", "p3");
    tauri().fixture("orchestrator_turn_on", () => { throw "This project's orchestrator is already on."; });
    const { user } = renderUi(<WallPage workspaceId="a" />);
    await waitFor(() => expect(tile()).not.toBeNull());
    await user.click(within(tile()!).getByRole("button", { name: /Turn on/ }));
    await user.click(screen.getByRole("button", { name: "Turn on" }));
    await screen.findByText("This project's orchestrator is already on.");
    expect(opened()).toBeUndefined();
  });

  it("names the project, the AI, the account and the chats also with one account, and says when there is no chat", async () => {
    const one = [{ id: null, name: "Personal", isCurrent: true, signedIn: "yes" }] as never[];
    tauri().fixture("ai_accounts_list", () => ({ claude: one }));
    useClaudeAccounts.setState({ rows: one });
    renderUi(<WallPage workspaceId="a" />);
    act(() => askOrchestrator("a"));
    const sheet = await screen.findByRole("dialog");
    expect(sheet.textContent).toContain("ProjectNotes");
    expect(sheet.textContent).toContain("Runs onClaude · Personal");
    within(sheet).getByRole("combobox", { name: "Model" });
    expect(sheet.textContent).toContain("Chats it readsNo chats yet");
    expect(sheet.textContent).toContain("It uses your plan on Claude · Personal");
    act(() => void chat("claude", "Dark mode", "p1", "main"));
    await waitFor(() => expect(within(sheet).getByRole("list", { name: "Chats it reads" }).textContent).toBe("Dark modeClaude · Personal"));
    expect(sheet.textContent).not.toMatch(/Codex|No chats yet/);
  });
});

describe("its sheet, of chats it can't tell all about", () => {
  const sheetWith = async (view_: OrchestratorView) => {
    view = view_;
    renderUi(<WallPage workspaceId="a" />);
    await waitFor(() => expect(tauri().callsOf("orchestrator_load").length).toBeGreaterThan(0));
    act(() => askOrchestrator("a"));
    return screen.findByRole("dialog");
  };

  it("names the build of a card made by two AIs, whose account isn't known, and not the one it never reads", async () => {
    const lane = (id: string, vendor: string) => ({ lane: id, vendor, ptyId: `p-${id}`, worktreePath: `/w/${id}`, sessionLost: false });
    useKanban.setState({ byWorkspace: { a: { cards: [boardCard("c1", { workspaceId: "a", title: "Export page", columnId: "in_progress", buildBoth: { startedAt: 1, lanes: [lane("a", "claude"), lane("b", "codex")] } as never })], loaded: true } } as never });
    const sheet = await sheetWith(OFF);
    const named = within(within(sheet).getByRole("list", { name: "Chats it reads" })).getAllByRole("listitem").map((li) => li.textContent);
    expect(named).toEqual(["Export pageClaude · account not known yet"]);
    expect(sheet.textContent).toContain("A chat whose account isn’t known yet is read only if it runs on an account named here.");
    expect(sheet.textContent).not.toContain("Codex");
  });

  it("with every chat left out says that, not that there is none", async () => {
    chat("claude", "Dark mode", "p1", "work");
    const sheet = await sheetWith({ ...OFF, leftOut: ["p1"] });
    expect(sheet.textContent).toContain("Chats it readsNone: you left them out");
    expect(sheet.textContent).not.toMatch(/No chats yet|Dark mode/);
  });
});

describe("a team it proposes", () => {
  const TEAM: ProposedTeam = { id: "t1", goal: "A better calendar\nMore", tasks: [{ text: "Print a month\nOne page", provider: "Codex", account: null }, { text: "<b>Holidays</b>", provider: "Claude", account: "work" }] };
  const proposes = (connect: unknown) => {
    view = { ...OFF, consent: { account: "work", reads: [{ provider: "claude", account: "work" }] }, pty: "p9", conversation: "c", team: TEAM };
    const id = chat("claude", "Orchestrator", "p9", "work");
    useOrchestrator.setState({ byWorkspace: { a: view } });
    useConnectView.setState({ byWorkspace: { a: connect } } as never);
    setWallOpen("a", id);
    showNewTeam("a", false);
    return renderUi(<OrchestratorNotes workspaceId="a" />);
  };

  it("is opened in the New team page by the one button, and starts nothing", async () => {
    const { user } = proposes({});
    const box = screen.getByRole("region", { name: "Team it proposes" });
    expect([...box.querySelectorAll("li")].map((li) => [...li.children].map((c) => c.textContent))).toEqual([["Print a month…", "Codex"], ["<b>Holidays</b>", "Claude · Work"]]);
    await user.click(within(box).getByRole("button", { name: "Look at the team" }));
    expect([useWallMap.getState().making.a, useWallMap.getState().proposed.a]).toEqual([true, TEAM]);
    expect(wallChatOf("a")).toBeNull();
    expect(tauri().callsOf("orchestrator_proposal_done")).toHaveLength(0);
    // New team, by its own button, is the person's.
    showNewTeam("a", true);
    expect(useWallMap.getState().proposed.a).toBeNull();
  });

  it("is left with Esc to the chat that proposed it, where it still waits", async () => {
    proposes({ nodes: [], edges: [] }).unmount();
    const chatId = wallChatOf("a");
    setWallOpen("a", null);
    showNewTeam("a", true, TEAM);
    const { user } = renderUi(<WallPage workspaceId="a" />);
    await user.keyboard("{Escape}");
    expect([useWallMap.getState().making.a, wallChatOf("a")]).toEqual([false, chatId]);
  });

  it("waits while another team is here, and goes only with Dismiss", async () => {
    tauri().fixture("orchestrator_proposal_done", () => (view = { ...view, team: null }));
    const { user } = proposes({ run: { id: "r", goal: "Ship", slots: [], after: [], todo: [], look: [] }, nodes: [], edges: [] });
    screen.getByText("End the team that is here first. This one waits.");
    expect(screen.queryByRole("button", { name: "Look at the team" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Team it proposes" })).toBeNull());
    expect(tauri().callsOf("orchestrator_proposal_done")[0].args).toEqual({ workspaceId: "a", id: "t1" });
  });
});

describe("its chat", () => {
  const on = { account: "work", reads: [] };
  it("starts again as itself, and never on another account", async () => {
    view = { ...OFF, consent: on, pty: "p9", conversation: "c" };
    const id = chat("claude", "Orchestrator", "p9", "work");
    renderUi(<WallPage workspaceId="a" />);
    await waitFor(() => expect(opened()?.id).toBe(id));
    expect(await continueOn(opened()!, { account: "main", name: "Personal" } as never, ROWS as never)).toBeNull();
    act(() => useTiles.getState().markExited(id, 0));
    act(() => void useTiles.getState().restartTile(id, "fresh"));
    expect(opened()).toMatchObject({ args: [ORCHESTRATOR_MARK], account: "work" });
    expect(opened()!.pendingCliRename).toBeUndefined();
  });

  it("is its own also when Plyloft says it is on before the window has its terminal", async () => {
    view = { ...OFF, consent: on, conversation: "c" };
    renderUi(<><WallPage workspaceId="a" /><OrchestratorChats /></>);
    await waitFor(() => expect(tauri().callsOf("orchestrator_load").length).toBeGreaterThan(0));
    const resumed = useTiles.getState().addClaudeTile("a", "/a", { label: "Orchestrator", labelSource: "user", cliSessionId: "c", args: ["--resume", "c"] });
    const other = useTiles.getState().addClaudeTile("a", "/a", { label: "Dark mode", labelSource: "user", cliSessionId: "d", args: ["--resume", "d"] });
    view = { ...view, pty: "p9" };
    await act(async () => { await tauri().emit("orchestrator://changed", "a"); });
    act(() => useTiles.getState().setPtyId(resumed.id, "p9"));
    await waitFor(() => expect(opened()?.id).toBe(resumed.id));
    expect(useTiles.getState().byWorkspace.a!.tiles.find((t) => t.id === other.id)?.orchestrator).toBeUndefined();
  });

  it("isn't a tile that ended, or is closing, in the same conversation", async () => {
    const add = () => useTiles.getState().addClaudeTile("a", "/a", { label: "Orchestrator", labelSource: "user", cliSessionId: "c", args: ["--resume", "c"] });
    const ended = add();
    act(() => useTiles.getState().markExited(ended.id, 0));
    const resumed = add();
    view = { ...OFF, consent: on, conversation: "c", pty: "p9" };
    renderUi(<WallPage workspaceId="a" />);
    await waitFor(() => expect(opened()?.id).toBe(resumed.id));
  });

  it("turned off while it was paused, the paused chats are read again", async () => {
    view = { ...OFF, consent: on, conversation: "c" };
    useOrchestrator.setState({ byWorkspace: { a: view } });
    usePaused.setState({ byWorkspace: { a: [{ id: "r1", workspaceId: "a", kind: "claude", cwd: "/a", cliSessionId: "c", title: "Orchestrator", startedAt: 1, account: "work" }] } as never });
    await act(() => turnOffOrchestrator("a"));
    expect(tauri().callsOf("terminal_paused")).toHaveLength(1);
    expect(usePaused.getState().byWorkspace.a).toBeUndefined();
  });

  it("after Turn off isn't among the chats to resume, and a late press says the true reason", async () => {
    const row = { id: "r", workspaceId: "a", kind: "claude", cwd: "/a", cliSessionId: "old", startedAt: Date.now() - 9_000, endedAt: Date.now(), title: "Orchestrator", titleSource: "user", live: false, resumable: true, account: "work" };
    let gone = false;
    tauri().fixture("activity_feed", () => ({ rows: [] }));
    tauri().fixture("terminal_sessions_history_all", () => ({ sessions: [gone ? { ...row, resumable: false, gone: "orchestrator" } : row], unreadable: [] }));
    tauri().fixture("terminal_resume_check", () => ({ kind: "orchestrator" }));
    const { user } = renderUi(<WallPage workspaceId="a" />);
    await user.click(await screen.findByRole("button", { name: "Resume: Orchestrator" }));
    await screen.findByText(new RegExp("This was the orchestrator's chat"));
    expect(screen.queryByText(/no longer on this computer/)).toBeNull();
    gone = true;
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(screen.queryByText("Orchestrator")).toBeNull());
  });

  it("after a restart is off, with the same name, until Resume", async () => {
    view = { ...OFF, consent: on, conversation: "c" };
    tauri().fixture("terminal_paused", () => ({ a: [{ id: "r1", workspaceId: "a", kind: "claude", cwd: "/a", cliSessionId: "c", title: "What happened?", startedAt: 1, account: "work" }] }) as never);
    renderUi(<WallPage workspaceId="a" />);
    await waitFor(() => expect(tile()).not.toBeNull());
    expect(tile()!.textContent).toContain("Off since Plyloft closed.");
    within(tile()!).getByRole("button", { name: /Resume/ });
    expect(screen.queryByRole("article", { name: "What happened?" })).toBeNull();
    // Its buttons go by the same name, not by what was asked first.
    within(tile()!).getByRole("button", { name: "More for Orchestrator" });
  });

  it("turned off, it closes, and isn't offered again", async () => {
    view = { ...OFF, consent: on, pty: "p9", conversation: "c" };
    chat("claude", "Orchestrator", "p9", "work");
    chat("claude", "Dark mode", "p1", "work");
    chat("codex", "Export", "p3");
    const { user } = renderUi(<WallPage workspaceId="a" />);
    await waitFor(() => expect(opened()).toBeTruthy());
    await user.click(screen.getByRole("button", { name: "More for Orchestrator" }));
    await user.click(screen.getByRole("menuitem", { name: "Turn off" }));
    await waitFor(() => expect(tauri().callsOf("pty_kill")).toHaveLength(1));
    expect(within(document.body).queryByText(/Ask what happened/)).toBeNull();
  });
});

describe("what it is told of", () => {
  const on = { account: "work", reads: [{ provider: "claude" as const, account: "work" }] };
  const member = (over: object) => ({ id: "m", role: "chat", ai: "claude", account: { known: true, id: "work" }, name: null, state: { kind: "idle", since: null }, tileId: "t", ptyId: "p", conversation: "c", cardId: null, ...over });
  const item = (over: object) => ({ kind: "chat", name: "Dark mode", state: { kind: "idle", since: null, by: null }, members: [member({})], ...over }) as never;
  it("is each open chat once, a team by who leads it, and never itself", () => {
    const view = { ...OFF, consent: on, pty: "me" };
    const all = chatsItReads([
      item({}),
      item({ name: "Orchestrator", members: [member({ ptyId: "me" })] }),
      item({ name: "Shell", members: [member({ ai: "shell" })] }),
      item({ name: "Paused", members: [member({ ptyId: null })] }),
      item({ kind: "team", name: "Calendar", state: { kind: "asks", since: null, by: null }, members: [member({ role: "worker", ptyId: "w" }), member({ role: "lead", ptyId: "l", ai: "codex" })] }),
    ], view);
    expect(all.map(({ name, pty, state, team }) => [name, pty, state, team])).toEqual([["Dark mode", "p", "done", undefined], ["Calendar", "l", "asks", true]]);
    expect(notAgreed([item({}), item({ name: "Export", members: [member({ ai: "codex", ptyId: "x", conversation: null })] })], view).map((c) => c.name)).toEqual(["Export"]);
    expect(isLeftOut({ ...view, leftOut: ["c"] }, all[0])).toBe(true);
  });

  it("is answered from the window once for each question, with names and states alone", async () => {
    chat("claude", "Dark mode", "p1", "work");
    renderUi(<OrchestratorChats />);
    tauri().fixture("orchestrator_chats", null);
    await waitFor(() => expect(tauri().listeners("orchestrator://chats")).toBeGreaterThan(0));
    await act(async () => { await tauri().emit("orchestrator://chats", { request: "r1", workspaceId: "a" }); });
    await waitFor(() => expect(tauri().callsOf("orchestrator_chats")).toHaveLength(1));
    expect(tauri().callsOf("orchestrator_chats")[0].args).toEqual({ request: "r1", chats: [{ name: "Dark mode", pty: "p1", state: expect.any(String) }] });
  });

  it("leaves out a chat on an AI nobody agreed to, until Let it read", async () => {
    view = { ...OFF, consent: on, pty: "p9", conversation: "c" };
    chat("claude", "Orchestrator", "p9", "work");
    chat("codex", "Reminders", "p3");
    useOrchestrator.setState({ byWorkspace: { a: view } });
    tauri().fixture("orchestrator_let_read", ({ reads }: { reads: never }) => ({ ...view, consent: { ...on, reads: [...on.reads, reads] } }));
    const { user } = renderUi(<OrchestratorNotes workspaceId="a" />);
    screen.getByText("It doesn’t read Reminders yet: that chat runs on Codex. If you let it, Anthropic receives the name, state and last answer of your chats on Codex, when you ask.");
    await user.click(screen.getByRole("button", { name: "Let it read" }));
    await waitFor(() => expect(screen.queryByText(/doesn’t read/)).toBeNull());
    expect(tauri().callsOf("orchestrator_let_read")[0].args).toEqual({ workspaceId: "a", reads: { provider: "codex" } });
  });

  it("is the person's to choose, chat by chat", async () => {
    view = { ...OFF, consent: on, pty: "p9", conversation: "c" };
    chat("claude", "Orchestrator", "p9", "work");
    chat("claude", "Dark mode", "p1", "work");
    useOrchestrator.setState({ byWorkspace: { a: view } });
    tauri().fixture("orchestrator_leave_out", () => ({ ...view, leftOut: ["p1"] }));
    const { user } = renderUi(<><OrchestratorMenu workspaceId="a" /><OrchestratorChats /></>);
    await user.click(screen.getByRole("button", { name: "More for Orchestrator" }));
    await user.click(screen.getByRole("menuitem", { name: "Chats it reads…" }));
    const box = within(screen.getByRole("dialog")).getByRole("checkbox", { name: /Dark mode/ }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    await user.click(box);
    await waitFor(() => expect(box.checked).toBe(false));
    expect(tauri().callsOf("orchestrator_leave_out")[0].args).toMatchObject({ workspaceId: "a", ptyId: "p1", out: true });
  });
});

describe("a message it proposes", () => {
  const PROPOSAL = { id: "m1", pty: "p1", conversation: "c1", text: "The API changed.\nUse v2." };
  const shown = () => {
    view = { ...OFF, consent: { account: "work", reads: [{ provider: "claude", account: "work" }] }, pty: "p9", conversation: "c", proposal: PROPOSAL };
    chat("claude", "Orchestrator", "p9", "work");
    chat("claude", "Weekly calendar", "p1", "work");
    useOrchestrator.setState({ byWorkspace: { a: view } });
    tauri().fixture("orchestrator_proposal_check", () => null);
    tauri().fixture("orchestrator_proposal_done", () => (view = { ...view, proposal: null }));
    return renderUi(<OrchestratorNotes workspaceId="a" />);
  };
  beforeEach(() => void vi.mocked(sendProposed).mockReset());

  it("is seen whole, changed, and sent as it is on the screen, by one press", async () => {
    const tall = vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockReturnValue(900);
    vi.mocked(sendProposed).mockResolvedValue({ sent: true, at: 1 });
    const { user } = shown();
    const box = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    // As tall as its text: nothing of it is below the edge of the field.
    expect(box.style.height).toBe("900px");
    // And again when the person makes the text of the chats larger.
    tall.mockReturnValue(1200);
    act(() => useTextZoom.setState({ terminals: 20 }));
    expect(box.style.height).toBe("1200px");
    act(() => useTextZoom.setState({ terminals: null }));
    tall.mockRestore();
    expect(box.value).toBe("From my orchestrator:\nThe API changed.\nUse v2.");
    expect(sendProposed).not.toHaveBeenCalled();
    await user.type(box, " Now.");
    await user.click(screen.getByRole("button", { name: "Send to Weekly calendar" }));
    expect(vi.mocked(sendProposed).mock.calls).toEqual([["p1", "From my orchestrator:\nThe API changed.\nUse v2. Now.", expect.any(Function)]]);
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(tauri().callsOf("orchestrator_proposal_done")).toHaveLength(1);
  });

  it("stays with Compare's words when the chat can't take it, and isn't sent later", async () => {
    vi.mocked(sendProposed).mockResolvedValue({ sent: false, left: false, words: "Claude is working. You can pass this when it's done.", why: "working" });
    const { user } = shown();
    await user.click(screen.getByRole("button", { name: "Send to Weekly calendar" }));
    await screen.findByText("Claude is working. You can pass this when it's done.");
    expect(sendProposed).toHaveBeenCalledTimes(1);
    expect(tauri().callsOf("orchestrator_proposal_done")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
  });

  it("is for a conversation: in another one, or where that isn't known, it doesn't leave", async () => {
    vi.mocked(sendProposed).mockResolvedValue({ sent: true, at: 1 });
    const { user } = shown();
    for (const why of ["That chat is in another conversation now. Nothing was sent.", "Plyloft can't tell which conversation that chat is in now. Nothing was sent."]) {
      tauri().fixture("orchestrator_proposal_check", () => Promise.reject(why));
      await user.click(screen.getByRole("button", { name: "Send to Weekly calendar" }));
      await screen.findByText(why);
    }
    expect(sendProposed).not.toHaveBeenCalled();
    // It moved on while the message waited for the chat's box.
    tauri().fixture("orchestrator_proposal_check", () => null);
    await user.click(screen.getByRole("button", { name: "Send to Weekly calendar" }));
    await waitFor(() => expect(sendProposed).toHaveBeenCalledTimes(1));
    const still = vi.mocked(sendProposed).mock.calls[0][2];
    const its = useTiles.getState().getTileByPtyId("p1")!;
    act(() => useTiles.getState().setCliSession(its.id, "c1"));
    expect(still()).toBeNull();
    act(() => useTiles.getState().setCliSession(its.id, "c2"));
    expect(still()).toBe("Weekly calendar is in another conversation now.");
  });

  it("keeps what the person wrote, and that it is in the other box, when its chat is drawn again", async () => {
    vi.mocked(sendProposed).mockResolvedValue({ sent: false, left: true, words: "x", why: "backend" });
    const { user, unmount } = shown();
    await user.type(screen.getByRole("textbox", { name: "Message" }), " Now.");
    unmount();
    const again = renderUi(<OrchestratorNotes workspaceId="a" />);
    expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toMatch(/v2\. Now\.$/);
    await user.click(screen.getByRole("button", { name: "Send to Weekly calendar" }));
    await screen.findByText(/box, not sent/);
    again.unmount();
    renderUi(<OrchestratorNotes workspaceId="a" />);
    screen.getByText("It’s in Weekly calendar’s box, not sent. Press Enter there.");
    expect(screen.queryByRole("button", { name: /^Send to/ })).toBeNull();
  });

  it("can't be sent twice once it is in the chat's box, as a command, or to a chat that went", async () => {
    vi.mocked(sendProposed).mockResolvedValue({ sent: false, left: true, words: "x", why: "backend" });
    const { user } = shown();
    const box = screen.getByRole("textbox", { name: "Message" });
    await user.clear(box);
    await user.type(box, "/clear");
    await user.click(screen.getByRole("button", { name: "Send to Weekly calendar" }));
    expect(sendProposed).not.toHaveBeenCalled();
    await user.clear(box);
    await user.type(box, "Hi");
    await user.click(screen.getByRole("button", { name: "Send to Weekly calendar" }));
    await screen.findByText("It’s in Weekly calendar’s box, not sent. Press Enter there.");
    expect(screen.queryByRole("button", { name: /^Send to/ })).toBeNull();
    act(() => useTiles.setState({ byWorkspace: {} }));
    screen.getByText("That chat is no longer open.");
    expect(screen.queryByRole("button", { name: /^Send to/ })).toBeNull();
  });
});

describe("what it used", () => {
  const of = (questions: number, over = {}): OrchestratorUsage => ({ today: { questions, tokens: 900 }, accounts: [{ account: "work", today: { questions, tokens: 900 }, week: { questions: 31, tokens: 12_000 } }], limit: 20, more: false, ...over });
  it("is said only near the day's limit", () => {
    expect([14, 15, 20, 25].map((n) => limitWords(of(n)))).toEqual([null, "15 of 20 questions today", "That’s today’s 20 questions.", "That’s today’s 20 questions."]);
    expect(limitWords(of(40, { more: true }))).toBeNull();
  });
  it("goes on after the limit only on the person's press", async () => {
    tauri().fixture("orchestrator_usage", () => of(20));
    tauri().fixture("orchestrator_limit", ({ limit }: { limit: number | null }) => of(20, limit ? { limit } : { more: true }));
    const { user } = renderUi(<OrchestratorLimit workspaceId="a" asked={20} />);
    await screen.findByText("That’s today’s 20 questions.");
    await user.click(screen.getByRole("button", { name: "Go on today" }));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(tauri().callsOf("orchestrator_limit")[0].args).toEqual({ workspaceId: "a", limit: null });
  });
  it("is in its menu by account, in questions and tokens", async () => {
    tauri().fixture("orchestrator_usage", () => of(3));
    const { user } = renderUi(<><OrchestratorMenu workspaceId="a" /><OrchestratorChats /></>);
    await user.click(screen.getByRole("button", { name: "More for Orchestrator" }));
    await user.click(screen.getByRole("menuitem", { name: "What it used…" }));
    expect((await screen.findByRole("row", { name: /Last 7 days/ })).textContent).toBe("Last 7 days3112,000");
    screen.getByText("Claude · Work");
  });
});

describe("turned off", () => {
  it("closes also the chat whose terminal was still opening", async () => {
    view = { ...OFF, consent: { account: "work", reads: [] } };
    useOrchestrator.setState({ byWorkspace: { a: view } });
    const tile = useTiles.getState().addClaudeTile("a", "/a", { label: "Orchestrator", labelSource: "user", args: [ORCHESTRATOR_MARK] });
    useTiles.getState().markOrchestrator(tile.id);
    await act(() => turnOffOrchestrator("a"));
    expect(opened()).toBeUndefined();
  });

  it("its conversation is read in History, and resumed by nothing", async () => {
    const row = { id: "r", workspaceId: "a", kind: "claude", cwd: "/a", cliSessionId: "old", startedAt: Date.now() - 9_000, endedAt: Date.now(), title: "Orchestrator", titleSource: "user", live: false, resumable: false, gone: "orchestrator", account: "work", resumeAccount: "work" };
    tauri().fixture("terminal_sessions_history_all", () => ({ sessions: [row], unreadable: [] }));
    tauri().fixture("orchestrator_past", () => ({ conversation: "old", whole: true, earlier: 0, unclear: false, items: [{ kind: "user", id: "u", text: "What happened?", pastedImages: 0, files: [], queued: false }] }));
    const { user } = renderUi(<HistorySessions env={{ claudePath: "/c" } as never} reloadKey={0} />);
    await user.click(await screen.findByRole("button", { name: "Read Orchestrator" }));
    await within(screen.getByRole("dialog", { name: "Orchestrator" })).findByText("What happened?");
    expect(tauri().callsOf("orchestrator_past")[0].args).toMatchObject({ conversation: "old", account: "work" });
    expect(useTiles.getState().byWorkspace.a?.tiles ?? []).toHaveLength(0);
    tauri().fixture("terminal_resume_check", () => ({ kind: "orchestrator" }));
    const out = await resumeConversation({ workspaceId: "a", cwd: "/a", kind: "claude", cliSessionId: "old" }, { claudePath: "/c" } as never, { anyway: true });
    expect(out).toMatchObject({ kind: "failed", message: ORCHESTRATOR_READ_ONLY, gone: true });
  });
});

it("an account that isn't there any more is never another one's name", () => {
  const one = [{ id: null, name: "Personal", isCurrent: true, signedIn: "yes" }] as never;
  expect(consentWords(one, { account: "main", reads: [{ provider: "claude", account: "main" }, { provider: "claude", account: "gone" }] }).says.join()).toContain("Claude · an account that isn’t here any more");
});

it("is no chat another one's answer is passed to", () => {
  const from = chat("claude", "Dark mode", "p1", "work");
  const its = chat("claude", "Orchestrator", "p9", "work");
  chat("codex", "Export", "p2");
  const now = () => chatsToAsk(useTiles.getState().byWorkspace.a!.tiles.find((t) => t.id === from)!).map((t) => t.label);
  expect(now()).toEqual(["Orchestrator", "Export"]);
  act(() => useTiles.getState().markOrchestrator(its));
  expect(now()).toEqual(["Export"]);
});
