// "Ask another AI" in a chat of the Wall (card 6.2): from the person's press,
// through the app's own guarded writes, to what the other terminal gets. And
// the presses after which nothing may get there.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Tile } from "../components/Tile";
import type { ShellEnvInfo } from "../ipc";
import { DEFAULT_SETTINGS } from "../lib/settingsShape";
import { registerTileScreen, type TileScreenNow } from "../lib/tileScreen";
import type { WallChatItem } from "../lib/wallChat";
import { useClaudeAccounts } from "../store/claudeAccountsStore";
import { useConnectView } from "../store/connectView";
import { useDoctor } from "../store/doctorStore";
import { useSettings } from "../store/settingsStore";
import { ptyIdFor, useTiles, type Tile as TileT } from "../store/tileStore";
import { useToasts } from "../store/toastStore";
import { useUi } from "../store/uiStore";
import { askByKey, askTarget, resetWallAsk, useWallAsk } from "../store/wallAsk";
import { resetWallBoxForTest } from "../store/wallBox";
import { resetBackForTests, setChatView, useWallChatView } from "../store/wallChatView";
import { addWallOpen, useWallOpen } from "../store/wallOpen";
import { BOARD_WS as WS, seedBoard } from "./boardFixtures";
import { act, fireEvent, renderUi, screen, tauri, within } from "./render";

vi.mock("../components/Terminal", () => ({ Terminal: () => <div className="terminal-pane"><textarea className="xterm-helper-textarea" aria-label="terminal" /></div> }));
vi.mock("../lib/pictures", () => ({ pictureUrl: async (path: string) => `blob:${path}` }));

const FREE: TileScreenNow = {
  tail: "", blockTail: "", promptIdle: true, draft: false, working: false, decision: false, overlay: false, readyBox: true, boxDrawn: true,
  lastOutputAt: 0, lastInputAt: 0, holds: () => null,
};
const WORKS: TileScreenNow = { ...FREE, working: true, promptIdle: false, readyBox: false };
const ASKS: TileScreenNow = { ...FREE, decision: true, promptIdle: false, readyBox: false, boxDrawn: false };
const TYPED: TileScreenNow = { ...FREE, draft: true, readyBox: false, blockTail: "❯ mine" };
const ENV = { claudePath: "/c", codexPath: "/x", codexHealthy: true } as unknown as ShellEnvInfo;
const LEAD = "Check this work against what was asked. Say what is wrong or missing. Don't change any files.";

/** What each terminal is doing. */
interface There { screen: TileScreenNow | null; talk: WallChatItem[]; turn: "none" | "open" | "done"; endedAt: number; over?: object; known: "known" | "unstarted" | "ambiguous" }
let there: Record<string, There>;
let gets: (t: There, text: string) => void;
let writes: { pty: string; bytes: string }[];
const offs: (() => void)[] = [];

const tiles = () => useTiles.getState().byWorkspace[WS]?.tiles ?? [];
const named = (label: string) => tiles().find((t) => t.label === label)!;
const at = (t: TileT) => there[t.ptyId!];
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const no = (name: string | RegExp) => screen.queryByRole("button", { name });
/** What the other terminals got as a message, and every Enter that went with none. */
const sent = () => writes.filter((w) => w.bytes.replace(/\r$/, ""));
const says = (kind: "user" | "assistant", id: string, text: string): WallChatItem =>
  kind === "user" ? { kind, id, text, pastedImages: 0, files: [], queued: false } : ({ kind, id, text, done: true } as WallChatItem);
const answers = (t: There, text: string) => {
  t.talk = [...t.talk, says("assistant", `a${t.talk.length}`, text)];
  t.turn = "done";
  t.endedAt = Date.now();
  t.screen = FREE;
};

