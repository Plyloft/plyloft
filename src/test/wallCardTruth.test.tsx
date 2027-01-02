// One card, one thing said of it: on its tile, on its page and in the Inbox,
// before and after a restart. Found walking the real app on 2027-01-01.
import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CardDetailPanel } from "../components/CardDetailPanel";
import { InboxPanel } from "../components/InboxPanel";
import { WallWatch } from "../components/wallPage/WallWatch";
import { saidByInbox } from "../hooks/useClosedCards";
import { useWallItems } from "../hooks/useWallItems";
import { useWallTiles } from "../hooks/useWallTiles";
import { wallSentence, wallStateLine } from "../components/wall";
import type { KanbanCard } from "../ipc";
import { FOLDER_TRUST_REFUSAL } from "../lib/claudeReviewTrust";
import { resetReviewTrustForTests } from "../store/reviewTrust";
import { resetClosedForTests } from "../store/closedProjects";
import { forgetToldForTests } from "../hooks/useClosedCards";
import { useKanban } from "../store/kanbanStore";
import { useWallWaits } from "../store/wallWaits";
import { useInbox } from "../store/inboxStore";
import { needsYouNow } from "../store/needsYouNow";
import { howManyWait } from "../store/outsideCount";
import { useCardFacts } from "../store/cardFactsStore";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { useWallOpen } from "../store/wallOpen";
import { BOARD_WS as WS, boardCard, seedBoard } from "./boardFixtures";
import { fireEvent, renderUi, screen, within } from "./render";

vi.mock("../components/BuilderSession", () => ({ BuilderSession: () => <div /> }));
vi.mock("../components/IntakeConversation", () => ({ IntakeConversation: () => <div /> }));

const NO_CHECKS = [{ verifyRunId: "r", status: "passed", startedAt: 1, endedAt: 2, steps: [] }];
const SOME = [{ verifyRunId: "r", status: "passed", startedAt: 1, endedAt: 2, steps: [{ kind: "npm-test", passed: true, elapsedMs: 1 }] }];
const review = (over: object) => ({ snapshotN: 1, provider: "claude", degraded: false, status: "done", verdict: "approve", at: 9, findings: [], ...over });
const SKIPPED = review({ status: "skipped", verdict: null });
const ASKS_TRUST = review({ status: "failed", verdict: null, error: `No eligible reviewer: ${FOLDER_TRUST_REFUSAL}`, failureReason: "No Reviewer was available on this Mac." });
/** As the walk left it: In progress, its Builder closed. */
const cardOf = (its: object | null, over: object = {}) => boardCard("c1", {
  notes: "Add a licence note", columnId: "in_progress", lastRunStatus: "success", verifyStatus: "passed", verifyHistory: NO_CHECKS, worktreePath: "/tmp/ply-test/c1", branchName: "card/c1",
  builder: { vendor: "claude", bypass: false, startedAt: 5, sessionLost: false, snapshots: [{ n: 1, sha: "s1", at: 8 }], review: its }, ...over,
} as unknown as Partial<KanbanCard>);

let trusted: boolean | null;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
function Tile() {
  const [t] = useWallTiles(useWallItems(Date.now(), {}, WS), Date.now());
  return <output data-state={t?.tile.state}>{t && (wallSentence(t.tile) ?? wallStateLine(t.tile))}</output>;
}
const tileSays = () => { const el = document.querySelector("output")!; return [el.dataset.state, el.textContent]; };
const MARKS = [["wall-mark--needs-you", "needs-you"], ["wall-mark--working", "working"], ["wall-mark--ready", "ready"], ["wall-mark--quiet", "quiet"]];
const now = () => screen.getByRole("region", { name: "Now" });
const pageSays = () => [MARKS.find(([mark]) => now().querySelector(`.wall-card-say .${mark}`))?.[1], now().querySelector(".wall-card-say > span:last-child")!.textContent];

/** The tile alone, as after a restart; `page` too, which reads the result. */
function show(card: KanbanCard, page: boolean, outcome: object = {}) {
  seedBoard([card]);
  useUi.setState({ selectedCardId: { [WS]: "c1" }, centerMode: { [WS]: "board" }, cardFromWall: { [WS]: "c1" }, cardStep: {}, cardDiffOpen: {}, resultSetAside: {} });
  const view = renderUi(<><Tile />{page && <CardDetailPanel workspaceId={WS} />}</>, { fixtures: {
    card_outcome: { filesChanged: 1, verifyConfigured: false, isRecon: false, reconVerdictNegative: false, hasRemote: false, ...outcome }, card_overlap_check: [], reviewer_list: [], verify_status: null,
    improvement_proposal_state: null, improvement_proposal_trust_stopped: null, ship_pending_release: { release: null, unreadable: null }, card_review_tip: { branchTip: "s1", commitsSinceReview: 0 },
    card_review_diff: { cardId: "c1", baseBranch: "main", cardBranch: "card/c1", files: [], generatedAt: 1 },
    claude_review_trust_status: () => ({ folder: "/p/claude-sessions", trusted }),
  } });
  view.tauri.allowUnhandled();
  return view;
}

