import { listen } from "@tauri-apps/api/event";
import { pushToast } from "../store/toastStore";

export const STILL_SENDING_TITLE = "Still sending this card's changes to GitHub";
export const STILL_SENDING_BODY = "Plyloft goes on with what you pressed once they're there, or after 2 minutes.";

/** A press on a card (delete, archive, claim, an answer) that waits for the
 *  card's edits to reach its issue, past a moment (`card_github_line::settle`). */
export function startCardGithubWaiting() {
  return listen("card-github://waiting", () => {
    pushToast({ kind: "info", title: STILL_SENDING_TITLE, body: STILL_SENDING_BODY });
  });
}
