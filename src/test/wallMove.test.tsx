// Moving the Wall's tiles, by mouse and by keyboard. jsdom lays nothing out:
// the grid is three columns of 100 by 100, whoever stands in them.
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WallBoard } from "../components/wallPage/WallBoard";
import { WallBarActions } from "../components/wallPage/WallBarActions";
import type { WallItem } from "../lib/wallItems";
import { useWallMap } from "../store/wallMap";
import { setWallOpen } from "../store/wallOpen";
import { loadWallPlaces, putBackInOrder, resetWallPlacesForTest, useWallPlaces } from "../store/wallPlaces";
import { renderUi } from "./render";
import { tauri } from "./tauri";

const box = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect;
const onOpen = vi.fn();
let disk: Record<string, Record<string, { place: number; at: number }>>;
let rects: { mockRestore(): void };
beforeEach(async () => {
  onOpen.mockClear();
  disk = {};
  resetWallPlacesForTest();
  tauri().fixture("wall_order_load", () => structuredClone(disk));
  tauri().fixture("wall_order_change", (a: unknown) => {
    const { workspaceId: ws, change } = a as { workspaceId: string; change: { set: object } };
    disk[ws] = { ...disk[ws], ...change.set } as never;
    return null;
  });
  rects = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.matches(".wall, .wall-page-tiles")) return box(0, 0, 300, 600);
    if (this.classList.contains("wall-tile")) {
      const i = [...this.parentElement!.children].indexOf(this);
      return box((i % 3) * 100, 50 + Math.floor(i / 3) * 100, 100, 100);
    }
    return box(0, 50, 300, 200);
  });
  await loadWallPlaces();
});
afterEach(() => rects.mockRestore());

type Waits = Partial<Record<string, number>>;
const tilesOf = (names: string, waits: Waits = {}) =>
  names.split(" ").map((name) => {
    const item = { id: `card:w:${name}`, viewKey: `card:w:${name}`, workspaceId: "w", kind: "card", name, startedAt: name.charCodeAt(0), state: { kind: "idle", since: waits[name] ?? null, by: null }, members: [], cards: [] } as unknown as WallItem;
    return { item, spoken: item, tile: { name, state: waits[name] ? "needs-you" : "quiet" } as never };
  });
const Wall = ({ names, waits }: { names: string; waits?: Waits }) => (
  <div className="wall" style={{ overflowY: "auto" }}>
    <WallBoard label="Chats" tiles={tilesOf(names, waits)} onOpen={onOpen} />
  </div>
);
const order = () => screen.getAllByRole("article").map((t) => t.querySelector("h3")!.textContent).join(" ");
const name = (n: string) => screen.getByRole("button", { name: n });
const saved = () => Object.fromEntries(Object.entries(disk.w ?? {}).map(([k, v]) => [k.slice(-1), v.place]));
const mouse = (type: string, to: Element | Window, x: number, y: number, { pointerType = "mouse", isPrimary = true, ...over }: MouseEventInit & { pointerType?: string; isPrimary?: boolean } = {}) =>
  act(() => void to.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, ...over }), { pointerId: 1, isPrimary, pointerType })));
const pick = (n: string, x: number, y: number, over: object = {}) => mouse("pointerdown", name(n), x, y, { buttons: 1, ...over });
const go = (x: number, y: number, over: object = {}) => mouse("pointermove", window, x, y, { buttons: 1, ...over });
/** As a browser does: the press ends, then it clicks. */
const letGo = (x: number, y: number, click: Element) => {
  mouse("pointerup", window, x, y);
  fireEvent.click(click);
};
const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));

