import { describe, it, expect } from "vitest";
import { codexStatusCheck, statusSession } from "../lib/codexStatusCheck";

import { choiceMenuInView, codexOverlayOpen, matchesCodexComposerIdle, matchesCodexPromptBox } from "../lib/attention";
import typed from "../../src-tauri/src/compare_fixtures/screens/codex-status-typed.txt?raw";
import completed from "../../src-tauri/src/compare_fixtures/screens/codex-after-status.txt?raw";
import old from "../../src-tauri/src/compare_fixtures/screens/codex-after-turn-under-status.txt?raw";

const id = "0194074a-5000-7000-8000-0123456789ab";
const card = [
  "  Model provider: openai", "  Directory: ~/example", "  Permissions: Workspace",
  "  ChatGPT workspace: 00000000-0000-0000-0000-000000000000", "  Collaboration mode: Default",
  "  Session: " + id, "  Context window: 99% left", "  Weekly limit: 90% left", "",
  "› Ask Codex to do anything", "  GPT-6 · ~/example",
];

const tabs = ["  Session status", " Overview   Configuration   Session"];
const controls = " ←/→ tabs · ↑/↓ select · c copy value · u usage settings · esc close";

describe("Codex local session confirmation", () => {
  it("keeps the tabbed status screen out of the composer even with an older prompt visible", () => {
    const rows = [...card.slice(-2), ...tabs, " Context window: 90% left", controls];
    for (const footer of [[controls], [controls.slice(0, 45), controls.slice(45)]]) {
      const text = [...rows.slice(0, -1), ...footer].join("\n");
      expect(choiceMenuInView("codex", text)).toBe(true);
      expect(codexOverlayOpen(text)).toBe(true);
      expect(matchesCodexComposerIdle(text)).toBe(false);
      expect(matchesCodexPromptBox(text)).toBe(false);
      expect(choiceMenuInView("codex", text + "\n› Ask Codex to do anything")).toBe(false);
    }
  });

  it("extracts only the session row, including wrapped UUIDs", () => {
    expect(statusSession(card)).toBe(id);
    expect(statusSession([...card.slice(0, 5), "  Session:", "   " + id.slice(0, 33), "   " + id.slice(33), ...card.slice(6)])).toBe(id);
    expect(statusSession(card.filter(row => !row.includes("Session:")))).toBeNull();
    expect(statusSession(card.slice(0, 7))).toBeNull();
    expect(statusSession([...card, "• An old answer", "› Ask Codex to do anything"])).toBeNull();
    expect(statusSession(["Session: " + id, ...card.slice(6)])).toBeNull();
    expect(statusSession(card.map(row => row.replace(id, id + "1")))).toBeNull();
  });

  it("requires a fresh tabbed panel when the composer echo lags behind Enter", () => {
    const current = [...tabs, "Session: " + id, controls];
    for (let n = 0; n < "/status".length; n++) {
      const probe = entered("/status", "› " + "/status".slice(0, n));
      expect(probe.observe(2, 4, 90, () => card, card)).toBeNull();
      expect(probe.observe(2, 5, 90, () => [], current)).toBe(id);
    }
    for (const [command, row] of [["/statu", "› /statu"], ["/status", "› draft /statu"], ["/statusx", "› /statusx"]]) {
      expect(entered(command, row).observe(2, 4, 90, () => [], current)).toBeNull();
    }
    const escaped = entered("/status", "› /st");
    escaped.input("\x1b", 2, 3, 90, 8, () => []);
    expect(escaped.observe(2, 4, 90, () => [], current)).toBeNull();
    expect(entered("/status", "› /st").observe(3, 4, 90, () => [], current)).toBeNull();
  });

  it("allows a dismissed suggestion above the prompt and a tall blank tail", () => {
    const probe = codexStatusCheck();
    const rows = [...card, "› /status  show current session configuration and", "   token usage", "  /statusline  configure", "", "› /status"];
    probe.input("/status", 2, 1, 90, 8, () => []);
    probe.input("\r", 2, 2, 90, 8, () => rows);
    expect(probe.observe(2, 3, 90, start => {
      expect(start).toBe(8 + card.length);
      return [...card, ...Array(120).fill(" ")];
    })).toBe(id);
    probe.input("/status", 2, 4, 90, 8, () => []);
    probe.input("\r", 3, 5, 90, 8, () => rows);
    expect(probe.observe(3, 6, 90, () => card)).toBeNull();
  });

  it("recognizes the redacted Mac fixture only before the next turn", () => {
    const screen = (raw: string) => raw.split("\n").filter(line => !line.startsWith("#"));
    const rows = screen(typed);
    const check = codexStatusCheck();
    check.input("/status", 2, 1, 55, 0, () => []);
    check.input("\r", 2, 2, 55, 0, () => rows);
    expect(check.observe(2, 3, 55, start => {
      expect(rows[start]).toContain("show current session");
      return screen(completed);
    })).toBe("11111111-1111-1111-1111-111111111111");
    expect(statusSession(screen(old))).toBeNull();
  });

  it("recognizes the narrow 0.180.0 panel, whose footer drops most words", () => {
    // Real, Mac walk 2026-12-24, 56 columns (ids replaced).
    const narrow = [
      "  >_ Session status                           v0.180.0  ", "", "   Overview   Configuration   Session                   ", "",
      "  ChatGPT workspace:                                    ", "                      00000000-0000-0000-0000-00000000  ", "                      0000                              ",
      "  Collaboration mode:  Default                          ", "  Session:                                              ",
      "                      " + id.slice(0, 32) + "  ", "                      " + id.slice(32), "", "  ←→  ↑/↓/j/k  c all  u usage  esc                      ",
    ];
    const text = narrow.join("\n");
    expect(choiceMenuInView("codex", text)).toBe(true);
    expect(matchesCodexPromptBox(text)).toBe(false);
    expect(entered("/status", "› /status", 56).observe(2, 4, 56, () => [], narrow)).toBe(id);
    // The same words without the panel's own heading, or above a composer.
    expect(choiceMenuInView("codex", narrow.slice(4).join("\n"))).toBe(false);
    expect(choiceMenuInView("codex", text + "\n› Ask Codex to do anything")).toBe(false);
  });

  function entered(command = "/status", line = "› /status", cols = 90) {
    const probe = codexStatusCheck();
    for (const key of command) probe.input(key, 2, 1, cols, 8, () => []);
    probe.input("\r", 2, 2, cols, 8, () => [...card, line]);
    return probe;
  }

  it("waits through a tab still being drawn, and stops once the composer is back", () => {
    const current = [...tabs, "  Session: " + id, controls];
    const half = [...tabs, "  Account: someone"];
    const check = entered();
    check.input("\x1b[C", 2, 3, 90, 8, () => half);
    expect(check.observe(2, 4, 90, () => card, [...tabs, controls])).toBeNull();
    check.input("\x1b[C", 2, 5, 90, 8, () => half);
    expect(check.observe(2, 6, 90, () => card, half)).toBeNull();
    expect(check.observe(2, 7, 90, () => card, current)).toBe(id);
    const closed = entered();
    expect(closed.observe(2, 4, 90, () => card, [...tabs, controls])).toBeNull();
    expect(closed.observe(2, 5, 90, () => card, card)).toBeNull();
    expect(closed.observe(2, 6, 90, () => card, current)).toBeNull();
  });

  it("follows only the new local panel across tabs until a labelled session is drawn", () => {
    const overview = [...tabs, "  Workspace: " + id, controls];
    const current = [...tabs, "  ChatGPT workspace: 00000000-0000-0000-0000-000000000000", "  Session: " + id, controls];
    const check = entered();
    expect(check.observe(2, 4, 90, () => card, overview)).toBeNull();
    check.input("\x1b[C", 2, 5, 90, 8, () => overview);
    check.input("\x1bOC", 2, 6, 90, 8, () => overview);
    expect(check.observe(2, 50_000, 90, () => [], current)).toBe(id);
    expect(check.observe(2, 50_001, 90, () => [], current)).toBeNull();
    expect(entered().observe(2, 4, 90, () => [], ["Session: " + id, ...overview])).toBeNull();
    expect(entered().observe(2, 4, 90, () => [], [...tabs, "Session: " + id, "Session: " + id, controls])).toBeNull();
    expect(entered().observe(2, 4, 90, () => [], [...tabs, "Session: " + id.slice(0, 27), id.slice(27), controls])).toBe(id);
    for (const key of ["\x1b", "c", "\r", "x"]) {
      const probe = entered();
      probe.observe(2, 3, 90, () => [], overview);
      probe.input(key, 2, 4, 90, 8, () => overview);
      expect(probe.observe(2, 5, 90, () => [], current)).toBeNull();
    }
    const closed = entered();
    closed.observe(2, 3, 90, () => [], overview);
    expect(closed.observe(2, 4, 90, () => card, card)).toBeNull();
    expect(closed.observe(2, 5, 90, () => [], current)).toBeNull();
  });

  // Synthetic controls. No account panel or terminal text from the walk.
  it("keeps the compact menu across navigation and wrapped rows, even in a tall tile", () => {
    for (const footer of [
      "←/→ tabs   ↑/↓ select   c copy   a all   u usage   esc close",
      "← → tabs • ↑ ↓ select • c copy all • u usage • esc close",
      "tabs  select  copy all  usage  close",
      "task select copy all usage close",
      "│ ←/→ tabs · ↑/↓ select · c copy all · u usage · esc close │\n╰──────────╯",
    ]) {
      for (const width of [24, 34, 48, 71, 108]) {
        const wrap = (text: string) => text.split("\n").flatMap(row => row.match(new RegExp(".{1," + width + "}", "gu")) ?? []);
        const frame = [...tabs.slice(0, 1), ...wrap(tabs[1])];
        const shown = (line: string) => [...frame, ...wrap(line), ...wrap(footer), ...Array(32).fill("")];
        const menu = shown("  Workspace: " + id);
        const check = entered("/status", "› /status", width);
        expect(choiceMenuInView("codex", menu.join("\n")), footer).toBe(true);
        expect(matchesCodexComposerIdle(menu.join("\n"))).toBe(false);
        expect(check.observe(2, 4, width, () => [], menu)).toBeNull();
        check.input("\x1b[C", 2, 5, width, 8, () => menu);
        expect(check.observe(2, 20_000, width, () => [], shown("  Session: " + id))).toBe(id);
        expect(codexOverlayOpen([...menu, "› Ask Codex to do anything"].join("\n"))).toBe(false);
      }
    }
  });

  it("does not confirm stale status cards or a menu with a new prompt below it", () => {
    const field = "Session: " + id;
    for (const rows of [
      [...tabs, field, "› /status", controls],
      [...tabs, field, "› /status", ...tabs.slice(1), controls],
      [...tabs, field, ...tabs.slice(1), "  Workspace: " + id, controls],
      [...tabs, field, controls, "› next message"],
      [...tabs, field, "select copy all usage"],
      [...tabs, field, "Session: ", controls],
    ]) {
      expect(entered().observe(2, 5, 90, () => [], rows)).toBeNull();
    }
    const words = "tabs select copy all usage close";
    expect(codexOverlayOpen(words)).toBe(false);
    expect(entered().observe(2, 5, 90, () => [], [field, words])).toBeNull();
  });

  it("requires the local command and a fresh card below the previous screen", () => {
    const check = entered();
    expect(check.observe(2, 3, 90, start => {
      expect(start).toBe(8 + card.length);
      return card.slice(0, 5);
    })).toBeNull();
    expect(check.observe(2, 4, 90, () => card)).toBe(id);
    expect(check.observe(2, 5, 90, () => card)).toBeNull();
    expect(entered("/foo").observe(2, 3, 90, () => card)).toBeNull();
    expect(entered("/status", "› draft /status").observe(2, 3, 90, () => card)).toBeNull();
    expect(entered().observe(3, 3, 90, () => card)).toBeNull();
    expect(entered().observe(2, 3, 50, () => card)).toBeNull();
    expect(entered().observe(2, 12_003, 90, () => card)).toBeNull();
    const cancelled = entered();
    cancelled.input("x", 2, 3, 90, 8, () => []);
    expect(cancelled.observe(2, 4, 90, () => card)).toBeNull();
  });
});
