import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { claudeChatReadiness, useClaudeChatReadiness } from "../lib/claudeChatReadiness";
import { liveScreenFacts, registerTileScreen } from "../lib/tileScreen";
import type { Tile } from "../store/tileStore";

const tile: Tile = {
  id: "claude-moved", workspaceId: "ws", ptyId: "pty-new", kind: "claude", label: "Claude",
  account: "work", cwd: "/project", args: ["--resume", "conversation"], cliSessionId: "conversation",
  startedAt: 0, status: "running", expanded: false, pendingClose: false,
};
const read = (...rows: string[]) => liveScreenFacts("claude", rows, null);
const composer = ["────────────────────────────────", "❯ ", "────────────────────────────────", "  ? for shortcuts"];
const ready = read(...composer);

describe("Claude account launch observations", () => {
  it.each([
    ["  ❯ No, keep browser tools off", "    Yes, use my browser", "", "  enter to confirm · esc to keep browser tools off"],
    ["  This session belongs to another account", "", "  Started as    another account", "  Logged in as  Work", "", "  ❯ Exit Claude Code", "    Change login", "    Copy to Work and continue", "", "  enter to confirm · esc to exit"],
    ["Do you want to use browser tools?", "❯ 1. Enable browser tools", "  2. Continue without browser tools"],
    ["Choose the text style that looks best with your terminal", "❯ 1. Dark mode", "  2. Light mode"],
    ["Choose the text style that looks best with your terminal", "❯ Dark mode", "  Light mode", "enter to confirm"],
    ["This conversation is from another account", "❯ 1. Copy to Work and continue", "  2. Cancel"],
  ])("recognizes the drawn onboarding menu %s", (...rows) => {
    expect(claudeChatReadiness(tile, read(...rows))).toBe("setup");
    // A real composer at the bottom means the old menu is not an active setup question.
    expect(claudeChatReadiness(tile, read(...rows, ...composer))).not.toBe("setup");
  });

  it("detects the clipped account picker in a narrow five-tile grid", () => {
    const header = ["  This session belongs to another", "  account", "", "  Started as    another account", "  Logged in as", "  test@example.invalid", ""];
    const footer = "  enter to confirm · esc to exit";
    const choices = ["  ❯ Exit Claude Code", "  ↓ Change login"];
    expect(claudeChatReadiness(tile, read(...header, ...choices, "", "", footer))).toBe("setup");
    expect(claudeChatReadiness(tile, read(...header, "  ↑ Exit Claude Code", "  ❯ Change login", footer))).toBe("setup");
    expect(claudeChatReadiness(tile, read(...header, "  ↑ Change login", "  ❯ Copy to Work and continue", footer))).toBe("setup");
    expect(claudeChatReadiness(tile, read(...header, ...choices))).toBe("starting");
    expect(claudeChatReadiness(tile, read(...choices, footer))).toBe("starting");
    expect(claudeChatReadiness(tile, read(...header, "  ❯ Exit Claude Code", "  ↓ Other choice", footer))).toBe("starting");
    expect(claudeChatReadiness(tile, read(...header, ...choices, footer, ...composer))).toBe("available");
  });

  it("keeps launch unknown until the real composer is seen", () => {
    expect(claudeChatReadiness(tile, null)).toBe("starting");
    expect(claudeChatReadiness(tile, read("Welcome to Claude Code"))).toBe("starting");
    expect(claudeChatReadiness(tile, read("⏺ You can copy to Work and continue.", "Enable browser tools", "Dark mode", "Light mode"))).toBe("starting");
    expect(claudeChatReadiness(tile, read("⏺ No, keep browser tools off", "  Yes, use my browser", "  enter to confirm · esc to keep browser tools off"))).toBe("starting");
    expect(claudeChatReadiness(tile, ready)).toBe("available");
    expect(claudeChatReadiness({ ...tile, ptyId: null }, ready)).toBe("starting");
    expect(claudeChatReadiness({ ...tile, status: "crashed" }, ready)).toBe("ended");
  });

  // Windows, after a slow reopening (2026-12-26): Claude's mode line was drawn
  // over the box's bottom rule and nothing redrew it, so "Opening…" stayed.
  it("sees a chat that opened with its mode line drawn over the box's rule", () => {
    const over = (last: string, input = "❯ ") => read("❯ Your name is LILLA. Reply only: ok", "", "● ok", "", "✻ Cooked for 2s · done 4:09 PM", "", "─".repeat(48), input, last);
    expect(over("──⏵⏵ auto mode on (shift+tab to cycle)").boxDrawn).toBe(false);
    for (const last of ["──⏵⏵ auto mode on (shift+tab to cycle)", "  ⏵⏵ auto mode on (shift+tab to cycle)", "──⏸ plan mode on (shift+tab to cycle)"]) {
      expect(claudeChatReadiness(tile, over(last))).toBe("available");
      // It opens nothing to typing: the box itself is still not proved.
      expect(over(last).readyBox).not.toBe(true);
    }
    // Half a frame, a menu, or an answer that quotes the line: not opened.
    expect(claudeChatReadiness(tile, over("──"))).toBe("starting");
    expect(claudeChatReadiness(tile, over("──⏵⏵ auto mode on (shift+tab to cycle)", "❯ 1. Yes"))).toBe("starting");
    expect(claudeChatReadiness(tile, read("● The line reads", "  ⏵⏵ auto mode on (shift+tab to cycle)"))).toBe("starting");
    expect(claudeChatReadiness({ ...tile, question: "trust" }, over("──⏵⏵ auto mode on (shift+tab to cycle)"))).toBe("setup");
  });

  it("remembers only the chat opening, even during later permissions and redraws", () => {
    const permission = read("Do you want to proceed?", "❯ 1. Yes", "  2. No", "Esc to cancel");
    expect(claudeChatReadiness(tile, permission, "available")).toBe("available");
    expect(claudeChatReadiness(tile, null, "available")).toBe("available");
    expect(claudeChatReadiness(tile, permission)).toBe("starting");
  });

  it("drops opening evidence across tile and PTY replacement", () => {
    vi.useFakeTimers();
    let screen = ready;
    const unregister = registerTileScreen(tile.id, () => ({ ...screen, overlay: false, lastOutputAt: null, lastInputAt: 0, holds: () => null }));
    const { result, rerender, unmount } = renderHook(({ tiles }) => useClaudeChatReadiness(tiles), { initialProps: { tiles: [tile] } });
    try {
      expect(result.current.get(tile.id)).toBe("available");
      screen = read("Welcome to Claude Code");
      rerender({ tiles: [{ ...tile, ptyId: "pty-replacement" }] });
      expect(result.current.get(tile.id)).toBe("starting");
      act(() => vi.advanceTimersByTime(1000));
      expect(result.current.get(tile.id)).toBe("starting");
      rerender({ tiles: [{ ...tile, id: "other-tile" }] });
      expect(result.current.has(tile.id)).toBe(false);
      expect(result.current.get("other-tile")).toBe("starting");
    } finally {
      unmount();
      unregister();
      vi.useRealTimers();
    }
  });
});