it("a tile dragged to a place stays there, the others flow around it, and nothing opens", async () => {
  const { rerender } = renderUi(<Wall names="a b c d e" />);
  pick("e", 150, 200);
  go(149, 190);
  expect(document.querySelector("[data-moving]")).not.toBeNull();
  go(150, 100);
  // Shown where it will land, and nothing is kept until it is let go.
  expect(order()).toBe("a e b c d");
  expect(useWallPlaces.getState().byWorkspace.w).toBeUndefined();
  go(20, 100);
  expect(order()).toBe("e a b c d");
  go(150, 100);
  letGo(150, 100, name("e"));
  expect(order()).toBe("a e b c d");
  expect(document.querySelector("[data-moving]")).toBeNull();
  expect(onOpen).not.toHaveBeenCalled();
  expect(screen.getByRole("status").textContent).toBe("e moved to 2 of 5");
  await settle();
  expect(saved()).toEqual({ e: 1 });
  // The next press is a press.
  fireEvent.click(name("a"));
  expect(onOpen).toHaveBeenCalledTimes(1);
  // One that waits goes first, and around it; one more doesn't push it.
  rerender(<Wall names="a b c d e f" waits={{ d: 1 }} />);
  expect(order()).toBe("d e a b c f");
});

it("is there after a restart, also when it waits for the person", async () => {
  disk = { w: { "card:w:e": { place: 3, at: 1 }, "card:w:gone": { place: 0, at: 1 } } };
  resetWallPlacesForTest();
  renderUi(<Wall names="a b c d e" waits={{ e: 1, c: 5 }} />);
  // Nothing shown first in another order.
  expect(screen.queryAllByRole("article")).toEqual([]);
  await settle();
  expect(order()).toBe("c a b e d");
});

it("dropped where another moved one stands, that one goes to the next place, not to a free one far away", async () => {
  renderUi(<Wall names="a b c d e" />);
  disk = {};
  act(() => useWallPlaces.setState({ byWorkspace: { w: Object.fromEntries([..."abcde"].map((n, i) => [`card:w:${n}`, { place: i, at: 1 }])) } }));
  pick("e", 150, 200);
  go(50, 100);
  expect(order()).toBe("e a b c d");
  letGo(50, 100, name("e"));
  expect(order()).toBe("e a b c d");
  await settle();
  expect(saved()).toEqual({ e: 0, a: 1, b: 2, c: 3, d: 4 });
});

it("a mouse that leaves the keyboard in the tile, as on Windows, holds nothing after the drag", async () => {
  for (const [end, after] of [["drop", "d a b c"], ["Esc", "d a b c"]]) {
    act(() => useWallPlaces.setState({ byWorkspace: {} }));
    const { rerender, unmount } = renderUi(<Wall names="a b c d" />);
    pick("a", 50, 100);
    act(() => name("a").focus());
    go(250, 100);
    if (end === "Esc") {
      fireEvent.keyDown(window, { key: "Escape" });
      letGo(250, 100, name("a"));
    } else {
      go(150, 100);
      letGo(150, 100, name("a"));
    }
    expect(document.activeElement, end).toBe(document.body);
    rerender(<Wall names="a b c d" waits={{ d: 1 }} />);
    expect(order(), end).toBe(after);
    unmount();
    await settle();
  }
});

it("the keyboard that was in the tile before the drag stays there", async () => {
  const { user } = renderUi(<Wall names="a b c" />);
  await user.keyboard("{Tab}");
  expect(document.activeElement).toBe(name("a"));
  pick("a", 50, 100);
  go(150, 100);
  letGo(150, 100, name("a"));
  expect(document.activeElement).toBe(name("a"));
});

it("a slip that never leaves the tile's own place opens it", async () => {
  renderUi(<Wall names="a b c" />);
  pick("a", 50, 100);
  go(56, 100);
  letGo(56, 100, document.body);
  await settle();
  expect([onOpen.mock.calls.length, saved()]).toEqual([1, {}]);
});

it("a mouse that never says which buttons are down can still move a tile", () => {
  renderUi(<Wall names="a b c" />);
  pick("a", 50, 100, { buttons: 0 });
  go(150, 100, { buttons: 0 });
  expect(order()).toBe("b a c");
});

it("a button let go outside the window ends the drag, and nothing moves", async () => {
  renderUi(<Wall names="a b c" />);
  pick("a", 50, 100);
  go(150, 100);
  go(250, 100, { buttons: 0 });
  expect(order()).toBe("a b c");
  expect(document.querySelector("[data-moving]")).toBeNull();
  await settle();
  expect([onOpen.mock.calls.length, saved()]).toEqual([0, {}]);
});

