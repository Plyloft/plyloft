// 1.187.0: Claude's own question, answered by the person in the Inbox.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InboxPanel } from "../components/InboxPanel";
import { InboxAnswersNote, withoutEffectWords } from "../components/settings/InboxAnswersNote";
import type { InboxFeed, KanbanCard } from "../ipc";
import { tileNotifyIdentity } from "../lib/notifyTarget";
import { answerableFirst, looksAlike, pressTooSoon, shownOfGroup } from "../lib/inboxAnswer";
import type { AskedNow } from "../lib/inboxQuestionsIpc";
import { setPlatformForTests } from "../lib/platform";
import { DEFAULT_SETTINGS } from "../lib/settingsShape";
import { useInboxQuestions } from "../store/askedInInbox";
import { useBuilder } from "../store/builderStore";
import { useSettings } from "../store/settingsStore";
import { setWallOpen } from "../store/wallOpen";
import { readInboxQuestions, settleInboxQuestions, startInboxQuestions, watchInboxQuestions } from "../store/inboxQuestions";
import { needsYouNow } from "../store/needsYouNow";
import { openNotifyTarget } from "../store/notifyTargetOpen";
import { openWaitingSession } from "../store/openWaitingSession";
import { sessionStatesNow } from "../store/sessionStates";
import { showTile } from "../store/tileActions";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { boardCard, BOARD_WS, seedBoard } from "./boardFixtures";
import { act, renderUi, screen, tauri, waitFor, within } from "./render";

const emptyFeed = { generatedAt: 0, windowDays: 28, events: [], costRollup: [], eligibilityProof: {} } as unknown as InboxFeed;
const colour = { question: "Which colour for the old-notes button?", header: "Colour", multiSelect: false, options: [{ label: "Red", description: "Warm" }, { label: "Blue", description: "" }] };
const fruits = { question: "Which fruits?", header: "Fruits", multiSelect: true, options: [{ label: "Apple, red", description: "" }, { label: "Pear", description: "" }] };

let waiting: AskedNow[] = [];
let n = 0;
let front = false;
let stop: (() => void) | null = null;
const asked = (ptyId: string, questions: AskedNow["questions"] = [colour], ago = 30_000): AskedNow => ({ id: `q${++n}`, ptyId, askedAt: Date.now() - ago, expiresAt: Date.now() + 540_000, questions });
const released = () => tauri().callsOf("inbox_question_release").map((c) => c.args.id);
const answers = () => tauri().callsOf("inbox_question_answer").map((c) => c.args);

beforeEach(() => {
  waiting = [];
  front = false;
  vi.spyOn(document, "hasFocus").mockImplementation(() => front);
  tauri().fixture("branch_cleanup_pending", []);
  tauri().fixture("inbox_questions_list", () => waiting);
  const on = structuredClone(DEFAULT_SETTINGS);
  on.behavior.answerQuestionsOnWall = true;
  tauri().fixture("settings_get", on);
  tauri().fixture("inbox_question_release", ({ id }: { id?: unknown }) => {
    waiting = waiting.filter((q) => q.id !== id);
    return null;
  });
});
afterEach(() => {
  stop?.();
  stop = null;
  document.querySelectorAll("[data-fake]").forEach((e) => e.remove());
  vi.restoreAllMocks();
});

function tile(ptyId = "p1", label = "Dark mode", more: object = {}): string {
  let id = "";
  act(() => {
    id = useTiles.getState().addClaudeTile(BOARD_WS, "/Users/someone/code/lark", { args: [] }).id;
    useTiles.setState((s) => ({
      byWorkspace: {
        ...s.byWorkspace,
        [BOARD_WS]: { ...s.byWorkspace[BOARD_WS], tiles: s.byWorkspace[BOARD_WS].tiles.map((t) => (t.id === id ? { ...t, label, ptyId, lastOutputAt: Date.now(), ...more } : t)) },
      },
    }));
  });
  return id;
}

function builder(title: string, ptyId: string, more: object = {}): KanbanCard {
  return boardCard(title, {
    columnId: "in_progress",
    builder: { vendor: "claude", bypass: false, ptyId, sessionLost: false, startedAt: Date.now() - 90_000, snapshots: [] } as unknown as KanbanCard["builder"],
    ...more,
  });
}

