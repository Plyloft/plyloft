/**
 * Versions of a folder opened without Git (card 6.3). A folder opens and its
 * chats start with no Git at all; what needs a saved version asks for it here,
 * once, when it is needed: a card, a copy or a team, or the person from "Keep
 * versions…". Git and the name it signs with are asked in Setup's own step,
 * alone; then Setup's own sheet says what is saved and what is left out.
 */
import { create } from "zustand";
import { folderVersions, folderVersionsLook, type FolderVersions } from "../lib/folderOpenIpc";
import { wallOn } from "../lib/settingsShape";
import { doctorFacts } from "../lib/setupSteps";
import type { ProjectInspection } from "../ipc";
import { useDoctor } from "./doctorStore";
import { useSettings } from "./settingsStore";
import { setupAlone } from "./setupStore";
import { pushErrorToast } from "../lib/errorToast";

/** `copy`: something asked for a copy of its own. */
export type KeepWhy = "line" | "copy";
type Asked = { workspaceId: string; why: KeepWhy; insp: ProjectInspection; answer: (kept: boolean) => void };

export const useKeepVersions = create<{ asked: Asked | null; /** Being looked at, or asked. */ busy: Readonly<Record<string, boolean>>; byWorkspace: Readonly<Record<string, FolderVersions | undefined>> }>(() => ({ asked: null, busy: {}, byWorkspace: {} }));

/** Reads it again. What can't be read says nothing. */
export async function readVersions(workspaceId: string): Promise<FolderVersions> {
  const now = await folderVersions(workspaceId).catch((): FolderVersions => "unknown");
  useKeepVersions.setState((s) => (s.byWorkspace[workspaceId] === now ? s : { byWorkspace: { ...s.byWorkspace, [workspaceId]: now } }));
  return now;
}

/** Whether a copy of it would have to ask first: read only, for a start that
 *  nobody pressed. */
export async function wouldAskVersions(workspaceId: string): Promise<boolean> {
  if (!wallOn(useSettings.getState().settings)) return false;
  const now = await readVersions(workspaceId);
  return now === "none" || now === "no-git";
}

/** Whether Git works here, and knows whose versions these are. */
async function gitReady(): Promise<{ works: boolean; named: boolean }> {
  await useDoctor.getState().refresh().catch(() => {});
  const { gitWorks, gitIdentity } = doctorFacts(useDoctor.getState().report, null);
  return { works: gitWorks === true, named: gitIdentity === true };
}

/** One project is asked about at a time, Setup's step included. */
let turn: Promise<unknown> = Promise.resolve();
const running = new Map<string, Promise<"kept" | "saved" | "left">>();

/** `kept`: there was nothing to ask. `saved`: its first version is saved now.
 *  `left`: the person left it for later, and nothing was touched. */
export function keepVersions(workspaceId: string, why: KeepWhy): Promise<"kept" | "saved" | "left"> {
  const now = running.get(workspaceId);
  if (now) return now;
  const busy = (on: boolean) => useKeepVersions.setState((s) => ({ busy: { ...s.busy, [workspaceId]: on } }));
  busy(true);
  const its = keep(workspaceId, why).finally(() => {
    running.delete(workspaceId);
    busy(false);
  });
  running.set(workspaceId, its);
  return its;
}

async function keep(workspaceId: string, why: KeepWhy): Promise<"kept" | "saved" | "left"> {
  // Today's Plyloft adds no folder without them.
  if (!wallOn(useSettings.getState().settings)) return "kept";
  const now = await readVersions(workspaceId);
  if (now === "kept" || now === "unknown") return "kept";
  const its = turn.then(() => ask(workspaceId, why));
  turn = its.catch(() => {});
  return its;
}

async function ask(workspaceId: string, why: KeepWhy): Promise<"kept" | "saved" | "left"> {
  let now = await readVersions(workspaceId);
  if (now === "kept" || now === "unknown") return "kept";
  const enough = (git: Awaited<ReturnType<typeof gitReady>>) => git.works && (git.named || now === "no-git");
  if (!enough(await gitReady())) {
    await setupAlone("git");
    if (!enough(await gitReady())) return "left";
  }
  now = await readVersions(workspaceId);
  if (now !== "none") return now === "no-git" ? "left" : "kept";
  let insp: ProjectInspection;
  try {
    insp = await folderVersionsLook(workspaceId);
  } catch (e) {
    pushErrorToast("Plyloft couldn't look at this folder", e, { then: "Nothing was changed. Try again." });
    return "left";
  }
  if (insp.outcome !== "not-a-repo" && insp.outcome !== "no-commits") return "kept";
  const saved = await new Promise<boolean>((answer) => useKeepVersions.setState({ asked: { workspaceId, why, insp, answer } }));
  useKeepVersions.setState({ asked: null });
  if (!saved) return "left";
  await readVersions(workspaceId);
  return "saved";
}
