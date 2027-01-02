// GH #227 review 2: `dependency_doctor` runs on a worker, so two reads can
// answer out of order. A `refresh` sent before a `reprobe` that lands after it
// must not put back the older report.
import { afterEach, describe, expect, it } from "vitest";
import type { DoctorReport } from "../ipc";
import { resetDoctorReadsForTest, useDoctor } from "../store/doctorStore";
import { tauri } from "./tauri";

function report(tag: string): DoctorReport {
  return {
    tools: [],
    teamSkills: null,
    projectSkills: null,
    microphone: null,
    whisperModel: null,
    dictationShell: null,
    sharedDefinition: null,
    probeError: tag,
    allRequiredOk: true,
  } as DoctorReport;
}

afterEach(() => {
  resetDoctorReadsForTest();
  useDoctor.setState({ report: null, loading: false, env: null });
});

describe("doctor reads that answer out of order (GH #227)", () => {
  it("a slower, older refresh never overwrites a newer reprobe", async () => {
    resetDoctorReadsForTest();
    const releases: Array<() => void> = [];
    const answers = [report("older refresh"), report("newer reprobe")];
    let n = 0;
    tauri().fixture("dependency_doctor", () => {
      const answer = answers[n++];
      // The first read (the refresh) is held until released; the second
      // (the reprobe) answers at once.
      if (n === 1) return new Promise((resolve) => releases.push(() => resolve(answer)));
      return answer;
    });
    tauri().fixture("shell_env_retry", () => ({ path: "/usr/bin" }));

    const refresh = useDoctor.getState().refresh();
    // Let the refresh's read go out before the reprobe's.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const reprobe = useDoctor.getState().reprobe();
    await reprobe;
    expect(useDoctor.getState().report?.probeError).toBe("newer reprobe");
    // The older read is still out: still loading.
    expect(useDoctor.getState().loading).toBe(true);

    releases[0]();
    await refresh;
    expect(tauri().callsOf("dependency_doctor")).toHaveLength(2);
    expect(useDoctor.getState().report?.probeError).toBe("newer reprobe");
    expect(useDoctor.getState().loading).toBe(false);
  });

  it("an older search for the programs that ends last doesn't put back what it found", async () => {
    resetDoctorReadsForTest();
    tauri().fixture("dependency_doctor", () => report("read"));
    const answers: ((env: object) => void)[] = [];
    tauri().fixture("shell_env_retry", () => new Promise((resolve) => answers.push(resolve)));
    const codex = () => useDoctor.getState().env?.codexPath ?? null;
    const older = useDoctor.getState().reprobe();
    const newer = useDoctor.getState().reprobe();
    answers[1]({ codexPath: "/x" });
    await newer;
    expect(codex()).toBe("/x");
    answers[0]({});
    await older;
    expect(codex()).toBe("/x");
    // Nor one that began before the app was told of a change.
    const before = useDoctor.getState().reprobe();
    useDoctor.getState().setEnv({ codexPath: "/y" } as never);
    answers[2]({});
    await before;
    expect(codex()).toBe("/y");
    // One that begins after has its say.
    const after = useDoctor.getState().reprobe();
    answers[3]({});
    await after;
    expect(codex()).toBeNull();
  });

  it("the copy read while a search is running doesn't outrank what the search finds", async () => {
    resetDoctorReadsForTest();
    tauri().fixture("dependency_doctor", () => report("read"));
    let found: (env: object) => void = () => {};
    tauri().fixture("shell_env_retry", () => new Promise((resolve) => (found = resolve)));
    // Off the main thread now: it answers at once, with the copy of before.
    tauri().fixture("shell_env_info", () => ({ codexPath: null, path: "/before" }));
    const search = useDoctor.getState().reprobe();
    await useDoctor.getState().refreshEnv();
    expect(useDoctor.getState().env?.path).toBe("/before");
    found({ codexPath: "/x", path: "/after" });
    await search;
    expect(useDoctor.getState().env?.path).toBe("/after");
    // With none running the copy is the newest there is.
    tauri().fixture("shell_env_info", () => ({ path: "/later" }));
    await useDoctor.getState().refreshEnv();
    expect(useDoctor.getState().env?.path).toBe("/later");
  });

  it("the copy asked for during a search and answered after it is let go", async () => {
    resetDoctorReadsForTest();
    tauri().fixture("dependency_doctor", () => report("read"));
    tauri().fixture("shell_env_retry", () => ({ path: "/after" }));
    let copy: (env: object) => void = () => {};
    tauri().fixture("shell_env_info", () => new Promise((resolve) => (copy = resolve)));
    const search = useDoctor.getState().reprobe();
    const read = useDoctor.getState().refreshEnv();
    await search;
    copy({ path: "/before" });
    await read;
    expect(useDoctor.getState().env?.path).toBe("/after");
  });

  it("the search has answered and only its report is awaited: a copy read then is newer", async () => {
    resetDoctorReadsForTest();
    let told: () => void = () => {};
    tauri().fixture("dependency_doctor", () => new Promise((resolve) => (told = () => resolve(report("read")))));
    tauri().fixture("shell_env_retry", () => ({ path: "/search" }));
    // Setup has installed one meanwhile, and looked by itself.
    tauri().fixture("shell_env_info", () => ({ path: "/installed" }));
    const search = useDoctor.getState().reprobe();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await useDoctor.getState().refreshEnv();
    told();
    await search;
    expect(useDoctor.getState().env?.path).toBe("/installed");
  });

  it("in order, each answer is applied", async () => {
    resetDoctorReadsForTest();
    let n = 0;
    tauri().fixture("dependency_doctor", () => report(`read ${++n}`));
    await useDoctor.getState().refresh();
    expect(useDoctor.getState().report?.probeError).toBe("read 1");
    await useDoctor.getState().refresh();
    expect(useDoctor.getState().report?.probeError).toBe("read 2");
  });
});
