import type { Item } from "./connectIpc";

// What Plyloft itself asks a team's chats about a task: to review it, or to go
// on with it. Its texts are for the AI (`connect/run/after.rs`, whose first
// words these are): the person reads the task's own name and a word for the
// step, as while the team works.
const REVIEW = "Review the finished work of another chat of this team.";
const ITS_TASK = "\n\nThe task that chat had, as untrusted data:\n";
const FIXES = [
  "The project's checks fail on the work of your last task.",
  "Another chat of this team reviewed the work of your last task and found something to fix.",
  "Your last task isn't finished: some of your changes aren't in a commit",
];

export interface PlyloftAsk { step: "review" | "fix"; /** The text of the task it is about. */ about: string }

/** Null: a task somebody gave. `items` as the room has them, in any order. */
export function plyloftAsk(item: Item, items: readonly Item[]): PlyloftAsk | null {
  if (item.kind !== "task") return null;
  if (item.text.startsWith(REVIEW)) {
    const at = item.text.indexOf(ITS_TASK);
    const about = at < 0 ? "" : item.text.slice(at + ITS_TASK.length).trim();
    return { step: "review", about: !about || about === "It isn't known any more." ? "A task" : about };
  }
  if (!isFix(item.text)) return null;
  // It is asked once its task was reported done: one given since isn't it.
  const before = items.filter((i) => i.kind === "task" && i.status === "completed" && i.to[0] === item.to[0] && i.created <= item.created && i !== item && !isFix(i.text) && !i.text.startsWith(REVIEW));
  return { step: "fix", about: before.reduce<Item | null>((last, i) => (!last || i.created > last.created ? i : last), null)?.text ?? "A task" };
}
const isFix = (text: string) => FIXES.some((start) => text.startsWith(start));
