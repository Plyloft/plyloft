/**
 * "Open a folder and write" (card 6.3): a folder becomes a project and its
 * Wall opens, with nothing asked first. Setup's own steps come alone, and only
 * for what the person asked: Git and GitHub to get a project from there.
 */
import { homeDir } from "@tauri-apps/api/path";
import { projectsFolderLook } from "../ipc";
import { autoSetUpAdded } from "../lib/autoSetUp";
import { folderOpenLook, folderOpenNew, type FolderLook } from "../lib/folderOpenIpc";
import { githubConnected } from "../lib/githubStep";
import { openDialog } from "../lib/nativeDialog";
import { pickerStart } from "../lib/projectFolderPicker";
import { DEFAULT_PROJECTS_FOLDER } from "../lib/settingsShape";
import { doctorFacts } from "../lib/setupSteps";
import { useAddProject } from "./addProjectStore";
import { useDoctor } from "./doctorStore";
import { openExistingProject, registerProject } from "./firstProjectStore";
import { useGithubStatus } from "./githubStatusStore";
import { openProjectWall } from "./projectsPage";
import { useSettings } from "./settingsStore";
import { setupAlone } from "./setupStore";
import { focusWallBox } from "./tileActions";

/** Why a folder wasn't opened; `inside`: the project it is part of. */
export type NotOpened = { words: string; inside?: { path: string; name: string } };

/** The computer's own panel, where projects are kept. Null: nothing chosen. */
export async function chooseFolder(): Promise<string | null> {
  const folder = useSettings.getState().settings.projects?.folder ?? DEFAULT_PROJECTS_FOLDER;
  const [home, look] = await Promise.all([homeDir().catch(() => null), projectsFolderLook(folder).catch(() => null)]);
  const defaultPath = pickerStart(look, home);
  const picked = await openDialog({ directory: true, multiple: false, title: "Open a folder", ...(defaultPath ? { defaultPath } : {}) });
  return typeof picked === "string" ? picked : null;
}

/** Null: its Wall is open. */
export async function openFolder(path: string): Promise<NotOpened | null> {
  return opened(await folderOpenLook(path));
}
export async function startEmpty(name: string, parent?: string): Promise<NotOpened | null> {
  return opened(await folderOpenNew(name, parent));
}

async function opened(look: FolderLook): Promise<NotOpened | null> {
  if (look.kind === "refused") return { words: look.words };
  if (look.kind === "inside") return { words: `This folder is inside another Git project, “${look.topName}”.`, inside: { path: look.top, name: look.topName } };
  if (look.kind === "already-open") {
    await openExistingProject(look.workspace.id);
    openProjectWall(look.workspace.id);
    focusWallBox(look.workspace.id);
    return null;
  }
  const { id } = await registerProject({ path: look.path, name: look.name });
  openProjectWall(id);
  focusWallBox(id);
  // Its branch and checks, as Add a project reads them. Quiet, and not waited for.
  if (look.git) void autoSetUpAdded(id).catch(() => {});
  return null;
}

/** Git first, then GitHub, each alone and only while it is missing; then the
 *  list of the person's projects there. Closed on the way, it ends there. `leave`: before
 *  anything opens over where the press was. */
export async function getFromGithub(leave?: () => void): Promise<void> {
  const git = async () => {
    await useDoctor.getState().refresh().catch(() => {});
    return doctorFacts(useDoctor.getState().report, null).gitWorks === true;
  };
  const github = async () => {
    await useGithubStatus.getState().refresh(false);
    return githubConnected(useGithubStatus.getState().status) === true;
  };
  for (const [step, has] of [["git", git], ["github", github]] as const) {
    if (await has()) continue;
    leave?.();
    await setupAlone(step);
    if (!(await has())) return;
  }
  leave?.();
  useAddProject.getState().openAddProject("github");
}
