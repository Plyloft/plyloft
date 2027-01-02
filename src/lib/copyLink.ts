// Restore the link: the one press when a copy's link to its project changed
// (`copy_git.rs`), from a toast, an error block or a terminal's failed start.
import { invoke } from "@tauri-apps/api/core";
import { pushToast, RESTORE_THE_LINK } from "../store/toastStore";
import { changedCopyLink } from "./backendMarks";
import { pushErrorToast } from "./errorToast";
import { pressOnce } from "./pressOnce";
import type { UxError } from "./uxError";

const ACTION = "restore-link:";

export const LINK_RESTORED = "The link is restored";
export const LINK_NOT_RESTORED = "The link wasn't restored";

/** The copy an action of an error block is for; null for any other action. */
export function restoreLinkCopy(actionId: string): string | null {
  return actionId.startsWith(ACTION) ? actionId.slice(ACTION.length) : null;
}

/** An error whose text carries the mark, with Restore the link as its press. */
export function withRestoreLink(error: UxError): UxError {
  const link = [error.happened, error.details, error.title, error.todo].map(changedCopyLink).find(Boolean);
  if (!link || error.actions.some((a) => restoreLinkCopy(a.id))) return error;
  return {
    ...error,
    happened: link.sentence,
    todo: `Press ${RESTORE_THE_LINK}. The files in the copy aren't touched.`,
    actions: [{ id: `${ACTION}${link.copy}`, label: RESTORE_THE_LINK, primary: true }],
  };
}

/** Where only a terminal shows why a chat didn't start: the press, in a toast. */
export function offerRestoreLink(title: string, cause: unknown): void {
  if (changedCopyLink(cause)) pushErrorToast(title, cause);
}

export function restoreTheLink(copy: string): Promise<void> {
  return pressOnce(`restore-link:${copy}`, async () => {
    try {
      const restored = await invoke<number>("copy_link_restore", { copy });
      pushToast({ kind: "info", title: restored > 1 ? `The links of ${restored} copies are restored` : LINK_RESTORED, body: "Do again what you were doing." });
    } catch (cause) {
      pushErrorToast(LINK_NOT_RESTORED, cause);
    }
  });
}
