// What App draws over the page fails on its own: the window, and the chats
// under it, are never taken down with it, not for a moment.
import { useEffect, useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";

const broken = vi.hoisted(() => ({ on: null as string | null }));
const chat = vi.hoisted(() => ({ mounted: 0, gone: 0 }));
const breaks = vi.hoisted(() => (name: string) => { if (broken.on === name) throw new Error(`${name} broke`); return null; });

vi.mock("../components/NewWorkspaceShell", () => ({
  NewWorkspaceShell: function Shell() {
    useEffect(() => { chat.mounted += 1; return () => void (chat.gone += 1); }, []);
    return <button>The chat</button>;
  },
}));
vi.mock("../components/WallSettings", async () => {
  const { useRef } = await import("react");
  const { useDialogFocus } = await import("../lib/dialogFocus");
  return { WallSettings: function Settings() {
    const box = useRef<HTMLDivElement>(null);
    const [page, setPage] = useState(0);
    useDialogFocus({ containerRef: box, initialFocusRef: box, onDismiss: () => {} });
    if (page) breaks("page");
    breaks("Settings");
    return <div ref={box} role="dialog" aria-label="Settings" tabIndex={-1}><button onClick={() => setPage(1)}>A page</button></div>;
  } };
});
const part = vi.hoisted(() => (name: string, prop: string) => async (real: () => Promise<unknown>) => ({ ...((await real()) as object), [prop]: () => breaks(name) }));
vi.mock("../components/CommandPalette", part("Search", "CommandPalette"));
vi.mock("../components/SetupOverlay", part("Setup", "SetupOverlay"));
vi.mock("../components/ShortcutsSheet", part("Keyboard shortcuts", "ShortcutsSheet"));
vi.mock("../components/UpdatePrompt", part("The update", "UpdatePrompt"));
vi.mock("../components/RepairSheet", part("Repair", "RepairSheetHost"));
vi.mock("../components/AddProjectSheet", part("Add a project", "AddProjectSheetHost"));
vi.mock("../components/wallPage/Orchestrator", part("The orchestrator", "OrchestratorChats"));
vi.mock("../components/QuitGuardSheet", part("The quit question", "QuitGuardSheet"));
vi.mock("../components/tutorial/TutorialLayer", part("tour", "TutorialLayer"));
vi.mock("../components/wallPage/WallWatch", part("watch", "WallWatch"));
vi.mock("../components/ConfirmDialog", part("This question", "ConfirmDialog"));

import App from "../App";
import { confirmSheet } from "../store/confirmStore";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useSetup } from "../store/setupStore";
import { pushToast, useToasts } from "../store/toastStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act, nextFrame, screen, tauri, waitFor, within } from "./render";

const project: Workspace = { id: "w1", name: "w1", cwd: "/tmp/w1", createdAt: 0, lastOpenedAt: 0, openFiles: [], activeFile: null };
const settings = { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true }, windows: { ...DEFAULT_SETTINGS.windows, settingsPage: "appearance" } };
const again = () => act(() => useWorkspaces.setState((s) => ({ workspaces: [...s.workspaces] })));
const openSettings = (open = true) => act(() => useUi.getState().setSettingsOverlayOpen(open));

beforeEach(() => {
  broken.on = null;
  chat.mounted = chat.gone = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
  tauri().allowUnhandled();
  tauri().fixture("settings_get", () => settings);
  tauri().fixture("settings_set", ({ settings: next }: Record<string, unknown>) => next);
  tauri().fixture("workspace_list", () => ({ workspaces: [project], activeId: "w1" }));
});

async function app() {
  // Not `renderUi`: its own host of the questions has no guard.
  const r = { ...render(<App />), user: userEvent.setup() };
  act(() => {
    useSettings.setState({ settings, loaded: true });
    useWorkspaces.setState({ workspaces: [project], activeId: "w1", loaded: true });
    useSetup.setState({ open: false });
    useUi.setState({ settingsOverlayOpen: false });
  });
  const its = screen.getByRole("button", { name: "The chat" });
  const stays = () => {
    expect(screen.getByText("The chat")).toBe(its);
    expect(chat.gone).toBe(0);
  };
  return { ...r, its, stays };
}
const said = (name: string) => screen.findByRole("dialog", { name });