/** Longer than a press waits after the rows moved. */
const rest = () => act(() => new Promise<void>((r) => setTimeout(r, 520)));
/** The watcher looks right after what happened. */
const soon = () => act(() => new Promise<void>((r) => setTimeout(r, 20)));

async function show(list: AskedNow[], still = true) {
  waiting = list;
  const r = renderUi(<InboxPanel />, { fixtures: { inbox_feed: emptyFeed }, withToasts: true });
  await act(() => readInboxQuestions());
  const needs = await screen.findByRole("group", { name: "Needs you" });
  if (still) await rest();
  return { ...r, needs };
}
const send = () => screen.getByRole("button", { name: "Send to Claude" }) as HTMLButtonElement;

describe("Claude's question, answered in the Inbox", () => {
  it("picks nothing itself; a choice only selects, Send sends it once to that question", async () => {
    seedBoard([]);
    const id = tile();
    const q = asked("p1");
    const r = await show([q]);
    // The state says it asks, though its screen still moves.
    expect(sessionStatesNow()[`tile:${id}`]).toMatchObject({ kind: "asks", question: "choice", since: q.askedAt });
    const group = within(r.needs).getByRole("group", { name: "Claude's question in “Dark mode”" });
    expect(within(group).getAllByRole("radio").some((c) => (c as HTMLInputElement).checked)).toBe(false);
    expect(send().disabled).toBe(true);
    await r.user.click(within(group).getByRole("radio", { name: /Red/ }));
    await r.user.click(within(group).getByRole("radio", { name: "Blue" }));
    expect(answers()).toEqual([]);
    r.tauri.fixture("inbox_question_answer", () => {
      waiting = [];
      return ["Blue"];
    });
    await r.user.dblClick(send());
    expect(answers()).toEqual([{ id: q.id, ptyId: "p1", answers: [{ choices: [1], other: null }] }]);
    expect(await screen.findByText("Just answered in “Dark mode”")).toBeTruthy();
    expect(screen.getByText(`${colour.question} → Blue`)).toBeTruthy();
    expect(screen.getByText("“Dark mode” has your answer.").getAttribute("role")).toBe("status");
    // No key, and nothing of it kept.
    expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
    expect(JSON.stringify(useTiles.getState())).not.toContain("old-notes");
    expect(JSON.stringify({ ...localStorage })).not.toContain("old-notes");
  });

  it("reads several answers again before they go, with the keyboard kept in the question", async () => {
    seedBoard([]);
    tile();
    const r = await show([asked("p1", [fruits, colour])]);
    const group = within(r.needs).getByRole("group", { name: /Claude's question/ });
    const review = within(group).getByRole("button", { name: "Review answers" }) as HTMLButtonElement;
    expect(within(group).getAllByRole("checkbox").some((c) => (c as HTMLInputElement).checked)).toBe(false);
    await r.user.click(within(group).getByRole("checkbox", { name: "Apple, red" }));
    expect(review.disabled).toBe(true);
    await r.user.click(within(group).getByRole("radio", { name: /Red/ }));
    // Her own words take the place of the one choice.
    await r.user.type(within(group).getByLabelText(`Another answer: ${colour.question}`), "green");
    expect((within(group).getByRole("radio", { name: /Red/ }) as HTMLInputElement).checked).toBe(false);
    // The second half of a double click is no press on Send, now in its place.
    await r.user.click(review);
    expect(document.activeElement).toBe(group);
    await r.user.click(send());
    expect(within(group).getByText("green")).toBeTruthy();
    expect(answers()).toEqual([]);
    await rest();
    r.tauri.fixture("inbox_question_answer", () => {
      waiting = [];
      return ["Apple, red", "green"];
    });
    await r.user.click(send());
    expect(answers()[0]).toMatchObject({ answers: [{ choices: [0], other: null }, { choices: [], other: "green" }] });
    await waitFor(() => expect(document.activeElement?.hasAttribute("data-ply-inbox")).toBe(true));
  });

  it("answers no other question: one that slides under the pointer takes no press", async () => {
    seedBoard([]);
    tile("p1", "First");
    tile("p2", "Second");
    const [a, b] = [asked("p1", [colour], 60_000), asked("p2", [colour], 30_000)];
    const r = await show([a, b]);
    const second = () => screen.getByRole("group", { name: "Claude's question in “Second”" });
    // The first one goes; the second takes its place under the pointer.
    waiting = [b];
    await act(() => readInboxQuestions());
    await r.user.click(within(second()).getByRole("radio", { name: "Blue" }));
    expect((within(second()).getByRole("radio", { name: "Blue" }) as HTMLInputElement).checked).toBe(false);
    await rest();
    await r.user.click(within(second()).getByRole("radio", { name: "Blue" }));
    expect((within(second()).getByRole("radio", { name: "Blue" }) as HTMLInputElement).checked).toBe(true);
    // Moved by anything else above it: seen at the press itself.
    const top = vi.spyOn(second(), "getBoundingClientRect").mockReturnValue({ top: 340 } as DOMRect);
    await r.user.click(send());
    expect(answers()).toEqual([]);
    top.mockRestore();
    expect([pressTooSoon(1_000, 1_499), pressTooSoon(1_000, 1_500)]).toEqual([true, false]);
  });

  it("says what was answered where the question was, above the rows that need something else", async () => {
    seedBoard([]);
    tile("p1", "First");
    tile("p2", "Second");
    tile("p3", "Third", { question: "decision" });
    const [a, b] = [asked("p1", [colour], 60_000), asked("p2")];
    const r = await show([a, b]);
    await r.user.click(within(screen.getByRole("group", { name: "Claude's question in “First”" })).getByRole("radio", { name: "Blue" }));
    r.tauri.fixture("inbox_question_answer", () => {
      waiting = [b];
      return ["Blue"];
    });
    await r.user.click(screen.getAllByRole("button", { name: "Send to Claude" })[0]);
    const just = await within(r.needs).findByText("Just answered in “First”");
    expect(within(r.needs).getByText(`${colour.question} → Blue`)).toBeTruthy();
    const second = screen.getByRole("group", { name: "Claude's question in “Second”" });
    expect(just.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(second.compareDocumentPosition(within(r.needs).getByText(/Third/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The keyboard goes on to the next question.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("group", { name: "Claude's question in “Second”" })));
  });

  it("draws every question to answer, before the other rows and never behind Show all", async () => {
    seedBoard([]);
    for (let i = 0; i < 14; i++) tile(`p${i}`, `Chat ${i}`, { question: "decision" });
    const list = Array.from({ length: 13 }, (_, i) => asked(`p${i + 1}`, [colour], 100_000 - i));
    const r = await show(list, false);
    expect(within(r.needs).getAllByRole("group", { name: /Claude's question/ })).toHaveLength(13);
    expect(within(r.needs).queryByText("In “Chat 0”")).toBeNull();
    expect(screen.getByRole("button", { name: "Show all 14" })).toBeTruthy();
    const items = [{ id: "x" }, { id: "b", asked: asked("p", [colour], 1) }, { id: "a", asked: asked("p", [colour], 9) }] as { id: string; asked?: AskedNow }[];
    expect(answerableFirst(items).map((i) => i.id)).toEqual(["a", "b", "x"]);
    expect(shownOfGroup(Array.from({ length: 20 }, (_, i) => ({ i })) as { asked?: AskedNow }[], false)).toHaveLength(12);
  });

  it("keeps what she picked and wrote over a closed Inbox and a time over, and says where the question went", async () => {
    seedBoard([]);
    tile();
    const q = asked("p1", [fruits, colour]);
    const r = await show([q]);
    await r.user.click(screen.getByRole("checkbox", { name: "Pear" }));
    await r.user.type(screen.getByLabelText(`Another answer: ${colour.question}`), "a long thought");
    r.unmount();
    const again = renderUi(<InboxPanel />);
    expect((screen.getByRole("checkbox", { name: "Pear" }) as HTMLInputElement).checked).toBe(true);
    const box = screen.getByLabelText(`Another answer: ${colour.question}`) as HTMLInputElement;
    expect(box.value).toBe("a long thought");
    box.focus();
    act(() => settleInboxQuestions(q.expiresAt));
    expect(released()).toEqual([q.id]);
    const left = await screen.findByRole("group", { name: "Claude's question in “Dark mode”" });
    expect(within(left).getByText("The question went back to the chat.", { exact: false })).toBeTruthy();
    expect(within(left).getByText(`${colour.question} → a long thought`)).toBeTruthy();
    expect(within(left).getByText("Which fruits? → Pear")).toBeTruthy();
    expect(screen.getByText("“Dark mode”: The question went back to the chat.", { selector: "[role=status]" })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(left));
    expect(JSON.stringify({ ...localStorage })).not.toContain("long thought");
    await rest();
    await again.user.click(within(left).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/a long thought/)).toBeNull();
  });

  it("says when the answer didn't arrive, never calls it sent, and keeps the words", async () => {
    seedBoard([]);
    tile();
    const r = await show([asked("p1")]);
    await r.user.type(screen.getByLabelText(`Another answer: ${colour.question}`), "teal");
    r.tauri.fixture("inbox_question_answer", () => {
      waiting = [];
      throw "This question isn't waiting any more. Look in the chat.";
    });
    await r.user.click(send());
    expect(await screen.findByText("Your answer may not have reached Claude", { exact: false })).toBeTruthy();
    expect(screen.queryByText(/Just answered/)).toBeNull();
    await waitFor(() => expect(useInboxQuestions.getState().waiting).toHaveLength(0));
    expect(screen.getByText(`${colour.question} → teal`)).toBeTruthy();
  });

  it("an old question's note never sits under another request, and keeps her words until Dismiss", async () => {
    seedBoard([]);
    const id = tile();
    const q = asked("p1");
    const r = await show([q]);
    await r.user.type(screen.getByLabelText(`Another answer: ${colour.question}`), "teal");
    act(() => settleInboxQuestions(q.expiresAt));
    // The same chat now asks for a permission.
    act(() => useTiles.getState().markQuestion("p1", "decision"));
    const note = await screen.findByRole("group", { name: "Claude's question in “Dark mode”" });
    expect(note.previousElementSibling).toBeNull();
    expect(within(note).getByText("“Dark mode”: The question went back to the chat.")).toBeTruthy();
    expect(within(note).getByText(`${colour.question} → teal`)).toBeTruthy();
    // Its chat closed: the words are still hers.
    act(() => useTiles.getState().removeTile(id));
    act(() => settleInboxQuestions());
    expect(screen.getByText(`${colour.question} → teal`)).toBeTruthy();
    await r.user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/teal/)).toBeNull();
  });

  it("names the chat as it is called now, and by its last name once it closed", async () => {
    seedBoard([]);
    const id = tile();
    const q = asked("p1");
    const r = await show([q]);
    await r.user.type(screen.getByLabelText(`Another answer: ${colour.question}`), "teal");
    act(() => settleInboxQuestions(q.expiresAt));
    expect(screen.getByText("“Dark mode”: The question went back to the chat.", { selector: ".ux-inbox-answered" })).toBeTruthy();
    act(() => useTiles.setState((s) => ({
      byWorkspace: { ...s.byWorkspace, [BOARD_WS]: { ...s.byWorkspace[BOARD_WS], tiles: s.byWorkspace[BOARD_WS].tiles.map((t) => ({ ...t, label: "Night colours" })) } },
    })));
    act(() => settleInboxQuestions());
    expect(screen.getByRole("group", { name: "Claude's question in “Night colours”" })).toBeTruthy();
    expect(screen.getByText("“Night colours”: The question went back to the chat.", { selector: ".ux-inbox-answered" })).toBeTruthy();
    expect(screen.getByText("Not sent. You had:")).toBeTruthy();
    // The line for screen readers too.
    expect(screen.getAllByRole("status").map((e) => e.textContent)).toContain("“Night colours”: The question went back to the chat.");
    expect(screen.queryByText(/“Dark mode”/)).toBeNull();
    act(() => useTiles.getState().removeTile(id));
    act(() => settleInboxQuestions());
    expect(useInboxQuestions.getState().left.map((l) => l.name)).toEqual(["Night colours"]);
  });

  it("a note without her words goes with its chat", async () => {
    seedBoard([]);
    const id = tile();
    const q = asked("p1");
    await show([q]);
    act(() => settleInboxQuestions(q.expiresAt));
    expect(useInboxQuestions.getState().left).toHaveLength(1);
    act(() => settleInboxQuestions());
    expect(useInboxQuestions.getState().left).toHaveLength(1);
    act(() => useTiles.getState().removeTile(id));
    act(() => settleInboxQuestions());
    expect(useInboxQuestions.getState().left).toEqual([]);
  });

  it("doesn't leave the word on an earlier question standing for one declined in the chat", async () => {
    seedBoard([]);
    const id = tile();
    const first = asked("p1");
    await show([first]);
    act(() => settleInboxQuestions(first.expiresAt));
    const status = () => screen.getAllByRole("status").map((e) => e.textContent).join("|");
    expect(status()).toContain("The question went back to the chat.");
    // It asks again: what was said is of the question before.
    const second = asked("p1");
    waiting = [second];
    await act(() => readInboxQuestions());
    expect(status()).not.toContain("went back");
    // The person goes to the chat and presses Esc there: nothing is claimed.
    act(() => useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [BOARD_WS]: { ...s.byWorkspace[BOARD_WS], expandedTileId: id } } })));
    act(() => useUi.getState().setCenterMode(BOARD_WS, "terminals"));
    front = true;
    act(() => settleInboxQuestions());
    expect(released()).toEqual([first.id, second.id]);
    expect(status()).not.toContain("went back");
  });

  it("claims nothing of a question Claude had already withdrawn when it was given back", async () => {
    seedBoard([]);
    tile();
    const q = asked("p1");
    const r = await show([q]);
    // Esc in the chat ended it there a moment before.
    r.tauri.fixture("inbox_question_release", () => {
      waiting = [];
      return false;
    });
    await r.user.type(screen.getByLabelText(`Another answer: ${colour.question}`), "teal");
    act(() => settleInboxQuestions(q.expiresAt));
    await waitFor(() => expect(screen.queryByText(/went back to the chat/)).toBeNull());
    expect(screen.getByText("“Dark mode”: This question isn't waiting any more. Look in the chat.", { selector: "[role=status]" })).toBeTruthy();
    expect(screen.getByText(`${colour.question} → teal`)).toBeTruthy();
  });

  it("says that the chat asks it when the setting was turned off meanwhile", async () => {
    seedBoard([]);
    tile();
    const r = await show([asked("p1")]);
    await r.user.click(screen.getByRole("radio", { name: "Blue" }));
    r.tauri.fixture("settings_get", { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, answerQuestionsOnWall: false } });
    waiting = [];
    await act(() => readInboxQuestions());
    expect(screen.getByText("The question went back to the chat.", { exact: false, selector: "span" })).toBeTruthy();
    expect(screen.queryByText(/isn't waiting any more/)).toBeNull();
    expect(screen.getByText(`${colour.question} → Blue`)).toBeTruthy();
  });

  it("Answer in the chat works at once on a question that just came, not on one that just moved", async () => {
    seedBoard([]);
    tile("p1", "First");
    tile("p2", "Second");
    const [a, b] = [asked("p1", [colour], 60_000), asked("p2")];
    const r = await show([a, b], false);
    const second = screen.getAllByRole("button", { name: "Answer in the chat" })[1];
    const moved = vi.spyOn(second, "getBoundingClientRect").mockReturnValue({ top: 340 } as DOMRect);
    await r.user.click(second);
    expect(released()).toEqual([]);
    moved.mockRestore();
    await r.user.click(screen.getAllByRole("button", { name: "Answer in the chat" })[0]);
    expect(released()).toEqual([a.id]);
  });

  it("her own words take as many lines as they need, and Enter sends nothing", async () => {
    seedBoard([]);
    tile();
    const q = asked("p1");
    const r = await show([q]);
    const box = screen.getByLabelText(`Another answer: ${colour.question}`);
    expect(box.tagName).toBe("TEXTAREA");
    await r.user.type(box, "teal{Enter}or green");
    expect(answers()).toEqual([]);
    r.tauri.fixture("inbox_question_answer", () => {
      waiting = [];
      return ["teal\nor green"];
    });
    await r.user.click(send());
    expect(answers()[0]).toMatchObject({ answers: [{ choices: [], other: "teal\nor green" }] });
  });

  it("shows where the keyboard is only to who uses the keyboard", async () => {
    seedBoard([]);
    tile();
    const r = await show([asked("p1", [fruits])]);
    const group = screen.getByRole("group", { name: /Claude's question/ });
    await r.user.click(screen.getByRole("checkbox", { name: "Pear" }));
    await r.user.click(screen.getByRole("button", { name: "Review answers" }));
    expect(document.activeElement).toBe(group);
    expect(group.hasAttribute("data-ply-by-pointer")).toBe(true);
    screen.getByRole("button", { name: "Change" }).focus();
    await r.user.keyboard("{Enter}");
    expect(document.activeElement).toBe(group);
    expect(group.hasAttribute("data-ply-by-pointer")).toBe(false);
  });

  it("gives it back to the chat with its button, and opens it", async () => {
    seedBoard([]);
    tile();
    const q = asked("p1");
    const r = await show([q]);
    await r.user.click(within(r.needs).getByRole("button", { name: "Answer in the chat" }));
    expect(released()).toEqual([q.id]);
    expect(useUi.getState().centerMode[BOARD_WS]).toBe("terminals");
    expect(answers()).toEqual([]);
    expect(useInboxQuestions.getState().left).toEqual([]);
  });

  it("shows a card's question on the card's one row, through later looks at its screen", async () => {
    const card = builder("Add search", "p2");
    seedBoard([card]);
    act(() => useBuilder.getState().attach(card.id, BOARD_WS, "p2", "claude"));
    const r = await show([asked("p2")]);
    // A look at the screen finds only that Claude waits.
    act(() => useBuilder.getState().markPromptBox(card.id, true, false, false, true));
    expect(useBuilder.getState().byCard[card.id].questionInView).toBe(true);
    expect(within(r.needs).getAllByText("Add search")).toHaveLength(1);
    expect(within(r.needs).getByRole("radio", { name: "Blue" })).toBeTruthy();
    // Answered: the next look says what is there.
    waiting = [];
    await act(() => readInboxQuestions());
    act(() => useBuilder.getState().markPromptBox(card.id, false, false, false, true));
    expect(useBuilder.getState().byCard[card.id].questionInView).toBe(false);
  });

  it("keeps saying a card asks while nobody looks at its terminal, after a wake too", async () => {
    const card = builder("Add search", "p2");
    seedBoard([card]);
    act(() => useBuilder.getState().attach(card.id, BOARD_WS, "p2", "claude"));
    waiting = [asked("p2")];
    await act(() => readInboxQuestions());
    expect(released()).toEqual([]);
    expect(sessionStatesNow(Date.now() + 3_600_000)[`builder:${card.id}`]).toMatchObject({ kind: "asks", question: "choice" });
  });

  it("takes a key at once, and holds back no button outside the question", async () => {
    seedBoard([]);
    tile();
    const r = await show([asked("p1", [fruits])], false);
    // The rows moved just now: a pointer waits, the keyboard doesn't.
    const pear = screen.getByRole("checkbox", { name: "Pear" }) as HTMLInputElement;
    await r.user.click(pear);
    expect(pear.checked).toBe(false);
    pear.focus();
    await r.user.keyboard(" ");
    expect(pear.checked).toBe(true);
    screen.getByRole("button", { name: "Review answers" }).focus();
    await r.user.keyboard("{Enter}");
    expect(send()).toBeTruthy();
    act(() => useInboxQuestions.setState({ movedAt: Date.now() }));
    await r.user.click(screen.getByRole("button", { name: "More for the Inbox" }));
    expect(screen.getByRole("menuitem", { name: "Recent messages" })).toBeTruthy();
  });

  it("draws the words she had not sent also when their row is past the twelfth", async () => {
    seedBoard([]);
    for (let i = 0; i < 14; i++) tile(`p${i}`, `Chat ${i}`, { question: "decision" });
    const q = asked("p13");
    const r = await show([q]);
    await r.user.type(screen.getByLabelText(`Another answer: ${colour.question}`), "teal");
    act(() => settleInboxQuestions(q.expiresAt));
    // Its row is the last of the fourteen again.
    act(() => useTiles.getState().markQuestion("p13", "decision"));
    expect(await screen.findByRole("button", { name: "Show all 14" })).toBeTruthy();
    expect(screen.getAllByText(`${colour.question} → teal`)).toHaveLength(1);
  });

  it("an old trust mark goes with the Builder's question, a planning chat's own stays", () => {
    const card = builder("Add search", "p2");
    seedBoard([card]);
    act(() => useBuilder.getState().attach(card.id, BOARD_WS, "p2", "claude"));
    act(() => useBuilder.getState().markAskedInInbox(new Map([["p2", 1]])));
    act(() => useBuilder.getState().setTrustAsking({ [card.id]: { workspaceId: BOARD_WS, vendor: "claude", intake: true } }));
    expect(Object.keys(useBuilder.getState().trustAsking)).toEqual([card.id]);
  });
});

describe("a question goes back to the chat the person comes to", () => {
  /** A tile, or a card's session, as the page draws it. */
  function draw(attrs: Record<string, string>): HTMLElement {
    const el = document.createElement("div");
    el.setAttribute("data-fake", "");
    el.tabIndex = -1;
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    document.body.append(el);
    return el;
  }
  async function waits(q: AskedNow) {
    waiting = [q];
    await act(() => readInboxQuestions());
    expect(released()).toEqual([]);
    front = true;
    stop = watchInboxQuestions();
  }

  const ways: [string, (id: string) => void][] = [
    ["the sidebar and ⌘K (showTile)", (id) => showTile(BOARD_WS, id)],
    ["a notification", (id) => openNotifyTarget({ kind: "tile", workspaceId: BOARD_WS, tileId: id, identity: tileNotifyIdentity(useTiles.getState().byWorkspace[BOARD_WS].tiles[0]) })],
    ["the Inbox and Next one waiting", (id) => openWaitingSession({ workspaceId: BOARD_WS, target: { kind: "tile", tileId: id } })],
    [
      "a click on the tile in the grid",
      (id) => {
        useUi.getState().setCenterMode(BOARD_WS, "terminals");
        draw({ "data-tile-id": id, "data-tile-workspace": BOARD_WS }).focus();
      },
    ],
  ];
  it.each(ways)("%s", async (_, go) => {
    seedBoard([]);
    const id = tile();
    const q = asked("p1");
    await waits(q);
    act(() => go(id));
    await soon();
    expect(released()).toEqual([q.id]);
    // She went there herself: nothing to tell her.
    expect(useInboxQuestions.getState().left).toEqual([]);
  });

  it("another chat of a team, chosen on the Wall with the keyboard left on the tabs", async () => {
    seedBoard([]);
    const id = tile();
    const other = tile("p2", "Other");
    act(() => {
      useSettings.setState((s) => ({ settings: { ...s.settings, behavior: { ...s.settings.behavior, wall: true } } }));
      useUi.getState().setCenterMode(BOARD_WS, "wall");
      setWallOpen(BOARD_WS, other);
    });
    const q = asked("p1");
    await waits(q);
    act(() => setWallOpen(BOARD_WS, id));
    await soon();
    expect(released()).toEqual([q.id]);
  });

  it("another tile, or Plyloft behind another window, leaves it waiting", async () => {
    seedBoard([]);
    const id = tile();
    const other = tile("p2", "Other");
    await waits(asked("p1"));
    act(() => showTile(BOARD_WS, other));
    await soon();
    front = false;
    act(() => showTile(BOARD_WS, id));
    await soon();
    act(() => settleInboxQuestions());
    expect(released()).toEqual([]);
    front = true;
    act(() => void window.dispatchEvent(new Event("focus")));
    await soon();
    expect(released()).toHaveLength(1);
  });

  it("a card opened from the Board, once its session is on the page", async () => {
    const card = builder("Add search", "p2");
    seedBoard([card]);
    act(() => useBuilder.getState().attach(card.id, BOARD_WS, "p2", "claude"));
    const q = asked("p2");
    await waits(q);
    act(() => {
      useUi.getState().setCenterMode(BOARD_WS, "board");
      useUi.getState().selectCard(BOARD_WS, card.id, true);
    });
    await soon();
    expect(released()).toEqual([]);
    // Drawn, but behind the other build of the card: not in view.
    const host = draw({ "data-ply-builder-host": "", "data-ply-card-id": card.id, inert: "" });
    act(() => settleInboxQuestions());
    expect(released()).toEqual([]);
    host.removeAttribute("inert");
    act(() => settleInboxQuestions());
    expect(released()).toEqual([q.id]);
  });

  it("one that comes while she is in that chat is asked there at once", async () => {
    seedBoard([]);
    const id = tile();
    front = true;
    act(() => showTile(BOARD_WS, id));
    const q = asked("p1");
    waiting = [q];
    await act(() => readInboxQuestions());
    expect(released()).toEqual([q.id]);
    expect(useInboxQuestions.getState().waiting).toEqual([]);
    expect(useTiles.getState().byWorkspace[BOARD_WS].tiles[0].askedInInboxAt).toBeUndefined();
  });
});

describe("only what a row really shows waits in the Inbox", () => {
  it("wins over an old usage limit or trust mark on the row", async () => {
    const card = builder("Add search", "p2");
    seedBoard([card]);
    tile("p1", "Dark mode", { question: "usageLimit", questionResetsAt: "3pm" });
    act(() => {
      useBuilder.getState().attach(card.id, BOARD_WS, "p2", "claude");
      useBuilder.setState({ trustAsking: { [card.id]: { workspaceId: BOARD_WS, vendor: "claude" } as never } });
    });
    const r = await show([asked("p1"), asked("p2")], false);
    expect(released()).toEqual([]);
    expect(within(r.needs).getAllByRole("group", { name: /Claude's question/ })).toHaveLength(2);
    expect(within(r.needs).queryByText(/limit|trust/i)).toBeNull();
    // A later look at the old screen changes nothing.
    act(() => {
      useTiles.getState().markQuestion("p1", "usageLimit", "3pm");
      useBuilder.getState().setTrustAsking({ [card.id]: { workspaceId: BOARD_WS, vendor: "claude" } as never });
    });
    expect(useBuilder.getState().trustAsking).toEqual({});
    act(() => settleInboxQuestions());
    expect(released()).toEqual([]);
  });

  it("goes back at once where no row can show it: no session, or two versions waiting for the pick", async () => {
    const lane = (l: string, ptyId: string) => ({ lane: l, vendor: "claude", ptyId, startedAt: 1, done: { at: 2 } });
    const card = boardCard("Two versions", { columnId: "in_progress", buildBoth: { stage: "pick", lanes: [lane("claude", "p7"), lane("codex", "p8")] } as unknown as KanbanCard["buildBoth"] });
    seedBoard([card]);
    act(() => useBuilder.getState().attach(`${card.id}::claude`, BOARD_WS, "p7", "claude"));
    tile("p1");
    const [none, picked] = [asked("nobody"), asked("p7")];
    waiting = [none, picked];
    await act(() => readInboxQuestions());
    expect(needsYouNow(Date.now()).rows.some((s) => s.session === "question")).toBe(false);
    expect(released().sort()).toEqual([none.id, picked.id].sort());
    expect(useInboxQuestions.getState().waiting).toHaveLength(0);
  });

  it("goes back when two choices read the same once secrets are masked", async () => {
    seedBoard([]);
    tile();
    const twins = { ...colour, options: ["a", "b"].map((x) => ({ label: `Use password=${x.repeat(24)}`, description: "" })) };
    const q = asked("p1", [twins]);
    expect([looksAlike(q), looksAlike(asked("p1"))]).toEqual([true, false]);
    waiting = [q];
    await act(() => readInboxQuestions());
    expect(released()).toEqual([q.id]);
    expect(useInboxQuestions.getState().waiting).toHaveLength(0);
  });
});

describe("the setting says when it has no effect", () => {
  it("in plain words, only while it is on", async () => {
    const works = { claude: null, version: "2.1.358", needs: "2.1.358", chats: [] };
    expect(withoutEffectWords(works)).toBeNull();
    expect(withoutEffectWords({ ...works, claude: "unknown", version: null })).toMatch(/can't tell which Claude/);
    expect(withoutEffectWords({ ...works, chats: ["ownSettings"] })).toMatch(/settings of its own/);
    expect(withoutEffectWords({ ...works, chats: ["launcher"] })).toMatch(/another program/);
    const r = renderUi(<InboxAnswersNote on />, { fixtures: { inbox_questions_without_effect: { ...works, claude: "old", version: "2.1.300" } } });
    expect(await screen.findByText(/Your Claude is 2\.1\.300, and this needs 2\.1\.358 or later/)).toBeTruthy();
    r.rerender(<InboxAnswersNote on={false} />);
    expect(screen.queryByText(/2\.1\.300/)).toBeNull();
  });
});

// 1.188.0: the window read the list on a Mac only, so on Windows every
// question went back to its chat after five seconds.
it("on Windows too, the window reads the questions from the start", async () => {
  setPlatformForTests("windows");
  try {
    seedBoard([]);
    tile();
    waiting = [asked("p1")];
    await act(() => startInboxQuestions());
    await waitFor(() => expect(useInboxQuestions.getState().waiting.map((q) => q.ptyId)).toEqual(["p1"]));
  } finally {
    setPlatformForTests(null);
  }
});
