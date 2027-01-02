import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { saveFiles, unsavedFiles } from "../lib/editorSave";
import { pushErrorToast } from "../lib/errorToast";
import { failure, type Failure } from "../lib/failure";
import { basename } from "../lib/paths";
import { archivedSays, archiveLines, type ArchiveStops } from "../lib/projectArchive";
import { lineOn } from "../lib/cardRun";
import { connectControl } from "../lib/connectIpc";
import { wallOn } from "../lib/settingsShape";
import { freshBuilderScreens } from "./builderStore";
import { useCardRun } from "./cardRunStore";
import { usePlanExchange } from "./planExchangeStore";
import { resumableAgain } from "./pausedStore";
import { openProjectWall } from "./projectsPage";
import { workingIn } from "./quitGuardStore";
import { useSettings } from "./settingsStore";
import { dismissToast, pushToast } from "./toastStore";
import { useTiles } from "./tileStore";
import { useWorkspaces, type Workspace } from "./workspaceStore";

/** `workspace_archive::Look`. */
interface Look {
  held: string | null;
  chats: { ptyId: string; builder: string | null }[];
  answering: number;
  terminals: number;
  shells: number;
  team: boolean;
  merges: number;
}
export type ArchivedProject = Workspace & { archivedAt?: number | null };
type Who = { id: string; name: string };

/** The archived projects, the question before one is archived, and their list.
 *  They are in no other list: `useWorkspaces` never has them. */
export const useArchive = create<{
  projects: readonly ArchivedProject[];
  /** Up while something would stop, or holds it. */
  ask: { of: Who; stops: ArchiveStops } | null;
  listOpen: boolean;
  /** The project being archived or brought back. */
  busy: string | null;
}>(() => ({ projects: [], ask: null, listOpen: false, busy: null }));

/** Archived, or on its way there or back: nothing of the window acts in it by
 *  itself, also while it is still in the lists. */
export function atRest(id: string): boolean {
  const { busy, projects } = useArchive.getState();
  return busy === id || projects.some((p) => p.id === id);
}

/** The message that each was archived, until it is back. */
const told = new Map<string, string>();

/** False: the list couldn't be read. */
export async function readArchived(): Promise<boolean> {
  const projects = await invoke<ArchivedProject[] | null>("workspace_archived").catch(() => null);
  if (!Array.isArray(projects)) return false;
  useArchive.setState((s) => ({ projects, listOpen: s.listOpen && projects.length > 0 }));
  // Back, whichever way: its message has nothing to bring back.
  for (const [id, toast] of told) if (!projects.some((p) => p.id === id)) {
    told.delete(id);
    dismissToast(toast);
  }
  return true;
}

/** Archive is one of the Wall's own. */
export const canArchive = (): boolean => wallOn(useSettings.getState().settings);
export const openArchived = (): void => useArchive.setState({ listOpen: true });
export const closeArchived = (): void => useArchive.setState({ listOpen: false });
export const closeArchiveAsk = (): void => useArchive.setState({ ask: null });

async function stopsOf(id: string): Promise<ArchiveStops> {
  const [look, read] = await Promise.all([invoke<Look>("workspace_archive_look", { id }), freshBuilderScreens(1_000).catch(() => false)]);
  const tiles = useTiles.getState().byWorkspace[id]?.tiles ?? [];
  const now = workingIn(id, look.chats.flatMap((c) => c.builder ?? []), { unsure: !read });
  // A chat this window doesn't show may be at work.
  const unseen = look.chats.filter((c) => !c.builder && !tiles.some((t) => t.ptyId === c.ptyId)).length;
  const { held, answering, terminals, shells, merges } = look;
  const run = useCardRun.getState().lines[id]?.run;
  const starting = run && lineOn(run, Date.now()) ? run.cards.filter((c) => c.step === "waiting").length : 0;
  // The backend's `team` is true for a line of cards alone too.
  const room = look.team && run ? await connectControl(id, { op: "view" }, null).catch(() => null) : null;
  const team = look.team && (!room || room.run?.state === "on");
  return { held, answering, terminals, shells, team, merges, starting, working: now.sessions + unseen, waiting: now.waiting, files: unsavedFiles(id).length, open: look.chats.length };
}

/** Archive, pressed. With nothing at work it is done at once, and said; else
 *  the person is asked first, and nothing is stopped before the yes. */
export async function askArchive(of: Who): Promise<void> {
  if (useArchive.getState().busy) return;
  useArchive.setState({ busy: of.id });
  let stops: ArchiveStops;
  try {
    stops = await stopsOf(of.id);
  } catch (e) {
    pushErrorToast(`Couldn’t archive ${of.name}`, e);
    return;
  } finally {
    useArchive.setState({ busy: null });
  }
  if (stops.held || archiveLines(stops).length > 0) return useArchive.setState({ ask: { of, stops } });
  await archive(of, stops).catch((e) => pushErrorToast(e instanceof Untold ? UNTOLD : `Couldn’t archive ${of.name}`, e instanceof Untold ? e.why : e));
}

