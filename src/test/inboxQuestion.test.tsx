// 1.186.0 (Inbox): a session that asks shows its question, read only.
import { beforeEach, describe, expect, it } from "vitest";
import { InboxPanel } from "../components/InboxPanel";
import type { InboxFeed, KanbanCard } from "../ipc";
import { registerQuestionReader } from "../store/questionReaders";
import { useBuilder } from "../store/builderStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { boardCard, BOARD_WS, seedBoard } from "./boardFixtures";
import { act, renderUi, screen, tauri, within } from "./render";

const NOW = Date.now();
const SECRET = "Shall I delete old-notes.txt?";
const emptyFeed = { generatedAt: NOW, windowDays: 28, events: [], costRollup: [], eligibilityProof: {} } as unknown as InboxFeed;

beforeEach(() => tauri().fixture("branch_cleanup_pending", []));

function tileThatAsks(): string {
  let id = "";
  act(() => {
    const t = useTiles.getState().addClaudeTile(BOARD_WS, "/Users/someone/code/lyra", { args: [] });
    id = t.id;
    useTiles.setState((s) => ({
      byWorkspace: {
        ...s.byWorkspace,
        [BOARD_WS]: {
          ...s.byWorkspace[BOARD_WS],
          tiles: s.byWorkspace[BOARD_WS].tiles.map((x) => ({ ...x, label: "Dark mode", question: "decision" as const, lastOutputAt: NOW - 60_000 })),
        },
      },
    }));
  });
  return id;
}

describe("the question a session asks, in the Inbox", () => {
  it("shows it on the tile's row with Open session only, and keeps it nowhere", async () => {
    seedBoard([]);
    const id = tileThatAsks();
    registerQuestionReader(`tile:${id}`, () => `${SECRET}\u001b\u202E`);
    const r = renderUi(<InboxPanel />, { fixtures: { inbox_feed: emptyFeed } });
    const needs = await screen.findByRole("group", { name: "Needs you" });
    expect(within(needs).getByText("Claude · asks you something", { exact: false })).toBeTruthy();
    expect(within(needs).getByText(`“${SECRET}” · in “Dark mode”`)).toBeTruthy();
    // Read only: the one press opens the session.
    const buttons = within(needs).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Open session"]);
    await r.user.click(buttons[0]);
    expect(useUi.getState().centerMode[BOARD_WS]).toBe("terminals");
    expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
    expect(JSON.stringify(useTiles.getState())).not.toContain("old-notes");
    expect(JSON.stringify(r.tauri.calls)).not.toContain("old-notes");
    expect(JSON.stringify({ ...localStorage })).not.toContain("old-notes");
  });

  it("says only that it asks when the question can't be read", async () => {
    seedBoard([]);
    const id = tileThatAsks();
    registerQuestionReader(`tile:${id}`, () => {
      throw new Error("disposed");
    });
    renderUi(<InboxPanel />, { fixtures: { inbox_feed: emptyFeed } });
    const needs = await screen.findByRole("group", { name: "Needs you" });
    expect(within(needs).getByText("In “Dark mode”")).toBeTruthy();
  });

  it("shows a card's question under the card's name", async () => {
    const card = boardCard("Add search", {
      columnId: "in_progress",
      builder: { vendor: "claude", bypass: false, ptyId: "p1", sessionLost: false, startedAt: NOW - 90_000, snapshots: [] } as unknown as KanbanCard["builder"],
    });
    seedBoard([card]);
    registerQuestionReader(`builder:${card.id}`, () => SECRET);
    act(() => {
      useBuilder.getState().attach(card.id, BOARD_WS, "p1", "claude");
      useBuilder.setState((s) => ({
        byCard: { [card.id]: { ...s.byCard[card.id], startedAt: NOW - 90_000, lastOutputAt: NOW - 60_000, questionInView: true } },
      }));
    });
    renderUi(<InboxPanel />, { fixtures: { inbox_feed: emptyFeed } });
    const needs = await screen.findByRole("group", { name: "Needs you" });
    expect(within(needs).getByText("Add search")).toBeTruthy();
    expect(within(needs).getByText(`Asks you something: “${SECRET}”`)).toBeTruthy();
  });
});
