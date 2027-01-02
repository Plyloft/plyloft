import { fieldById } from "./settingsFields.ts";
import { DEFAULT_SETTINGS, type Settings } from "./settingsShape.ts";

/** Card 6.4: a choice that has no place of its own any more still holds on a
 *  computer where the person had made it, until they put it back. Not the
 *  colours: the Wall has none. */
const WHY: Readonly<Record<string, string>> = {
  "behavior.openOn": "Plyloft opens on your projects; this is where a project opened from the old pages lands.",
  "terminals.defaultNewPaneKind": "Put back, a new chat opens with the AI you chose last.",
  "editor.lineNumbers": "Put back, files show their line numbers.",
  "behavior.externalWriteReloadStrategy": "Put back, Plyloft asks only when you have changes you haven’t saved.",
  "behavior.checkFixRoundsByItself": "Put back, a fix is checked by itself.",
  "behavior.autoResumeSuspended": "It was for swarms, which are gone.",
  "behavior.autoCloseFinishedRunTiles": "Put back, a tile a card opened closes when its work is done.",
  "team.workMode": "It hides sharing and GitHub Issues in some places. Put back, they show when you need them.",
};

export interface ChangedBefore {
  id: string;
  label: string;
  /** What it is set to now, in words. */
  now: string;
  why: string;
  original: unknown;
}

export function changedBefore(s: Settings): ChangedBefore[] {
  return Object.keys(WHY).flatMap((id) => {
    const field = fieldById(id)!;
    const value = field.read(s);
    const original = field.read(DEFAULT_SETTINGS);
    // Working with a team is what Plyloft does now: only "alone" differs.
    if (value === original || (id === "team.workMode" && value !== "solo")) return [];
    return [{ id, label: field.label, now: field.words ? field.words(value, s) : String(value), why: WHY[id], original }];
  });
}
