// 1.181.0: whether Program folders is why Claude Code or Codex isn't found,
// outside Setup — Repair's own quick check (`cli_repair_plan`, quick), read
// only while the setting is set and only for a tool the doctor didn't find,
// once per report and setting.
import { afterEach, describe, expect, it } from "vitest";
import type { DoctorReport, ToolStatus } from "../ipc";
import { setPfCheckMsForTests } from "../lib/aiTools";
import { useDoctor } from "../store/doctorStore";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import {
  aiFoldersCause,
  startProgramFoldersCause,
  stopProgramFoldersCauseForTests,
  useProgramFoldersCause,
} from "../store/programFoldersCause";
import { act, tauri, waitFor } from "./render";

function tool(id: string, found: boolean): ToolStatus {
  return { id, name: id, required: id === "git", found, versionOk: found } as unknown as ToolStatus;
}
function report(claude: boolean, codex: boolean): DoctorReport {
  return { tools: [tool("git", true), tool("claude", claude), tool("codex", codex)], aiReady: claude || codex } as unknown as DoctorReport;
}
const outside = { kind: "outsideProgramFolders", copy: "/Users/me/.local/bin/claude", folder: "/Users/me/.local/bin", problems: [] };
function plan(tool: unknown, situations: unknown[], block: unknown = null) {
  return { tool, situations, notes: [], steps: [], block, nextStep: null, manual: [], quick: true, updateBlocked: false };
}
function folders(value: string) {
  act(() => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, shell: { ...DEFAULT_SETTINGS.shell, pathOverride: value } } } as never));
}
const cause = () => useProgramFoldersCause.getState().cause;
const reads = () => tauri().callsOf("cli_repair_plan");

afterEach(() => {
  stopProgramFoldersCauseForTests();
  setPfCheckMsForTests(null);
});

describe("Repair's own check outside Setup", () => {
  it("asks nothing while Program folders isn't set: the setting is never the cause", () => {
    folders("");
    act(() => useDoctor.setState({ report: report(false, false) }));
    startProgramFoldersCause();
    expect(cause()).toEqual({ claude: false, codex: false });
    expect(reads()).toHaveLength(0);
  });

  it("reads only the tool that isn't found, once per report, with a quick read", async () => {
    tauri().fixture("cli_repair_plan", ({ tool }: Record<string, unknown>) => plan(tool, [outside]));
    folders("/opt/bin");
    const r = report(true, false);
    act(() => useDoctor.setState({ report: r }));
    startProgramFoldersCause();
    expect(cause().claude).toBe(false);
    await waitFor(() => expect(cause().codex).toBe(true));
    expect(reads().map((c) => c.args.tool)).toEqual(["codex"]);
    expect((reads()[0].args.request as { quick?: boolean }).quick).toBe(true);
    // Another change to the doctor's store with the same report: no new read.
    act(() => useDoctor.setState({ codexUpdating: true }));
    expect(reads()).toHaveLength(1);
    // A new report reads again.
    act(() => useDoctor.setState({ report: report(true, false) }));
    await waitFor(() => expect(reads()).toHaveLength(2));
    // Program folders emptied: not the cause, nothing read.
    folders("");
    expect(cause()).toEqual({ claude: false, codex: false });
    expect(reads()).toHaveLength(2);
  });

  it("Repair not blaming the setting, a failed read and Repair's can't-tell-yet", async () => {
    tauri().fixture("cli_repair_plan", ({ tool }: Record<string, unknown>) => {
      if (tool === "claude") throw new Error("no");
      return plan(tool, [], { kind: "notSureYet", paths: [] });
    });
    folders("/opt/bin");
    act(() => useDoctor.setState({ report: report(false, false) }));
    startProgramFoldersCause();
    await waitFor(() => expect(cause()).toEqual({ claude: false, codex: "unsure" }));
    expect(aiFoldersCause(cause())).toBeNull();
  });

  it("a read that never answers is given up after its limit", async () => {
    setPfCheckMsForTests(30);
    tauri().fixture("cli_repair_plan", () => new Promise(() => {}));
    folders("/opt/bin");
    act(() => useDoctor.setState({ report: report(false, false) }));
    startProgramFoldersCause();
    expect(cause()).toEqual({ claude: null, codex: null });
    await waitFor(() => expect(cause()).toEqual({ claude: false, codex: false }));
  });

  it("one answer for an AI tool", () => {
    expect(aiFoldersCause({ claude: true, codex: false })).toBe(true);
    expect(aiFoldersCause({ claude: null, codex: true })).toBe(true);
    expect(aiFoldersCause({ claude: false, codex: false })).toBe(false);
    expect(aiFoldersCause({ claude: false, codex: null })).toBeNull();
    expect(aiFoldersCause({ claude: "unsure", codex: false })).toBeNull();
  });
});