/** A terminal that has started. */
function runs(t: TileT, now: TileScreenNow | null, talk: WallChatItem[] = []): There {
  const pty = t.ptyId ?? t.wantedPty ?? ptyIdFor(t.id);
  there[pty] = { screen: now, talk, turn: talk.length ? "done" : "none", endedAt: 1_000, known: talk.length ? "known" : "unstarted" };
  offs.push(registerTileScreen(t.id, () => there[pty].screen));
  act(() => {
    useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [WS]: { ...s.byWorkspace[WS]!, tiles: s.byWorkspace[WS]!.tiles.map((x) => (x.id === t.id ? { ...x, ptyId: pty, wantedPty: undefined, status: "running" as const } : x)) } } }));
    useTiles.getState().markPromptBox(pty, true, true, false);
    useTiles.getState().markOutput(pty);
    useTiles.getState().markReadiness(pty, t.kind as "claude", { lastOutputAt: Date.now(), matcherIdle: true } as never);
  });
  return there[pty];
}
const add = (kind: "claude" | "codex", label: string, opts = {}) => {
  act(() => void useTiles.getState()[kind === "claude" ? "addClaudeTile" : "addCodexTile"](WS, "/p", { label, labelSource: "user", ...opts } as never));
  return named(label);
};
function Chats() {
  const all = useTiles((s) => s.byWorkspace[WS]?.tiles ?? []);
  const open = useWallOpen((s) => s.byWorkspace[WS]);
  return <>{all.filter((t) => open?.includes(t.id)).map((t) => <div key={t.id} data-testid={t.label}><Tile tile={t} env={ENV} workspaceCwd="/p" hidden={false} place="front" /></div>)}</>;
}
const inChat = (label: string) => within(screen.getByTestId(label));

/** Claude's chat "Calendar", with one answer. */
async function page(kind: "claude" | "codex" = "claude", over: object = {}): Promise<TileT> {
  const t = add(kind, "Calendar");
  runs(t, FREE, [says("user", "u0", "Build the week view"), says("assistant", "a0", "The week view is done.")]);
  there[named("Calendar").ptyId!].over = over;
  act(() => addWallOpen(WS, t.id));
  renderUi(<Chats />);
  await pass(1_000);
  return named("Calendar");
}
const ask = async (name: string | RegExp = "Ask another AI") => {
  fireEvent.click(button(name));
  await pass(300);
};
const press = async (name = "Ask Codex") => {
  fireEvent.click(button(name));
  await pass(50);
};
const fresh = () => named("Check of Calendar");

