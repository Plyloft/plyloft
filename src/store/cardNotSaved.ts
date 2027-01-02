import type { CardPatch, KanbanCard } from "../ipc";
import { COPY_MINE_LABEL } from "../lib/editConflict";
import { pushErrorToast } from "../lib/errorToast";
import { dismissToast, pushToast } from "./toastStore";

/** What the person writes on a card, as the notice names it. */
const FIELDS = {
  title: "The title",
  notes: "What you want",
  knowledge: "More detail",
  dispatchPrompt: "The plan",
} as const;
type Field = keyof typeof FIELDS;

/** The notice up for a card's field: a newer text takes its place. */
const shown = new Map<string, string>();

/** A change to a card wasn't saved, and the card shows what is. What was
 *  written is in the notice, as it was, until the person closes it. `card`: as
 *  it was before. */
export function sayCardNotSaved(card: KanbanCard, patch: CardPatch, cause: unknown): void {
  const written = (Object.keys(FIELDS) as Field[]).filter((f) => patch[f]?.trim() && patch[f] !== card[f]);
  if (!written.length) {
    pushErrorToast("The change to the card wasn't saved", cause, { then: "The card shows what's saved. Make the change again." });
    return;
  }
  for (const field of written) {
    const text = patch[field]!;
    const key = `${card.id} ${field}`;
    const say = () => {
      const before = shown.get(key);
      if (before) dismissToast(before);
      shown.set(
        key,
        pushErrorToast(`${FIELDS[field]} of “${card.title}” wasn't saved`, cause, {
          then: "The card shows what's saved.",
          action: { label: COPY_MINE_LABEL, onClick: () => void copy() },
        }),
      );
    };
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(text);
        pushToast({ kind: "info", title: "Copied. Paste it in the card to try again." });
      } catch {
        // The notice went with its press, and the text was only there.
        say();
      }
    };
    say();
  }
}
