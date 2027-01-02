import { beforeEach, expect, it } from "vitest";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { openProjects, projectsShown } from "../store/projectsPage";
import { closeCard, keepCardFrom, openCenterMode, useUi, type CenterMode } from "../store/uiStore";
import { tauri } from "./tauri";
import { useWorkspaces } from "../store/workspaceStore";

const ui = () => useUi.getState();
const mode = (ws: string) => ui().centerMode[ws];
const at = () => [useWorkspaces.getState().activeId, mode(useWorkspaces.getState().activeId!)];
const later = () => new Promise((r) => setTimeout(r, 5));
const wall = (on: boolean) => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: on } }, loaded: true });
/** As the Inbox, Search and the rest do: its project first, then the card. */
const openCard = (ws: string, card: string) => {
  if (useWorkspaces.getState().activeId !== ws) void useWorkspaces.getState().setActive(ws);
  ui().selectCard(ws, card);
};
async function start(here: CenterMode, other?: CenterMode): Promise<void> {
  tauri().allowUnhandled();
  wall(true);
  useWorkspaces.setState({ workspaces: [{ id: "a", name: "A" }, { id: "b", name: "B" }] as never, activeId: "a", loaded: true });
  useUi.setState({ centerMode: { a: here, ...(other ? { b: other } : {}) }, selectedCardId: {}, cardFromWall: {}, cardFrom: {} });
  await later();
}
beforeEach(later);

it("closing a card goes back where it was opened, in its project", async () => {
  for (const from of ["wall", "board", "inbox", "code", "terminals", "activity"] as const) {
    await start(from);
    openCard("a", "c");
    expect(at()).toEqual(["a", "board"]);
    closeCard("a");
    expect([...at(), ui().selectedCardId.a]).toEqual(["a", from, null]);
  }
});

it("from one card to another, it goes back where the first was opened", async () => {
  await start("inbox");
  openCard("a", "c");
  await later();
  openCard("a", "d");
  closeCard("a");
  expect(at()).toEqual(["a", "inbox"]);
});

it("a card of another project, from the Inbox: the Inbox, which is every project's", async () => {
  await start("inbox", "wall");
  openCard("b", "c");
  closeCard("b");
  expect(at()).toEqual(["b", "inbox"]);
});

it("a card of another project, from Search: the project the person was in, as it was", async () => {
  for (const [here, other] of [["wall", "code"], ["board", undefined], ["code", "board"]] as const) {
    await start(here, other);
    openCard("b", "c");
    await later();
    closeCard("b");
    expect(at()).toEqual(["a", here]);
    expect(mode("b")).toBe(other ?? "wall");
  }
});

it("from Projects, Projects again", async () => {
  for (const ws of ["a", "b"]) {
    await start("wall", "wall");
    openProjects();
    await later();
    openCard(ws, "c");
    expect(projectsShown()).toBe(false);
    closeCard(ws);
    expect(projectsShown()).toBe(true);
    openCenterMode(ws, "wall");
  }
});

it("a project chosen earlier is not where the card was opened", async () => {
  await start("inbox", "code");
  void useWorkspaces.getState().setActive("b");
  await later();
  openCard("b", "c");
  closeCard("b");
  expect(at()).toEqual(["b", "code"]);
});

it("another way out of the card forgets it, and never changes project", async () => {
  await start("wall", "wall");
  openCard("b", "c");
  openCenterMode("b", "board");
  closeCard("b");
  expect(at()).toEqual(["b", "board"]);
  await start("wall", "wall");
  openCard("b", "c");
  // Archived, deleted, New card: the card goes, its project stays.
  ui().selectCard("b", null, false);
  expect(at()).toEqual(["b", "wall"]);
});

it("with the Wall off, the Board as before", async () => {
  await start("inbox");
  wall(false);
  openCard("b", "c");
  closeCard("b");
  expect(at()).toEqual(["b", "board"]);
  await start("inbox");
  openCard("a", "c");
  wall(false);
  closeCard("a");
  expect(at()).toEqual(["a", "board"]);
});

it("a tour that moved the page leaves the card's way back as it was", async () => {
  await start("inbox");
  openCard("a", "c");
  const from = ui().cardFrom.a;
  openCenterMode("a", "board");
  ui().selectCard("a", "c");
  keepCardFrom("a", from);
  closeCard("a");
  expect(at()).toEqual(["a", "inbox"]);
});
