// 1.187.0: Claude's own question, answered by the person in the Inbox.
import { beforeEach, describe, expect, it } from "vitest";
import { InboxPanel } from "../components/InboxPanel";
import type { InboxFeed, KanbanCard } from "../ipc";
import type { AskedNow } from "../lib/inboxQuestionsIpc";
import { useInboxQuestions } from "../store/askedInInbox";
import { useBuilder } from "../store/builderStore";
import { readInboxQuestions } from "../store/inboxQuestions";
import { sessionStatesNow } from "../store/sessionStates";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { boardCard, BOARD_WS, seedBoard } from "./boardFixtures";
import { act, renderUi, screen, tauri, waitFor, within } from "./render";

const NOW = Date.now();
const emptyFeed = { generatedAt: NOW, windowDays: 28, events: [], costRollup: [], eligibilityProof: {} } as unknown as InboxFeed;
const colour = { question: "Which colour for the old-notes button?", header: "Colour", multiSelect: false, options: [{ label: "Red", description: "Warm" }, { label: "Blue", description: "" }] };
const fruits = { question: "Which fruits?", header: "Fruits", multiSelect: true, options: [{ label: "Apple, red", description: "" }, { label: "Pear", description: "" }] };

let waiting: AskedNow[] = [];
const asked = (ptyId: string, questions: AskedNow["questions"], id = "q1"): AskedNow => ({ id, ptyId, askedAt: NOW - 30_000, expiresAt: NOW + 540_000, questions });

beforeEach(() => {
  waiting = [];
  tauri().fixture("branch_cleanup_pending", []);
  tauri().fixture("inbox_questions_list", () => waiting);
  tauri().fixture("inbox_question_release", ({ id }: { id?: unknown }) => {
    waiting = waiting.filter((q) => q.id !== id);
    return null;
  });
});

function tile(ptyId = "p1"): string {
  let id = "";
  act(() => {
    id = useTiles.getState().addClaudeTile(BOARD_WS, "/Users/someone/code/lyra", { args: [] }).id;
    useTiles.setState((s) => ({
      byWorkspace: {
        ...s.byWorkspace,
        [BOARD_WS]: { ...s.byWorkspace[BOARD_WS], tiles: s.byWorkspace[BOARD_WS].tiles.map((t) => (t.id === id ? { ...t, label: "Dark mode", ptyId, lastOutputAt: Date.now() } : t)) },
      },
    }));
  });
  return id;
}

async function show(list: AskedNow[]) {
  waiting = list;
  const r = renderUi(<InboxPanel />, { fixtures: { inbox_feed: emptyFeed }, withToasts: true });
  await act(() => readInboxQuestions());
  return { ...r, needs: await screen.findByRole("group", { name: "Needs you" }) };
}

