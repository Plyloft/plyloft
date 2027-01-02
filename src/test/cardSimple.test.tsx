// Card 3.7: a card opened from the Wall. The sentence is its tile's own, one
// button leads, what changed comes next, and the rest is closed in three rows
// with nothing of today's page missing.
import { tellBrief } from "../store/teamBriefs";
import type { ComponentProps } from "react";
import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CardDetailPanel } from "../components/CardDetailPanel";
import { SimpleNow } from "../components/cardSimple/SimpleNow";
import { useWallItems } from "../hooks/useWallItems";
import { useWallTiles } from "../hooks/useWallTiles";
import { wallSentence, wallStateLine } from "../components/wall";
import type { CardOutcome, FileDiff, KanbanCard } from "../ipc";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useBuilder } from "../store/builderStore";
import { useCardArea } from "../store/cardAreaStore";
import { cardFactsId, useCardFacts } from "../store/cardFactsStore";
import { useKanban } from "../store/kanbanStore";
import { useFixRound } from "../store/fixRoundStore";
import { useTutorialRuntime } from "../store/tutorialStore";
import { useUi, type CenterMode } from "../store/uiStore";
import { useWorkspaces } from "../store/workspaceStore";
import { BOARD_WS, boardCard, seedBoard } from "./boardFixtures";
import { fireEvent, renderUi, screen, waitFor, within } from "./render";

vi.mock("../components/BuilderSession", () => ({ BuilderSession: () => <div data-testid="builder-terminal" /> }));
vi.mock("../components/IntakeConversation", () => ({ IntakeConversation: () => <div data-testid="intake-terminal" /> }));

const outcome: CardOutcome = { filesChanged: 2, verifyConfigured: true, isRecon: false, reconVerdictNegative: false, hasRemote: true };
const file = (path: string, kind: FileDiff["kind"] = "modified"): FileDiff =>
  ({ path, kind, hunks: [{ header: "@@ -1 +1 @@", oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, body: "-old line\n+new line\n" }] });
const FILES = [file("src/pages/SignIn.tsx"), file("src/lib/session.ts", "added")];

const builder = (over: object = {}) => ({ vendor: "claude", bypass: false, startedAt: 5, sessionLost: false, snapshots: [{ n: 1, sha: "s1", at: 8 }], ...over });
const approve = { snapshotN: 1, provider: "codex", degraded: false, status: "done", verdict: "approve", at: 9, findings: [] };
const done = { notes: "Add a sign-in page", columnId: "complete", lastRunStatus: "success", verifyStatus: "passed", worktreePath: "/tmp/ply-test/c1", branchName: "card/c1" };
const CARDS: Record<string, object> = {
  ready: { ...done, builder: builder({ review: approve }) },
  "no review": { ...done, builder: builder() },
  "checks failed": { ...done, verifyStatus: "failed", columnId: "in_progress", builder: builder() },
  "changes requested": { ...done, columnId: "in_progress", builder: builder({ review: { ...approve, verdict: "changes_requested" } }) },
  "session closed": { ...done, columnId: "in_progress", lastRunStatus: null, verifyStatus: null, builder: builder({ snapshots: [], sessionLost: true }) },
  "review failed": { ...done, builder: builder({ review: { ...approve, status: "failed", verdict: undefined, error: "timed out" } }) },
  "pull request closed": { ...done, builder: builder({ review: approve }), prUrl: "https://github.com/o/r/pull/5", pr: { number: 5, state: "closed", closedAt: 5 } },
  "not started": { notes: "Add a sign-in page", columnId: "todo" },
  archived: { ...done, archived: true, builder: builder({ review: approve }) },
};