beforeEach(() => {
  vi.useFakeTimers();
  there = {};
  writes = [];
  gets = (t, text) => {
    t.talk = [...t.talk, says("user", `u${t.talk.length}`, text)];
    t.turn = "open";
    t.known = "known";
    t.screen = WORKS;
  };
  resetBackForTests();
  resetWallBoxForTest();
  resetWallAsk();
  const t = tauri();
  t.allowUnhandled();
  const of = (a: Record<string, unknown>) => there[a.ptyId as string];
  for (const name of ["terminal_paused", "claude_accounts"]) t.fixture(name, () => ({}));
  for (const name of ["copy_list", "wall_box_gone", "wall_files_gone", "inbox_questions_list"]) t.fixture(name, () => []);
  for (const name of ["wall_box_load", "tile_screen_block"]) t.fixture(name, () => null);
  t.fixture("wall_chat_read", (a: Record<string, unknown>) => ({ conversation: of(a)?.talk.length ? a.ptyId : null, whole: true, earlier: 0, items: of(a)?.talk ?? [] }));
  t.fixture("wall_chat_mark", (a: Record<string, unknown>) => ({ conversation: a.ptyId, at: of(a).talk.length }));
  t.fixture("wall_chat_since", (a: Record<string, unknown>) => of(a).talk.slice((a.mark as { at: number }).at).flatMap((i) => (i.kind === "user" ? [{ text: i.text, pastedImages: 0 }] : [])));
  t.fixture("compare_tile_answer", (a: Record<string, unknown>) => {
    const its = of(a);
    const last = [...its.talk].reverse();
    const users = last.find((i) => i.kind === "user");
    const said = last.find((i) => i.kind === "assistant");
    return {
      vendor: tiles().find((x) => x.ptyId === a.ptyId)?.kind, conversation: its.known, turn: its.turn, cut: false, fromEarlierTurn: false,
      ...(said?.kind === "assistant" ? { answer: said.text, answerKind: "text", finishedAtMs: its.endedAt } : {}),
      ...(users?.kind === "user" ? { turnAsks: { status: "known", cut: false, messages: [{ text: users.text, atMs: its.endedAt - 500, kind: "prompt" }] } } : {}),
      ...its.over,
    };
  });
  // As `compare.rs::prepare` puts the pieces together.
  t.fixture("compare_prepare_paste", ({ parts }: Record<string, unknown>) => {
    const p = parts as Record<string, string>;
    const text = ` ${[p.lead, p.question && `${p.questionLabel}\n${p.question}`, `${p.fromLabel}\n${p.answer}`].filter(Boolean).join("\n\n")}`;
    return { text, question: p.question, questionCut: false, questionLeftOut: false, answerCut: p.answer.length > 15_000 };
  });
  t.fixture("pty_write", ({ id, data }: Record<string, unknown>) => {
    const bytes = new TextDecoder().decode(new Uint8Array(data as number[])).replace(/\x1b\[20[01]~/g, "");
    writes.push({ pty: id as string, bytes });
    const text = bytes.replace(/\r$/, "");
    if (bytes.endsWith("\r") && text) gets(there[id as string], text);
  });
  seedBoard([]);
  act(() => {
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.behavior.wall = true;
    useSettings.setState({ settings, loaded: true });
    useUi.setState((s) => ({ settingsOverlayOpen: false, centerMode: { ...s.centerMode, [WS]: "wall" } }));
    useTiles.setState({ byWorkspace: {} });
    useWallChatView.setState({ byTile: {} });
    useWallOpen.setState({ byWorkspace: {}, open: {}, used: {}, fit: 2 });
    useDoctor.setState({ env: ENV } as never);
    useConnectView.setState({ byWorkspace: {} });
    useToasts.setState({ toasts: [] } as never);
  });
});
afterEach(() => {
  offs.splice(0).forEach((off) => off());
  act(() => resetWallAsk());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a new chat", () => {
  it("opens beside, in the same folder, gets one message once it is ready, and its answer goes back on a press", async () => {
    await page();
    await ask();
    expect(screen.getByLabelText<HTMLTextAreaElement>("What you ask").value).toBe(LEAD);
    expect(screen.getByText("Your question and Claude’s answer go with it.")).toBeTruthy();
    expect(writes).toEqual([]);
    await press();
    const t = fresh();
    expect([t.kind, t.cwd]).toEqual(["codex", "/p"]);
    // No name the person gave: after a `/clear` nothing types it there.
    expect([t.labelSource, t.userName]).toEqual(["auto", undefined]);
    act(() => useTiles.getState().setTitleLabel(t.id, "Something else", "auto"));
    expect(fresh().id).toBe(t.id);
    expect(useWallOpen.getState().byWorkspace[WS]).toEqual([named("Calendar").id, t.id]);
    await pass(5_000);
    expect(sent()).toEqual([]);

    runs(t, FREE);
    await pass(4_000);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toEqual({ pty: fresh().ptyId, bytes: ` ${LEAD}\n\nMy question to Claude:\nBuild the week view\n\nFrom Claude Code (Calendar):\nThe week view is done.\r` });
    expect(useWallAsk.getState().asks[named("Calendar").id]).toBeUndefined();
    expect(fresh().submittedAt).toBeTypeOf("number");
    // There: the words, and the rest behind Show.
    expect(inChat("Check of Calendar").queryByText(/The week view is done/)).toBeNull();
    fireEvent.click(inChat("Check of Calendar").getByRole("button", { name: "Show" }));
    expect(inChat("Check of Calendar").getByText(/The week view is done/)).toBeTruthy();

    answers(at(fresh()), "Sunday is missing.");
    await pass(3_000);
    expect(sent()).toHaveLength(1);
    await ask("Send back to Calendar");
    expect(screen.getByText("Codex’s answer goes with it.")).toBeTruthy();
    await press("Send back");
    await pass(1_500);
    expect(sent()).toHaveLength(2);
    expect(sent()[1].pty).toBe(named("Calendar").ptyId);
    expect(sent()[1].bytes).toBe(" This is a review of your last answer. Answer it, and change your work where the review is right.\n\nFrom Codex (Check of Calendar):\nSunday is missing.\r");
    expect(no("Send back to Calendar")).toBeNull();
    expect(inChat("Check of Calendar").getByRole("button", { name: "Ask another AI" })).toBeTruthy();
    // Nothing of it goes by itself, and nothing is on the disk or in the log.
    await pass(60_000);
    expect(sent()).toHaveLength(2);
    const kept = JSON.stringify(tauri().calls.filter((c) => !/^(pty_write|compare_prepare_paste)$/.test(c.cmd)).map((c) => c.args));
    expect(kept).not.toMatch(/week view is done|Sunday is missing/);
  });

  it.each([["asks for trust or anything else", ASKS], ["works", WORKS], ["has the person's text", TYPED], ["has no box yet", { ...FREE, boxDrawn: false, readyBox: false, promptIdle: false }], ["can't be read", null]])("waits while that chat %s, and never answers it", async (_what, screenNow) => {
    await page();
    await ask();
    await press();
    runs(fresh(), screenNow);
    await pass(40_000);
    expect(writes).toEqual([]);
    expect(button("Cancel")).toBeTruthy();
    at(fresh()).screen = FREE;
    await pass(3_000);
    expect(sent()).toHaveLength(1);
  });

  it("waits for a draft in the box Plyloft draws over it", async () => {
    await page();
    await ask();
    await press();
    act(() => setChatView(fresh().id, { draft: "wait" }));
    runs(fresh(), FREE);
    await pass(4_000);
    expect(writes).toEqual([]);
    act(() => setChatView(fresh().id, { draft: "" }));
    await pass(2_000);
    expect(sent()).toHaveLength(1);
  });

  it("cancelled, it never goes: the request is back, with that chat as who answers", async () => {
    await page();
    await ask();
    await press();
    runs(fresh(), ASKS);
    await pass(2_000);
    fireEvent.click(button("Cancel"));
    at(fresh()).screen = FREE;
    await pass(10_000);
    expect(writes).toEqual([]);
    expect(button(/^Check of Calendar · Codex/)).toBeTruthy();
  });

  it("closed, ended, or with a first message of the person's: the request comes back and says why", async () => {
    await page();
    await ask();
    await press();
    const t = fresh();
    runs(t, ASKS);
    await pass(1_000);
    there[fresh().ptyId!].talk = [says("user", "x", "mine")];
    Object.assign(there[fresh().ptyId!], { turn: "open", known: "known", screen: FREE });
    await pass(2_000);
    expect(writes).toEqual([]);
    expect(screen.getByText(/You had already written in that chat/)).toBeTruthy();
    expect(screen.getByLabelText<HTMLTextAreaElement>("What you ask").value).toBe(LEAD);

    // A new one again, and closed.
    fireEvent.click(button(/Change who answers/));
    fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitemradio", { name: /^Codex/ }));
    await pass(50);
    await press();
    act(() => useTiles.getState().removeTile(named("Check of Calendar · 2")?.id ?? tiles()[2].id));
    await pass(2_000);
    expect(writes).toEqual([]);
    expect(screen.getByText(/That chat was closed before it got your message/)).toBeTruthy();
  });

  it("with the first chat closed, or the Wall off, it never goes", async () => {
    const first = await page();
    await ask();
    await press();
    act(() => useTiles.getState().removeTile(first.id));
    runs(fresh(), FREE);
    await pass(5_000);
    expect(writes).toEqual([]);
    expect(JSON.stringify(useToasts.getState())).toContain("Not sent: the chat it came from was closed.");
  });

  it("with the first chat started again meanwhile it never goes, and the request is back with the reason", async () => {
    const first = await page();
    await ask();
    await press();
    there.again = { ...at(first) };
    act(() => useTiles.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [WS]: { ...s.byWorkspace[WS]!, tiles: s.byWorkspace[WS]!.tiles.map((x) => (x.id === first.id ? { ...x, ptyId: "again" } : x)) } } })));
    runs(fresh(), FREE);
    await pass(5_000);
    expect(writes).toEqual([]);
    expect(screen.getByText(/this chat started again meanwhile/)).toBeTruthy();
    expect(JSON.stringify(useToasts.getState())).not.toContain("was closed");
  });

  it("isn't Codex unless it can answer", async () => {
    act(() => useDoctor.setState({ report: { tools: [{ id: "codex", auth: { signedIn: false } }] } } as never));
    await page();
    await ask();
    expect(button("Ask Claude")).toBeTruthy();
    act(() => useDoctor.setState({ report: null } as never));
  });

  it("left in the other chat's box and closed here, it doesn't come back", async () => {
    gets = (t, text) => { t.screen = { ...TYPED, blockTail: `› ${text}` }; };
    await page();
    await ask();
    await press();
    runs(fresh(), FREE);
    await pass(15_000);
    expect(screen.getByText(/wasn’t sent. Press Enter there/)).toBeTruthy();
    const before = writes.length;
    fireEvent.click(button("Close"));
    at(fresh()).screen = FREE;
    await pass(20_000);
    expect(writes).toHaveLength(before);
    expect(document.querySelector(".wall-ask")).toBeNull();
  });

  it("with the Wall turned off while it waits, it never goes", async () => {
    await page();
    await ask();
    await press();
    act(() => useSettings.setState((s) => ({ settings: { ...s.settings, behavior: { ...s.settings.behavior, wall: false } } })));
    runs(fresh(), FREE);
    await pass(5_000);
    expect(writes).toEqual([]);
    expect(useWallAsk.getState()).toEqual({ asks: {}, passes: [], said: {}, offers: {} });
  });

  it("the same AI on another account", async () => {
    const rows = [{ id: null, name: "Personal", signedIn: "yes", isCurrent: true }, { id: "w", name: "Work", signedIn: "yes" }];
    tauri().fixture("ai_accounts_list", () => rows);
    act(() => useClaudeAccounts.setState({ rows } as never));
    await page();
    await ask();
    fireEvent.click(button(/Change who answers/));
    fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitemradio", { name: /^Claude · Work/ }));
    await pass(50);
    await press("Ask Claude");
    expect([fresh().kind, fresh().account]).toEqual(["claude", "w"]);
    runs(fresh(), FREE);
    await pass(3_000);
    expect(sent()).toHaveLength(1);
  });
});

