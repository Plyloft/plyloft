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
import { draftHoldNotice, useBuilder, writePaste } from "../store/builderStore";
import { boxOf } from "./freeBox";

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
    expect(draftHoldNotice(rt())).toMatch(/goes in once the Builder is back at its empty prompt/);
    expect(typed()).toEqual([]);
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
