import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProposalSheet } from "../components/connect/Proposal";
import { InboxPanel } from "../components/InboxPanel";
import { ConnectPanel } from "../components/connect/Panel";
import type { ConnectState, Item, Proposal } from "../lib/connectIpc";
import { waitingWords } from "../lib/needsYou";
import { connectRows, useConnectAttention } from "../store/connectAttention";
import { useAccount } from "../store/accountStore";
import { useAreas } from "../store/areaStore";
import { resetCardRunForTests, useCardRun } from "../store/cardRunStore";
import { useChecksConsent } from "../store/checksConsentStore";
import { useDoctor } from "../store/doctorStore";
import { useKanban } from "../store/kanbanStore";
import { useSettings } from "../store/settingsStore";
import { computeTtl, useToasts } from "../store/toastStore";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { act, renderUi, screen, waitFor, within } from "./render";

let last = 0;
beforeEach(() => { last++; }); // what a person typed is kept by proposal
const proposal = (n: number, extra: Partial<Proposal> = {}): Proposal => ({
  id: "p" + last, from: "a", at: 1000, stage: "open", cleaned: false,
  cards: Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, title: `Card ${i + 1}`, text: `Do ${i + 1}`, area: null, created: false })),
  ...extra,
});
const workspace = (extra: Partial<Workspace> = {}) =>
  useWorkspaces.setState({ activeId: "w", workspaces: [{ id: "w", name: "Shop", cwd: "/p", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null, ...extra } as Workspace] });
const sheet = (p: Proposal | undefined, create: unknown = { created: [], failed: null, following: 0, waiting: 0 }, first = p!) => {
  const props = { ws: "w", first, who: "Lead", act: vi.fn(async () => true), onClose: vi.fn() };
  const r = renderUi(<ProposalSheet {...props} live={p} />, { fixtures: { connect_cards_create: create } });
  r.tauri.allowUnhandled();
  return { props, ...r, sent: () => r.tauri.callsOf("connect_cards_create").map((c) => c.args as { cards: { id: string; area: string }[] }), show: (live?: Proposal) => r.rerender(<ProposalSheet {...props} live={live} />) };
};
const card = (n: number) => within(screen.getAllByRole("listitem")[n - 1]);
const create = () => screen.getByRole<HTMLButtonElement>("button", { name: /^(Create( the other)? \d|Creating)/ });
const order = async (user: ReturnType<typeof renderUi>["user"], n: number, way: "up" | "down") => {
  await user.click(card(n).getByRole("button", { name: `Order of card ${n}` }));
  await user.click(screen.getByRole("menuitem", { name: `Move ${way}` }));
};

const start = { account: useAccount.getState(), areas: useAreas.getState(), kanban: useKanban.getState() };
const noAreas = () => useAreas.setState({ views: { w: { areas: [], held: null } as never }, failed: {} });
beforeEach(() => { workspace(); noAreas(); });
afterEach(() => {
  useAccount.setState(start.account, true);
  useAreas.setState(start.areas, true);
  useKanban.setState(start.kanban, true);
});

const start_ = () => screen.getByRole<HTMLInputElement>("radio", { name: /^Create and start/ });
const go = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Create and start \d/ });
const rows = () => [...document.querySelectorAll(".wall-receives dl > div")].map((d) => [...d.children].map((c) => c.textContent).join(" · "));
const lineOf = (r: ReturnType<typeof renderUi>) => r.tauri.callsOf("connect_control").map((c) => (c.args as { action: { op: string; consent?: unknown } }).action);

