// Whether a tile takes a message, at every width a tile can have, with and
// without the person's own status line. REAL: `claude-narrow-clock-start.txt`
// (Claude 2.1.358, 35 columns, a clock) and the 35-column frames of
// `compare_fixtures/screens`. COMPOSED: every other width and mode, by the way
// Claude cuts its footer in the real frames at 35, 39, 56, 60 and 89 columns
// (it has the width less four; the mode's hint goes first, then the rest is cut
// with `…`), and by word wrap for Codex, whose real frames are 35 and 116 wide.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { deliveryGate } from "../lib/compareView";
import type { CompareAnswer } from "../lib/compareIpc";
import { targetAsksWords, targetDraftWords, targetUnknownWords, targetWorkingWords } from "../lib/compareWords";
import { liveScreenFacts, type TileScreenNow } from "../lib/tileScreen";
import { factsOfTile } from "../store/compareActions";
import type { Tile } from "../store/tileStore";

type Vendor = "claude" | "codex";
type Say = { turn?: CompareAnswer["turn"]; conversation?: CompareAnswer["conversation"]; typed?: boolean };
const NOW = 1_000_000;
const WIDTHS = Array.from({ length: 105 }, (_, i) => i + 16);
const file = (path: string) => readFileSync(path, "utf8").trimEnd().split("\n");
const real = (name: string) => {
  const rows = file(`src-tauri/src/compare_fixtures/screens/${name}`);
  return rows.slice(rows.indexOf("# ----") + 1);
};

const gate = (vendor: Vendor, rows: string[], { turn = "none", conversation = "known", typed = false }: Say = {}) => {
  const box = [...rows].reverse().find((r) => /^[❯›]/.test(r)) ?? "";
  // The CLI's own suggestion is faint; the person's text isn't.
  const cells = [...box].map((ch, i) => ({ ch, plain: i === 0 || typed }));
  const screen = { ...liveScreenFacts(vendor, rows, cells), overlay: false, lastOutputAt: NOW - 60_000, lastInputAt: 0, holds: () => null } as TileScreenNow;
  const tile = { id: "t", kind: vendor, label: vendor, status: "running", ptyId: "p", startedAt: 0, lastOutputAt: NOW - 60_000, promptBoxIdle: screen.promptIdle, inputDraft: screen.draft } as unknown as Tile;
  const facts = factsOfTile(tile, screen, NOW);
  // The store's own look at a Codex tile, not made here: it adds "working" only.
  if (vendor === "codex") facts.working ??= screen.working;
  return deliveryGate(vendor, facts, { vendor, conversation, turn, cut: false }, "send");
};

const wrap = (text: string, width: number, indent = "  ") => {
  const out: string[] = [];
  for (const word of text.split(" ")) {
    const last = out.length - 1;
    if (last >= 0 && `${out[last]} ${word}`.length <= width) out[last] += ` ${word}`;
    else out.push(indent + word);
  }
  return out;
};
const cutTo = (text: string, width: number) => (text.length <= width ? text : `${text.slice(0, width - 1)}…`);

// ── Claude ──
const MODES = [
  { line: "⏵⏵ auto mode on", hint: " (shift+tab to cycle)" },
  { line: "⏵⏵ accept edits on", hint: " (shift+tab to cycle)" },
  { line: "⏸ plan mode on", hint: " (shift+tab to cycle)" },
  { line: "⏸ manual mode on", hint: " · ? for shortcuts" },
  { line: "⏵⏵ don't ask on", hint: " (shift+tab to cycle)" },
  { line: "⏵⏵ bypass permissions on", hint: " (shift+tab to cycle)" },
];
type Mode = (typeof MODES)[number];
const footer = ({ line, hint }: Mode, width: number, more = "") => {
  const room = width - 4;
  return `  ${`${line}${hint}${more}`.length <= room ? `${line}${hint}${more}` : cutTo(line + more, room)}`;
};
const STATUS = [[], ["01:09:48"], ["main ↑2 ↓1 · 3 files", "01:09:48"], ["~/code/app", "main ↑2 ↓1 · 3 files", "Opus · 41% of context", "01:09:48"], Array.from({ length: 12 }, (_, i) => `row ${i + 1}`)];
const claude = (mode: Mode, width: number, status: string[], { above = [" ▐▛███▛█   Fable 5.2", ""], box = '❯ Try "edit <filepath> to…"', more = "" } = {}) => {
  const rule = "─".repeat(width);
  return [...above, rule, cutTo(box, width), rule, ...status.map((r) => `  ${cutTo(r, width - 4)}`), footer(mode, width, more)];
};
const everyClaude = (check: (mode: Mode, width: number, status: string[], where: string) => void) => {
  for (const mode of MODES) for (const width of WIDTHS) for (const status of STATUS) check(mode, width, status, `${mode.line}, ${width} columns, ${status.length} status rows`);
};

