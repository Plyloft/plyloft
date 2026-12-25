// 1.184.2 with the line of card checks: the checks wait their turn, run and
// end while the session asks something. Nothing is typed meanwhile, the card
// says the question, and what waited goes in once when the prompt is back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cardLiveFrom, cardLiveSourcesNow } from "../hooks/useCardLive";
import { BuilderRunStep } from "../components/BuilderRunStep";
import type { KanbanCard, VerifyStateOut } from "../ipc";
import { presentCard } from "../lib/cardPresentation";
import { TRUST_LABEL as TRUST_HEADLINE } from "../lib/trustQuestion";
import { useBuilder } from "../store/builderStore";
import { useKanban } from "../store/kanbanStore";
import { resetVerifyForTests, useVerify } from "../store/verifyStore";
import { BOARD_WS, boardCard, seedBoard } from "./boardFixtures";
import questions from "./fixtures/agentQuestions.json";
import { boxOf } from "./freeBox";
import { act, renderUi } from "./render";
import { tauri } from "./tauri";

// No terminal on the page: its scan of an empty screen would speak here.
vi.mock("../components/BuilderSession", async (original) => ({
  ...(await original<typeof import("../components/BuilderSession")>()),
  BuilderSession: () => null,
}));

const typed = () =>
  tauri()
    .callsOf("pty_write")
    .map((c) => new TextDecoder().decode(new Uint8Array(c.args.data as number[])));
const trust = questions.screens.find((q) => q.name === "claude: trust this repository, as drawn")!.rows;

let card: KanbanCard;
/** The card as saved and its job as the backend has it. */
function checks(verifyStatus: KanbanCard["verifyStatus"], state: VerifyStateOut) {
  card = { ...card, verifyStatus };
  tauri().fixture("kanban_load", () => [card]);
  const status = { verifyRunId: "v1", workspaceId: BOARD_WS, cardId: "c1", state, steps: [] };
  tauri().fixture("verify_status", () => status);
  tauri().fixture("verify_list_inflight", () => (state.kind === "queued" || state.kind === "running" ? [status] : []));
}
const now = () => {
  const c = useKanban.getState().byWorkspace[BOARD_WS]!.cards[0];
  return presentCard(c, cardLiveFrom(cardLiveSourcesNow(), c));
};
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  tauri().allowUnhandled();
  tauri().fixture("pty_write", null);
});
afterEach(() => {
  resetVerifyForTests();
  vi.useRealTimers();
});

describe("checks that wait in line and end while the session asks", () => {
  it("type nothing into the question, and the message goes in once after it", async () => {
    card = boardCard("c1", {
      title: "Tidy the header",
      notes: "x",
      columnId: "in_progress",
      lastRunStatus: "success",
      worktreePath: "/w/c1",
      builder: { vendor: "claude", ptyId: "pty1", bypass: false, sessionLost: false, startedAt: 1, snapshots: [{ n: 1, sha: "aaaaaaaa1", at: 2 }] },
    });
    checks("queued", { kind: "queued", position: 1 });
    seedBoard([card]);
    tauri().fixture("builder_box_read", boxOf("claude", trust));
    tauri().fixture("builder_done", () => ({
      snapshot: { n: 1, sha: "aaaaaaaa1", at: 10 },
      newSnapshot: true,
      reselected: false,
      reviewOverridden: false,
      changesRequested: false,
      snapshotVerified: false,
      reviewWaitingOn: null,
      waitingDropped: false,
      waitingStarted: null,
    }));
    tauri().fixture("builder_self_check_message", () => null);
    tauri().fixture("verify_start", () => "v1");
    tauri().fixture("project_config_get", () => ({ targetBranch: "main", versionFiles: [], verifyPipeline: ["npm test"], installScript: null }));
    await act(() => useVerify.getState().bootstrapListeners());
    useBuilder.getState().attach("c1", BOARD_WS, "pty1", "claude");
    // The terminal's own scan takes the question for a prompt.
    useBuilder.getState().markPromptBox("c1", true);
    useBuilder.setState({ trustAsking: { c1: { vendor: "claude" } } as never });

    await act(async () => void (await useBuilder.getState().done(BOARD_WS, "c1")));
    await pass(5_000);
    expect(tauri().callsOf("verify_start")).toHaveLength(1);
    expect(now().headline).toBe(TRUST_HEADLINE);
    expect(now().checks).toBe("queued");

    checks("queued", { kind: "running", step: "script", startedAt: 1 });
    await act(async () => tauri().emit("verify://progress", "v1"));
    await pass(60_000);
    expect(now().checks).toBe("running");
    expect(now().headline).toBe(TRUST_HEADLINE);

    checks("passed", { kind: "passed" } as VerifyStateOut);
    await act(async () => tauri().emit("verify://done", "v1"));
    await pass(5 * 60_000);
    expect(now().checks).toBeNull();
    expect(now()).toMatchObject({ headline: TRUST_HEADLINE, readyToShip: false, column: "needs-you" });
    expect(typed()).toEqual([]);
    expect(useBuilder.getState().byCard.c1.pending).toHaveLength(1);

    // The person answered.
    useBuilder.setState({ trustAsking: {} });
    tauri().fixture("builder_box_read", boxOf("claude"));
    await pass(5 * 60_000);
    expect(typed()).toHaveLength(1);
    expect(typed()[0]).toContain("snapshot 1 committed");
    expect(now().headline).not.toBe(TRUST_HEADLINE);
    expect(tauri().callsOf("verify_start")).toHaveLength(1);
  });
});

// The review settles while "please do not edit files until the results arrive
// here" still waits at the question: its findings go in after that, not before.
it("the review's findings go in after the message that already waited", async () => {
  card = boardCard("c1", {
    title: "Tidy the header",
    notes: "x",
    columnId: "in_progress",
    lastRunStatus: "success",
    worktreePath: "/w/c1",
    builder: {
      vendor: "claude",
      ptyId: "pty1",
      bypass: false,
      sessionLost: false,
      startedAt: 1,
      snapshots: [{ n: 1, sha: "aaaaaaaa1", at: 2 }],
      review: { snapshotN: 1, provider: "codex", degraded: false, status: "done", verdict: "changes_requested", excerpt: "Fix the header", at: 30 },
      undeliveredVerdict: { snapshotN: 1, at: 30 },
    },
  } as never);
  seedBoard([card]);
  tauri().fixture("kanban_load", () => [card]);
  tauri().fixture("builder_box_read", boxOf("claude", trust));
  useBuilder.getState().attach("c1", BOARD_WS, "pty1", "claude");
  useBuilder.getState().markPromptBox("c1", true);
  useBuilder.getState().inject("c1", "[Plyloft] do not edit files");
  await pass(5_000);
  const view = renderUi(<BuilderRunStep card={card} />);
  view.tauri.allowUnhandled();
  await pass(5_000);
  expect(typed()).toEqual([]);

  // The person answers; the scan already read the question as a prompt, so
  // nothing says it came back but Plyloft's own looks.
  tauri().fixture("builder_box_read", boxOf("claude"));
  await pass(60_000);
  // Its turn on that message, and the prompt again.
  act(() => useBuilder.getState().markPromptBox("c1", false));
  await pass(5_000);
  act(() => useBuilder.getState().markPromptBox("c1", true));
  await pass(60_000);
  const sent = typed().join("");
  expect(sent).toContain("do not edit files");
  expect(sent).toContain("Fix the header");
  expect(sent.indexOf("do not edit files")).toBeLessThan(sent.indexOf("Fix the header"));
  expect(typed()).toHaveLength(2);
});