/** What Plyloft answers the card's page. */
const READ = {
  card_outcome: outcome, card_overlap_check: [], reviewer_list: [], verify_status: null, improvement_proposal_state: null,
  improvement_proposal_trust_stopped: null, ship_pending_release: { release: null, unreadable: null },
  card_review_tip: { branchTip: "s1", commitsSinceReview: 0 },
  card_review_diff: { cardId: "c1", baseBranch: "main", cardBranch: "card/c1", files: FILES, generatedAt: 1 },
};
function open(over: object, { simple = true, files = FILES, workspace = {}, fixtures = {} }: { simple?: boolean; files?: FileDiff[]; workspace?: Parameters<typeof seedBoard>[1]; fixtures?: object } = {}) {
  const card = boardCard("c1", over as Partial<KanbanCard>);
  seedBoard([card], workspace);
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: simple } }, loaded: true });
  useUi.setState({ selectedCardId: { [BOARD_WS]: "c1" }, centerMode: { [BOARD_WS]: "board" }, cardFromWall: simple ? { [BOARD_WS]: "c1" } : {}, cardFrom: simple ? { [BOARD_WS]: { mode: "wall" } } : {}, cardStep: {}, cardDiffOpen: {}, resultSetAside: {} });
  const view = renderUi(<CardDetailPanel workspaceId={BOARD_WS} />, {
    fixtures: {
      ...READ, card_review_diff: { ...READ.card_review_diff, files },
      ...fixtures,
    },
  });
  view.tauri.allowUnhandled();
  return view;
}
const WHAT = { targetBranch: "main", services: [], checks: [{ file: "ci.yml", name: "CI", jobs: ["test"] }], project: null, railwayReadAt: null, changed: 1 };
const OPEN_PR = { number: 5, url: "https://github.com/o/r/pull/5", state: "open", checks: "passing", mergeable: "mergeable", headSha: "s1", checksTotal: 1, checksPassed: 1, checksPending: 0, failingChecks: [], reviewDecision: "none", openedAt: 1, checkedAt: 2 };
const now = () => screen.getByRole("region", { name: "Now" });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const row = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`), expanded: false });
const says = () => now().querySelector(".wall-card-say")!.textContent;

const inMenu = () => {
  fireEvent.click(within(now()).getByRole("button", { name: /^Other ways/ }));
  return screen.getAllByRole("menuitem").map((i) => i.querySelector('[id$="-label"]')?.textContent ?? i.textContent);
};

beforeEach(() => {
  useSettings.setState({ settings: DEFAULT_SETTINGS });
  useFixRound.setState({ rounds: {}, checking: {}, stopped: {} });
  useBuilder.setState({ byCard: {}, selfCheck: {} });
  useCardArea.setState({ asked: {} });
  useCardFacts.setState({ byCard: {} });
});

/** States whose page of today says more than its state. */
const LOCAL = { worktreeBase: { source: "localAhead", commit: "abc", refName: "main" } };
const WARNED: Record<string, [object, Parameters<typeof open>[1]]> = {
  ...Object.fromEntries(Object.entries(CARDS).map(([name, over]) => [name, [over, {}]])),
  "from this Mac": [{ ...CARDS.ready, ...LOCAL }, { fixtures: { card_local_base_commits: { target: "main", count: 2, subjects: ["a", "b"] } } }],
  overlap: [CARDS.ready, { fixtures: { card_overlap_check: [{ kind: "local_card", otherId: "c2", otherTitle: "Other", files: ["src/lib/session.ts"] }] } }],
  behind: [CARDS.ready, { fixtures: { cards_target_sync: { target: "main", cards: { c1: { behind: 3, conflict: false, merging: false } } } } }],
  "merge asked": [{ ...CARDS.ready, reviewStatus: "merged", prUrl: OPEN_PR.url, pr: { ...OPEN_PR, checks: "pending", checksPassed: 0, checksPending: 1 } }, { fixtures: { deploy_what_changes: WHAT } }],
  merge: [{ ...CARDS.ready, reviewStatus: "merged", prUrl: OPEN_PR.url, pr: OPEN_PR }, { fixtures: { deploy_what_changes: WHAT } }],
};

describe("a card opened from the Wall", () => {
  it("says what its tile says, whatever its state", async () => {
    for (const [name, over] of Object.entries(CARDS)) {
      if (["not started", "archived"].includes(name)) continue;
      const view = open(over);
      let tile = "";
      function Tile() {
        const [t] = useWallTiles(useWallItems(Date.now(), {}, BOARD_WS), Date.now());
        tile = t ? (wallSentence(t.tile) ?? wallStateLine(t.tile)) : "";
        return null;
      }
      const wall = renderUi(<Tile />);
      await settle();
      expect(tile, name).not.toBe("");
      expect(says(), name).toBe(tile);
      wall.unmount();
      view.unmount();
    }
  });

  it("the line under the sentence says only what is new, and all of what Ship it does", async () => {
    const lines: Record<string, string> = { ready: "2 files changed. ", "no review": "2 files changed. Checks passed. " };
    for (const [name, line] of Object.entries(lines)) {
      const view = open(CARDS[name]);
      await settle();
      expect(now().querySelector(".wall-card-why")!.textContent, name).toBe(`${line}Ship it puts it on GitHub as a pull request and merges it with your main branch once GitHub's checks pass.`);
      view.unmount();
    }
    open(CARDS.ready, { simple: false });
    await settle();
    expect(now().textContent).toContain("2 files changed. Checks passed and the Reviewer approved it. Ship it puts it");
  });

  it("which version of the brief to keep is asked at the top, and nothing else is black", async () => {
    open({ ...CARDS.ready, ghIssueNumber: 7, editConflicts: [{ part: "brief", theirs: "Add a login page" }] }, { workspace: { kanbanSyncMode: "githubIssues" } });
    await settle();
    expect(says()).toBe("The brief changed on GitHub. Choose which version to keep.");
    const notices = document.querySelectorAll("[data-ply-edit-conflict]");
    expect(notices).toHaveLength(1);
    expect(notices[0].closest(".ux-card-body")).toBeNull();
    expect(now().querySelector(".wall-act--main")).toBeNull();
    expect(within(now()).getByRole("button", { name: "Ship it" })).toBeTruthy();
  });

  it("one button leads, and it is black only when the decision is the person's", async () => {
    const leads: Record<string, [string, boolean]> = {
      ready: ["Ship it", true], "checks failed": ["Ask the Builder to fix them", true], "session closed": ["Start build", true], archived: ["View history", false],
    };
    for (const [name, [label, black]] of Object.entries(leads)) {
      const view = open(CARDS[name]);
      await settle();
      const main = now().querySelector<HTMLElement>("[data-ply-primary-action-id]")!;
      expect([main.textContent, main.classList.contains("wall-act--main")], name).toEqual([label, black]);
      expect(document.querySelectorAll('.wall-act--main[data-ply-primary-action-id], .cbtn--accent').length, name).toBeLessThanOrEqual(1);
      view.unmount();
    }
  });

  it("checks that failed go to the Builder, and what failed is under the arrow", async () => {
    open(CARDS["checks failed"]);
    await settle();
    fireEvent.click(within(now()).getByRole("button", { name: /^Other ways/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^See what failed/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: /^Checks/, expanded: true })).toBeTruthy());
  });

  it("says what failed as its tile does, and no longer once a new round goes on", async () => {
    const run = { verifyRunId: "r", status: "failed", endedAt: 9, steps: [{ kind: "script:t.sh", passed: false, elapsedMs: 1, reason: "test notes::prints_well ... FAILED" }] };
    open({ ...CARDS["checks failed"], verifyHistory: [run], builder: builder({ ptyId: "pty1" }) });
    await settle();
    expect(within(now()).getByText("“prints well” didn’t pass")).toBeTruthy();
    const lead = now().querySelector<HTMLElement>("[data-ply-primary-action-id]")!;
    act(() => lead.focus());
    act(() => useBuilder.setState({ byCard: { c1: { ptyId: "pty1", vendor: "claude", startedAt: 1, pending: [] } }, selfCheck: { c1: { workspaceId: BOARD_WS, startedAt: 1, deliveredAt: 2, message: "m", token: "t" } } } as never));
    expect(now().getAttribute("data-ply-rule")).toBe("finishing");
    expect(within(now()).queryByText("“prints well” didn’t pass")).toBeNull();
    // The press went away with the keyboard on it.
    expect(document.activeElement).toBe(now().querySelector(".wall-card-say"));
  });

  it("the three rows are closed, say how things are, and open what they hold", async () => {
    open(CARDS["no review"]);
    await settle();
    expect(says()).toBe("Can ship. Its review was skipped.");
    expect(row("Checks").textContent).toBe("ChecksPassed · review skipped");
    expect(row("Pull request").textContent).toBe("Pull requestNone yet");
    const review = document.querySelector('[data-ply-card-section="outcome"]')!;
    expect(review.hasAttribute("inert")).toBe(true);
    fireEvent.click(row("Checks"));
    expect(review.hasAttribute("inert")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /^Checks/, expanded: true }));
    expect(review.hasAttribute("inert")).toBe(true);
    fireEvent.click(row("Details"));
    for (const label of ["Open the Builder", "Ask about this card", "Archive", "Delete card…"]) expect(screen.getAllByRole("button", { name: label })[0]).toBeTruthy();
  });

  it("a new verdict doesn't open a row by itself", async () => {
    open(CARDS["changes requested"]);
    await settle();
    expect(says()).toBe("Reviewer requests changes");
    expect(row("Checks").textContent).toBe("ChecksPassed · changes requested");
  });

  it("what changed: the files, one beside, and back to its row; none, no block", async () => {
    const view = open(CARDS.ready);
    const list = await screen.findByRole("list", { name: "What changed" });
    expect(within(list).getAllByRole("button").map((b) => b.title)).toEqual(["src/pages/SignIn.tsx", "src/lib/session.ts"]);
    // The page takes the keyboard to its sentence as it opens.
    await settle();
    const first = within(list).getAllByRole("button")[0];
    fireEvent.click(first);
    const beside = await screen.findByRole("complementary", { name: "SignIn.tsx" });
    await waitFor(() => expect(beside.textContent).toContain("new line"));
    expect(beside.contains(document.activeElement), document.activeElement?.outerHTML.slice(0, 200)).toBe(true);
    fireEvent.keyDown(beside, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("complementary")).toBeNull());
    expect(document.activeElement).toBe(within(list).getAllByRole("button")[0]);
    // The card is still open: that Escape was the file's.
    expect(useUi.getState().selectedCardId[BOARD_WS]).toBe("c1");
    view.unmount();

    open(CARDS.ready, { files: [] });
    await settle();
    expect(screen.queryByText("What changed")).toBeNull();
  });

  it("many files: the first eight, then all", async () => {
    open(CARDS.ready, { files: Array.from({ length: 23 }, (_, i) => file(`src/f${i}.ts`)) });
    const list = await screen.findByRole("list", { name: "What changed" });
    expect(within(list).getAllByRole("button")).toHaveLength(8);
    fireEvent.click(screen.getByRole("button", { name: "Show all 23" }));
    expect(within(list).getAllByRole("button")).toHaveLength(23);
  });

  it("Not right… stands beside What changed only where the card offers it", async () => {
    const offered: Record<string, boolean> = { ready: true, "no review": true, "changes requested": false, archived: false };
    for (const [name, yes] of Object.entries(offered)) {
      const view = open(CARDS[name]);
      await settle();
      expect(screen.queryByRole("button", { name: "Not right…" }) !== null, name).toBe(yes);
      view.unmount();
    }
  });

  it("Stop, while Plyloft checks a fix by itself, never leads and never goes missing", async () => {
    for (const name of ["checks failed", "ready"]) {
      const over = { ...CARDS[name], builder: { ...(CARDS[name] as { builder: object }).builder, ptyId: "pty1" } };
      for (const simple of [false, true]) {
        useFixRound.setState({ checking: { c1: { since: 1, snapshots: 1 } } });
        useBuilder.setState({ byCard: { c1: { ptyId: "pty1", vendor: "claude", startedAt: 1, pending: [] } } as never, selfCheck: { c1: { workspaceId: BOARD_WS, startedAt: 1, deliveredAt: null, message: "m", token: "t" } } });
        const view = open(over, { simple });
        await settle();
        expect(now().getAttribute("data-ply-rule"), name).toBe("finishing");
        if (!simple) expect(within(now()).getByRole("button", { name: "Stop" })).toBeTruthy();
        else {
          expect(now().querySelector("[data-ply-primary-action-id]"), name).toBeNull();
          const stop = within(now()).getByRole("button", { name: "Stop" });
          expect([stop.classList.contains("wall-act--main"), stop.hasAttribute("data-ply-primary-action-id")], name).toEqual([false, false]);
        }
        expect(screen.queryByRole("button", { name: "Not right…" }), name).toBeNull();
        expect(screen.queryAllByRole("button", { name: /^(Ask the Builder to fix|Fix with the Builder)/ }), name).toHaveLength(0);
        view.unmount();
      }
    }
  });

  it("while it checks the work: what happens now, once, and Stop; the rest is a press away", async () => {
    const over = { ...CARDS["checks failed"], builder: builder({ ptyId: "pty1" }) };
    useFixRound.setState({ checking: { c1: { since: 1, snapshots: 1 } } });
    useBuilder.setState({ byCard: { c1: { ptyId: "pty1", vendor: "claude", startedAt: 1, pending: [] } }, selfCheck: { c1: { workspaceId: BOARD_WS, startedAt: 1, deliveredAt: 2, message: "m", token: "t" } } } as never);
    open(over);
    await settle();
    expect(now().querySelector(".wall-card-why")!.textContent).toBe("Claude is re-reading its work. Plyloft tells you when it's done.");
    expect(within(now()).getAllByRole("button").map((b) => b.textContent)).toEqual(["Stop", ""]);
    // Without the Reviewer can't be pressed now, so it isn't offered.
    expect(inMenu()).toEqual(["Try it"]);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    const checks = row("Checks");
    expect(checks.textContent).toContain("Next");
    expect(checks.textContent).not.toContain("Failed");
    fireEvent.click(checks);
    await settle();
    expect(document.querySelector('[data-ply-card-section="outcome"]')!.textContent).toMatch(/failed/i);
    expect(document.body.textContent).not.toContain("so Plyloft started Finish and check");
    fireEvent.click(row("Details"));
    expect(document.body.textContent).toContain("Claude finished, so Plyloft started Finish and check");
    // Pressed by the person: nothing to stop, and no press that says the work again.
    act(() => useFixRound.setState({ checking: {} }));
    expect(now().getAttribute("data-ply-rule")).toBe("finishing");
    expect(within(now()).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Other ways"]);
  });

  it("a start from changes that only this Mac has is said with everything closed", async () => {
    open({ ...CARDS.ready, worktreeBase: { source: "localAhead", commit: "abc", refName: "main" } }, { fixtures: { card_local_base_commits: { target: "main", count: 2, subjects: ["a", "b"] } } });
    const line = await screen.findByText(/^Started from main on this Mac, which has 2 changes/);
    expect(now().querySelector(".wall-card-why")!.contains(line)).toBe(true);
    fireEvent.click(row("Details"));
    expect(screen.getAllByText(/^Started from main/)).toHaveLength(1);
  });

  it("a press that has to ask the area opens where it is chosen", async () => {
    open(CARDS["changes requested"]);
    await settle();
    act(() => useCardArea.setState({ asked: { c1: 1 } as never }));
    await settle();
    expect(screen.getByRole("button", { name: /^Details/, expanded: true })).toBeTruthy();
    expect(document.querySelector("[id='card-pickers-c1']")).not.toBeNull();
  });

  it("where its pull request is, step by step, stands in its row", async () => {
    open({ ...CARDS.ready, reviewStatus: "merged", prUrl: OPEN_PR.url, pr: { ...OPEN_PR, checks: "pending", checksPassed: 0, checksPending: 1 } });
    await settle();
    expect(now().textContent).toContain("waiting for checks");
    expect(document.querySelector("[data-ply-delivery-path]")).toBeNull();
    fireEvent.click(row("Pull request"));
    await settle();
    expect(document.querySelector("[data-ply-delivery-path]")!.textContent).toContain("checks 0 of 1");
  });

  it("where Merge leads, what it updates is said beside it; elsewhere in Pull request", async () => {
    const pr = OPEN_PR;
    const what = { deploy_what_changes: WHAT };
    const view = open({ ...CARDS.ready, reviewStatus: "merged", prUrl: OPEN_PR.url, pr }, { fixtures: what });
    await settle();
    expect(now().querySelector("[data-ply-primary-action-id]")!.getAttribute("data-ply-primary-action-id")).toMatch(/^pr-merge/);
    expect(now().querySelector("[data-ply-when-it-merges]")).not.toBeNull();
    fireEvent.click(row("Pull request"));
    await settle();
    expect(document.querySelectorAll("[data-ply-when-it-merges]")).toHaveLength(1);
    view.unmount();
    open({ ...CARDS.ready, reviewStatus: "merged", prUrl: OPEN_PR.url, pr: { ...pr, checks: "pending" } }, { fixtures: what });
    await settle();
    expect(document.querySelector("[data-ply-when-it-merges]")).toBeNull();
    fireEvent.click(row("Pull request"));
    await settle();
    expect(document.querySelectorAll("[data-ply-when-it-merges]")).toHaveLength(1);
  });

  it("from the Board, the Inbox or Search it is the same page, and Escape goes back there", async () => {
    for (const [from, crumb] of [["board", "Board"], ["inbox", "Inbox"], ["terminals", "Terminals"]] as const) {
      const view = open(CARDS.ready);
      act(() => {
        useUi.getState().selectCard(BOARD_WS, null);
        useUi.getState().setCenterMode(BOARD_WS, from);
        useUi.getState().selectCard(BOARD_WS, "c1");
      });
      await settle();
      expect(document.querySelector(".ux-card-page--simple"), from).not.toBeNull();
      expect(screen.getByRole("button", { name: crumb })).toBeTruthy();
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect([useUi.getState().selectedCardId[BOARD_WS], useUi.getState().centerMode[BOARD_WS]], from).toEqual([null, from]);
      view.unmount();
    }
  });

  it("files that can't be read say so", async () => {
    open(CARDS.ready, { fixtures: { card_review_diff: () => { throw new Error("no git"); } } });
    expect(await screen.findByText("Plyloft couldn’t read what changed.")).toBeTruthy();
  });

  it("Escape on or in an open row closes that row first, and the card at the next one", async () => {
    for (const [name, inside] of [["Details", "Ask about this card"], ["Checks", "See the changes"]] as const) {
      const view = open(CARDS.ready);
      await settle();
      const press = screen.getByRole("button", { name: new RegExp(`^${name}`), expanded: false });
      fireEvent.click(press);
      await settle();
      const within_ = screen.getAllByRole("button", { name: inside })[0];
      act(() => within_.focus());
      fireEvent.keyDown(within_, { key: "Escape" });
      expect(press.getAttribute("aria-expanded"), name).toBe("false");
      expect(document.activeElement, name).toBe(press);
      expect(useUi.getState().selectedCardId[BOARD_WS], name).toBe("c1");
      fireEvent.keyDown(press, { key: "Escape" });
      expect(useUi.getState().selectedCardId[BOARD_WS], name).toBeNull();
      view.unmount();
    }
    // Above the rows, an open one below keeps nothing back.
    open(CARDS.ready);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: /^Details/, expanded: false }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Ship it" }), { key: "Escape" });
    expect(useUi.getState().selectedCardId[BOARD_WS]).toBeNull();
  });

  it("Escape goes back to the Wall", async () => {
    open(CARDS.ready);
    await settle();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect([useUi.getState().selectedCardId[BOARD_WS], useUi.getState().centerMode[BOARD_WS]]).toEqual([null, "wall"]);
  });
});

