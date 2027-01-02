// The Wall's box: one message opens one chat, and is never lost.
import { ENTER_HELD } from "../lib/heldEnter";
import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClaudeAccountRow, ShellEnvInfo } from "../ipc";
import { WallBox } from "../components/wallPage/WallBox";
import { setPlatformForTests } from "../lib/platform";
import { registerTileScreen, type TileScreenNow } from "../lib/tileScreen";
import { COMMANDS_INSIDE, goneWords, NOT_KEPT, whyWords, type BoxVendor } from "../lib/wallBoxWords";
import { useClaudeAccounts } from "../store/claudeAccountsStore";
import { resetDoctorReadsForTest, useDoctor } from "../store/doctorStore";
import { ptyIdFor, useTiles, type Tile } from "../store/tileStore";
import { useSettings } from "../store/settingsStore";
import { useSetup } from "../store/setupStore";
import { useToasts } from "../store/toastStore";
import { useUi } from "../store/uiStore";
import { boxOf, resetWallBoxForTest } from "../store/wallBox";
import { useWorkspaces } from "../store/workspaceStore";
import { boardWorkspace } from "./boardFixtures";
import { act, renderUi } from "./render";
import { tauri } from "./tauri";

const idle = (extra: Partial<TileScreenNow> = {}): TileScreenNow => ({
  tail: "", blockTail: "", promptIdle: true, draft: false, working: false, decision: false, overlay: false, readyBox: true, boxDrawn: true,
  lastOutputAt: 0, lastInputAt: 0, holds: () => null, ...extra,
});
const PROMPT: Partial<Tile> = {
  promptBoxIdle: true, inputEmpty: true, inputDraft: false, question: null, menuInView: false, lastOutputAt: 1, readiness: { lastOutputAt: 0, matcherIdle: true, leftReadyAt: 0 } as Tile["readiness"],
};
const screens = new Map<string, TileScreenNow>();
const offs: (() => void)[] = [];
let talk: Record<string, string>;
/** Whether the conversation's own file shows what was sent. */
let written: boolean;
let gone: string[];
let disk: Record<string, unknown>;

const tiles = () => useTiles.getState().byWorkspace.a?.tiles ?? [];
const patch = (id: string, over: Partial<Tile>) => act(() => useTiles.setState((s) => ({
  byWorkspace: { ...s.byWorkspace, a: { ...s.byWorkspace.a!, tiles: s.byWorkspace.a!.tiles.map((t) => (t.id === id ? { ...t, ...over } : t)) } },
})));
/** The terminal of a chat starts, and shows this. */
function shows(tile: Tile, over: Partial<Tile> = PROMPT, its = idle()): void {
  screens.set(tile.id, its);
  offs.push(registerTileScreen(tile.id, () => screens.get(tile.id) ?? null));
  patch(tile.id, { ptyId: ptyIdFor(tile.id), wantedPty: undefined, ...over });
}
const ptyOf = (id: string) => tiles().find((t) => t.id === id)!.ptyId;
const typed = () => tauri().callsOf("pty_write").map((c) => [c.args.id, new TextDecoder().decode(new Uint8Array(c.args.data as number[]))] as [string, string]);
const pass = (ms = 1500) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "What do you want to get done?" });
const write = (text: string) => fireEvent.change(field(), { target: { value: text } });
const enter = (over: object = {}) => fireEvent.keyDown(field(), { key: "Enter", ...over });
const said = () => screen.getByRole("status").textContent;
const ACCOUNTS = [
  { id: null, name: "Personal", isCurrent: true, signedIn: "yes" },
  { id: "acc-w", name: "Work", isCurrent: false, signedIn: "yes" },
] as unknown as ClaudeAccountRow[];

async function show(usual: BoxVendor = "claude") {
  const r = renderUi(<WallBox workspaceId="a" usual={usual} />);
  await pass(0);
  return r;
}

