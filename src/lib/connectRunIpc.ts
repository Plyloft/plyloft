import { invoke } from "@tauri-apps/api/core";
import type { Provider, ResumePick, RunAction, RunTrials } from "./connectIpc";

/** `trial`: not proved with this Plyloft, the person can allow it. `no`: it
 *  can't be tried. `missing`: not installed. `launcher`: started by a script or
 *  a program Plyloft can't tell. `unread`: it is there, and didn't say its version now. */
export type RunTool = { version: string | null; state: "ok" | "trial" | "no" | "missing" | "launcher" | "unread" };
export type RunTools = Record<Provider, RunTool>;
export const connectRunTools = () => invoke<RunTools>("connect_run_tools");

/** The person's press on Allow. `hash`: the checks that were on screen. */
export const connectRunChecksAllow = (workspaceId: string, hash: string) =>
  invoke<void>("connect_run_checks_allow", { workspaceId, hash });

export type Unblock = "again" | "take";
/** The person's answer about a task that stopped. `mark`: of what they were
 *  shown. Turned down once that moved. */
export const connectRunUnblock = (workspaceId: string, task: string, mark: string, way: Unblock) =>
  invoke<void>("connect_run_unblock", { workspaceId, task, mark, way });

/** `trials` replace the ones the team had, by program. */
export const resumeRun = (more?: { wakes: number; hours: number } | null, trials?: RunTrials, chosen?: Record<string, ResumePick>): RunAction =>
  ({ op: "resumeRun", ...(more ? { more } : {}), ...(trials && Object.keys(trials).length ? { trials } : {}), ...(chosen && Object.keys(chosen).length ? { chosen } : {}) });