it("an error with no way on of its own keeps the state's other ways", () => {
  const ways = [{ label: "Pull request only", onSelect: vi.fn() }];
  const error = { title: "It didn't go", name: "It didn't go.", line: "Nothing changed.", primary: null, onAction: vi.fn() };
  const props = { tile: { name: "c1", state: "needs-you", reason: { kind: "card", text: "Ready" } }, state: "ready-to-ship", rule: "base", label: "Ready", actionId: "ship", actionLabel: "Ship it", helper: "", tone: "accent", onAction: vi.fn(), variants: ways };
  const { rerender } = renderUi(<SimpleNow {...(props as unknown as ComponentProps<typeof SimpleNow>)} error={error} />);
  expect(inMenu()).toEqual(["Pull request only", "Dismiss"]);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  rerender(<SimpleNow {...(props as unknown as ComponentProps<typeof SimpleNow>)} error={{ ...error, primary: { id: "again", label: "Try again" } }} />);
  expect(inMenu()).toEqual(["Dismiss"]);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  // What its press waits for is asked beside the error, not after Dismiss.
  const note = <p>Which account?</p>;
  rerender(<SimpleNow {...(props as unknown as ComponentProps<typeof SimpleNow>)} error={error} note={note} />);
  expect(screen.queryByText("Which account?")).toBeNull();
  rerender(<SimpleNow {...(props as unknown as ComponentProps<typeof SimpleNow>)} error={error} note={note} noteAsks />);
  expect(screen.getByText("Which account?")).toBeTruthy();
  rerender(<SimpleNow {...(props as unknown as ComponentProps<typeof SimpleNow>)} rule="claimed" actionLabel="Start build" />);
  expect(now().querySelector("[aria-live]")!.textContent).toMatch(/\. Start build asks before you claim it too\.$/);
});