/** The person's yes. What came up since the question was read is asked again.
 *  The answer: why it wasn't done, with nothing stopped. */
export async function archiveAsked(): Promise<Failure | null> {
  const { ask, busy } = useArchive.getState();
  if (!ask || busy) return null;
  try {
    await archiveIfSame(ask);
    return null;
  } catch (e) {
    if (e instanceof Untold) return failure(UNTOLD, e.why);
    // What holds it since a moment ago is said as what it is.
    const stops = await stopsOf(ask.of.id).catch(() => null);
    if (stops?.held) {
      useArchive.setState({ ask: { of: ask.of, stops } });
      return null;
    }
    return e instanceof NotSaved ? { sentence: e.message, details: "" } : failure("It couldn’t be archived, and nothing was stopped.", e);
  }
}

/** A file of the project that couldn't be saved. */
class NotSaved extends Error {}
/** The backend failed and its list can't be read: chats may have stopped. */
class Untold extends Error {
  constructor(readonly why: unknown) {
    super();
  }
}
const UNTOLD = "Plyloft couldn’t tell whether the project was archived.";

async function saveAll(id: string): Promise<void> {
  const failed = await saveFiles(unsavedFiles(id));
  if (failed.length) throw new NotSaved(`${failed.map((f) => basename(f.path)).join(", ")} couldn’t be saved, so nothing was stopped. Save it from Code, then archive the project.`);
}

async function archiveIfSame({ of, stops: said }: { of: Who; stops: ArchiveStops }): Promise<void> {
  useArchive.setState({ busy: of.id });
  let stops: ArchiveStops;
  try {
    // Before the last look: a chat may start working while files are saved.
    await saveAll(of.id);
    stops = await stopsOf(of.id);
    const news = stops.held || archiveLines(stops).some((line) => !archiveLines(said).includes(line));
    if (news) return useArchive.setState({ ask: { of, stops } });
  } finally {
    useArchive.setState({ busy: null });
  }
  await archive(of, stops);
  closeArchiveAsk();
}

async function archive(of: Who, stops: ArchiveStops): Promise<void> {
  useArchive.setState({ busy: of.id });
  try {
    await saveAll(of.id);
    try {
      await invoke<void>("workspace_archive", { id: of.id });
    } catch (e) {
      // It may have failed after the project was archived.
      if (!(await readArchived())) throw new Untold(e);
      if (!useArchive.getState().projects.some((p) => p.id === of.id)) throw e;
    }
    // Archived from here on: what fails now is only the reading of the lists.
    const was = useWorkspaces.getState().workspaces.find((w) => w.id === of.id);
    useArchive.setState((s) => (was && !s.projects.some((p) => p.id === of.id) ? { projects: [...s.projects, was] } : s));
    const [listed] = await Promise.allSettled([useWorkspaces.getState().refresh(), readArchived()]);
    if (listed.status === "rejected") return void pushErrorToast(`${of.name} is archived, but the list of projects couldn’t be read again`, listed.reason);
    told.set(of.id, pushToast({ kind: "info", title: `${of.name} is archived`, body: archivedSays(stops.open, stops.shells), action: { label: "Bring back", onClick: () => void bringBack(of) } }));
  } finally {
    useArchive.setState({ busy: null });
  }
}

/** Back in the lists, as it was. One already there (its folder added again, a
 *  press on an older message) stays as it is. */
export async function unarchive(id: string): Promise<void> {
  // An archived one may still be listed, when the lists couldn't be read again.
  if (useWorkspaces.getState().workspaces.some((w) => w.id === id) && !useArchive.getState().projects.some((p) => p.id === id)) return;
  await invoke<void>("workspace_bring_back", { id });
  await Promise.all([useWorkspaces.getState().refresh(), readArchived()]);
  await resumableAgain(id);
  void usePlanExchange.getState().loadOpen().catch(() => {});
}

/** Back as it was, and open. */
export async function bringBack(of: Who): Promise<void> {
  if (useArchive.getState().busy) return;
  useArchive.setState({ busy: of.id });
  try {
    await unarchive(of.id);
    closeArchived();
    if (canArchive()) openProjectWall(of.id);
    else await useWorkspaces.getState().setActive(of.id);
  } catch (e) {
    pushErrorToast(`Couldn’t bring ${of.name} back`, e);
  } finally {
    useArchive.setState({ busy: null });
  }
}
