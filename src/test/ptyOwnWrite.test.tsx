// What a person types and what Plyloft writes by itself are told apart on
// the way to a terminal, and a write the terminal has no room for is heard.
import { afterEach, expect, it, vi } from "vitest";
import { ptyWrite } from "../ipc";
import { tellInputFull } from "../lib/ptyInputFull";
import { guardPty } from "../lib/ptyGone";
import { ptyWriteOwn } from "../lib/ptyOwnWrite";
import { pushToast } from "../store/toastStore";
import { tauri } from "./tauri";

vi.mock("../store/toastStore", async (original) => ({ ...(await original<object>()), pushToast: vi.fn() }));

afterEach(() => void vi.useRealTimers());

it("only Plyloft's own words are marked as such", async () => {
  tauri().fixture("pty_write", null);
  await ptyWrite("t", new Uint8Array([97]));
  await ptyWriteOwn("t", new Uint8Array([98]));
  expect(tauri().callsOf("pty_write").map((c) => c.args)).toEqual([
    { id: "t", data: [97] },
    { id: "t", data: [98], own: true },
  ]);
});

it("a full terminal is said once for a burst, and again later", async () => {
  vi.useFakeTimers();
  const pty = guardPty("full", {
    write: () => Promise.reject("pty input full"),
    resize: () => Promise.resolve(),
    refused: tellInputFull,
  });
  for (let i = 0; i < 5; i++) pty.write(new Uint8Array([97]));
  await vi.advanceTimersByTimeAsync(0);
  expect(pushToast).toHaveBeenCalledOnce();
  expect(vi.mocked(pushToast).mock.calls[0][0]).toMatchObject({ kind: "error", title: "What you typed didn't reach this terminal" });
  expect(pty.open).toBe(true);
  await vi.advanceTimersByTimeAsync(10_000);
  pty.write(new Uint8Array([97]));
  await vi.advanceTimersByTimeAsync(0);
  expect(pushToast).toHaveBeenCalledTimes(2);
  expect(tellInputFull("full", "pty not found")).toBe(false);
});