describe("Claude's question, answered in the Inbox", () => {
  it("shows the options with none picked; one press sends that choice to that question", async () => {
    seedBoard([]);
    const id = tile();
    const r = await show([asked("p1", [colour])]);
    // The state says it asks, though its screen still moves.
    expect(sessionStatesNow()[`tile:${id}`]).toMatchObject({ kind: "asks", question: "choice", since: NOW - 30_000 });
    expect(within(r.needs).getByText(colour.question)).toBeTruthy();
    expect(within(r.needs).queryByRole("button", { name: "Send to Claude" })).toBeNull();
    r.tauri.fixture("inbox_question_answer", () => {
      waiting = [];
      return ["Blue"];
    });
    await r.user.click(within(r.needs).getByRole("button", { name: "Blue" }));
    expect(r.tauri.callsOf("inbox_question_answer").map((c) => c.args)).toEqual([{ id: "q1", ptyId: "p1", answers: [{ choices: [1], other: null }] }]);
    const just = await screen.findByRole("group", { name: "Just answered" });
    expect(within(just).getByText(`${colour.question} → Blue`)).toBeTruthy();
    expect(screen.queryByText("Without an answer", { exact: false })).toBeNull();
    // No key, and nothing of it kept.
    expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
    expect(JSON.stringify(useTiles.getState())).not.toContain("old-notes");
    expect(JSON.stringify({ ...localStorage })).not.toContain("old-notes");
  });

  it("reads several answers again before they go", async () => {
    seedBoard([]);
    tile();
    const r = await show([asked("p1", [fruits, colour])]);
    const review = within(r.needs).getByRole("button", { name: "Review your answers" }) as HTMLButtonElement;
    expect(within(r.needs).getAllByRole("checkbox").some((c) => (c as HTMLInputElement).checked)).toBe(false);
    expect(within(r.needs).getAllByRole("radio").some((c) => (c as HTMLInputElement).checked)).toBe(false);
    await r.user.click(within(r.needs).getByRole("checkbox", { name: "Apple, red" }));
    expect(review.disabled).toBe(true);
    await r.user.click(within(r.needs).getByRole("radio", { name: /Red/ }));
    // Her own words take the place of the one choice.
    await r.user.type(within(r.needs).getByLabelText(`Another answer: ${colour.question}`), "green");
    expect((within(r.needs).getByRole("radio", { name: /Red/ }) as HTMLInputElement).checked).toBe(false);
    await r.user.click(review);
    expect(within(r.needs).getByText("green")).toBeTruthy();
    expect(r.tauri.callsOf("inbox_question_answer")).toHaveLength(0);
    r.tauri.fixture("inbox_question_answer", () => {
      waiting = [];
      return ["Apple, red", "green"];
    });
    await r.user.click(within(r.needs).getByRole("button", { name: "Send to Claude" }));
    expect(r.tauri.callsOf("inbox_question_answer")[0].args).toMatchObject({ answers: [{ choices: [0], other: null }, { choices: [], other: "green" }] });
  });

  it("gives it back to the chat, and opens it", async () => {
    seedBoard([]);
    tile();
    const r = await show([asked("p1", [colour])]);
    await r.user.click(within(r.needs).getByRole("button", { name: "Answer in the chat" }));
    expect(r.tauri.callsOf("inbox_question_release").map((c) => c.args)).toEqual([{ id: "q1" }]);
    expect(useUi.getState().centerMode[BOARD_WS]).toBe("terminals");
    expect(r.tauri.callsOf("inbox_question_answer")).toHaveLength(0);
  });

  it("says when the answer didn't arrive, and never calls it sent", async () => {
    seedBoard([]);
    tile();
    const r = await show([asked("p1", [colour])]);
    r.tauri.fixture("inbox_question_answer", () => {
      waiting = [];
      throw "This question isn't waiting any more. Look in the chat.";
    });
    await r.user.click(within(r.needs).getByRole("button", { name: /Red/ }));
    expect(await screen.findByText("Your answer may not have reached Claude", { exact: false })).toBeTruthy();
    expect(screen.getByText("This question isn't waiting any more. Look in the chat.")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Just answered" })).toBeNull();
    await waitFor(() => expect(useInboxQuestions.getState().waiting).toHaveLength(0));
  });

  it("gives back at once a question no row could show", async () => {
    seedBoard([]);
    tile("p1");
    waiting = [asked("nobody", [colour], "q9")];
    await readInboxQuestions();
    expect(tauri().callsOf("inbox_question_release").map((c) => c.args)).toEqual([{ id: "q9" }]);
    expect(useInboxQuestions.getState().waiting).toHaveLength(0);
  });

  it("shows a card's question on the card's one row, through later looks at its screen", async () => {
    const card = boardCard("Add search", {
      columnId: "in_progress",
      builder: { vendor: "claude", bypass: false, ptyId: "p2", sessionLost: false, startedAt: NOW - 90_000, snapshots: [] } as unknown as KanbanCard["builder"],
    });
    seedBoard([card]);
    act(() => useBuilder.getState().attach(card.id, BOARD_WS, "p2", "claude"));
    const r = await show([asked("p2", [colour])]);
    // A look at the screen finds only that Claude waits.
    act(() => useBuilder.getState().markPromptBox(card.id, true, false, false, true));
    expect(useBuilder.getState().byCard[card.id].questionInView).toBe(true);
    expect(within(r.needs).getAllByText("Add search")).toHaveLength(1);
    expect(within(r.needs).getByRole("button", { name: "Blue" })).toBeTruthy();
    // Answered: the next look says what is there.
    waiting = [];
    await act(() => readInboxQuestions());
    act(() => useBuilder.getState().markPromptBox(card.id, false, false, false, true));
    expect(useBuilder.getState().byCard[card.id].questionInView).toBe(false);
  });

  it("keeps saying a card asks while nobody looks at its terminal, after a wake too", async () => {
    const card = boardCard("Add search", { columnId: "in_progress" });
    seedBoard([card]);
    act(() => useBuilder.getState().attach(card.id, BOARD_WS, "p2", "claude"));
    waiting = [asked("p2", [colour])];
    await act(() => readInboxQuestions());
    expect(sessionStatesNow(Date.now() + 3_600_000)[`builder:${card.id}`]).toMatchObject({ kind: "asks", question: "choice" });
  });
});