it("the composed footers are the real ones where a real one exists", () => {
  const [auto] = MODES;
  expect(footer(auto, 35)).toBe("  ⏵⏵ auto mode on");
  expect(footer(auto, 35, " · esc to interrupt")).toBe("  ⏵⏵ auto mode on · esc to inter…");
  expect(footer(auto, 35, " · 1 shell · esc to interrupt")).toBe("  ⏵⏵ auto mode on · 1 shell · es…");
  expect(footer(auto, 39, " · 1 shell · ↓ to manage")).toBe("  ⏵⏵ auto mode on · 1 shell · ↓ to m…");
  expect(footer(auto, 39, " · esc to interrupt")).toBe("  ⏵⏵ auto mode on · esc to interrupt");
  expect(footer(auto, 56, " · esc to interrupt")).toBe("  ⏵⏵ auto mode on · esc to interrupt");
  expect(footer(auto, 56, " · ← for agents")).toBe("  ⏵⏵ auto mode on (shift+tab to cycle) · ← for agents");
});

it("a real Claude just started at 35 columns with a clock takes its first message", () => {
  const rows = file("src/test/fixtures/claude-narrow-clock-start.txt");
  expect(rows.slice(-2)).toEqual(["  01:09:48", "  ⏵⏵ auto mode on"]);
  expect(gate("claude", rows)).toBeNull();
  expect(gate("claude", rows, { conversation: "ambiguous" })).not.toBeNull();
  expect(gate("claude", rows, { turn: "open" })).toBe(targetWorkingWords("claude"));
  // Its mode line is the proof: a status line alone is none.
  expect(gate("claude", rows.slice(0, -1))).toBe(targetUnknownWords("claude"));
});

it("an idle Claude reads as idle at every width its mode's name fits", () => {
  everyClaude((mode, width, status, where) => {
    // Narrower, its name itself is cut: nothing tells the footer, so it waits.
    const told = width - 4 >= mode.line.length;
    for (const turn of ["none", "done"] as const)
      expect(gate("claude", claude(mode, width, status), { turn }), where).toBe(told ? null : targetUnknownWords("claude"));
  });
});

it("a Claude at work holds the message at every width", () => {
  everyClaude((mode, width, status, where) => {
    for (const more of [" · esc to interrupt", " · 1 shell · esc to interrupt"]) {
      const quiet = claude(mode, width, status, { above: ["❯ Do it", "", "⏺ Reading", ""], box: "❯ ", more });
      // The footer alone tells, before the file has the turn.
      expect(gate("claude", quiet), where).not.toBeNull();
      expect(gate("claude", quiet, { turn: "open" }), where).not.toBeNull();
      // Something of Claude's own under the footer hides nothing.
      expect(gate("claude", [...quiet, "  ctrl+g to edit"]), where).not.toBeNull();
    }
    const spinner = claude(mode, width, status, { above: ["❯ Do it", "", "✶ Thinking…", ""], box: "❯ " });
    expect(gate("claude", spinner), where).not.toBeNull();
    expect(gate("claude", claude(mode, width, status), { turn: "open" }), where).toBe(targetWorkingWords("claude"));
  });
});