describe("Create and start", () => {
  beforeEach(() => resetCardRunForTests());

  it("says how many sessions start, and starts the ticked cards in their order, inside what was chosen", async () => {
    const r = sheet(proposal(3), { created: ["c3", "c1"], failed: null, following: 0, waiting: 0 });
    r.tauri.fixture("connect_control", () => ({ enabled: true, paused: false, version: 5, nodes: [], edges: [], items: [] }));
    expect([start_().checked, screen.queryByLabelText("Cards at a time"), rows()]).toEqual([false, null, []]);
    // What goes to the chat that proposed them is said with either choice.
    screen.getByText("Lead can then see how these cards are going.");
    await r.user.click(start_());
    expect(screen.getByText(/3 Claude chats build them, 2 at a time/)).toBeTruthy();
    await r.user.click(card(2).getByRole("checkbox"));
    expect(screen.getByText(/2 Claude chats build them now/)).toBeTruthy();
    await order(r.user, 3, "up");
    await order(r.user, 2, "up");
    await r.user.selectOptions(screen.getByLabelText("Hours it may start cards"), "8");
    await r.user.click(go());
    await waitFor(() => expect(r.props.onClose).toHaveBeenCalled());
    expect(lineOf(r)).toEqual([{ op: "startCards", consent: { proposal: "p" + last, ids: ["c3", "c1"], atOnce: 2, afterMerge: false, hours: 8 } }]);
    // Said for the time of any message, not until it is closed.
    const said = useToasts.getState().toasts.slice(-1)[0]!;
    expect([said.title, computeTtl(said)]).toEqual(["2 cards created, starting", 6_000]);
  });

  describe("who receives the cards", () => {
    const before = { settings: useSettings.getState(), doctor: useDoctor.getState() };
    afterEach(() => { useSettings.setState(before.settings, true); useDoctor.setState(before.doctor, true); });
    const builder = (v: "claude" | "codex") => useSettings.setState((s) => ({ settings: { ...s.settings, behavior: { ...s.settings.behavior, builderVendor: "claude", lastBuilderVendor: v } } }));

    it("names both companies, and counts the ticked cards", async () => {
      builder("codex");
      const r = sheet(proposal(3));
      await r.user.click(start_());
      expect(rows().slice(0, 2)).toEqual(["OpenAI · the text of 3 cards, their review", "Anthropic · the text of 3 cards and their changes"]);
      await r.user.click(card(2).getByRole("checkbox"));
      expect(rows()[0]).toBe("OpenAI · the text of 2 cards, their review");
    });

    it("names one company when the other AI isn't installed", async () => {
      builder("claude");
      useDoctor.setState({ report: { tools: [{ id: "claude", found: true, versionOk: true }, { id: "codex", found: false }] } as never });
      const r = sheet(proposal(2));
      await r.user.click(start_());
      expect(rows()).toHaveLength(1);
      expect(rows()[0]).toMatch(/^Anthropic · the text of 2 cards and their changes, what its chats read/);
    });

    it("names Anthropic for a check that is a Claude command, when Codex does everything else, with Details closed", async () => {
      builder("codex");
      useDoctor.setState({ report: { tools: [{ id: "claude", found: false }, { id: "codex", found: true, versionOk: true }] } as never });
      const r = sheet(proposal(2));
      r.tauri.fixture("checks_consent_view", { checks: { needsOk: false, firstTime: false, approved: [], current: [{ claude: true, text: "/test" }], hash: "h", who: null, changedAt: null }, install: null });
      await act(() => useChecksConsent.getState().load("w"));
      await r.user.click(start_());
      expect(rows()).toEqual(["OpenAI · the text of 2 cards and their changes, what its chats read in the project, the last lines of a failed check", "Anthropic · what /test reads in each card’s copy"]);
      expect(screen.queryByText(/If a check fails/)).toBeNull();
      await r.user.click(screen.getByRole("button", { name: "Details" }));
      for (const words of [/If a check fails/, /more rounds/, /starts from the branch/, /^Lead sees nothing else on the Board/, /ask you for permissions/]) screen.getByText(words);
    });

    it("counts a card already made with the Builder it has on the Board", async () => {
      builder("claude");
      const r = sheet(proposal(2), { created: ["c1"], failed: { id: "c2", reason: "The disk is full." }, following: 0, waiting: 0 });
      await r.user.click(start_());
      await r.user.click(go());
      await screen.findByRole("alert");
      act(() => useKanban.setState({ byWorkspace: { w: { cards: [{ id: "c1", workspaceId: "w", title: "Card 1", columnId: "todo", createdAt: 1, updatedAt: 1, builderVendorPref: "codex" }] } } as never }));
      expect(rows()[0]).toMatch(/^OpenAI · the text of 2 cards, the changes of 1, the review of the other/);
      expect(go().textContent).toBe("Create and start 2");
    });
  });

  it("asks the area once for all the cards that have none, before it creates and starts them", async () => {
    const areas = [{ id: "site", name: "Site", branch: "main" }, { id: "app", name: "App", branch: "main" }];
    useAreas.setState({ views: { w: { areas, held: null } as never } });
    const p = proposal(3);
    p.cards[0].area = "site";
    const r = sheet(p, { created: ["c1", "c2", "c3"], failed: null, following: 0, waiting: 0 });
    r.tauri.fixture("connect_control", () => ({ enabled: true, paused: false, version: 5, nodes: [], edges: [], items: [] }));
    // Made without one and not started, as before.
    expect([create().disabled, screen.queryByLabelText(/that have none/)]).toEqual([false, null]);
    await r.user.click(start_());
    expect(go().disabled).toBe(true);
    await r.user.selectOptions(screen.getByLabelText("Area of the 2 cards that have none"), "app");
    expect([2, 3].map((n) => card(n).getByRole<HTMLSelectElement>("combobox").value)).toEqual(["app", "app"]);
    await r.user.click(go());
    await waitFor(() => expect(r.props.onClose).toHaveBeenCalled());
    expect(r.sent()[0].cards.map((c) => c.area)).toEqual(["site", "app", "app"]);
    expect(lineOf(r).map((a) => a.op)).toEqual(["startCards"]);
  });

  it("one at a time when each waits for the merge of the one before", async () => {
    const r = sheet(proposal(2), { created: ["c1", "c2"], failed: null, following: 0, waiting: 0 });
    r.tauri.fixture("connect_control", () => ({ enabled: true, paused: false, version: 5, nodes: [], edges: [], items: [] }));
    await r.user.click(start_());
    await r.user.click(screen.getByRole("checkbox", { name: "Start each card only after I merged the one before" }));
    expect(screen.getByText(/2 Claude chats build them, one at a time/)).toBeTruthy();
    await r.user.click(go());
    await waitFor(() => expect(lineOf(r)[0]).toMatchObject({ consent: { atOnce: 1, afterMerge: true, hours: 4 } }));
  });

  it("Create alone starts nothing", async () => {
    const r = sheet(proposal(1), { created: ["c1"], failed: null, following: 0, waiting: 0 });
    await r.user.click(create());
    await waitFor(() => expect(r.props.onClose).toHaveBeenCalled());
    expect(lineOf(r)).toEqual([]);
  });

  it("a failure half way starts none; the next press starts them all", async () => {
    let n = 0;
    const r = sheet(proposal(2), () => (n++ ? { created: ["c1", "c2"], failed: null, following: 0, waiting: 0 }
      : { created: ["c1"], failed: { id: "c2", reason: "The disk is full." }, following: 0, waiting: 0 }));
    r.tauri.fixture("connect_control", () => ({ enabled: true, paused: false, version: 5, nodes: [], edges: [], items: [] }));
    await r.user.click(start_());
    await r.user.click(go());
    expect((await screen.findByRole("alert")).textContent).toContain("The disk is full. None was started.");
    expect(lineOf(r)).toEqual([]);
    await r.user.click(go());
    await waitFor(() => expect(lineOf(r)[0]).toMatchObject({ consent: { ids: ["c1", "c2"] } }));
  });

  it("cards made but not started are said, not lost", async () => {
    const r = sheet(proposal(1), { created: ["c1"], failed: null, following: 0, waiting: 0 });
    r.tauri.fixture("connect_control", () => { throw "Other cards are being started."; });
    await r.user.click(start_());
    await r.user.click(go());
    expect(await screen.findByText("1 card created. It wasn’t started: Other cards are being started.")).toBeTruthy();
    expect(r.props.onClose).not.toHaveBeenCalled();
  });

  it("waits for the line that is there", () => {
    useCardRun.setState({ lines: { w: { version: 1, run: { proposal: "x", cards: [{ id: "z", step: "working" }], atOnce: 1, afterMerge: false, hours: 4, ms: 0, until: null, why: null } } } });
    sheet(proposal(1));
    expect(start_().disabled).toBe(true);
    expect(create().disabled).toBe(false);
    expect(screen.getByText(/already starting other cards here/)).toBeTruthy();
  });
});