beforeEach(() => {
  vi.useFakeTimers();
  resetWallBoxForTest();
  resetDoctorReadsForTest();
  talk = {};
  written = true;
  gone = [];
  disk = {};
  useTiles.setState({ byWorkspace: {} });
  useDoctor.setState({ env: { claudePath: "/c", codexPath: "/x", codexHealthy: true } as unknown as ShellEnvInfo } as never);
  useWorkspaces.setState({ workspaces: [{ ...boardWorkspace, id: "a", cwd: "/p" }], activeId: "a" });
  useClaudeAccounts.setState({ rows: null, asked: true } as never);
  const t = tauri();
  t.allowUnhandled();
  t.fixture("wall_box_load", ({ workspaceId }: Record<string, unknown>) => structuredClone(disk[workspaceId as string] ?? null));
  t.fixture("wall_box_save", ({ workspaceId, kept }: Record<string, unknown>) => void (disk[workspaceId as string] = structuredClone(kept)));
  t.fixture("compare_tile_answer", ({ ptyId }: Record<string, unknown>) => ({ conversation: "known", turn: talk[ptyId as string] ?? "none", cut: false }));
  t.fixture("tile_screen_block", () => null);
  t.fixture("wall_box_gone", ({ paths }: Record<string, unknown>) => (paths as string[]).filter((p) => gone.includes(p)));
  t.fixture("pty_write", ({ id, data }: Record<string, unknown>) => {
    if (written && (data as number[]).slice(-1)[0] === 13) talk[id as string] = "open";
  });
});
afterEach(() => {
  offs.splice(0).forEach((off) => off());
  screens.clear();
  setPlatformForTests(null);
  vi.useRealTimers();
});

it("write, Enter: a chat opens in this project, the box is ready again, and the message goes in that chat alone", async () => {
  useTiles.getState().addClaudeTile("a", "/p");
  const open = tiles()[0];
  shows(open);
  await show();
  write("Make it faster\nand smaller");
  enter();
  expect(tiles().map((t) => [t.kind, t.cwd])).toEqual([["claude", "/p"], ["claude", "/p"]]);
  expect([field().value, document.activeElement === field()]).toEqual(["", true]);
  const mine = tiles()[1];
  write("Another one");
  enter();
  await pass(5000);
  // Neither has started, and nobody else gets the words.
  expect(typed()).toEqual([]);
  expect(said()).toBe("");
  shows(mine);
  await pass(5000);
  expect(new Set(typed().map(([id]) => id))).toEqual(new Set([ptyOf(mine.id)]));
  expect(typed().map(([, x]) => x).join("")).toContain("Make it faster\nand smaller");
  shows(tiles()[2]);
  await pass(5000);
  expect(typed().filter(([id]) => id === ptyOf(open.id))).toEqual([]);
  expect(typed().filter(([, x]) => x.includes("Another one")).map(([id]) => id)).toEqual([ptyOf(tiles()[2].id)]);
  expect(boxOf("a").unsent).toEqual([]);
});

it("Shift and Enter is a new line, an input method's Enter ends its word, a held Enter starts one chat", async () => {
  await show();
  write("こ");
  for (const over of [{ shiftKey: true }, { isComposing: true }, { keyCode: 229 }, { repeat: true }]) enter(over);
  expect(tiles()).toEqual([]);
  write("   ");
  enter();
  expect(tiles()).toEqual([]);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "New chat" }).disabled).toBe(true);
});

it("given the keyboard after an Enter with words in it, it starts nothing until the person does something there", async () => {
  await show();
  write("Make it faster");
  fireEvent.keyDown(document.body, { key: "Enter" });
  act(() => field().focus());
  enter();
  expect([tiles(), said()]).toEqual([[], ENTER_HELD]);
  fireEvent.keyDown(field(), { key: "ArrowLeft" });
  enter();
  expect([tiles().length, said()]).toEqual([1, ""]);
});

