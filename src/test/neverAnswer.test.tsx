// 1.184.2: Plyloft answers no screen of an AI. A message for the Builder (the
// checks' result, a review, a held message) is typed with its Enter; on a
// screen that asks, that Enter is an answer. The walk of 2026-12-25: a
// session at Claude's "Trust this repository?" ended with "No, exit" the
// moment the card's checks passed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tauri } from "./tauri";
import questions from "./fixtures/agentQuestions.json";
import { promptBoxMatcherFor } from "../lib/attention";
import { setPlatformForTests } from "../lib/platform";
import {
  draftHoldNotice,
  forgetUnscannedKeys,
  setBuilderObserved,
  takeWaitingMessage,
  useBuilder,
  waitingMessageOf,
  writeBuilderInput,
  writePaste,
} from "../store/builderStore";
import { boxOf } from "./freeBox";
import type { BuilderBoxRead } from "../lib/builderBoxIpc";
import drawn from "./fixtures/drawnBoxes.json";
import { act, renderUi, screen, waitFor } from "./render";
import { TypedPromptNotice, WaitingMessage } from "../components/WaitingMessage";
import { isCopiedByHand } from "../lib/handedOverDelivery";
import { useToasts } from "../store/toastStore";

const typed = () =>
  tauri()
    .callsOf("pty_write")
    .map((c) => new TextDecoder().decode(new Uint8Array(c.args.data as number[])));

beforeEach(() => {
  vi.useFakeTimers();
  tauri().fixture("pty_write", null);
});
afterEach(() => vi.useRealTimers());

describe("a message while the session asks", () => {
  // Why the flag alone is no proof: the scan takes the walk's own screen (a
  // rule over the question, `❯` before "No, exit") for a prompt.
  it("the terminal's scan reads the walk's trust question as a prompt", () => {
    expect(promptBoxMatcherFor("claude")(question("claude: trust this repository, as drawn").rows.join("\n"))).toBe(true);
  });

  for (const s of questions.screens) {
    it(`types nothing on ${s.name}`, async () => {
      useBuilder.getState().attach("c1", "ws", "pty1", s.vendor as "claude" | "codex");
      tauri().fixture("builder_box_read", { vendor: s.vendor, rows: s.rows, lastOutputAt: 0 });
      // What the terminal's own scan says of that screen, as BuilderSession
      // reports it.
      useBuilder.getState().markPromptBox("c1", promptBoxMatcherFor(s.vendor)(s.rows.join("\n")));
      useBuilder.getState().inject("c1", "[Plyloft] Checks passed.");
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(typed()).toEqual([]);
    });
  }
});

/** One of the questions, by its name in the fixtures. */
const question = (name: string) => questions.screens.find((q) => q.name === name)!;
const trust = question("claude: trust this repository, as drawn").rows;
const attach = (vendor: "claude" | "codex" = "claude") => useBuilder.getState().attach("c1", "ws", "pty1", vendor);
const rt = () => useBuilder.getState().byCard.c1;

