/**
 * Where the person put the projects they moved on Projects, kept with each
 * project (`workspaces.json`, `projectsPlace`). The rule is the Wall's
 * (`wallSort`): a moved one stays there, and the others flow around it.
 */
import { invoke } from "@tauri-apps/api/core";
import type { Place } from "../lib/wallSort";
import { pushToast } from "./toastStore";
import { NOT_KEPT } from "./wallPlaces";
import { useWorkspaces } from "./workspaceStore";

type Change = Record<string, Place | null>;

const show = (its: Change) =>
  useWorkspaces.setState((s) => ({ workspaces: s.workspaces.map((w) => (w.id in its ? { ...w, projectsPlace: its[w.id] } : w)) }));

/** What isn't on the disk yet: one that couldn't be written goes with the next. */
let owed: Change = {};
let writing: Promise<void> = Promise.resolve();
let told = false;

function change(its: Change): void {
  show(its);
  owed = { ...owed, ...its };
  writing = writing.then(async () => {
    const places = owed;
    if (!Object.keys(places).length) return;
    try {
      await invoke("workspace_place_projects", { places });
      owed = Object.fromEntries(Object.entries(owed).filter(([id, place]) => places[id] !== place));
    } catch (e) {
      console.warn("projects' order: not kept:", e);
      if (!told) pushToast({ kind: "error", ...NOT_KEPT, details: String(e) });
      told = true;
    }
    // The list may have been read again meanwhile, from before this.
    show({ ...places, ...owed });
  });
}

/** The one moved first, then those moved before that stand elsewhere for it
 *  (`wallDrop`): they were put there no later than they were. */
export function placeProjects([its, ...others]: readonly { id: string; place: number }[], now = Date.now()): void {
  const at = new Map(useWorkspaces.getState().workspaces.flatMap((w) => (w.projectsPlace ? [[w.id, w.projectsPlace.at]] : [])));
  change({
    ...Object.fromEntries(others.map((o) => [o.id, { place: o.place, at: at.get(o.id) ?? 0 }])),
    [its.id]: { place: its.place, at: Math.max(now, ...[...at.values()].map((t) => t + 1)) },
  });
}

export const putProjectBack = (id: string): void => change({ [id]: null });

/** Tests: as after a restart. */
export function resetProjectPlacesForTest(): void {
  owed = {};
  told = false;
  writing = Promise.resolve();
}
