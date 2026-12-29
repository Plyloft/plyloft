import { Terminal } from "@xterm/xterm";
import { expect, it } from "vitest";
import {
  choiceMenuInView, codexAwaitingDecision, matchesCodexComposerIdle,
  scanTail, turnIdleMatcherFor,
} from "../lib/attention";
import { promptBoxState } from "../lib/promptBoxState";
import { liveScreenFacts } from "../lib/tileScreen";

const controls = "  ↑↓ choose · enter select · esc dismiss · type to continue";
const menu = ["  Your 2026 Codex Recap", "", "› Watch now", "  Don’t ask again for 2026", "", controls, "", ""];
const box = ["› Ask Codex to do anything", "", "  GPT-6.3-Astra high · ~/Test", "  ← for agents · ? for shortcuts"];

async function resize(rows: string[], width: number) {
  const term = new Terminal({ cols: 150, rows: 30, allowProposedApi: true });
  try {
    await new Promise<void>((done) => term.write(rows.join("\r\n"), done));
    term.resize(width, 30);
    return scanTail(term.buffer.active, term.rows, 20);
  } finally {
    term.dispose();
  }
}

it("keeps Recap above the composer blocking input when xterm breaks a word", async () => {
  for (const width of [150, 58, 49, 37, 34, 29, 24]) {
    const tail = await resize([...menu, ...box], width);
    expect(choiceMenuInView("codex", tail), String(width)).toBe(true);
    expect(liveScreenFacts("codex", tail.split("\n"), null).decision).toBe(true);
    expect(matchesCodexComposerIdle(tail)).toBe(false);
    expect(turnIdleMatcherFor("codex")(tail)).toBe(false);
    expect(codexAwaitingDecision(tail)).toBe(false);
  }
});

// Codex that never learned the terminal's colours, as in a window nobody sees,
// draws its box between two rules (0.180.0, 2026-12-29).
it("keeps Recap in view above a box drawn between two rules", async () => {
  const ruled = [...menu.slice(0, -1), "─".repeat(116), box[0], "─".repeat(116), ...box.slice(2)];
  const screen = ["  Local  ⌃x b cycle", "", ...ruled];
  const tail = screen.join("\n");
  expect(choiceMenuInView("codex", tail)).toBe(true);
  expect(liveScreenFacts("codex", screen, null).decision).toBe(true);
  expect(matchesCodexComposerIdle(tail)).toBe(false);
  expect(turnIdleMatcherFor("codex")(tail)).toBe(false);
  expect(promptBoxState("codex", screen)).toBe("asking");
});

it("sees the entire picker above an eight-row composer with a long path", async () => {
  const longBox = [...box];
  longBox[2] = "  GPT-6.3-Astra high · ~/Library/Application Support/com.mbadv.ply.test/app-tester/sandboxes/connect-mac-181";
  const tail = await resize([...menu, ...longBox], 26);
  expect(matchesCodexComposerIdle(tail)).toBe(false);
  expect(choiceMenuInView("codex", tail)).toBe(true);
});

it("does not mistake old or incomplete controls for a current Recap picker", async () => {
  for (const prior of [[], [...menu, "• Completed"], [controls.slice(0, -4)]]) {
    const tail = await resize([...prior, ...box], 37);
    expect(choiceMenuInView("codex", tail)).toBe(false);
    expect(matchesCodexComposerIdle(tail)).toBe(true);
  }
});