it("a hand that shakes is a click, and opens", async () => {
  renderUi(<Wall names="a b c" />);
  pick("a", 50, 100);
  go(53, 103);
  expect(document.querySelector("[data-moving]")).toBeNull();
  letGo(53, 103, name("a"));
  expect(onOpen).toHaveBeenCalledTimes(1);
  await settle();
  expect(saved()).toEqual({});
});

it("Esc, a place outside the page and a tile that goes away leave everything as it was", async () => {
  const { rerender } = renderUi(<Wall names="a b c d" />);
  pick("a", 50, 100);
  go(250, 100);
  expect(order()).toBe("b c a d");
  fireEvent.keyDown(window, { key: "Escape" });
  expect(order()).toBe("a b c d");
  go(150, 100);
  letGo(250, 100, name("c"));
  await settle();
  pick("a", 50, 100);
  go(250, 100);
  go(700, 100);
  expect(order()).toBe("a b c d");
  letGo(700, 100, name("a"));
  await settle();
  pick("a", 50, 100);
  go(250, 100);
  rerender(<Wall names="a b c" />);
  expect(order()).toBe("a b c");
  letGo(250, 100, name("a"));
  // Back where it was picked up.
  await settle();
  pick("a", 50, 100);
  go(250, 100);
  go(50, 100);
  letGo(50, 100, name("a"));
  await settle();
  expect([saved(), onOpen.mock.calls.length]).toEqual([{}, 0]);
});

it("nothing else moves while one is dragged, whoever starts to wait", () => {
  const { rerender } = renderUi(<Wall names="a b c d" />);
  pick("a", 50, 100);
  go(150, 100);
  rerender(<Wall names="a b c d" waits={{ d: 1 }} />);
  expect(order()).toBe("b a c d");
  letGo(150, 100, name("b"));
  expect(order()).toBe("d a b c");
});

it("a new chat moved before its conversation is known is there after a restart", async () => {
  const its = (id: string) => tilesOf("a b c").map((t) => (t.item.name === "a" ? { ...t, item: { ...t.item, id, viewKey: "tile:w:1" }, spoken: { ...t.item, id, viewKey: "tile:w:1" } } : t));
  const board = (id: string) => <WallBoard label="Chats" tiles={its(id)} onOpen={onOpen} />;
  const { user, rerender } = renderUi(board("tile:w:1"));
  act(() => name("a").focus());
  await user.keyboard("{Alt>}{End}{/Alt}");
  rerender(board("chat:w:claude:x"));
  await settle();
  expect(disk.w["chat:w:claude:x"].place).toBe(2);
});

it.each([["the page", ".wall"], ["the part of the page that scrolls", ".wall-page-tiles"]])("near the edge %s scrolls, and stops when it is let go", async (_, scrolls) => {
  const inner = scrolls !== ".wall";
  renderUi(
    <div className="wall" style={{ overflowY: inner ? "visible" : "auto" }}>
      <div className="wall-page-tiles" style={{ overflowY: inner ? "auto" : undefined }}>
        <WallBoard label="Chats" tiles={tilesOf("a b c d")} onOpen={onOpen} />
      </div>
    </div>,
  );
  const page = document.querySelector(scrolls)!;
  pick("a", 50, 100);
  go(50, 590);
  await act(() => new Promise((r) => setTimeout(r, 150)));
  const top = page.scrollTop;
  expect(top).toBeGreaterThan(0);
  letGo(50, 590, name("a"));
  const after = page.scrollTop;
  await act(() => new Promise((r) => setTimeout(r, 150)));
  expect(page.scrollTop).toBe(after);
});

it("only the left button without a key, never touch and never a tile's own buttons", () => {
  renderUi(<Wall names="a b c" />);
  for (const over of [{ button: 2 }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { pointerType: "touch" }, { isPrimary: false }]) {
    pick("a", 50, 100, over);
    go(250, 100);
    expect(order(), JSON.stringify(over)).toBe("a b c");
    mouse("pointerup", window, 250, 100);
  }
});

