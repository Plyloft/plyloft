// Settings on a Windows computer: some rows have another name there, and every
// one still has its place. What runs on a Mac only never saw one without.
import { beforeEach, describe, expect, it, vi } from "vitest";

// Before the index is read: it takes its words once, as the app does.
await vi.hoisted(async () => (await import("../lib/platform")).setPlatformForTests("windows"));

import { SettingsOverlay } from "../components/SettingsOverlay";
import { setPlatformForTests } from "../lib/platform";
import { SETTINGS_INDEX } from "../lib/settingsIndex";
import { rowToken, type SettingsSearchEntry } from "../lib/settingsSearch";
import { WALL_NAV, WALL_PAGES, searchWall, wallMoveOf, wallPlaced } from "../lib/wallSettings";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces } from "../store/workspaceStore";
import { act, renderUi, screen, tauri, waitFor } from "./render";

const WS = { id: "w", name: "Notes app", cwd: "C:\\notes", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null };

beforeEach(() => setPlatformForTests("windows"));

function settingsOpen() {
  tauri().allowUnhandled();
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true } as never);
  useWorkspaces.setState({ workspaces: [WS], activeId: "w" } as never);
  const r = renderUi(<SettingsOverlay />, { fixtures: { settings_get: () => useSettings.getState().settings, settings_set: ({ settings }: Record<string, unknown>) => settings, dependency_doctor: () => ({ tools: [], probeError: null, allRequiredOk: true, aiReady: true }) } });
  act(() => useUi.getState().setSettingsOverlayOpen(true));
  return r;
}

describe("Settings on Windows", () => {
  it("has a place for every row of today's", () => {
    expect(SETTINGS_INDEX.some((e) => e.label.includes("this PC"))).toBe(true); // Windows' words
    expect(SETTINGS_INDEX.filter((e) => !wallPlaced(e)).map((e) => `${e.page} › ${rowToken(e)}`)).toEqual([]);
  });

  // The ones named otherwise on a Mac; "Accent colour" is no choice any more.
  it.each([
    ["claude-codex", "Give card work the notes kept on this PC"],
    ["appearance", "Show how many wait beside the clock"],
    ["diagnostics", "Reset all settings on this PC"],
  ])("a link to %s › %s lands on the row", async (page, row) => {
    settingsOpen();
    act(() => useUi.getState().openSettingsSection(page, { workspaceId: "w", row }));
    await waitFor(() => expect(document.querySelector(".ux-row-found")).toBeTruthy(), { timeout: 3000 });
  });

  it("finds by search what has another name here", async () => {
    const { user } = settingsOpen();
    await user.type(await screen.findByPlaceholderText("Search settings"), "beside the clock");
    expect(await screen.findByRole("button", { name: /Show how many wait beside the clock/ })).toBeTruthy();
  });

  it.each([...WALL_NAV, "project" as const])("draws the page %s", async (id) => {
    settingsOpen();
    const open = { look: "appearance", ai: "claude-codex", account: "plan", team: "team-workspaces", advanced: "diagnostics", project: "general" }[id];
    act(() => useUi.getState().openSettingsSection(open, { workspaceId: "w" }));
    // A link to Advanced opens its part for what isn't working.
    expect(await screen.findByRole("heading", { level: 1, name: id === "advanced" ? /Something isn’t working|Advanced/ : WALL_PAGES[id].label })).toBeTruthy();
  });
});

it("opens all the same with a row that has no place: it is where its old page is", () => {
  const unknown = { ...SETTINGS_INDEX.find((e) => e.kind === "setting" && e.page === "notifications")!, label: "A row nobody placed" } as SettingsSearchEntry;
  expect(wallPlaced(unknown)).toBe(false);
  expect(wallMoveOf(unknown)).toEqual({ here: { page: "look", row: "A row nobody placed" } });
  expect(searchWall("nobody placed", [unknown]).map((g) => g.results[0].label)).toEqual(["A row nobody placed"]);
});