/** Every press on the page, with its menus open. */
async function presses(): Promise<Set<string>> {
  const out = new Set<string>();
  const take = (root: ParentNode, q: string) => root.querySelectorAll(q).forEach((b) => {
    const label = (b.querySelector('[id$="-label"], .wall-row-text > span')?.textContent ?? b.getAttribute("aria-label") ?? b.querySelector('.ux-menu-item-label [id$="-label"], .ux-menu-item-label')?.textContent ?? b.textContent ?? "").trim();
    if (label) out.add(label);
  });
  take(document, "button, a[href], .wall-card-actions h3");
  for (const b of [...document.querySelectorAll<HTMLElement>('[aria-haspopup="menu"]:not(:disabled)')]) {
    fireEvent.click(b);
    take(document, '[role^="menuitem"], [role="menu"] [role="group"] > :first-child');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  }
  return out;
}

it("no action of today's page is missing from the simple one", async () => {
  // Said by a row or by the list of files now; the way back is the Wall.
  const replaced = /^(Board|See the changes|Hide the changes|Read the review|More for this card|Hide|Other ways: .*|Not right|Fix with the Builder)$/;
  const missing: string[] = [];
  for (const [name, over] of Object.entries(CARDS)) {
    let view = open(over, { simple: false });
    await settle();
    const today = await presses();
    view.unmount();
    view = open(over);
    await settle();
    for (const b of [...document.querySelectorAll<HTMLElement>(".wall-card-row > button")]) if (b.getAttribute("aria-expanded") === "false" && !/^Pull/.test(b.textContent!)) fireEvent.click(b);
    await settle();
    const simple = await presses();
    missing.push(...[...today].filter((label) => !simple.has(label) && !replaced.test(label)).map((label) => `${name}: ${label}`));
    view.unmount();
  }
  expect(missing).toEqual([]);
});
/** What the page says without a press, line by line; the Review apart. */
function said(): { page: string[]; review: string[] } {
  const out = { page: [] as string[], review: [] as string[] };
  const closed = document.querySelector('[data-card-row="else"]:not([data-open])');
  document.querySelectorAll('.ux-card-stack p, .ux-card-stack [role="note"], .ux-card-stack [role="alert"], .ux-card-stack [role="status"], .ux-card-stack .ux-card-session-note, .wall-card-why').forEach((el) => {
    if (el.closest("[inert], [hidden], .ux-sr-only, .sr-only, .wall-unseen, details:not([open])")) return;
    if (closed && closed.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) return;
    const text = el.textContent!.replace(/\s+/g, " ").trim();
    if (text) out[el.closest('[data-ply-card-section="outcome"]') ? "review" : "page"].push(text);
  });
  return out;
}
/** Said by the sentence above it, in the tile's words. */
const SAID_BY: [today: RegExp, sentence: RegExp][] = [
  [/^Ready to ship$/, /^(Ready to ship|Can ship)/],
  [/Checks passed and the Reviewer approved it\. (?=Ship it)/, /Checks and review passed\.$/],
  [/^The checks failed\.$/, /^Checks failed$/],
  [/^Ready to start$/, /^Ended$/],
];

