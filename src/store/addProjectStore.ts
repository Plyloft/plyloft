import { create } from "zustand";

/**
 * QoL 7.2 (B2): the one "Add a project" sheet — the sidebar switcher's `+`,
 * ⌘K "Add a project…" and the zero-project screen all open it. Session-only:
 * nothing here is persisted.
 */
interface AddProjectState {
  open: boolean;
  /** The one way asked, its others left out (the Wall's "Get one from GitHub"). */
  way: "github" | null;
  openAddProject: (way?: "github") => void;
  closeAddProject: () => void;
}

export const useAddProject = create<AddProjectState>((set) => ({
  open: false,
  way: null,
  openAddProject: (way) => set({ open: true, way: way ?? null }),
  closeAddProject: () => set({ open: false, way: null }),
}));

/** The one name every entry uses. */
export const ADD_PROJECT_LABEL = "Add a project";
