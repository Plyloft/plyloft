import type { ConnectState, Item, RunAfter, RunSlot, TeamRun } from "./connectIpc";
import { afterOf, givenTasks, inHand, keptTasks, pausedWords, taskWords, wokenOnly, type RunTone } from "./connectRunView";

/** What of a "Waits for you" row the tasks need: `WAITS` stands on a task
 *  whose own chat isn't the one that asks. */
export interface About { chat: string | null; say: string; task?: string | null; item?: string }
export interface TeamTask { id: string; text: string; item?: Item; after?: RunAfter; slot?: RunSlot; /** Who does it, also once its chat is gone. */ chat?: string; words: string; tone: RunTone }

/** The tasks the planner gave, each once: its review and fixes are its state. */
function given(run: TeamRun, state: Pick<ConnectState, "items" | "before">): Omit<TeamTask, "chat" | "words" | "tone">[] {
  const kept = keptTasks(run, state.before);
  return [
    ...run.after.map((after) => {
      const item = state.items.find((i) => i.id === after.task);
      return { id: after.task, item, after, slot: run.slots.find((s) => s.slot === after.slot), text: item?.text ?? state.before?.find((t) => t.id === after.task)?.text ?? "A task from before" };
    }),
    ...kept.map((t) => ({ id: t.id, slot: run.slots.find((s) => s.slot === t.slot), text: t.text })),
    ...givenTasks(run, state.items).filter((i) => !kept.some((t) => t.id === i.id)).reverse().map((item) => ({ id: item.id, item, slot: run.slots.find((s) => s.chat === item.to[0]), text: item.text })),
  ];
}

/** The tasks of a team with where each is, and which of them a row that waits
 *  for the person is about: its own, or the one its chat is on or reviews. */
export function teamTasks(run: TeamRun, state: Pick<ConnectState, "items" | "before">, waiting: readonly About[], calls: readonly About[], waits: string): { tasks: TeamTask[]; taskAt: (w: About) => TeamTask | undefined } {
  const all = given(run, state);
  const idAt = ({ chat, item, task }: About) => {
    const about = task ?? item;
    const slot = run.slots.find((s) => s.chat === chat && chat);
    const hand = !about && slot ? inHand(run, state, slot.slot) : null;
    return about ? afterOf(run, about)?.task ?? about
      // Its review is with another chat.
      : hand && !(slot!.part === "worker" && afterOf(run, hand.task)?.stage === "reviewing") ? hand.task : null;
  };
  // The line names the chat that works: what another one asks isn't put on it.
  const held = new Map([...calls, ...waiting].reverse().map((w) => {
    const t = all.find((x) => x.id === idAt(w));
    return [t?.id, t?.slot?.chat === w.chat ? w.say : waits] as const;
  }));
  const tasks = all.map((t): TeamTask => {
    const { id, item, after, slot } = t;
    const chat = slot?.chat ?? item?.to[0];
    const open = after ? after.stage !== "done" : !item || ["sent", "received", "accepted"].includes(item.status);
    const stops = open && !held.has(id) ? pausedWords(run, slot && inHand(run, state, slot.slot)?.task === id ? chat : null) : null;
    // How one of last time ended, where its own record is gone.
    const was = after?.stage === "done" ? state.before?.find((b) => b.id === id)?.state : undefined;
    const status = item?.status ?? (was === "blocked" || was === "declined" || was === "expired" ? was : undefined);
    return { ...t, chat, ...(stops ? { words: stops, tone: "off" as const } : taskWords(run, id, status, after, held.get(id) ?? null, wokenOnly(state.items as Item[], id, after))) };
  });
  return { tasks, taskAt: (w) => tasks.find((t) => t.id === idAt(w)) };
}

/** What the tasks of a team that is over came to. `done`: all but those called
 *  off; `fine`: those that went well. `reviewed`, `checked`: every fine one. */
export function outcomeOf(tasks: readonly TeamTask[]): { done: TeamTask[]; fine: TeamTask[]; reviewed: boolean; checked: boolean } {
  // Called off for good: `taskWords` says one that is closed but kept is still going.
  const calledOff = (t: TeamTask) => t.tone === "off" && t.item?.status === "cancelled" && (!t.after || t.after.stage === "done");
  const done = tasks.filter((t) => !calledOff(t));
  const fine = done.filter((t) => t.tone === "ok");
  return { done, fine, reviewed: fine.every((t) => t.after?.review === "approve"), checked: fine.every((t) => t.after?.checks === "passed") };
}

/** Over, with every task approved by its review, and no check of the project
 *  that failed or was left out: what its page says, for its tile. */
export function reviewedWell(run: TeamRun, state: Partial<Pick<ConnectState, "items" | "before">>): boolean {
  if (!run.ready || run.look.length) return false;
  const { tasks } = teamTasks(run, { items: state.items ?? [], before: state.before }, [], [], "");
  const { fine, reviewed } = outcomeOf(tasks);
  return tasks.length > 0 && fine.length === tasks.length && reviewed
    && tasks.every(({ after }) => (after?.checks === "passed" || after?.checks === "noneSet") && !after.notRun.length);
}