it("no warning of today's page is missing from the simple one", async () => {
  const missing: string[] = [];
  for (const [name, [over, how]] of Object.entries(WARNED)) {
    let view = open(over, { ...how, simple: false });
    await settle();
    const today = said();
    view.unmount();
    view = open(over, how);
    await settle();
    const simple = said().page.join("\n");
    const left = (line: string) => SAID_BY.reduce((text, [today, by]) => (by.test(says()!) ? text.replace(today, "") : text), line.replace("its ⋯ menu", "Details"));
    let gone = today.page.filter((line) => !simple.includes(left(line)));
    // What a merge updates, where merging isn't the press: in Pull request.
    const request = document.querySelector<HTMLElement>('[data-card-row="request"] button');
    if (gone.length > 0 && request) {
      fireEvent.click(request);
      await settle();
      const there = document.querySelector("[data-ply-when-it-merges]")?.textContent ?? "";
      gone = gone.filter((line) => !there.includes(line));
      fireEvent.click(request);
    }
    missing.push(...gone.map((line) => `${name}: ${line}`));
    // The Review's own lines wait in its row, one press away.
    const checks = document.querySelector<HTMLElement>('[data-card-row="checks"] button');
    if (today.review.length > 0 && checks) {
      if (checks.getAttribute("aria-expanded") === "false") fireEvent.click(checks);
      const review = said().review.join("\n");
      missing.push(...today.review.filter((line) => !review.includes(line)).map((line) => `${name}, Checks: ${line}`));
    } else if (today.review.length) missing.push(`${name}: no Checks row`);
    view.unmount();
  }
  expect(missing).toEqual([]);
});
describe("a ship that failed", () => {
  const FAILED = "Ship didn't go through";
  const tileSays = () => {
    let tile = "";
    function Tile() {
      const [t] = useWallTiles(useWallItems(Date.now(), {}, BOARD_WS), Date.now());
      tile = t ? (wallSentence(t.tile) ?? wallStateLine(t.tile)) : "";
      return null;
    }
    renderUi(<Tile />).unmount();
    return tile;
  };
  const fails = { workspace: { shipVia: "local" as const }, fixtures: { card_ship: () => { throw new Error("the disk is full"); } } };
  /** Shipped, and back on the Wall. */
  async function failed() {
    const view = open(CARDS.ready, fails);
    await settle();
    fireEvent.click(within(now()).getByRole("button", { name: "Ship it" }));
    await settle();
    expect(now().querySelector('[data-ply-primary-action-id="retry"]')).not.toBeNull();
    const why = now().querySelector(".wall-card-why")!.textContent!;
    view.unmount();
    return why;
  }
  const again = async () => {
    const view = renderUi(<CardDetailPanel workspaceId={BOARD_WS} />, { fixtures: { ...READ, ...fails.fixtures } });
    view.tauri.allowUnhandled();
    await settle();
    return view;
  };
  const change = (over: object) =>
    act(() => useKanban.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [BOARD_WS]: { ...s.byWorkspace[BOARD_WS], cards: s.byWorkspace[BOARD_WS].cards.map((c) => ({ ...c, ...over })) } } })));

  it("stays on the tile and on the page, why and Try again with it, until dismissed", async () => {
    const why = await failed();
    expect(tileSays()).toBe(FAILED);
    const page = await again();
    expect(now().querySelector(".wall-card-why")!.textContent).toBe(why);
    const calls = () => page.tauri.callsOf("card_ship").length;
    const before = calls();
    fireEvent.click(now().querySelector('[data-ply-primary-action-id="retry"]')!);
    await settle();
    expect(calls()).toBe(before + 1);
    expect(page.tauri.callsOf("card_ship").slice(-1)[0].args).toMatchObject({ mode: "ship_it" });
    expect(tileSays()).toBe(FAILED);
    fireEvent.click(within(now()).getByRole("button", { name: /^Other ways/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Dismiss" }));
    await settle();
    page.unmount();
    expect(tileSays()).toBe("Ready to ship");
    await again();
    expect(now().querySelector('[data-ply-primary-action-id="ship"]')).not.toBeNull();
  });

  it("goes when the card changes, open or not", async () => {
    await failed();
    change({ builder: builder({ review: { ...approve, at: 99 } }) });
    expect(tileSays()).toBe("Ready to ship");
    await again();
    expect(now().querySelector('[data-ply-primary-action-id="retry"]')).toBeNull();
  });

  it("is kept also when it fails with the page closed", async () => {
    let fail = () => {};
    const view = open(CARDS.ready, { workspace: fails.workspace, fixtures: { card_ship: () => new Promise((_, no) => { fail = () => no(new Error("the disk is full")); }) } });
    await settle();
    fireEvent.click(within(now()).getByRole("button", { name: "Ship it" }));
    await settle();
    view.unmount();
    await act(async () => fail());
    await settle();
    expect(tileSays()).toBe(FAILED);
  });

  /** The same page, on another card: it isn't unmounted in between. */
  const show = async (id: string) => {
    act(() => useUi.setState({ selectedCardId: { [BOARD_WS]: id }, cardFromWall: { [BOARD_WS]: id } }));
    await settle();
  };
  const addSecond = () =>
    act(() => useKanban.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [BOARD_WS]: { ...s.byWorkspace[BOARD_WS], cards: [...s.byWorkspace[BOARD_WS].cards, boardCard("c2", CARDS.ready as Partial<KanbanCard>)] } } })));
  const leads = () => now().querySelector("[data-ply-primary-action-id]")!;

  it("two that failed are each said on their own page, going from one to the other", async () => {
    let n = 0;
    open(CARDS.ready, { workspace: fails.workspace, fixtures: { card_ship: () => { throw new Error(`disk ${++n} is full`); } } });
    addSecond();
    for (const id of ["c1", "c2"]) {
      await show(id);
      fireEvent.click(within(now()).getByRole("button", { name: "Ship it" }));
      await settle();
    }
    for (const [id, disk] of [["c1", "disk 1"], ["c2", "disk 2"], ["c1", "disk 1"]]) {
      await show(id);
      expect(leads().textContent).toBe("Try again");
      expect(now().textContent).toContain(disk);
    }
  });

  it("one that fails while the page shows another card leaves the same way on", async () => {
    const says = async (why: string, elsewhere: boolean) => {
      useCardFacts.setState({ byCard: {} });
      let fail = () => {};
      const view = open({ ...CARDS.ready, worktreeBase: { source: "origin", commit: "abc", refName: "main", originSlug: "o/r" } }, {
        workspace: { shipNoticeSeen: true },
        fixtures: { card_ship: () => new Promise((_, no) => { fail = () => no(new Error(why)); }) },
      });
      addSecond();
      await settle();
      const before = view.tauri.callsOf("card_ship").length;
      fireEvent.click(within(now()).getByRole("button", { name: "Ship it" }));
      await waitFor(() => expect(view.tauri.callsOf("card_ship")).toHaveLength(before + 1));
      if (elsewhere) await show("c2");
      await act(async () => fail());
      await settle();
      if (elsewhere) expect(leads().getAttribute("data-ply-primary-action-id")).toBe("ship");
      await show("c1");
      const said = [now().querySelector(".wall-card-say")!.textContent, now().querySelector(".wall-card-why")!.textContent, leads().textContent, leads().getAttribute("data-ply-primary-action-id"), useCardFacts.getState().byCard[cardFactsId(BOARD_WS, "c1")]?.kept?.press];
      view.unmount();
      return said;
    };
    const pushed = await says("opening the pull request failed: HTTP 502", false);
    expect(pushed.slice(2)).toEqual(["Open the pull request", expect.any(String), "pr-open:ship-it"]);
    expect(await says("opening the pull request failed: HTTP 502", true)).toEqual(pushed);
    const refused = await says("HTTP 403: Resource not accessible", false);
    expect(await says("HTTP 403: Resource not accessible", true)).toEqual(refused);
  });
});
it("says at its foot how the project's team is, while there is one", async () => {
  open(CARDS.ready);
  await settle();
  const foot = () => document.querySelector("[data-ply-team-foot]");
  expect(foot()).toBeNull();
  act(() => tellBrief(BOARD_WS, "r", { key: "r", name: "Calendar", head: "2 tasks are under way.", mark: "working", news: null, rows: [], tiles: [] }));
  expect(foot()!.querySelector("p")!.textContent).toBe("2 tasks are under way.");
  act(() => tellBrief(BOARD_WS, "r", null));
  expect(foot()).toBeNull();
});
it("a tour goes over the same page, with Details open, where its places are", async () => {
  open(CARDS.ready);
  await settle();
  expect(document.querySelector('[data-ply-tour="card-tab-chat"]')).toBeNull();
  act(() => useTutorialRuntime.setState({ panelOpen: true }));
  expect(document.querySelector(".ux-card-page--simple")).not.toBeNull();
  for (const place of ["card-primary", "card-more", "card-tab-chat", "card-review", "card-try-it"]) expect(document.querySelectorAll(`[data-ply-tour="${place}"]`), place).toHaveLength(1);
  // It closes as any row does.
  fireEvent.click(screen.getByRole("button", { name: /^Details/, expanded: true }));
  expect(document.querySelector('[data-ply-tour="card-tab-chat"]')).toBeNull();
  act(() => useTutorialRuntime.setState({ panelOpen: false }));
});