beforeEach(() => {
  trusted = false;
  resetReviewTrustForTests();
  resetClosedForTests();
  forgetToldForTests();
  useCardFacts.setState({ byCard: {} });
  useTiles.setState({ byWorkspace: {} });
  useWallOpen.setState({ byWorkspace: {}, open: {}, used: {}, fit: 2 });
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
});
afterEach(() => useTiles.setState({ byWorkspace: {} }));

describe("no checks are set up", () => {
  it("the Checks row says so, and nothing is green or says they passed", async () => {
    for (const its of [SKIPPED, review({ provider: "codex" })]) {
      const view = show(cardOf(its), true);
      await settle();
      const row = screen.getByRole("button", { name: /^Checks/ });
      expect(row.textContent).toContain("None set up");
      for (const [state, said] of [tileSays(), pageSays()]) {
        expect(state).toBe("quiet");
        expect(said).not.toMatch(/passed/i);
      }
      expect(now().textContent).not.toMatch(/passed/i);
      view.unmount();
    }
  });

  it("with checks that passed and an approval it is still green", async () => {
    show(cardOf(review({ provider: "codex" }), { verifyHistory: SOME }), true);
    await settle();
    expect(tileSays()).toEqual(["ready", "Ready to ship. Checks and review passed."]);
  });
});

const CARDS: [string, KanbanCard][] = [
  ["review skipped", cardOf(SKIPPED)], ["approved", cardOf(review({ provider: "codex" }), { verifyHistory: SOME })], ["approved, no checks", cardOf(review({ provider: "codex" }))],
  ["in Done, never reviewed", cardOf(null, { columnId: "complete", verifyHistory: SOME })], ["the Reviewer didn't finish", cardOf(review({ status: "failed", verdict: null, error: "timed out" }))],
  ["Claude asks for trust", cardOf(ASKS_TRUST)],
];
describe("one state, before and after a restart", () => {
  it.each(CARDS)("%s", async (_, card) => {
    const first = show(card, false);
    await settle();
    const restarted = tileSays();
    first.unmount();
    const view = show(card, true);
    await settle();
    expect(tileSays()).toEqual(restarted);
    expect(pageSays()).toEqual(restarted);
    view.unmount();
  });

  // Chosen: the same words before and after come first. Only git can tell that
  // an approved card has nothing left to add (its work is on the branch
  // already), and it is asked when the page opens: until then its tile says
  // what its last check and review said.
  it("approved, with nothing left to add: ready until its page reads that", async () => {
    const card = cardOf(review({ provider: "codex" }), { verifyHistory: SOME });
    const first = show(card, false, { filesChanged: 0 });
    await settle();
    expect(tileSays()[0]).toBe("ready");
    first.unmount();
    show(card, true, { filesChanged: 0 });
    await settle();
    expect(tileSays()).toEqual(pageSays());
    expect(tileSays()[0]).toBe("needs-you");
  });

  it("skipped, it is grey: nothing asks for a decision", async () => {
    show(cardOf(SKIPPED), false);
    await settle();
    expect(tileSays()).toEqual(["quiet", "Can ship. Its review was skipped."]);
  });
});

describe("a project nobody opened says what its page would", () => {
  const closed = async (card: KanbanCard, row: object | null = null) => {
    seedBoard([]);
    useKanban.setState({ byWorkspace: {} });
    useInbox.setState({ feed: { generatedAt: 1, windowDays: 28, events: row ? [row] : [], costRollup: [], eligibilityProof: {} } as never });
    const view = renderUi(<WallWatch />, { fixtures: { wall_read: () => ({ cards: [{ ...card, whole: card, tip: { branchTip: "s1", commitsSinceReview: 0 } }], copies: [] }), claude_review_trust_status: () => ({ folder: "/p/claude-sessions", trusted }) } });
    view.tauri.allowUnhandled();
    await settle();
    await settle();
    return view;
  };
  const says = () => useWallWaits.getState().all!.map((x) => [x.state, x.say]);
  const ROW = { id: "e1", kind: "verify_failed", group: "needs_you", workspaceId: WS, workspaceName: "Lark", cardId: "c1", runId: null, title: "c1", detail: "Rust's own words", url: null, at: 9, seenAt: null, seenEligible: true };
  it.each(CARDS)("%s", async (_, card) => {
    const open = show(card, false);
    await settle();
    const its = tileSays();
    const tips = open.tauri.callsOf("card_review_tip").length;
    open.unmount();
    const view = await closed(card, ROW);
    expect(says()).toEqual([its]);
    expect(view.tauri.callsOf("card_review_tip")).toHaveLength(tips);
  });

  it("when the Inbox hears something newer, its words are there until it is read again", async () => {
    await closed(cardOf(SKIPPED), ROW);
    expect(says()[0][0]).toBe("quiet");
    await act(async () => { useInbox.setState((s) => ({ feed: { ...s.feed!, events: [{ ...ROW, group: "on_hold" } as never] } })); });
    expect(says()).toEqual([["quiet", "Checks failed · Rust's own words"]]);
  });
});

