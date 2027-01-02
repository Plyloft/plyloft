// The Wall's small truths: where a toast is, who sees the focus ring.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ToastStack, wallToastPlace } from "../components/ToastStack";
import { useColorScheme } from "../hooks/useColorScheme";
import { watchKeyboard } from "../lib/keyboardInUse";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { pushToast, useToasts } from "../store/toastStore";

const wall = (on: boolean) => act(() => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: on } }, loaded: true }));
beforeEach(() => {
  act(() => useToasts.setState({ toasts: [], queue: [], recent: [] }));
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return (this.className === "shell-stage-header" ? { top: 0, bottom: 57, left: 0, right: 900, width: 900, height: 57 } : { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }) as DOMRect;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  wall(false);
});

it("a toast is under the bar with the Wall on, and at the foot without", () => {
  wall(true);
  render(<><div className="shell-stage-header" /><div className="shell-stage-header" style={{ visibility: "hidden" }} /><ToastStack /></>);
  act(() => void pushToast({ kind: "info", title: "Saved" }));
  const stack = screen.getByText("Saved").closest<HTMLElement>(".toast-stack")!;
  expect([stack.style.top, stack.style.right]).toEqual(["69px", "12px"]);
  wall(false);
  expect(stack.style.top).toBe("");
  expect(wallToastPlace(57, 360)).toEqual({ top: 69, right: 12, width: 336 });
  expect(wallToastPlace(0, 900)).toBeNull();
});

it("the page says that the Wall is on", () => {
  const Page = () => (useColorScheme(), null);
  wall(true);
  render(<Page />);
  expect(document.documentElement.hasAttribute("data-wall")).toBe(true);
  wall(false);
  expect(document.documentElement.hasAttribute("data-wall")).toBe(false);
});

it("the keyboard is in use from a key that moves or presses, until the mouse is", () => {
  const stop = watchKeyboard();
  const on = () => document.documentElement.hasAttribute("data-keyboard");
  fireEvent.keyDown(document.body, { key: "a" });
  expect(on()).toBe(false);
  fireEvent.keyDown(document.body, { key: "Tab" });
  expect(on()).toBe(true);
  fireEvent.pointerDown(document.body);
  expect(on()).toBe(false);
  stop();
  fireEvent.keyDown(document.body, { key: "Tab" });
  expect(on()).toBe(false);
});