it("a card not built yet has the tour's places too", async () => {
  open({ columnId: "todo", notes: "A sign-in page" });
  await settle();
  const plan = document.querySelectorAll('[data-ply-tour="card-plan-two-ais"]');
  expect(plan).toHaveLength(1);
  expect(plan[0].getAttribute("aria-label")).toBe("Other ways: Start build");
  expect(document.querySelectorAll('[data-ply-tour="card-brief"]')).toHaveLength(1);
});

it("closed or open, simple or full, the card's sections are the same elements", async () => {
  open({ ...CARDS.ready, columnId: "in_progress" });
  await settle();
  const all = () => [...document.querySelectorAll("[data-ply-card-section]")];
  const before = all();
  expect(before.length).toBeGreaterThan(1);
  fireEvent.click(row("Details"));
  act(() => useSettings.setState({ settings: DEFAULT_SETTINGS }));
  await settle();
  expect(before.every((el) => el.isConnected)).toBe(true);
});

it("with the Wall off a card is today's page", async () => {
  const view = open(CARDS.ready, { simple: false });
  await settle();
  const today = document.body.innerHTML;
  expect(today).not.toMatch(/wall-card-|page--simple|What changed/);
  expect(view.tauri.callsOf("card_review_diff").length).toBeLessThanOrEqual(1);
  view.unmount();
  open(CARDS.ready);
  act(() => useSettings.setState({ settings: DEFAULT_SETTINGS }));
  // The switch alone decides, also where the way back is still kept.
  act(() => useUi.setState({ cardFromWall: { [BOARD_WS]: "c1" } }));
  await settle();
  expect(document.querySelector(".ux-card-page--simple, .wall-card-row, .wall-card-say")).toBeNull();
});