describe("the message is never lost", () => {
  it.each<[string, Partial<Tile>, Partial<TileScreenNow>, Parameters<typeof whyWords>[0]]>([
    ["the folder", { question: "trust" }, { decision: true, boxDrawn: false }, "trust"],
    ["a sign-in", {}, { promptIdle: false, readyBox: false, boxDrawn: false, blockTail: "Select login method:\n❯ 1. Claude account" }, "signIn"],
    ["a question", { menuInView: true }, { decision: true }, "question"],
    ["text of the person's", { inputEmpty: false, inputDraft: true }, { draft: true }, "text"],
  ])("%s holds it, one line says so, and it goes in once the person answered", async (_, tile, its, why) => {
    await show();
    write("Make it faster");
    enter();
    const mine = tiles()[0];
    shows(mine, { ...PROMPT, promptBoxIdle: false, ...tile }, idle(its));
    await pass(3000);
    expect(typed()).toEqual([]);
    expect(said()).toContain(whyWords(why, "Claude"));
    screens.set(mine.id, idle());
    patch(mine.id, PROMPT);
    await pass(5000);
    expect(typed().map(([, x]) => x).join("")).toContain("Make it faster");
    expect(said()).toBe("");
  });

  it("its chat ended, was closed or has begun: the text is in the box again, with one sentence", async () => {
    await show();
    const goes: [Parameters<typeof whyWords>[0], (t: Tile) => void][] = [
      ["ended", (t) => patch(t.id, { status: "crashed" })],
      ["closed", (t) => patch(t.id, { pendingClose: true })],
      ["begun", (t) => { shows(t); talk[ptyOf(t.id)!] = "open"; }],
      ["limit", (t) => shows(t, { ...PROMPT, question: "usageLimit" })],
    ];
    for (const [why, then] of goes) {
      write(`For ${why}`);
      enter();
      then(tiles()[tiles().length - 1]);
      await pass(2000);
      expect([field().value, said()]).toEqual([`For ${why}`, whyWords(why, "Claude")]);
    }
    expect(typed()).toEqual([]);
    write("Else");
    expect(said()).toBe("");
  });

  it("at its limit right after it got the message, the text comes back to start on another", async () => {
    await show();
    write("Make it faster");
    enter();
    const mine = tiles()[0];
    shows(mine);
    await pass(4000);
    expect([typed().length > 0, field().value]).toEqual([true, ""]);
    patch(mine.id, { question: "usageLimit" });
    await pass(2000);
    expect([field().value, said()]).toEqual(["Make it faster", whyWords("limit", "Claude", true)]);
  });

  it("its chat ends right after Enter: the text is back, unless the conversation has it", async () => {
    await show();
    for (const has of [false, true]) {
      written = has;
      write("Make it faster");
      enter();
      const mine = tiles()[tiles().length - 1];
      shows(mine);
      await pass(3000);
      expect(typed().slice(-1)[0][1]).toContain("Make it faster");
      patch(mine.id, { status: "crashed" });
      await pass(2000);
      expect([field().value, said()]).toEqual(has ? ["", ""] : ["Make it faster", whyWords("endedSent", "Claude")]);
      expect(boxOf("a").unsent).toEqual([]);
      write("");
    }
  });

  it("not shown by the conversation: it is kept, and one sentence says so until it is", async () => {
    await show();
    written = false;
    write("Make it faster");
    enter();
    const mine = tiles()[0];
    shows(mine);
    await pass(6000);
    expect([said(), boxOf("a").unsent.length]).toEqual(["", 1]);
    await pass(20_000);
    expect(said()).toContain(whyWords("unsure", "Claude"));
    expect(screen.getByRole("button", { name: "Open its chat" })).toBeTruthy();
    expect(typed()).toHaveLength(1);
    expect((disk.a as { unsent: unknown[] }).unsent).toHaveLength(1);
    talk[ptyOf(mine.id)!] = "done";
    await pass(2000);
    expect([said(), field().value, boxOf("a").unsent]).toEqual(["", "", []]);
  });

  it("left in its chat's box and sent from there by the person: it isn't given back", async () => {
    await show();
    write("Make it faster");
    enter();
    const mine = tiles()[0];
    shows(mine);
    written = false;
    tauri().fixture("pty_write", () => void screens.set(mine.id, idle({ draft: true, blockTail: "❯ Make it faster" })));
    await pass(12_000);
    expect(said()).toContain(whyWords("left", "Claude"));
    screens.set(mine.id, idle());
    await pass(1000);
    talk[ptyOf(mine.id)!] = "open";
    await pass(8000);
    expect([field().value, said(), boxOf("a").unsent]).toEqual(["", "", []]);
  });

  it("the folder's line goes as soon as the folder is trusted, before the text is in", async () => {
    await show();
    write("Make it faster");
    enter();
    const mine = tiles()[0];
    shows(mine, { ...PROMPT, question: "trust" }, idle({ decision: true, boxDrawn: false }));
    await pass();
    expect(said()).toContain(whyWords("trust", "Claude"));
    tauri().fixture("pty_write", () => new Promise(() => {}));
    screens.set(mine.id, idle());
    patch(mine.id, PROMPT);
    await pass(4000);
    expect(said()).toBe("");
  });

  it("what can't be kept on the disk is said once, until it can", async () => {
    await show();
    tauri().fixture("wall_box_save", () => { throw new Error("No space left on device"); });
    write("Make it faster");
    await pass(1000);
    write("Make it faster and smaller");
    await pass(1000);
    expect(said()).toBe(NOT_KEPT);
    tauri().fixture("wall_box_save", () => undefined);
    write("Make it");
    await pass(1000);
    expect(said()).toBe("");
  });

  it("a file that is gone says so, and nothing goes without it", async () => {
    gone = ["/tmp/a.png"];
    disk.a = { text: "Look at this", files: [{ path: "/tmp/a.png", name: "a.png" }, { path: "/tmp/b.png", name: "b.png" }] };
    await show();
    expect(said()).toBe(goneWords(["a.png"]));
    enter();
    expect(tiles()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Remove a.png" }));
    expect(said()).toBe("");
    enter();
    // Gone while its chat was starting.
    gone = ["/tmp/b.png"];
    shows(tiles()[0]);
    await pass(3000);
    expect(typed()).toEqual([]);
    expect([field().value, said()]).toEqual(["Look at this", goneWords(["b.png"])]);
  });

  it("with something else being written it waits beside it, for the person's press", async () => {
    await show();
    write("First");
    enter();
    write("Second");
    patch(tiles()[0].id, { status: "crashed" });
    await pass();
    expect(field().value).toBe("Second");
    expect(said()).toContain("First");
    expect(screen.queryByRole("button", { name: "Open its chat" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Put it back here" }));
    expect([field().value, said()]).toEqual(["First\n\nSecond", ""]);
  });

  it("put back while it waits, it goes in that chat no more", async () => {
    await show();
    write("Make it faster");
    enter();
    const mine = tiles()[0];
    shows(mine, { ...PROMPT, question: "trust" }, idle({ decision: true, boxDrawn: false }));
    await pass();
    expect(screen.getByRole("button", { name: "Open its chat" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Put it back here" }));
    expect(field().value).toBe("Make it faster");
    screens.set(mine.id, idle());
    patch(mine.id, PROMPT);
    await pass(5000);
    expect(typed()).toEqual([]);
  });

  it("no such AI, an account signed out: nothing opens and the text stays", async () => {
    disk.a = { pick: { provider: "claude", account: "acc-w" }, text: "Make it faster" };
    useClaudeAccounts.setState({ rows: ACCOUNTS.map((a) => (a.id ? { ...a, signedIn: "no" } : a)) } as never);
    await show();
    enter();
    expect([tiles().length, field().value]).toEqual([0, "Make it faster"]);
    expect(said()).toContain("Claude · Work is signed out.");
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    // An account Plyloft added is signed in where it is listed, not in Setup.
    expect([useSetup.getState().open, useUi.getState().settingsRow]).toEqual([false, "Work"]);
    act(() => useUi.getState().setSettingsOverlayOpen(false));
  });

  it("Plyloft closed meanwhile: what no chat had taken, and what was being written, are there again", async () => {
    const r = await show();
    write("First");
    enter();
    write("Second");
    await pass(1000);
    expect(disk.a).toEqual({ text: "Second", files: [], unsent: [{ text: "First", files: [] }] });
    r.unmount();
    act(() => { resetWallBoxForTest(); useTiles.setState({ byWorkspace: {} }); });
    await show();
    expect(field().value).toBe("First\n\nSecond");
    await pass(1000);
    expect(disk.a).toEqual({ text: "First\n\nSecond", files: [], unsent: [] });
  });
});

it("a command is said to work inside a chat; a path isn't one", async () => {
  await show();
  for (const [text, says] of [["/clear", true], [" !ls", true], ["/", true], ["/tmp/a.log is empty", false], ["Do it!", false]] as const) {
    write(text);
    expect(said(), text).toBe(says ? COMMANDS_INSIDE : "");
  }
});

it("an empty project opens with the keyboard in it, and one with tiles doesn't", async () => {
  const r = renderUi(<WallBox workspaceId="a" usual="claude" alone />);
  await pass(0);
  expect(document.activeElement).toBe(field());
  r.unmount();
  await show();
  expect(document.activeElement).toBe(document.body);
});

it("an empty project leaves the keyboard where the person has put it", async () => {
  const other = document.body.appendChild(document.createElement("input"));
  other.focus();
  renderUi(<WallBox workspaceId="a" usual="claude" alone />);
  await pass(0);
  expect(document.activeElement).toBe(other);
  other.remove();
});

describe("no AI is ready", () => {
  const newChat = () => screen.getByRole<HTMLButtonElement>("button", { name: "New chat" });
  const env = (over: object) => act(() => useDoctor.setState({ env: { codexHealthy: true, ...over } } as never));
  afterEach(() => act(() => { useSetup.getState().closeSetup(); useDoctor.setState({ report: null } as never); }));

  it("none on this computer: one line with both, equal; what is written stays, and goes only on a press", async () => {
    env({});
    await show("codex");
    expect(said()).toContain("Plyloft needs Claude or Codex. Neither is on this Mac yet.");
    const [claude, codex] = ["Set up Claude", "Set up Codex"].map((name) => screen.getByRole("button", { name }));
    expect(claude.className).toBe(codex.className);
    expect(screen.queryByRole("button", { name: /^(Starts with|Resume a chat)/ })).toBeNull();
    expect(screen.getByRole("button", { name: "New terminal" })).toBeTruthy();
    write("Make it faster");
    enter();
    expect([tiles().length, field().value, newChat().disabled]).toEqual([0, "Make it faster", true]);
    fireEvent.click(codex);
    expect(useSetup.getState()).toMatchObject({ open: true, step: "ai", alone: true, aiAction: { tool: "codex", action: "install" } });
    env({ codexPath: "/x" });
    await pass(5000);
    expect([tiles().length, field().value, newChat().disabled, said()]).toEqual([0, "Make it faster", false, ""]);
    enter();
    expect(tiles().map((t) => t.kind)).toEqual(["codex"]);
  });

  it("with Program folders set, Setup opens and nothing is started by itself", async () => {
    const before = useSettings.getState().settings;
    act(() => useSettings.setState({ settings: { ...before, shell: { ...before.shell, pathOverride: "/opt/bin" } } }));
    env({});
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Set up Claude" }));
    expect(useSetup.getState()).toMatchObject({ open: true, step: "ai", aiAction: null });
    act(() => useSettings.setState({ settings: before }));
  });

  it("Codex known to be signed out: said, with Sign in; Claude stays one choice away", async () => {
    act(() => useDoctor.setState({ report: { tools: [{ id: "codex", found: true, versionOk: true, auth: { signedIn: false } }] } } as never));
    await show("codex");
    write("Make it faster");
    expect([said(), newChat().disabled]).toEqual(["Codex is signed out.Sign in", true]);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(useSetup.getState()).toMatchObject({ open: true, aiAction: { tool: "codex", action: "sign-in" } });
    act(() => useSetup.getState().closeSetup());
    fireEvent.click(screen.getByRole("button", { name: /^Starts with/ }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Claude" }));
    expect([said(), newChat().disabled, field().value]).toEqual(["", false, "Make it faster"]);
  });

  it("Setup closed: which AIs are here is read again", async () => {
    env({});
    await show();
    const read = vi.fn(async () => {});
    const was = useDoctor.getState().reprobe;
    act(() => useDoctor.setState({ reprobe: read }));
    fireEvent.click(screen.getByRole("button", { name: "Set up Claude" }));
    expect(read).not.toHaveBeenCalled();
    act(() => useSetup.getState().closeSetup());
    expect(read).toHaveBeenCalledTimes(1);
    act(() => useDoctor.setState({ reprobe: was }));
  });
});

describe("put right outside Setup", () => {
  const reads = (what: "refresh" | "reprobe") => {
    const read = vi.fn(async () => {});
    const was = useDoctor.getState()[what];
    act(() => useDoctor.setState({ [what]: read }));
    offs.push(() => act(() => useDoctor.setState({ [what]: was, report: null } as never)));
    return read;
  };
  const shell = (matcherIdle: boolean) => ({ readiness: { lastOutputAt: 1, matcherIdle, leftReadyAt: 0 } as Tile["readiness"] });

  it("Codex signed in from a terminal here: read again as its command ends, not before", async () => {
    act(() => useDoctor.setState({ report: { tools: [{ id: "codex", found: true, versionOk: true, auth: { signedIn: false } }] } } as never));
    const read = reads("refresh");
    act(() => void useTiles.getState().addShellTile("a", "/p"));
    const { id } = tiles()[0];
    patch(id, shell(true));
    await show("codex");
    patch(id, shell(false));
    expect(read).not.toHaveBeenCalled();
    patch(id, shell(true));
    expect(read).toHaveBeenCalledTimes(1);
    patch(id, { label: "Another name" });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("back in the window while the programs are being looked for: not looked for twice", async () => {
    act(() => useDoctor.setState({ env: {} } as never));
    let answer = (_: unknown) => {};
    tauri().fixture("shell_env_retry", () => new Promise((r) => (answer = r)));
    await show();
    const asked = () => tauri().callsOf("shell_env_retry").length;
    fireEvent.focus(window);
    fireEvent.focus(window);
    expect(asked()).toBe(1);
    await act(async () => answer({}));
    // Nor again within ten seconds of its end.
    await pass(9_000);
    fireEvent.focus(window);
    expect(asked()).toBe(1);
    // The computer's clock goes back an hour: the ten seconds are the same.
    vi.setSystemTime(Date.now() - 3_600_000);
    await pass(1_500);
    fireEvent.focus(window);
    expect(asked()).toBe(2);
    await act(async () => answer({}));
  });

  it("a command that ends is always looked after, once more for all that end during a search", async () => {
    act(() => useDoctor.setState({ env: {} } as never));
    const answers: ((env: object) => void)[] = [];
    tauri().fixture("shell_env_retry", () => new Promise((r) => answers.push(r)));
    act(() => void useTiles.getState().addShellTile("a", "/p"));
    const { id } = tiles()[0];
    await show();
    const ends = () => { patch(id, shell(false)); patch(id, shell(true)); };
    ends();
    expect(answers).toHaveLength(1);
    ends();
    ends();
    expect(answers).toHaveLength(1);
    await act(async () => answers[0]({}));
    await pass(0);
    expect(answers).toHaveLength(2);
    await act(async () => answers[1]({}));
    await pass(0);
    expect(answers).toHaveLength(2);
    // No ten seconds for this one.
    ends();
    expect(answers).toHaveLength(3);
    await act(async () => answers[2]({}));
  });
});

describe("what the chat starts with", () => {
  const choice = () => screen.getByRole("button", { name: /^Starts with/ });
  const pick = (name: string) => {
    fireEvent.click(choice());
    fireEvent.click(screen.getByRole("menuitemradio", { name }));
  };

  it("with one account says nothing of it, and keeps the choice for the project", async () => {
    await show();
    expect(choice().textContent).toBe("Claude");
    pick("Codex");
    write("Hello");
    enter();
    await pass(0);
    expect(tiles().map((t) => t.kind)).toEqual(["codex"]);
    expect((disk.a as { pick: object }).pick).toEqual({ provider: "codex" });
  });

  it("Codex's first message has its picture by itself, before the words", async () => {
    gone = [];
    disk.a = { text: "Look at this", files: [{ path: "/tmp/b.png", name: "b.png" }] };
    await show();
    pick("Codex");
    enter();
    await pass(0);
    shows(tiles()[0]);
    await pass(3000);
    expect(typed().map(([, t]) => t)).toEqual(["\x1b[200~'/tmp/b.png'\x1b[201~\x1b[200~ Look at this\x1b[201~\r"]);
  });

  // On Windows they go one by one, and the words after them.
  it("with only the picture in Codex's box, an Enter there doesn't lose the words", async () => {
    setPlatformForTests("windows");
    gone = [];
    disk.a = { text: "Look at this", files: [{ path: "C:\\b.png", name: "b.png" }] };
    await show();
    pick("Codex");
    enter();
    await pass(0);
    const tile = tiles()[0];
    shows(tile);
    await pass(3000);
    expect(typed()).toHaveLength(1);
    await pass(17_000);
    talk[tile.ptyId ?? ptyOf(tile.id)!] = "open";
    await pass(10_000);
    expect(typed().map(([, t]) => t).join("")).not.toContain("Look at this");
    expect(field().value).toBe("Look at this");
    expect(boxOf("a").files).toHaveLength(1);
    expect(said()).toBe(whyWords("part", "Codex"));
  });

  it("any account and any model, passed as each AI takes it", async () => {
    useClaudeAccounts.setState({ rows: ACCOUNTS } as never);
    // Read again when the menu mounts, so the app is what has to answer it.
    tauri().fixture("model_catalog_get", { claude: { efforts: [], models: [{ id: "opus-x", label: "Opus X" }] }, codex: { efforts: [], models: [{ id: "gpt-x", label: "GPT X" }] } });
    await show();
    await pass(0);
    expect(choice().textContent).toBe("Claude · Personal");
    pick("Claude · Work");
    pick("Opus X");
    expect(choice().textContent).toBe("Claude · Work · Opus X");
    write("One");
    enter();
    // Another AI hasn't got that model.
    pick("Codex");
    expect(choice().textContent).toBe("Codex");
    pick("GPT X");
    write("Two");
    enter();
    expect(tiles().map((t) => [t.kind, t.account, t.args])).toEqual([["claude", "acc-w", ["--model", "opus-x"]], ["codex", undefined, ["-m", "gpt-x"]]]);
  });

  it("an AI or an account that is gone gives way to one that is here", async () => {
    disk.a = { pick: { provider: "claude", account: "gone" } };
    useClaudeAccounts.setState({ rows: ACCOUNTS } as never);
    await show();
    expect(choice().textContent).toBe("Claude · Personal");
    act(() => useDoctor.setState({ env: { codexPath: "/x", codexHealthy: true } as unknown as ShellEnvInfo } as never));
    fireEvent.click(choice());
    expect(screen.queryByRole("menuitemradio", { name: /^Claude/ })).toBeNull();
  });

  it("the AI chosen before isn't on this computer any more: the usual one starts", async () => {
    disk.a = { pick: { provider: "codex", model: "gpt-x" } };
    useDoctor.setState({ env: { claudePath: "/x", claudeHealthy: true } as unknown as ShellEnvInfo } as never);
    await show();
    expect(choice().textContent).toBe("Claude");
  });
});

it("files dropped or pasted go with the message, and text beside them is pasted as text", async () => {
  let n = 0;
  tauri().fixture("fs_save_dropped_file", () => `/tmp/f ${++n}.md`);
  tauri().fixture("fs_open_dropped", () => ({ path: "/p/docs/notes.md", inside: true }));
  await show();
  // jsdom's File has no `arrayBuffer`.
  const file = Object.assign(new File(["x"], "notes.md", { type: "text/markdown" }), { arrayBuffer: async () => new Uint8Array([120]).buffer });
  const data = (types: string[]) => ({ types, files: [file], items: [], getData: () => "" });
  fireEvent.paste(field(), { clipboardData: data(["text/plain", "Files"]) });
  await pass(50);
  expect(screen.queryByRole("list")).toBeNull();
  const zone = screen.getByRole("region", { name: "Start a chat" });
  fireEvent.dragOver(zone, { dataTransfer: data(["Files"]) });
  expect(zone.dataset.over).toBe("true");
  fireEvent.drop(zone, { dataTransfer: data(["Files"]) });
  fireEvent.paste(field(), { clipboardData: data(["Files"]) });
  await vi.waitFor(() => expect(within(screen.getByRole("list")).getAllByRole("listitem")).toHaveLength(2));
  await pass(50);
  expect(zone.dataset.over).toBeUndefined();
  write("Read this");
  enter();
  shows(tiles()[0]);
  await pass(5000);
  expect(typed().map(([, x]) => x).join("")).toContain("Read this\n'/p/docs/notes.md' '/tmp/f 1.md'");
  expect(screen.queryByRole("list")).toBeNull();
  expect(useToasts.getState().toasts).toEqual([]);
});

it("a picture's Enter that Claude dropped is pressed once more, only on a box that holds these words", async () => {
  for (const [tail, over, enters] of [["❯ [Image #1] Look at this", {}, 2], ["❯ Mine", {}, 1], ["❯ [Image #1] Look at this", { lastInputAt: 1 }, 1],
    ["❯ [Image #1] Look at this", { decision: null }, 1], ["❯ [Image #1] Look at this", { working: null }, 1], ["❯ [Image #1] Look at this", { boxDrawn: null }, 1], ["❯ [Image #1] Look at this", "question", 1]] as const) {
    disk.a = { text: "Look at this", files: [{ path: "/tmp/a.png", name: "a.png" }] };
    act(() => { resetWallBoxForTest(); useTiles.setState({ byWorkspace: {} }); });
    const r = await show();
    enter();
    const mine = tiles()[0];
    shows(mine);
    const from = typed().length;
    tauri().fixture("pty_write", ({ data }: Record<string, unknown>) => {
      const sent = (data as number[]).length === 1;
      screens.set(mine.id, sent ? idle({ working: true, promptIdle: false }) : idle({ draft: true, blockTail: tail, ...(over === "question" ? {} : over) }));
      if (sent) talk[ptyOf(mine.id)!] = "open";
      else if (over === "question") patch(mine.id, { menuInView: true });
    });
    await pass(12_000);
    expect(typed().slice(from).map(([, x]) => x.match(/\r$/)).filter(Boolean), tail).toHaveLength(enters);
    expect(said() === "", tail).toBe(enters === 2);
    r.unmount();
  }
});

it("an old chat is one press away, in History, on this project's chats", async () => {
  useUi.getState().setHistoryView({ tab: "runs", workspaceId: null, text: "old", fromSearch: false });
  await show();
  fireEvent.click(screen.getByRole("button", { name: "Resume a chat" }));
  expect(useUi.getState().centerMode.a).toBe("activity");
  expect(useUi.getState().historyView).toMatchObject({ tab: "sessions", workspaceId: "a", text: "" });
});