it("a question, a menu and the person's text hold Claude's message at every width", () => {
  everyClaude((mode, width, status, where) => {
    const above = ["⏺ Bash(rm -rf build)", "", ...wrap("Do you want to proceed?", width, " "), " ❯ 1. Yes", "   2. No", ""];
    expect(gate("claude", claude(mode, width, status, { above, box: "❯ " })), `over the box, ${where}`).not.toBeNull();
    expect(gate("claude", [...above, ...wrap("Esc to cancel · Tab to amend", width, " ")]), where).not.toBeNull();
    // Under the box, over a mode line: not a status line.
    for (const ask of [["Allow this command?"], ["Choose one:", "a", "b", "c", "d"], ["Enter to confirm"], ["↑/↓ · 1 of 3"]]) {
      const rows = claude(mode, Math.min(width, 37), []);
      expect(gate("claude", [...rows.slice(0, -1), ...ask.map((r) => `  ${r}`), rows[rows.length - 1]]), `${ask[0]} ${where}`).not.toBeNull();
    }
    const picker = ["─".repeat(width), "  Select model", "", "  ❯ 1. Default ✔", "    2. Opus", "", ...wrap("Enter to confirm · Esc to exit", width)];
    expect(gate("claude", picker), where).not.toBeNull();
    const typed = claude(mode, width, status, { box: "❯ go on" });
    const held = gate("claude", typed, { typed: true });
    if (width - 4 >= mode.line.length) expect(held, where).toBe(targetDraftWords("claude"));
    else expect(held, where).not.toBeNull();
  });
});

// ── Codex ──
const HINTS = "← for agents · ? for shortcuts";
const codex = (width: number, line: string, { above = ["│ >_ OpenAI Codex (v0.180.0)", "╰──────", " "], box = "› Ask Codex to do anything", hints = true } = {}) => [
  ...above, " ", cutTo(box, width), " ", ...wrap(line, width), ...(hints ? wrap(HINTS, width) : []),
];
// Codex's own line under its box: short, and one that wraps over more rows.
const LINES = ["GPT-6.3 Astra low · ~/app", "GPT-6.3 Astra low · ~/Library/ Application Support/ com.example/ copies/…"];

it("the real Codex screens at 35 columns", () => {
  expect(real("codex-35-idle-after-answer.txt")).toContain(`  ${HINTS}`);
  expect(gate("codex", real("codex-35-idle-after-answer.txt"), { turn: "done" })).toBeNull();
  expect(gate("codex", real("codex-35-fresh-idle.txt"), { conversation: "unstarted" })).toBeNull();
  expect(gate("codex", real("codex-35-working-3s.txt"), { turn: "open" })).toBe(targetWorkingWords("codex"));
  expect(gate("codex", real("codex-35-abc.txt"), { turn: "done", typed: true })).toBe(targetDraftWords("codex"));
  expect(gate("codex", real("codex-35-approval.txt"), { turn: "open" })).toBe(targetAsksWords("codex"));
});

it("an idle Codex reads as idle at every width its hints fit, and one with anything else holds", () => {
  for (const width of WIDTHS) for (const line of LINES) {
    const where = `${width} columns, ${line}`;
    // Narrower, its hints wrap (composed): with the last one
    // broken, or more rows than its footer has, it waits.
    const under = [...wrap(line, width), ...wrap(HINTS, width)];
    const told = under[under.length - 1].includes("? for shortcuts") && under.length < 8;
    expect(gate("codex", codex(width, line), { conversation: "unstarted" }), where).toBe(told ? null : targetUnknownWords("codex"));
    const above = ["• OK", " ", "  Worked for 2s • 12:22", " "];
    expect(gate("codex", codex(width, line, { above }), { turn: "done" }), where).toBe(told ? null : targetUnknownWords("codex"));
    expect(gate("codex", codex(width, line, { above }), { turn: "open" }), where).toBe(targetWorkingWords("codex"));
    const working = ["› Do it", " ", cutTo("• Working (3s • esc to interrupt)", width), " "];
    expect(gate("codex", codex(width, line, { above: working })), where).not.toBeNull();
    const asks = [...wrap("Would you like to run the following command?", width), " ", "  $ npm test", " ", "› 1. Yes, proceed (y)", "  2. No (esc)", " ", ...wrap("Press enter to confirm or esc to cancel", width)];
    expect(gate("codex", asks), where).not.toBeNull();
    const menu = ["  Select Model", " ", "› 1. GPT-6.3 Astra", "  2. GPT-6.2 Sol", " ", ...wrap("Press enter to select or esc to dismiss", width)];
    expect(gate("codex", menu), where).not.toBeNull();
    const typed = codex(width, line, { above, box: "› go on", hints: false });
    expect(gate("codex", typed, { turn: "done", typed: true }), where).toBe(targetDraftWords("codex"));
  }
});
