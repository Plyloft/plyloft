// 1.191.0: a team goes on in the backend while the window is loaded again.
// The window has to read on by itself, or nobody shows it or can stop it.
import { expect, it } from "vitest";
import { useConnect } from "../components/connect/Workspace";
import type { ConnectState } from "../lib/connectIpc";
import { act, renderUi } from "./render";
const base = { enabled: true, paused: false, version: 7, nodes: [], edges: [], items: [] };
const run = { id: "run-1", state: "on", why: null, goal: "g", startedAt: 1, until: null, limits: { extra: 0, wakes: 20, hours: 4, rounds: 2 }, used: { extra: 0, wakes: 0, ms: 0 }, place: "project", checks: false, trials: {}, slots: [], todo: [], after: [], ready: false, look: [], finishing: [], spent: false };
let out: { enabled?: boolean } = {};
function H() { const c = useConnect("a", [], () => {}) as unknown as { state?: ConnectState; enabled?: boolean }; out = { enabled: c.state?.enabled ?? c.enabled }; return null; }
it.each([["on with a run", { ...base, run }], ["off (control)", { ...base, enabled: false }]])("a window loaded again, Connect %s", async (name, s) => {
  const r = renderUi(<H />, { fixtures: { connect_control: () => s } });
  r.tauri.allowUnhandled();
  await act(async () => { await new Promise((d) => setTimeout(d, 4000)); });
  if (name.startsWith("on")) expect(r.tauri.callsOf("connect_control").length).toBeGreaterThan(1);
}, 10_000);
