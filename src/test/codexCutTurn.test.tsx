// A real Codex 0.180.0 opened again after a quit in the middle of its turn. Its
// screen reads as free: what refused was the turn its file never closed.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { deliveryGate } from "../lib/compareView";
import type { CompareAnswer } from "../lib/compareIpc";
import { targetAsksWords, targetDraftWords, targetWorkingWords } from "../lib/compareWords";
import { runNeeds } from "../lib/connectRunView";
import type { TeamRun } from "../lib/connectIpc";
import { liveScreenFacts, type TileScreenNow } from "../lib/tileScreen";
import { factsOfTile } from "../store/compareActions";
import type { Tile } from "../store/tileStore";

const ROWS = readFileSync("src/test/fixtures/codex-cut-by-a-quit.txt", "utf8").trimEnd().split("\n");
const BOX = ROWS.findIndex((r) => r.startsWith("›"));
const NOW = 1_000_000;
const gate = (rows: string[], turn: CompareAnswer["turn"], typed = false) => {
  const cells = typed ? [..."› go on"].map((ch) => ({ ch, plain: true })) : null;
  const screen = { ...liveScreenFacts("codex", rows, cells), overlay: false, lastOutputAt: NOW - 60_000, lastInputAt: 0, holds: () => null } as TileScreenNow;
  const tile = { id: "t", kind: "codex", label: "codex", status: "running", ptyId: "p", startedAt: 0, lastOutputAt: NOW - 60_000, promptBoxIdle: screen.promptIdle, inputDraft: screen.draft } as unknown as Tile;
  return deliveryGate("codex", factsOfTile(tile, screen, NOW), { vendor: "codex", conversation: "known", turn, cut: false }, "send");
};

it("takes a message once its file's turn is known to be over", () => {
  expect(ROWS[BOX - 6] + ROWS.slice(0, BOX).join("")).toContain("■ Conversation interrupted");
  expect(gate(ROWS, "done")).toBeNull();
  expect(gate(ROWS, "open"), "one that may still run").toBe(targetWorkingWords("codex"));
});

it("takes none over the person's text or a question on the same screen", () => {
  const typed = ROWS.map((r, i) => (i === BOX ? "› go on" : r)).filter((r) => !r.includes("? for shortcuts"));
  expect(gate(typed, "done", true)).toBe(targetDraftWords("codex"));
  const asks = [...ROWS.slice(0, BOX), "  Would you like to run the following command?", "", "  $ npm test", "", "› 1. Yes, proceed (y)", "  2. No, and tell Codex what to do differently (esc)", "", "  Press enter to confirm or esc to cancel"];
  expect(gate(asks, "done")).toBe(targetAsksWords("codex"));
});

it("a box nobody can read is freed by a message of the person's, not by trying again", () => {
  const slot = { slot: "s-a", provider: "Codex", part: "worker", state: "held", why: "unclear", pty: "p", chat: "a" };
  const [row] = runNeeds({ state: "on", slots: [slot], after: [], look: [], checks: false } as unknown as TeamRun);
  expect(row.what).toBe("Plyloft can’t tell whether its box is free, so it writes nothing there. Send this chat a short message yourself: the team goes on after its answer");
  expect(row.press.map((p) => p.label)).toEqual(["Open chat", "Go without it"]);
});