describe("an open chat", () => {
  async function toOpen(now: TileScreenNow | null) {
    await page();
    const other = add("codex", "Notes");
    runs(other, FREE, [says("user", "n0", "Hi"), says("assistant", "n1", "Hello.")]);
    await pass(4_000);
    await ask();
    fireEvent.click(button(/Change who answers/));
    fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitemradio", { name: /^Notes/ }));
    await pass(50);
    at(named("Notes")).screen = now;
  }
  it("gets it at once, and comes beside", async () => {
    await toOpen(FREE);
    await press();
    await pass(5_000);
    expect(sent()).toHaveLength(1);
    expect(sent()[0].pty).toBe(named("Notes").ptyId);
    expect(useWallOpen.getState().byWorkspace[WS]).toContain(named("Notes").id);
  });
  it.each([["asking", ASKS], ["working", WORKS], ["with the person's text", TYPED], ["that can't be read", null]])("one %s gets nothing, then or later; the request says why", async (_what, now) => {
    await toOpen(now);
    await press();
    await pass(8_000);
    expect(writes).toEqual([]);
    expect(document.querySelector(".wall-ask-says")?.textContent).toMatch(/\S/);
    expect(document.querySelector(".wall-ask-says")?.textContent).not.toMatch(/\btile\b|\bpass\b/);
    at(named("Notes")).screen = FREE;
    await pass(20_000);
    expect(writes).toEqual([]);
  });
  it("one whose place in its conversation can't be told gets nothing", async () => {
    await toOpen(FREE);
    tauri().fixture("wall_chat_mark", () => null);
    await press();
    await pass(8_000);
    expect(writes).toEqual([]);
    expect(document.querySelector(".wall-ask-says")?.textContent).toMatch(/Can’t tell if Codex is ready/);
  });
  it("one with a draft in Plyloft's box gets nothing", async () => {
    await toOpen(FREE);
    act(() => setChatView(named("Notes").id, { draft: "mine" }));
    await press();
    await pass(5_000);
    expect(writes).toEqual([]);
  });
  it("is offered only where it can answer", async () => {
    await page();
    const other = add("codex", "Notes");
    runs(other, WORKS, [says("user", "n0", "Hi")]);
    add("codex", "Team one");
    runs(named("Team one"), FREE);
    act(() => useConnectView.setState({ byWorkspace: { [WS]: { run: { slots: [{ pty: named("Team one").ptyId }] } } } } as never));
    await ask();
    fireEvent.click(button(/Change who answers/));
    const menu = within(screen.getByRole("menu"));
    expect(menu.getByRole("menuitemradio", { name: /^Notes/ }).getAttribute("aria-disabled") ?? menu.getByRole("menuitemradio", { name: /^Notes/ }).hasAttribute("disabled")).toBeTruthy();
    expect(menu.getByText("Working")).toBeTruthy();
    expect(menu.queryByText("Team one")).toBeNull();
  });
});

