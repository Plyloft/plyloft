// Moving the projects on Projects, by mouse and by keyboard, as the Wall's
// tiles (`wallMove.test.tsx`). Three columns of 100 by 100.
import { readFileSync } from "node:fs";
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProjectsPage } from "../components/projectsPage/ProjectsPage";
import { resetClosedForTests } from "../store/closedProjects";
import { useInbox } from "../store/inboxStore";
import { useKanban } from "../store/kanbanStore";
import { resetProjectPlacesForTest } from "../store/projectPlaces";
import { useTiles } from "../store/tileStore";
import { useToasts } from "../store/toastStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { renderUi } from "./render";
import { tauri } from "./tauri";

type Place = { place: number; at: number };
const box = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect;
const project = (name: string, projectsPlace?: Place): Workspace => ({ id: `w-${name}`, name, cwd: `/tmp/${name}`, createdAt: 0, lastOpenedAt: 0, openFiles: [], activeFile: null, projectsPlace });
const waits = (name: string) => {
  const card = { id: "k", workspaceId: `w-${name}`, title: "Prices", columnId: "complete", lastRunStatus: "success", verifyStatus: "failed", worktreePath: "/tmp/k", builder: { vendor: "claude", bypass: false, startedAt: 5, sessionLost: false, snapshots: [] } };
  act(() => useKanban.setState({ byWorkspace: { [`w-${name}`]: { cards: [card], loaded: true } } } as never));
};

let disk: Record<string, Place | null>;
let rects: { mockRestore(): void };
beforeEach(() => {
  disk = {};
  resetProjectPlacesForTest();
  resetClosedForTests();
  tauri().allowUnhandled();
  tauri().fixture("wall_read", () => ({ cards: [], copies: [] }));
  tauri().fixture("workspace_place_projects", (a: unknown) => {
    Object.assign(disk, (a as { places: typeof disk }).places);
    return null;
  });
  act(() => {
    useKanban.setState({ byWorkspace: {} });
    useTiles.setState({ byWorkspace: {} });
    useToasts.setState({ toasts: [] });
    useInbox.setState({ feed: { generatedAt: 1, windowDays: 28, events: [], costRollup: [], cardSeen: {} } as never, error: null });
    useWorkspaces.setState({ workspaces: ["a", "b", "c", "d", "e"].map((n) => project(n)), activeId: "w-a", loaded: true });
    useUi.setState({ centerMode: {} });
  });
  rects = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.hasAttribute("data-project")) {
      const i = [...this.parentElement!.children].indexOf(this);
      return box((i % 3) * 100, 50 + Math.floor(i / 3) * 100, 100, 100);
    }
    return this.classList.contains("wall-grid") ? box(0, 50, 300, 200) : box(0, 0, 300, 600);
  });
});
afterEach(() => rects.mockRestore());

const order = () => screen.getAllByRole("article").map((t) => t.querySelector("h3")!.textContent).join(" ");
const name = (n: string) => screen.getByRole("button", { name: n });
const show = () => {
  const view = renderUi(<ProjectsPage />);
  // As `wallPage.css` has it (jsdom reads no style sheet).
  document.querySelector<HTMLElement>(".wall-projects")!.style.overflowY = "auto";
  return view;
};
const mouse = (type: string, to: Element | Window, x: number, y: number, buttons = 0) =>
  act(() => void to.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, buttons }), { pointerId: 1, isPrimary: true, pointerType: "mouse" })));
const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));
const places = () => Object.fromEntries(Object.entries(disk).map(([k, v]) => [k.slice(2), v && v.place]));

it("a project dragged to a place stays there, and opens nothing", async () => {
  show();
  mouse("pointerdown", name("e"), 150, 200, 1);
  mouse("pointermove", window, 150, 100, 1);
  expect([order(), disk]).toEqual(["a e b c d", {}]);
  mouse("pointerup", window, 150, 100);
  fireEvent.click(name("e"));
  await settle();
  expect([order(), places()]).toEqual(["a e b c d", { e: 1 }]);
  expect(useUi.getState().centerMode).toEqual({});
  // Its own buttons never drag it.
  mouse("pointerdown", screen.getByRole("button", { name: "More for a" }), 50, 100, 1);
  mouse("pointermove", window, 250, 100, 1);
  mouse("pointerup", window, 250, 100);
  expect(order()).toBe("a e b c d");
});

it("the page scrolls when the projects do not fit", () => {
  const css = readFileSync("src/components/wallPage/wallPage.css", "utf8");
  expect(css).toMatch(/\.wall-projects \{[^}]*min-height: 0;[^}]*overflow-y: auto;/);
});

it("Alt and the arrows do the same, and it is said", async () => {
  const { user } = show();
  act(() => name("b").focus());
  await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
  expect([order(), document.activeElement]).toEqual(["a c d e b", name("b")]);
  expect(screen.getAllByRole("status").some((s) => s.textContent === "b moved to 5 of 5")).toBe(true);
  await user.keyboard("{Alt>}{Home}{/Alt}");
  await settle();
  expect([order(), places()]).toEqual(["b a c d e", { b: 0 }]);
  const group = screen.getByRole("group", { name: "Projects" });
  expect(document.getElementById(group.getAttribute("aria-describedby")!)!.textContent).toMatch(/moves a tile\.$/);
});

it("stays where it was put when another waits, until it is put back in order", async () => {
  act(() => useWorkspaces.setState({ workspaces: ["a", "b", "c"].map((n) => project(n, n === "b" ? { place: 0, at: 4 } : undefined)) }));
  waits("c");
  const { user } = show();
  expect(order()).toBe("b c a");
  await user.click(screen.getByRole("button", { name: "More for a" }));
  expect(screen.queryByRole("menuitem", { name: "Put back in order" })).toBeNull();
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "More for b" }));
  await user.click(screen.getByRole("menuitem", { name: "Put back in order" }));
  await settle();
  expect([order(), places()]).toEqual(["c a b", { b: null }]);
});

it("says so when it can't be kept, and keeps it with the next", async () => {
  let fails = true;
  tauri().fixture("workspace_place_projects", (a: unknown) => {
    if (fails) throw new Error("full");
    Object.assign(disk, (a as { places: typeof disk }).places);
    return null;
  });
  const { user } = show();
  act(() => name("c").focus());
  await user.keyboard("{Alt>}{Home}{/Alt}");
  await settle();
  expect([order(), useToasts.getState().toasts.map((t) => t.title)]).toEqual(["c a b d e", ["The new order won’t be kept after a restart"]]);
  fails = false;
  act(() => name("e").focus());
  await user.keyboard("{Alt>}{ArrowLeft}{/Alt}");
  await settle();
  expect(places()).toEqual({ c: 0, e: 3 });
});
