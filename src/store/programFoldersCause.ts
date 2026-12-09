import { create } from "zustand";
import type { DoctorReport } from "../ipc";
import { pfCheckMs, type AiTool } from "../lib/aiTools";
import { cliRepairPlan } from "../lib/cliRepairIpc";
import { hasPathOverride } from "../lib/diagnostics";
import { programFoldersSituation } from "../lib/repairView";
import { useDoctor } from "./doctorStore";
import { useSettings } from "./settingsStore";

/**
 * 1.181.0: is the Program folders setting why Claude Code or Codex isn't
 * found? Repair's own quick check answers (`cli_repair_plan` with `quick`:
 * a look at the known places and at most a short `--version`, no network,
 * nothing installed), the same read Setup's AI step makes. Outside Setup,
 * Settings › Setup, the sidebar's Finish row and its needs-you row follow
 * it, instead of the setting alone. Git and gh have no Repair check and stay
 * tied to the setting.
 *
 * `true`: the setting is the cause (Repair finds the tool outside the
 * folders set, or the setting can't work). `false`: it isn't — the tool is
 * found, Program folders isn't set, or the read failed or ran out of time
 * (as Setup's AI step counts them). `"unsure"`: Repair's own "can't tell yet".
 * `null`: not answered yet.
 *
 * In memory only. Read only while Program folders is set and only for a tool
 * the doctor didn't find; once per doctor report and setting.
 */
export type FoldersCause = boolean | "unsure" | null;

interface ProgramFoldersCauseState {
  cause: Record<AiTool, FoldersCause>;
}

const NOT_ANSWERED: Record<AiTool, FoldersCause> = { claude: null, codex: null };
const NOT_THE_CAUSE: Record<AiTool, FoldersCause> = { claude: false, codex: false };

export const useProgramFoldersCause = create<ProgramFoldersCauseState>(() => ({ cause: NOT_ANSWERED }));

/** One bounded quick read of Repair's plan for `tool` (`pfCheckMs`). A read
 *  that fails, answers nothing usable or runs out of time says no. */
export async function readFoldersCause(tool: AiTool): Promise<FoldersCause> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), pfCheckMs());
  });
  try {
    const plan = await Promise.race([Promise.resolve().then(() => cliRepairPlan(tool, { quick: true })), limit]);
    if (!plan) return false;
    if (programFoldersSituation(plan) !== null) return true;
    return plan.block?.kind === "notSureYet" ? "unsure" : false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Pure: one answer for "an AI tool": the setting is the cause when it is for
 *  either tool; not the cause when Repair said so for both; else not known
 *  yet (`null`, "unsure" included). */
export function aiFoldersCause(cause: Record<AiTool, FoldersCause>): boolean | null {
  if (cause.claude === true || cause.codex === true) return true;
  if (cause.claude === false && cause.codex === false) return false;
  return null;
}

let generation = 0;
let lastReport: DoctorReport | null = null;
let lastOverride: string | null = null;
let following = false;
let stops: (() => void)[] = [];

function setCause(tool: AiTool, value: FoldersCause) {
  useProgramFoldersCause.setState((s) => (s.cause[tool] === value ? s : { cause: { ...s.cause, [tool]: value } }));
}

/** Read again when the report or the setting changed (each once). */
function follow() {
  const report = useDoctor.getState().report;
  const raw = useSettings.getState().settings.shell?.pathOverride;
  const override = hasPathOverride(raw) ? String(raw) : null;
  if (report === lastReport && override === lastOverride) return;
  const settingChanged = override !== lastOverride;
  lastReport = report;
  lastOverride = override;
  const mine = ++generation;
  if (override === null) {
    useProgramFoldersCause.setState({ cause: NOT_THE_CAUSE });
    return;
  }
  if (!report) {
    useProgramFoldersCause.setState({ cause: NOT_ANSWERED });
    return;
  }
  // Another setting: what was said about the old one no longer holds. The
  // same setting, a new report: the last answer stands until the new one.
  if (settingChanged) useProgramFoldersCause.setState({ cause: NOT_ANSWERED });
  for (const tool of ["claude", "codex"] as const) {
    if (report.tools.find((t) => t.id === tool)?.found) {
      setCause(tool, false);
      continue;
    }
    void readFoldersCause(tool).then((answer) => {
      if (mine === generation) setCause(tool, answer);
    });
  }
}

/** Follow the doctor report and the setting. Idempotent; the Setup finish
 *  subscription starts it. */
export function startProgramFoldersCause(): void {
  if (following) return;
  following = true;
  stops.push(useDoctor.subscribe(follow), useSettings.subscribe(follow));
  follow();
}

/** Tests: forget the subscription and the answers. */
export function stopProgramFoldersCauseForTests(): void {
  for (const stop of stops) stop();
  stops = [];
  following = false;
  generation += 1;
  lastReport = null;
  lastOverride = null;
  useProgramFoldersCause.setState({ cause: NOT_ANSWERED });
}