describe("a message the screen didn't take", () => {
  it("goes in once, in order, when the prompt is back, the terminal not shown", async () => {
    attach();
    tauri().fixture("builder_box_read", boxOf("claude", trust));
    useBuilder.getState().markPromptBox("c1", true);
    useBuilder.getState().inject("c1", "first");
    useBuilder.getState().inject("c1", "second");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(typed()).toEqual([]);
    expect(rt().pending).toEqual(["first", "second"]);
    // The person answers: the backend's screen alone says so.
    tauri().fixture("builder_box_read", boxOf("claude"));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(typed()).toEqual(["\x1b[200~first\n\nsecond\x1b[201~\r"]);
    expect(rt().pending).toEqual([]);
  });

  it("settles who waits for it only when it is in", async () => {
    attach();
    tauri().fixture("builder_box_read", boxOf("claude", trust));
    useBuilder.getState().markPromptBox("c1", true);
    const done = vi.fn();
    const queued = vi.fn();
    void useBuilder.getState().deliverWhenIdle("c1", "comments", queued)!.then(done);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(queued).toHaveBeenCalledTimes(1);
    expect(done).not.toHaveBeenCalled();
    tauri().fixture("builder_box_read", boxOf("claude"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(done).toHaveBeenCalledTimes(1);
    expect(typed()).toHaveLength(1);
  });

  it("fails who waits for it when the session ends first", async () => {
    attach();
    tauri().fixture("builder_box_read", boxOf("claude", trust));
    useBuilder.getState().markPromptBox("c1", true);
    const failed = vi.fn();
    void useBuilder.getState().deliverWhenIdle("c1", "comments")!.catch(failed);
    await vi.advanceTimersByTimeAsync(1_000);
    useBuilder.getState().detach("c1", "pty1");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(failed).toHaveBeenCalledTimes(1);
    expect(typed()).toEqual([]);
  });

  it("is refused at once where it may not wait", async () => {
    attach();
    tauri().fixture("builder_box_read", boxOf("claude", trust));
    useBuilder.getState().markPromptBox("c1", true);
    const failed = vi.fn();
    void useBuilder.getState().deliverWhenIdle("c1", "fix", undefined, undefined, { noHold: true })!.catch((e) => failed(e.message));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(failed).toHaveBeenCalledWith("The Builder isn't waiting at its prompt.");
    expect(typed()).toEqual([]);
    expect(rt().pending).toEqual([]);
  });

  it("says in the terminal that it waits, once overdue", async () => {
    attach();
    tauri().fixture("builder_box_read", boxOf("claude", ["A screen nobody knows"]));
    useBuilder.getState().markPromptBox("c1", true);
    useBuilder.getState().inject("c1", "hello");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(draftHoldNotice(rt())).toBeNull();
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(draftHoldNotice(rt())).toBe("A Plyloft message is waiting: Plyloft can't see an empty prompt in this session.");
    // With its text, to send by hand: then Plyloft doesn't type it too.
    expect(waitingMessageOf(rt())).toBe("hello");
    expect(await takeWaitingMessage("ws", "c1", "something else")).toBe(false);
    expect(await takeWaitingMessage("ws", "c1", "hello")).toBe(true);
    expect(waitingMessageOf(rt())).toBeNull();
    tauri().fixture("builder_box_read", boxOf("claude"));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(typed()).toEqual([]);
  });

  // Walk of 2026-12-25: a stopped Builder has drawn none of the letters typed
  // into it, so its box looks empty; the message went out joined to them.
  it("waits behind letters the session hasn't drawn, and the card says so", async () => {
    attach();
    let typedUnseen = true;
    tauri().fixture("builder_box_read", () => ({ ...boxOf("claude"), typedUnseen }));
    useBuilder.getState().markPromptBox("c1", true, true, false, true, false, false, false, false, false);
    useBuilder.getState().inject("c1", "hello");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(draftHoldNotice(rt())).toBe("A Plyloft message is waiting: send or clear what you typed in the Builder's prompt.");
    // A scan of that empty-looking screen changes nothing.
    useBuilder.getState().markPromptBox("c1", true, true, false, true, false, false, false, false, false);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(typed()).toEqual([]);
    expect(draftHoldNotice(rt())).toMatch(/send or clear what you typed/);
    typedUnseen = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(typed()).toHaveLength(1);
    expect(draftHoldNotice(rt())).toBeNull();
    expect(rt().pending).toEqual([]);
  });

  const claudeBox = (text: string) => boxOf("claude", ["─".repeat(40), `❯ ${text}`.trimEnd(), "─".repeat(40), "  ⏵⏵ auto mode on (shift+tab to cycle)"]);
  const scan = (draft: boolean) => useBuilder.getState().markPromptBox("c1", true, true, false, true, false, false, false, false, draft);

  // The walk of 31e808b: the card's terminal read the still empty box and
  // forgot the person had typed; drawn, their letters passed for nobody's.
  for (const sent of ["while it is stopped", "once it reads again"]) {
    it(`still waits once the letters are drawn, sent ${sent}`, async () => {
      attach();
      let seen: Partial<BuilderBoxRead> = { typedUnseen: true, unread: true };
      let text = "";
      tauri().fixture("builder_box_read", () => ({ ...claudeBox(text), ...seen }));
      scan(false);
      writeBuilderInput("pty1", "abc");
      scan(false);
      await vi.advanceTimersByTimeAsync(500);
      if (sent === "while it is stopped") useBuilder.getState().inject("c1", "hello");
      scan(false);
      await vi.advanceTimersByTimeAsync(5_000);
      [seen, text] = [{}, "abc"];
      if (sent !== "while it is stopped") useBuilder.getState().inject("c1", "hello");
      await vi.advanceTimersByTimeAsync(4_000);
      scan(true);
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(typed()).toEqual(["abc"]);
      expect(draftHoldNotice(rt())).toMatch(/send or clear what you typed/);
      text = "";
      scan(false);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(typed()).toHaveLength(2);
      expect(typed()[1]).toBe("\x1b[200~hello\x1b[201~\r");
    });
  }

  it("takes the backend's word that the text there is the person's", async () => {
    attach();
    tauri().fixture("builder_box_read", { ...claudeBox("abc"), typed: true });
    scan(false);
    useBuilder.getState().inject("c1", "hello");
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(typed()).toEqual([]);
    expect(draftHoldNotice(rt())).toMatch(/send or clear what you typed/);
  });

  it("waits while the session hasn't read a key, and says so once overdue", async () => {
    attach();
    let unread = true;
    tauri().fixture("builder_box_read", () => ({ ...boxOf("claude"), unread }));
    useBuilder.getState().markPromptBox("c1", true);
    useBuilder.getState().inject("c1", "hello");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(draftHoldNotice(rt())).toBeNull();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(typed()).toEqual([]);
    expect(waitingMessageOf(rt())).toBe("hello");
    unread = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(typed()).toHaveLength(1);
    expect(draftHoldNotice(rt())).toBeNull();
  });

  it("copied by the person, it isn't sent for whoever waited on it", async () => {
    attach();
    tauri().fixture("builder_box_read", boxOf("claude", trust));
    const outcome = useBuilder.getState().deliverWhenIdle("c1", "the fix")!.then(() => "sent", (e) => (isCopiedByHand(e) ? "copied" : "failed"));
    await vi.advanceTimersByTimeAsync(0);
    expect(await takeWaitingMessage("ws", "c1", "the fix")).toBe(true);
    expect(await outcome).toBe("copied");
    expect(rt().pending).toEqual([]);
  });

  it("copied while Plyloft tries it again: one of the two has it, never both, never none", async () => {
    for (const lands of [false, true]) {
      attach();
      tauri().fixture("builder_box_read", boxOf("claude", trust));
      const outcome = useBuilder.getState().deliverWhenIdle("c1", "the fix")!.then(() => "sent", (e) => (isCopiedByHand(e) ? "copied" : "failed"));
      await vi.advanceTimersByTimeAsync(0);
      let answer: (seen: ReturnType<typeof boxOf>) => void = () => {};
      tauri().fixture("builder_box_read", () => new Promise((resolve) => (answer = resolve)));
      useBuilder.getState().markPromptBox("c1", true);
      await vi.advanceTimersByTimeAsync(0);
      expect(rt().pending).toEqual([]);
      const taken = takeWaitingMessage("ws", "c1", "the fix");
      const seen = lands ? boxOf("claude") : boxOf("claude", trust);
      tauri().fixture("builder_box_read", seen);
      answer(seen);
      await vi.advanceTimersByTimeAsync(0);
      expect(await taken).toBe(!lands);
      expect(await outcome).toBe(lands ? "sent" : "copied");
      tauri().fixture("builder_box_read", boxOf("claude"));
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(typed().length).toBe(lands ? 1 : 0);
      expect(rt().pending).toEqual([]);
    }
  });

  it("isn't shown as stuck while a turn runs or a question is up, and the notice goes with the prompt back", async () => {
    attach();
    let rows = ["✻ Envisioning… (3m 2s · ↓ 4.4k tokens)", "", "─".repeat(40), "❯", "─".repeat(40), "  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt"];
    tauri().fixture("builder_box_read", () => boxOf("claude", rows));
    useBuilder.getState().inject("c1", "hello");
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(waitingMessageOf(rt())).toBeNull();
    rows = trust;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(waitingMessageOf(rt())).toBeNull();
    rows = ["A screen nobody knows"];
    await vi.advanceTimersByTimeAsync(60_000);
    expect(waitingMessageOf(rt())).toBe("hello");
    rows = boxOf("claude").rows;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(typed()).toHaveLength(1);
    expect(draftHoldNotice(rt())).toBeNull();
  });

  it("is seen on a screen that never stops redrawing, whose terminal is shown", async () => {
    attach("codex");
    setBuilderObserved("c1", true);
    try {
      tauri().fixture("builder_box_read", boxOf("codex", ["A screen nobody knows"]));
      useBuilder.getState().markPromptBox("c1", false);
      useBuilder.getState().inject("c1", "hello");
      for (let i = 0; i < 160; i++) {
        useBuilder.getState().markOutput("c1");
        await vi.advanceTimersByTimeAsync(1_000);
      }
      expect(waitingMessageOf(rt())).toBe("hello");
      expect(typed()).toEqual([]);
    } finally {
      setBuilderObserved("c1", false);
    }
  });

  // Walk 2026-12-25: a line comment held first, then "Not right" — the second,
  // refused at its own write, went in front of the first.
  it("goes in after the ones that already waited, whoever sends it", async () => {
    const later: Record<string, () => unknown> = {
      deliverWhenIdle: () => useBuilder.getState().deliverWhenIdle("c1", "second", undefined, "not-right"),
      inject: () => useBuilder.getState().inject("c1", "second"),
      sendHandedOver: () => useBuilder.getState().sendHandedOver("c1", { message: "second", handedOverAt: 1, findingIds: [] } as never),
    };
    for (const [name, send] of Object.entries(later)) {
      const before = typed().length;
      attach();
      tauri().fixture("builder_box_read", boxOf("claude", trust));
      useBuilder.getState().markPromptBox("c1", true);
      void useBuilder.getState().deliverWhenIdle("c1", "first", undefined, "comments");
      await vi.advanceTimersByTimeAsync(5_000);
      expect(rt().pending, name).toEqual(["first"]);
      void send();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(rt().pending, name).toEqual(["first", "second"]);
      tauri().fixture("builder_box_read", boxOf("claude"));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(typed().slice(before), name).toEqual(["\x1b[200~first\n\nsecond\x1b[201~\r"]);
    }
  });

  it("goes back in front of one that came while it was refused", async () => {
    attach();
    let release: (() => void) | undefined;
    tauri().fixture("builder_box_read", () => new Promise((resolve) => (release = () => resolve(boxOf("claude", trust)))));
    useBuilder.getState().markPromptBox("c1", true);
    void useBuilder.getState().deliverWhenIdle("c1", "first");
    await vi.advanceTimersByTimeAsync(10);
    useBuilder.getState().inject("c1", "second");
    release!();
    await vi.advanceTimersByTimeAsync(10);
    expect(rt().pending).toEqual(["first", "second"]);
  });

  it("isn't sent with text typed just before the card closed", async () => {
    attach();
    const box = (text: string) => boxOf("claude", ["─".repeat(40), `❯ ${text}`.trimEnd(), "─".repeat(40), "  ⏵⏵ auto mode on"]);
    tauri().fixture("builder_box_read", box("my own words"));
    useBuilder.getState().markPromptBox("c1", true);
    writeBuilderInput("pty1", "my own words");
    // The terminal goes before a scan read them.
    forgetUnscannedKeys("c1");
    useBuilder.getState().inject("c1", "hello");
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(typed()).toEqual(["my own words"]);
    expect(draftHoldNotice(rt())).toMatch(/send or clear what you typed/);
  });
});

// `builder_box_write` answers false too while something typed there waits to
// be read (`PTY_BUSY`), with the box on screen still free.
describe("a write refused behind what was typed there", () => {
  it("puts the message back in front of its queue, and it goes in once", async () => {
    attach();
    let busy = true;
    const written: string[] = [];
    tauri().fixture("builder_box_write", ({ data }: Record<string, unknown>) => {
      if (busy) return false;
      written.push(new TextDecoder().decode(new Uint8Array(data as number[])));
      return true;
    });
    useBuilder.getState().markPromptBox("c1", true);
    void useBuilder.getState().deliverWhenIdle("c1", "first");
    await vi.advanceTimersByTimeAsync(10);
    useBuilder.getState().inject("c1", "second");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(tauri().callsOf("builder_box_write").length).toBeGreaterThan(1);
    expect(rt().pending).toEqual(["first", "second"]);
    busy = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(written).toEqual(["\x1b[200~first\n\nsecond\x1b[201~\r"]);
    expect(rt().pending).toEqual([]);
  });
});

describe("a question that comes between the look and the write", () => {
  it("gets nothing: the backend says the screen changed, and it is read again", async () => {
    attach();
    let rows = boxOf("claude").rows;
    tauri().fixture("builder_box_read", () => boxOf("claude", rows));
    tauri().fixture("builder_box_write", () => {
      rows = trust;
      return false;
    });
    const refused = expect(writePaste("pty1", "hello")).rejects.toThrow(/isn't at its prompt/);
    await vi.advanceTimersByTimeAsync(5_000);
    await refused;
    expect(typed()).toEqual([]);
    expect(tauri().callsOf("builder_box_write")).toHaveLength(1);
  });

  it("gets no Enter from a paste already in Codex's box on Windows", async () => {
    setPlatformForTests("windows");
    attach("codex");
    let writes = 0;
    let rows = boxOf("codex").rows;
    tauri().fixture("builder_last_output_at", null);
    tauri().fixture("builder_box_read", () => boxOf("codex", rows));
    tauri().fixture("pty_write", () => {
      writes += 1;
      rows = question("codex: command approval").rows;
      return null;
    });
    const refused = expect(writePaste("pty1", "hello")).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(120_000);
    await refused;
    expect(writes).toBe(1);
    expect(typed().join("")).not.toContain("\r");
  });
});

// The screens as the backend itself draws them from the CLI's bytes
// (`builder_box.rs` checks the same file): the store's word on those rows.
describe("the backend's screens", () => {
  for (const s of drawn.screens) {
    it(`${s.free ? "types on" : "holds on"} ${s.name}`, async () => {
      useBuilder.getState().attach("c1", "ws", "pty1", s.vendor as "claude" | "codex");
      tauri().fixture("builder_box_read", boxOf(s.vendor, s.rows));
      useBuilder.getState().markPromptBox("c1", true);
      useBuilder.getState().inject("c1", "[Plyloft] Checks passed.");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(typed()).toHaveLength(s.free ? 1 : 0);
    });
  }
});

describe("the message on the card", () => {
  it("is shown with its text, and copying it takes it off the queue", async () => {
    vi.useRealTimers();
    const writeText = vi.fn(async () => {});
    const take = vi.fn(() => true);
    renderUi(<WaitingMessage text={"Checks failed:\n2 tests"} take={take} />);
    expect(screen.getByRole("status").querySelector("pre")!.textContent).toBe("Checks failed:\n2 tests");
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    act(() => screen.getByRole("button", { name: "Copy the message" }).click());
    await waitFor(() => expect(take).toHaveBeenCalledTimes(1));
    expect(writeText).toHaveBeenCalledWith("Checks failed:\n2 tests");
  });

  it("stays in the queue when it couldn't be copied", async () => {
    vi.useRealTimers();
    const take = vi.fn(() => true);
    renderUi(<WaitingMessage text="hello" take={take} />);
    Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("no")) }, configurable: true });
    act(() => screen.getByRole("button", { name: "Copy the message" }).click());
    await waitFor(() => expect(useToasts.getState().toasts.some((t) => t.title === "The message couldn't be copied")).toBe(true));
    expect(take).not.toHaveBeenCalled();
  });

  it("shows a planning conversation's first message that found no prompt, and the one left unsent", async () => {
    vi.useFakeTimers();
    let waiting: unknown = { text: "Card title: x", typed: false };
    tauri().fixture("typed_prompt_waiting", () => waiting);
    renderUi(<TypedPromptNotice ptyId="pty9" />);
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(screen.getByRole("status").textContent).toContain("Card title: x");
    waiting = { text: "Card title: x", typed: true };
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(screen.getByRole("status").textContent).toMatch(/not sent\. Press Enter there to send it\.$/);
    expect(screen.queryByRole("button", { name: "Copy the message" })).toBeNull();
    waiting = null;
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