describe("the request", () => {
  it("isn't there while the AI works or asks, for a chat of a team, or with no answer", async () => {
    const t = await page();
    expect(no("Ask another AI")).toBeTruthy();
    at(t).screen = WORKS;
    await pass(1_000);
    expect(no("Ask another AI")).toBeNull();
    at(t).screen = ASKS;
    await pass(3_000);
    expect(no("Ask another AI")).toBeNull();
    at(t).screen = FREE;
    await pass(3_000);
    expect(no("Ask another AI")).toBeTruthy();
    act(() => useConnectView.setState({ byWorkspace: { [WS]: { run: { slots: [{ pty: t.ptyId }] } } } } as never));
    await pass(1_000);
    expect(no("Ask another AI")).toBeNull();
  });

  it("Esc and Cancel send nothing", async () => {
    await page();
    await ask();
    fireEvent.keyDown(screen.getByLabelText("What you ask"), { key: "Escape" });
    await pass(1_000);
    expect(no("Ask Codex")).toBeNull();
    await ask();
    fireEvent.click(button("Cancel"));
    await pass(5_000);
    expect([writes, tiles().length]).toEqual([[], 1]);
  });

  it("a newer answer stops the press and is shown; the next one sends it", async () => {
    const t = await page();
    await ask();
    answers(at(t), "Now with Sunday.");
    await press();
    await pass(300);
    expect(tiles()).toHaveLength(1);
    expect(screen.getByDisplayValue("Now with Sunday.")).toBeTruthy();
    await press();
    runs(fresh(), FREE);
    await pass(3_000);
    expect(sent()[0].bytes).toContain("Now with Sunday.");
    expect(sent()[0].bytes).not.toContain("The week view is done.");
  });

  it("over the person's own change, they choose first", async () => {
    const t = await page();
    await ask();
    fireEvent.click(button("Show"));
    fireEvent.change(screen.getByDisplayValue("The week view is done."), { target: { value: "My own words." } });
    answers(at(t), "Now with Sunday.");
    await press();
    await pass(300);
    expect(tiles()).toHaveLength(1);
    expect(button("Ask Codex")).toHaveProperty("disabled", true);
    fireEvent.click(button("Keep my changes"));
    await pass(300);
    await press();
    runs(fresh(), FREE);
    await pass(3_000);
    expect(sent()[0].bytes).toContain("My own words.");
  });

  it("says that it is cut before it goes", async () => {
    await page("claude", { answer: "x".repeat(15_500) });
    fireEvent.click(button("Ask another AI"));
    await pass(300);
    expect(screen.getByText(/16,000/)).toBeTruthy();
    expect(writes).toEqual([]);
  });

  it("an Enter held or plain in its field sends nothing; with ⌘ it is the press, once", async () => {
    await page();
    await ask();
    const field = screen.getByLabelText("What you ask");
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.keyDown(field, { key: "Enter", metaKey: true, repeat: true });
    await pass(500);
    expect(tiles()).toHaveLength(1);
    fireEvent.keyDown(field, { key: "Enter", metaKey: true });
    fireEvent.keyDown(field, { key: "Enter", metaKey: true });
    await pass(500);
    expect(tiles()).toHaveLength(2);
  });

  it("⌘⇧Y opens it in the chat the keyboard is in", async () => {
    const t = await page();
    expect(askTarget(WS)).toBe(t.id);
    act(() => askByKey(t.id, ENV));
    await pass(300);
    expect(button("Ask Codex")).toBeTruthy();
    at(t).screen = WORKS;
    await pass(1_000);
    expect(askTarget(WS)).toBeNull();
  });

  it("for a plan that waits, from its ⋯; the plan's own question stays the person's", async () => {
    const t = await page("claude", { planPending: true, answerKind: "plan", answer: "1. Add Sunday", turn: "open" });
    at(t).screen = ASKS;
    await pass(3_000);
    fireEvent.click(document.querySelector(`[data-chat-files-open="${t.id}"]`)!);
    fireEvent.click(screen.getByRole("menuitem", { name: "Ask another AI" }));
    await pass(300);
    expect(screen.getByDisplayValue("Review this plan. Say what is missing or wrong before any code is written.")).toBeTruthy();
    await press();
    runs(fresh(), FREE);
    await pass(3_000);
    expect(sent()).toHaveLength(1);
    expect(sent()[0].pty).toBe(fresh().ptyId);
    expect(writes.every((w) => w.pty !== t.ptyId)).toBe(true);
    // The review can't go back over the plan's question.
    answers(at(fresh()), "Add a test.");
    await pass(3_000);
    await ask("Send back to Calendar");
    await press("Send back");
    await pass(3_000);
    expect(writes.every((w) => w.pty !== t.ptyId)).toBe(true);
    expect(document.querySelector(".wall-ask-says")?.textContent).toMatch(/\S/);
  });
});