it("Alt and the arrows, Home and End do the same, and the keyboard stays on the tile", async () => {
  const { user } = renderUi(<Wall names="a b c d e" />);
  act(() => name("b").focus());
  const press = async (keys: string) => {
    await user.keyboard(`{Alt>}{${keys}}{/Alt}`);
    expect(document.activeElement).toBe(name("b"));
    return order();
  };
  expect(await press("ArrowRight")).toBe("a c b d e");
  expect(await press("ArrowDown")).toBe("a c b d e");
  expect(await press("ArrowLeft")).toBe("a b c d e");
  expect(await press("ArrowDown")).toBe("a c d e b");
  expect(await press("ArrowUp")).toBe("a b c d e");
  expect(await press("End")).toBe("a c d e b");
  expect(await press("ArrowRight")).toBe("a c d e b");
  expect(await press("Home")).toBe("b a c d e");
  expect(screen.getByRole("status").textContent).toBe("b moved to 1 of 5");
  await settle();
  expect(saved()).toEqual({ b: 0 });
  // Without Alt, or with another key, nothing moves.
  await user.keyboard("{ArrowRight}{Alt>}{Shift>}{ArrowRight}{/Shift}{/Alt}");
  expect(order()).toBe("b a c d e");
  expect(onOpen).not.toHaveBeenCalled();
});

it("says how to move them, once, where the keyboard comes into the tiles", () => {
  renderUi(<Wall names="a b" />);
  const group = screen.getByRole("group", { name: "Chats" });
  expect(document.getElementById(group.getAttribute("aria-describedby")!)!.textContent).toMatch(/^(Option|Alt) with an arrow key, Home or End moves a tile\.$/);
});

it("the bar says who waits out of sight, and goes there", async () => {
  let see: (entries: object[]) => void = () => {};
  const watched = new Set<Element>();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(f: typeof see) { see = f; }
    observe(el: Element) { watched.add(el); }
    disconnect() { watched.clear(); }
  });
  const scrolled: string[] = [];
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.querySelector("h3")!.textContent!); };
  const page = (waits: Waits) => <><WallBarActions workspaceId="w" items={[]} out={new Set()} waits={false} now={0} /><Wall names="a b c" waits={waits} /></>;
  const { user, rerender, unmount } = renderUi(page({ b: 1, c: 2 }));
  const look = (seen: string) => act(() => see([...watched].map((target) => ({ target, intersectionRatio: seen.includes(target.querySelector("h3")!.textContent!) ? 1 : 0.1 }))));
  const said = () => screen.queryByRole("button", { name: /waiting for you/ })?.textContent ?? null;
  expect([watched.size, said()]).toEqual([2, null]);
  look("bc");
  expect(said()).toBeNull();
  look("b");
  expect(said()).toBe("1 waiting for you");
  look("");
  expect(said()).toBe("2 waiting for you");
  // Beside an open chat the list says it.
  act(() => setWallOpen("w", "x"));
  expect(said()).toBeNull();
  act(() => setWallOpen("w", null));
  await user.click(screen.getByRole("button", { name: "2 waiting for you" }));
  expect(scrolled).toEqual(["b"]);
  expect(document.activeElement).not.toBe(name("b"));
  // By the keyboard, it comes along: the button is about to go.
  act(() => screen.getByRole("button", { name: "2 waiting for you" }).focus());
  await user.keyboard("{Enter}");
  expect(document.activeElement).toBe(name("b"));
  // On a team's Map the tiles are away: they come back first.
  const at: unknown[] = [];
  Element.prototype.scrollIntoView = () => void at.push(useWallMap.getState().on.w);
  act(() => useWallMap.setState({ on: { w: true } }));
  await user.click(screen.getByRole("button", { name: "2 waiting for you" }));
  expect(at).toEqual([false]);
  rerender(page({ c: 2 }));
  look("");
  expect(said()).toBe("1 waiting for you");
  rerender(page({}));
  expect(said()).toBeNull();
  unmount();
  vi.unstubAllGlobals();
});

it("put back in order it goes with the others at once, also under the mouse", async () => {
  const { user } = renderUi(<Wall names="a b c d" />);
  act(() => name("a").focus());
  await user.keyboard("{Alt>}{End}{/Alt}");
  expect(order()).toBe("b c d a");
  await user.hover(name("b"));
  act(() => putBackInOrder(tilesOf("a")[0].item));
  expect(order()).toBe("a b c d");
});