it("Settings that fails as it opens says so, closes, and is drawn again when opened again", async () => {
  const r = await app();
  act(() => r.its.focus());
  broken.on = "Settings";
  openSettings();
  const sheet = await said("Settings");
  expect(sheet.textContent).toContain("Settings could not be shown.");
  r.stays();
  await nextFrame();
  expect(sheet.contains(document.activeElement)).toBe(true);
  await r.user.click(within(sheet).getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(useUi.getState().settingsOverlayOpen).toBe(false);
  // It opened on the page that may have failed.
  await waitFor(() => expect(useSettings.getState().settings.windows?.settingsPage ?? null).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(r.its));
  broken.on = null;
  openSettings();
  expect(screen.getByRole("button", { name: "A page" })).toBeTruthy();
  r.stays();
});

it("a page of Settings that fails later gives the keyboard back to where it was before Settings", async () => {
  const r = await app();
  act(() => r.its.focus());
  openSettings();
  await nextFrame();
  broken.on = "page";
  await r.user.click(screen.getByRole("button", { name: "A page" }));
  const sheet = await screen.findByText("Settings could not be shown.");
  r.stays();
  await r.user.keyboard("{Escape}");
  expect(sheet.isConnected).toBe(false);
  await waitFor(() => expect(document.activeElement).toBe(r.its));
  r.stays();
});

it.each(["Search", "Keyboard shortcuts", "The update", "Repair", "Add a project", "The orchestrator", "The quit question"])("%s fails alone, and never holds the person", async (name) => {
  const r = await app();
  broken.on = name;
  again();
  const sheet = await said(name);
  r.stays();
  // It fails still: closed, it is gone all the same.
  await r.user.click(within(sheet).getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  r.stays();
});

it("Setup fails alone, and its Close uncovers the page", async () => {
  const r = await app();
  broken.on = "Setup";
  act(() => useSetup.setState({ open: true }));
  await r.user.click(within(await said("Setup")).getByRole("button", { name: "Close" }));
  expect(useSetup.getState().open).toBe(false);
  expect(r.its.closest("[inert]")).toBeNull();
  r.stays();
});

it("a question that can't be drawn is answered with no, and the next one can be asked", async () => {
  const r = await app();
  broken.on = "This question";
  let answer: boolean | undefined;
  act(() => void confirmSheet({ title: "Delete it?" }).then((ok) => (answer = ok)));
  const sheet = await said("This question");
  expect(sheet.textContent).toContain("Nothing was done.");
  expect(sheet.textContent).not.toContain("open it again");
  expect(answer).toBe(false);
  await r.user.click(within(sheet).getByRole("button", { name: "Close" }));
  broken.on = null;
  act(() => void confirmSheet({ title: "Delete it?" }).then((ok) => (answer = ok)));
  expect(screen.queryByRole("dialog")).toBeNull();
  r.stays();
});

it.each(["tour", "watch"])("the %s, which is no sheet, is only left out", async (name) => {
  const r = await app();
  broken.on = name;
  again();
  await nextFrame();
  await nextFrame();
  expect(screen.queryByRole("dialog")).toBeNull();
  r.stays();
});

it("a message that can't be drawn is put away, and the next one is there", async () => {
  const r = await app();
  // An object is no text: React refuses to draw it.
  act(() => useToasts.setState({ toasts: [{ id: "bad", kind: "error", title: "Broken", body: {} }] as never }));
  await waitFor(() => expect(useToasts.getState().toasts).toEqual([]));
  act(() => void pushToast({ kind: "error", title: "The card wasn’t moved" }));
  expect(await screen.findByText("The card wasn’t moved")).toBeTruthy();
  r.stays();
});