describe("the sheet of proposed cards", () => {
  it("opens with the focus on no button, and says to tick a card when none is", async () => {
    const { user } = sheet(proposal(1));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("dialog")));
    await user.click(start_());
    await user.click(card(1).getByRole("checkbox"));
    screen.getByText("Tick a card first.");
    expect(rows()).toEqual([]);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Create and start" }).disabled).toBe(true);
  });

  it("keeps who receives what beside the button, out of what scrolls, however many the cards", async () => {
    useAccount.setState({ gates: { teamAllowed: true } as never });
    workspace({ kanbanSyncMode: "githubIssues", githubOwnerRepo: "o/r" });
    const { user } = sheet(proposal(10));
    const stays = (words: RegExp | string) => {
      const said = screen.getByText(words);
      expect([said.closest(".ux-sheet-body"), said.closest(".ux-sheet-agree")?.nextElementSibling?.className]).toEqual([null, "ux-sheet-foot"]);
      // And read with the button.
      expect(document.querySelector(".wall-act--main")!.getAttribute("aria-describedby")!.split(" ").some((id) => document.getElementById(id)?.contains(said))).toBe(true);
    };
    for (const words of [/^Creates 10 issues in o\/r/, "Lead can then see how these cards are going."]) stays(words);
    await user.click(start_());
    for (const words of [/^Creates 10 issues in o\/r/, "Anthropic", "OpenAI", "Both", "Lead can then see how these cards are going."]) stays(words);
  });

  it("has one filled button, which says what it will do, and a × in place of Close", async () => {
    const { user, props } = sheet(proposal(2));
    const foot = () => [...document.querySelectorAll(".ux-sheet-foot button")].map((b) => b.textContent);
    expect(foot()).toEqual(["Dismiss", "Create 2 cards"]);
    await user.click(start_());
    expect(foot()).toEqual(["Dismiss", "Create and start 2"]);
    expect(document.querySelectorAll(".wall-act--main")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(props.onClose).toHaveBeenCalled();
  });

  it("creates on the press only, in the order and with the words the person left", async () => {
    const { sent, user, props } = sheet(proposal(3), { created: ["c3", "c1"], failed: null, following: 0, waiting: 0 });
    expect(screen.getAllByRole<HTMLInputElement>("checkbox", { name: /^Create card/ }).every((c) => c.checked)).toBe(true);
    expect(sent()).toEqual([]);
    const title = card(1).getByRole("textbox", { name: "Title of card 1" });
    await user.clear(title);
    await user.type(title, "Mine");
    await user.click(card(2).getByRole("checkbox"));
    await order(user, 3, "up");
    await order(user, 2, "up");
    expect(create().textContent).toBe("Create 2 cards");
    await user.click(create());
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toEqual({
      workspaceId: "w", proposal: "p" + last, board: { mode: "local", repo: null },
      cards: [{ id: "c3", title: "Card 3", text: "Do 3", area: null }, { id: "c1", title: "Mine", text: "Do 1", area: null }],
    });
    await waitFor(() => expect(props.onClose).toHaveBeenCalled());
  });

  it("sends one press only while the first is under way, and says how far it is", async () => {
    let done!: (v: unknown) => void;
    const { sent, user, show } = sheet(proposal(3), () => new Promise((r) => { done = r; }));
    await user.dblClick(create());
    expect(sent()).toHaveLength(1);
    const p = proposal(3, { stage: "creating" });
    p.cards[0].created = true;
    show(p);
    expect(create().textContent).toBe("Creating 2 of 3…");
    expect(create().disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Dismiss" })).toHaveProperty("disabled", true);
    await act(async () => done({ created: ["c1", "c2", "c3"], failed: null, following: 0, waiting: 0 }));
  });

  it("stays on a failure half way and then makes only the rest", async () => {
    const { sent, user, props } = sheet(proposal(3), { created: ["c1"], failed: { id: "c2", reason: "The disk is full." }, following: 0, waiting: 0 });
    await user.click(create());
    expect((await screen.findByRole("alert")).textContent).toBe("1 of 3 cards created. “Card 2” wasn’t: The disk is full.");
    expect(props.onClose).not.toHaveBeenCalled();
    expect(card(1).getByText("Created")).toBeTruthy();
    expect(card(1).queryByRole("textbox")).toBeNull();
    expect(create().textContent).toBe("Create the other 2 cards");
    await user.click(create());
    expect(sent()[1].cards.map((c) => c.id)).toEqual(["c2", "c3"]);
  });

  it("says why a press was refused", async () => {
    const { user } = sheet(proposal(1), () => { throw "This proposal was already decided. Nothing was created."; });
    await user.click(create());
    expect((await screen.findByRole("alert")).textContent).toContain("already decided");
  });

  it("names the repository and the number of issues before the press", async () => {
    useAccount.setState({ gates: { teamAllowed: true } as never });
    workspace({ kanbanSyncMode: "githubIssues", githubOwnerRepo: "o/r" });
    const { user, sent } = sheet(proposal(2), { created: ["c1"], failed: null, following: 0, waiting: 0 });
    expect(screen.getByText("Creates 2 issues in o/r. Anyone who can read o/r can read them.")).toBeTruthy();
    await user.click(card(2).getByRole("checkbox"));
    expect(screen.getByText("Creates 1 issue in o/r. Anyone who can read o/r can read it.")).toBeTruthy();
    await user.click(create());
    expect(sent()[0]).toMatchObject({ board: { mode: "githubIssues", repo: "o/r" } });
  });

  it("creates only on the board it was opened on", async () => {
    useAccount.setState({ gates: { teamAllowed: true } as never });
    const github = { kanbanSyncMode: "githubIssues", githubOwnerRepo: "o/r" } as const;
    const changed = "This project’s board changed. Close this and open the proposal again.";
    for (const [was, now] of [
      [github, { ...github, githubOwnerRepo: "o/other" }],
      [github, { ...github, kanbanSyncMode: "local" }],
      [{ kanbanSyncMode: "local" }, github],
      [{}, github],
      [{ kanbanSyncMode: "local" }, { ...github, githubOwnerRepo: null }],
    ] as [Partial<Workspace>, Partial<Workspace>][]) {
      workspace(was);
      const { unmount } = sheet(proposal(1));
      expect(create().disabled).toBe(false);
      expect(screen.queryByText(changed)).toBeNull();
      act(() => workspace(now));
      expect(create().disabled).toBe(true);
      expect(screen.getByRole("alert").textContent).toBe(changed);
      // What was said when it opened, until it is opened again.
      expect(!!screen.queryByText(/in o\/r\./)).toBe(was === github);
      act(() => workspace(was));
      expect(create().disabled).toBe(false);
      unmount();
    }
  });

  it("can't create on a board the plan keeps read-only", () => {
    useAccount.setState({ gates: { teamAllowed: false } as never });
    workspace({ kanbanSyncMode: "githubIssues", githubOwnerRepo: "o/r" });
    sheet(proposal(2));
    expect(screen.getByText(/This board is read-only/)).toBeTruthy();
    expect(create().disabled).toBe(true);
  });

  it("finds the area by its name, and says when there is none like it", async () => {
    const areas = [{ id: "site", name: "Site", branch: "main" }, { id: "app", name: "App", branch: "main" }];
    useAreas.setState({ views: { w: { areas, held: null } as never } });
    const p = proposal(2);
    p.cards[0].area = "site";
    p.cards[1].area = "docs";
    const { user, sent } = sheet(p);
    expect(card(1).getByRole<HTMLSelectElement>("combobox").value).toBe("site");
    expect(card(2).getByRole<HTMLSelectElement>("combobox").value).toBe("");
    expect(card(2).getByText("The chat wrote “docs”, which isn’t an area here.")).toBeTruthy();
    await user.selectOptions(card(2).getByRole("combobox"), "app");
    await user.click(create());
    expect(sent()[0].cards.map((c) => c.area)).toEqual(["site", "app"]);
  });

  it("refuses an empty or long card before the press, and shows text as text", async () => {
    const p = proposal(1, { cleaned: true });
    p.cards[0].text = "<img src=x onerror=alert(1)> **bold**";
    const { user } = sheet(p);
    expect(card(1).getByRole<HTMLTextAreaElement>("textbox", { name: "Text of card 1" }).value).toBe(p.cards[0].text);
    expect(document.querySelector("img[src='x']")).toBeNull();
    expect(screen.getByText(/Hidden characters were removed/)).toBeTruthy();
    const title = card(1).getByRole("textbox", { name: "Title of card 1" });
    await user.clear(title);
    expect(create().disabled).toBe(true);
    expect(card(1).getByText("Give it a title.")).toBeTruthy();
    await user.type(title, "T");
    expect(create().disabled).toBe(false);
    await user.click(card(1).getByRole("checkbox"));
    expect(create().disabled).toBe(true);
  });

  it("shows a long text whole, with nothing left below a fold of the field", async () => {
    // No layout here: the browser's own measure stands in, 20 a line.
    const height = vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get")
      .mockImplementation(function (this: HTMLTextAreaElement) { return this.value.split("\n").length * 20; });
    const p = proposal(2);
    p.cards[0].text = Array.from({ length: 180 }, (_, i) => `Line ${i + 1}`).join("\n");
    const { user, unmount } = sheet(p);
    const field = card(1).getByRole<HTMLTextAreaElement>("textbox", { name: "Text of card 1" });
    expect(parseInt(field.style.height)).toBeGreaterThanOrEqual(180 * 20);
    expect(field.className).toContain("ux-connect-proposal-text");
    await user.type(field, "{Enter}more");
    expect(parseInt(field.style.height)).toBeGreaterThanOrEqual(181 * 20);
    // A long title too, on one line whatever is typed or pasted.
    const title = card(1).getByRole<HTMLTextAreaElement>("textbox", { name: "Title of card 1" });
    expect(title.style.height).toBe("20px");
    await user.type(title, "{Enter}!");
    await user.paste("\nand");
    expect(title.value).toBe("Card 1! and");
    unmount();
    height.mockRestore();
  });

  it("says when the Board has a card with that title", () => {
    useKanban.setState({ byWorkspace: { w: { cards: [{ id: "old", title: "card 1 ", archived: false }] } } as never });
    sheet(proposal(2));
    expect(card(1).getByText("The Board already has a card with this title.")).toBeTruthy();
    expect(card(2).queryByText(/already has/)).toBeNull();
  });

  it("reads a Board that wasn't open yet, to say the same", async () => {
    useKanban.setState({ byWorkspace: {} });
    const props = { ws: "w", first: proposal(2), who: "Lead", act: vi.fn(), onClose: vi.fn() };
    const { tauri } = renderUi(<ProposalSheet {...props} live={props.first} />, {
      fixtures: { kanban_load: [{ id: "old", workspaceId: "w", title: "Card 2", columnId: "todo", archived: false }] },
    });
    tauri.allowUnhandled();
    expect(await card(2).findByText("The Board already has a card with this title.")).toBeTruthy();
  });

  it("waits for the areas before the press, but not for ones that can't be read", async () => {
    useAreas.setState({ views: {}, failed: {}, load: vi.fn(async () => {}) });
    sheet(proposal(1));
    expect(create().disabled).toBe(true);
    expect(screen.getByText("Reading this project’s areas…")).toBeTruthy();
    act(() => useAreas.setState({ failed: { w: "no" } }));
    expect(create().disabled).toBe(false);
    expect(screen.queryByText("Reading this project’s areas…")).toBeNull();
    expect(screen.getByText("Plyloft couldn’t read this project’s areas, so these cards get none.")).toBeTruthy();
    act(() => useAreas.setState({ failed: {}, views: { w: { areas: [], held: null } as never } }));
    expect(create().disabled).toBe(false);
    expect(screen.queryByText(/areas/)).toBeNull();
  });

  it("says mildly that a name with @ is told by GitHub, and only on a GitHub board", async () => {
    const words = "On GitHub, a name written with @ tells that person.";
    const p = proposal(4);
    p.cards[0].text = "Ask @someone first";
    p.cards[1].text = "Mail me@example.com, or see a @ b";
    p.cards[2].title = "For (@org/team)";
    p.cards[3].text = "@off";
    const local = sheet(p);
    expect(screen.queryByText(words)).toBeNull();
    local.unmount();
    useAccount.setState({ gates: { teamAllowed: true } as never });
    workspace({ kanbanSyncMode: "githubIssues", githubOwnerRepo: "o/r" });
    const { user } = sheet(p);
    expect([1, 2, 3, 4].map((n) => !!card(n).queryByText(words))).toEqual([true, false, true, true]);
    await user.click(card(4).getByRole("checkbox"));
    expect(card(4).queryByText(words)).toBeNull();
    expect(create().disabled).toBe(false);
  });

  it("stays to say that the issues come later", async () => {
    useAccount.setState({ gates: { teamAllowed: true } as never });
    workspace({ kanbanSyncMode: "githubIssues", githubOwnerRepo: "o/r" });
    const { user, props, show } = sheet(proposal(2), { created: ["c1", "c2"], failed: null, following: 0, waiting: 2 });
    await user.click(create());
    expect(await screen.findByText("2 cards created. Their issues arrive at the next Sync.")).toBeTruthy();
    show(proposal(2, { stage: "decided" }));
    show(undefined); // the chat may go now: all is made
    expect(screen.queryByText(/Nothing was created|the others weren’t/)).toBeNull();
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /^Create|Dismiss/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(props.onClose).toHaveBeenCalled();
  });

  it("says how many issues come later when only some do", async () => {
    const { user } = sheet(proposal(3), { created: ["c1", "c2", "c3"], failed: null, following: 0, waiting: 1 });
    await user.click(create());
    expect(await screen.findByText("3 cards created. The issue of 1 of them arrives at the next Sync.")).toBeTruthy();
  });

  it("says that the issues follow, and speaks of a Sync only for those that need one", async () => {
    const all = { created: ["c1", "c2", "c3"], failed: null };
    for (const [result, words] of [
      [{ following: 3, waiting: 0 }, "3 cards created. Their issues follow in a moment."],
      [{ following: 1, waiting: 0 }, "3 cards created. The issue of 1 of them follows in a moment."],
      [{ following: 2, waiting: 1 }, "3 cards created. The issues of 2 of them follow in a moment. The issue of 1 of them arrives at the next Sync."],
    ] as const) {
      const { user, unmount } = sheet(proposal(3), { ...all, ...result });
      await user.click(create());
      expect(await screen.findByText(words)).toBeTruthy();
      unmount();
    }
  });

  it("keeps the focus on the card it moved", async () => {
    const { user } = sheet(proposal(3));
    const focused = () => document.activeElement?.getAttribute("aria-label");
    await order(user, 3, "up");
    await waitFor(() => expect(focused()).toBe("Order of card 2"));
    await order(user, 2, "up");
    await waitFor(() => expect(focused()).toBe("Order of card 1"));
    await user.click(card(1).getByRole("button", { name: "Order of card 1" }));
    expect(screen.getByRole("menuitem", { name: "Move up" })).toHaveProperty("disabled", true); // no way up from the top
    await user.click(screen.getByRole("menuitem", { name: "Move down" }));
    await order(user, 2, "down");
    await waitFor(() => expect(focused()).toBe("Order of card 3"));
    expect(card(3).getByRole<HTMLTextAreaElement>("textbox", { name: "Title of card 3" }).value).toBe("Card 3");
  });

  it("ties each problem to its field, and says the progress aloud", async () => {
    let done!: (v: unknown) => void;
    const p = proposal(2);
    p.cards[0].text = "x".repeat(4001);
    const { user, show } = sheet(p, () => new Promise((r) => { done = r; }));
    const title = card(1).getByRole("textbox", { name: "Title of card 1" });
    const text = card(1).getByRole("textbox", { name: "Text of card 1" });
    const says = (el: HTMLElement) => (el.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join("");
    expect([says(text), text.getAttribute("aria-invalid"), says(title)]).toEqual(["Shorten the text to 4000 bytes.", "true", ""]);
    await user.clear(title);
    expect([says(title), title.getAttribute("aria-invalid")]).toEqual(["Give it a title.", "true"]);
    await user.type(title, "T");
    await user.clear(text);
    expect([says(text), text.getAttribute("aria-invalid"), says(title)]).toEqual(["", null, ""]);
    const aloud = () => screen.getAllByRole("status").map((s) => s.textContent).join("");
    expect(aloud()).toBe("");
    await user.click(create());
    expect(aloud()).toBe("Creating 1 of 2…");
    const now = proposal(2, { stage: "creating" });
    now.cards[0].created = true;
    show(now);
    expect(aloud()).toBe("Creating 2 of 2…");
    await act(async () => done({ created: ["c1", "c2"], failed: null, following: 0, waiting: 0 }));
  });

  it("keeps the text when the proposal goes away, and creates nothing", async () => {
    const p = proposal(2);
    const { user, show, sent } = sheet(p);
    await user.type(card(1).getByRole("textbox", { name: "Text of card 1" }), " and mine");
    show(undefined);
    expect(screen.getByText(/isn’t the orchestrator here any more/).textContent).toContain("Nothing was created");
    expect(card(1).getByRole<HTMLTextAreaElement>("textbox", { name: "Text of card 1" }).value).toBe("Do 1 and mine");
    expect(screen.queryByRole("button", { name: /^(Create|Dismiss)/ })).toBeNull();
    expect(sent()).toEqual([]);
  });

  it("keeps what was typed when it is closed and opened again", async () => {
    const p = proposal(2);
    const { user, unmount } = sheet(p);
    await user.click(card(2).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Close" }));
    unmount();
    sheet(p);
    expect(create().textContent).toBe("Create 1 card");
  });

  it("says what a restart does, and Dismiss creates nothing", async () => {
    const { user, props, sent } = sheet(proposal(2));
    await user.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText(/After a restart it sees these cards again once the same conversation is open and is the orchestrator/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(props.act).toHaveBeenCalledWith({ op: "dismissProposal", id: "p" + last });
    await waitFor(() => expect(props.onClose).toHaveBeenCalled());
    expect(sent()).toEqual([]);
  });
});

describe("where a proposal waits", () => {
  const state: ConnectState = {
    enabled: true, paused: false, version: 1, items: [], edges: [], proposals: [proposal(3, { id: "p" }), proposal(1, { id: "old", stage: "decided" })],
    nodes: [{ id: "a", pty: "pty-a", provider: "Codex", account: null, cwd: "/p", ready: true, capable: true, paused: false, orchestrator: true }],
  };
  it("is on top of the team, and opens only on the press", async () => {
    const onReview = vi.fn();
    const { user } = renderUi(<ConnectPanel state={state} onReview={onReview} nodes={[{ id: "a", name: "Lead", provider: "Codex", account: "", status: "", detail: "", paused: false, ready: true }]}
      selected={null} selectedEdge={null} draft={null} busy={false} act={vi.fn()} onSelect={vi.fn()} onEdge={vi.fn()} onDraft={vi.fn()} onFocus={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Team 1 proposal" }));
    const waits = within(screen.getByRole("region", { name: "Waits for you" }));
    expect(waits.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["LeadProposes 3 cardsReview"]);
    expect(onReview).not.toHaveBeenCalled();
    await user.click(waits.getByRole("button", { name: "Review: Lead" }));
    expect(onReview).toHaveBeenCalledWith("p");
  });
  it("is in the Inbox once, with none of its text", () => {
    const peers = new Map([["a", { tileId: "t-a", label: "Lead", provider: "Codex" }]]);
    const rows = connectRows("w", [] as Item[], peers, 2000, new Set(), state.proposals);
    expect(rows).toHaveLength(1);
    expect(waitingWords(rows[0])).toMatchObject({ title: "Connect · Proposes 3 cards", detail: "Lead" });
    expect(rows[0]).toMatchObject({ since: 1000, connect: { request: "p" }, target: { tileId: "t-a" } });
    expect(JSON.stringify(rows)).not.toMatch(/Card 1|Do 1/);
  });
  it("is opened from the Inbox with Review, like in Team", async () => {
    const peers = new Map([["a", { tileId: "t-a", label: "Lead", provider: "Codex" }]]);
    act(() => useConnectAttention.getState().publish("w", connectRows("w", [] as Item[], peers, 2000, new Set(), state.proposals)));
    const r = renderUi(<InboxPanel />, { fixtures: { inbox_feed: { generatedAt: 1, windowDays: 28, events: [], costRollup: [], eligibilityProof: {} } } });
    r.tauri.allowUnhandled();
    const row = (await screen.findByText("Connect · Proposes 3 cards")).closest<HTMLElement>(".ux-row")!;
    expect(within(row).getByText("Review")).toBeTruthy();
    expect(within(row).queryByText("Open in Connect")).toBeNull();
    act(() => useConnectAttention.setState({ byWorkspace: {} }));
  });
});
