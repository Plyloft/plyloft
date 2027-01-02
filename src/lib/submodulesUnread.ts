// Ship anyway: Plyloft couldn't tell whether a submodule of the card's copy
// has changes not committed (`copy_git/ship.rs`). It asks once; a yes is kept
// on the card, and what was being shipped goes on.
import { invoke } from "@tauri-apps/api/core";
import { confirmSheet } from "../store/confirmStore";
import { unreadSubmodules } from "./backendMarks";

export const SHIP_ANYWAY = "Ship anyway";
export const UNREAD_TITLE = "Ship with a submodule Plyloft couldn't read?";

/** What a card's ship says of its submodules (`KanbanCard.submodulesUnread`):
 *  *Ship anyway* on ones Plyloft couldn't tell about, and commits others may
 *  not get. Backend-owned; absent on every other card. */
export interface SubmodulesSaid {
  at: number;
  by?: string | null;
  paths: string[];
  states: string[];
  onlyHere?: string[];
}

/** `quiet`: nobody pressed, so nothing is asked and the card says why it stopped. */
export async function askingAboutSubmodules<T>(run: () => Promise<T>, quiet = false): Promise<T> {
  const asked = new Set<string>();
  for (;;) {
    try {
      return await run();
    } catch (cause) {
      const unread = unreadSubmodules(cause);
      const question = unread && `${unread.card}\n${unread.asked}`;
      // The same question twice: the answer didn't settle it.
      if (quiet || !question || asked.has(question)) throw cause;
      asked.add(question);
      if (!(await confirmSheet({ title: UNREAD_TITLE, body: unread.sentence, confirmLabel: SHIP_ANYWAY }))) throw cause;
      await invoke<void>("card_submodules_ship_anyway", { workspaceId: unread.workspace, cardId: unread.card, asked: unread.asked });
    }
  }
}

/** On the receipt; the pull request says the same (`copy_git/ship.rs`'s `lines`). */
export function submodulesLines(said: Pick<SubmodulesSaid, "paths" | "onlyHere"> | null | undefined): string[] {
  const { paths = [], onlyHere = [] } = said ?? {};
  const all = (of: string[]) => `submodule${of.length === 1 ? "" : "s"} in ${of.join(", ")}`;
  const lines = [];
  if (paths.length) lines.push(`Shipped without knowing whether the ${all(paths)} had changes not committed.`);
  if (onlyHere.length === 1) lines.push(`The ${all(onlyHere)} is on a commit that may not have been pushed. Until it is, others can't get it.`);
  if (onlyHere.length > 1) lines.push(`The ${all(onlyHere)} are on commits that may not have been pushed. Until they are, others can't get them.`);
  return lines;
}
