import { invoke } from "@tauri-apps/api/core";
import type { Provider, RunAction, RunPick, RunTrials } from "./connectIpc";

/** `trial`: not proved with this Plyloft, the person can allow it. `no`: it
 *  can't be tried. `missing`: not installed, or started by a program Plyloft
 *  doesn't know. */
export type RunTool = { version: string | null; state: "ok" | "trial" | "no" | "missing" };
export type RunTools = Record<Provider, RunTool>;
export const connectRunTools = () => invoke<RunTools>("connect_run_tools");

/** The person's press on Allow. `hash`: the checks that were on screen. */
export const connectRunChecksAllow = (workspaceId: string, hash: string) =>
  invoke<void>("connect_run_checks_allow", { workspaceId, hash });

/** `trials` replace the ones the team had, by program. */
export const resumeRun = (more?: { wakes: number; hours: number } | null, trials?: RunTrials, chosen?: Record<string, RunPick>): RunAction =>
  ({ op: "resumeRun", ...(more ? { more } : {}), ...(trials && Object.keys(trials).length ? { trials } : {}), ...(chosen && Object.keys(chosen).length ? { chosen } : {}) });