it.each(["wall", "inbox", "terminals"] as const)("left open while the %s is shown, the card has the keyboard again when it is back", async (other) => {
  act(() => useWorkspaces.setState({ activeId: BOARD_WS }));
  open({ title: "Write the welcome text", notes: "brief" });
  const onState = () => expect(document.activeElement?.closest("[data-ply-state-headline]")).toBeTruthy();
  await waitFor(onState);
  const go = (mode: CenterMode) => act(() => useUi.setState({ centerMode: { [BOARD_WS]: mode } }));
  // A press of the mouse in the sidebar leaves it nowhere (WebKit).
  go(other);
  (document.activeElement as HTMLElement).blur();
  await settle();
  expect(document.activeElement).toBe(document.body);
  go("board");
  await waitFor(onState);
  // With somebody else it stays there.
  go(other);
  const its = screen.getAllByRole("button")[0];
  act(() => its.focus());
  go("board");
  await settle();
  expect(document.activeElement).toBe(its);
});

it.each([true, false])("the same card opened again has the keyboard on its state (from the Wall: %s)", async (simple) => {
  open({ title: "Write the welcome text", notes: "brief" }, { simple });
  await waitFor(() => expect(document.activeElement?.closest("[data-ply-state-headline]")).toBeTruthy());
  const state = document.activeElement;
  const select = (id: string | null) => act(() => useUi.setState({ selectedCardId: { [BOARD_WS]: id } }));
  // Closed, the page is kept, and the keyboard goes elsewhere.
  select(null);
  (document.activeElement as HTMLElement).blur();
  await settle();
  expect(document.activeElement).toBe(document.body);
  select("c1");
  await waitFor(() => expect(document.activeElement).toBe(state));
});