describe("Claude asks to trust the folder of its reviews", () => {
  it("the page says that, and its button opens Claude where the person answers", async () => {
    const view = show(cardOf(ASKS_TRUST), true);
    await settle();
    expect(pageSays()).toEqual(["needs-you", "Claude needs to trust Plyloft's review folder"]);
    expect(now().textContent).not.toContain("No Reviewer was available");
    const lead = now().querySelector<HTMLElement>(".wall-act--main")!;
    expect(lead.textContent).toBe("Open Claude there");
    fireEvent.click(lead);
    const [tile] = useTiles.getState().byWorkspace[WS]!.tiles;
    expect([tile.kind, tile.cwd]).toEqual(["claude", "/p/claude-sessions"]);
    expect(useWallOpen.getState().byWorkspace[WS]).toEqual([tile.id]);
    // Nothing is written in it: the answer is the person's.
    expect(view.tauri.callsOf("pty_write")).toEqual([]);
  });

  it("its other ways stay under the arrow, and once trusted Review again leads", async () => {
    const view = show(cardOf(ASKS_TRUST), true);
    await settle();
    fireEvent.click(within(now()).getByRole("button", { name: /^Other ways/ }));
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent).join()).toContain("Review again");
    view.unmount();
    trusted = true;
    show(cardOf(ASKS_TRUST), true);
    await settle();
    expect(pageSays()).toEqual(["needs-you", "The last commit was not reviewed"]);
    expect(now().textContent).toContain("Claude trusts the review folder now.");
    expect(now().textContent).not.toContain("No Reviewer was available");
    expect(now().querySelector(".wall-act--main")!.textContent).toBe("Review again");
  });
});

describe("the Inbox says what the tile says, and counts only the orange ones", () => {
  const ROW = { id: "e1", kind: "review_needed", group: "needs_you", workspaceId: WS, workspaceName: "Lark", cardId: "c1", runId: null, title: "c1", detail: null, url: null, at: 9, seenAt: null, seenEligible: true };
  const FEED = { generatedAt: 1, windowDays: 28, events: [ROW], costRollup: [], eligibilityProof: {} };
  it.each(CARDS)("%s", async (_, card) => {
    seedBoard([card]);
    useInbox.setState({ feed: FEED as never });
    const view = renderUi(<><Tile /><WallWatch /><InboxPanel /></>, { fixtures: { inbox_feed: FEED, card_review_tip: { branchTip: "s1", commitsSinceReview: 0 }, claude_review_trust_status: () => ({ folder: "/p/claude-sessions", trusted }) } });
    view.tauri.allowUnhandled();
    await settle();
    const [state, said] = tileSays();
    const list = screen.getByRole("group", { name: state === "needs-you" ? "Needs you" : "To look at" });
    expect(list.textContent).toContain(said);
    if (/^(Can|Ready to) ship/.test(said!)) expect(within(list).getByRole("button", { name: "Ship it" })).toBeTruthy();
    // In the Wall's look: its tile's mark, and the project in plain words.
    expect([...list.querySelectorAll(".ux-row .wall-mark")].map((m) => m.classList.contains(`wall-mark--${state}`))).toEqual([true]);
    expect(list.querySelector(".ux-state-dot, .cchip")).toBeNull();
    expect(screen.queryByText(/to look at\.$|needs you[,.]/)).toBeNull();
    const { feed, rows } = needsYouNow(Date.now());
    expect(howManyWait(feed, rows)).toBe(state === "needs-you" ? 1 : 0);
  });

  it("a card of a project that isn't open and can ship is grey too", () => {
    expect(saidByInbox(FEED as never, () => true)[`${WS}:c1`]).toMatchObject({ why: "ship", checked: null });
  });

  it("with the Wall off nothing of it is there", async () => {
    useSettings.setState({ settings: DEFAULT_SETTINGS, loaded: true });
    seedBoard([cardOf(SKIPPED)]);
    useInbox.setState({ feed: FEED as never });
    renderUi(<><WallWatch /><InboxPanel /></>, { fixtures: { inbox_feed: FEED } }).tauri.allowUnhandled();
    await settle();
    expect(screen.getByRole("group", { name: "Needs you" }).textContent).toContain("c1");
    expect(screen.queryByRole("group", { name: "To look at" })).toBeNull();
    const { feed, rows } = needsYouNow(Date.now());
    expect(howManyWait(feed, rows)).toBe(1);
  });
});

it("Ship it on a project that is only on this computer: one sentence, and GitHub a quiet press of its own", async () => {
  show(cardOf(SKIPPED), true);
  await settle();
  expect(now().querySelector(".wall-card-why")!.textContent).toBe("1 file changed. No checks are set up. Ship it adds it to your main branch on this Mac; GitHub doesn't get it.");
  expect(now().textContent).not.toContain("This project is only on this Mac");
  const press = within(now()).getByRole("button", { name: "Connect GitHub first" });
  expect(press.classList.contains("wall-act--quiet")).toBe(true);
  expect(press.closest(".wall-card-note")).toBeTruthy();
});
