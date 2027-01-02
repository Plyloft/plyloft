import type { ConnectState, RunSlot } from "./connectIpc";
import { afterOf, inHand, n, openTasks, pausedWords, placeWords, runLine, taskWords, wokenOnly } from "./connectRunView";
import { openTasksOf } from "./connectTeam";

/** `you`: it goes on only with the person. `ok`: all that was asked of it was
 *  done and went well. Neither is ever said of a chat for being linked. */
export type MapTone = "you" | "ok" | "";
export interface MapWords { words: string; tone: MapTone }
/** A chat with a row under "Waits for you", and the row in a few words.
 *  `task`: the one that is about, where it is about one. */
export interface Call { chat: string; task: string | null; say: string }

type OnScreen = NonNullable<Parameters<typeof runLine>[1]>;

/** What a chat is doing, for the map. Orange is exactly a row under "Waits for
 *  you", in that row's words. Else, of a running team, the words of its page.
 *  Null: of neither. */
export function mapWords(state: ConnectState, id: string, now: Pick<OnScreen, "asks" | "held"> & { calls: readonly Call[] }): MapWords | null {
  const place = state.run?.slots.find((s) => s.chat === id);
  return place ? placeSays(state, place, now) : callSays(now.calls, id);
}
const callSays = (calls: readonly Call[], id: string | null): MapWords | null => {
  const call = id ? calls.find((c) => c.chat === id) : undefined;
  return call ? { words: call.say, tone: "you" } : null;
};

/** The same of a place in the team, also of one whose chat isn't open since
 *  the team was over. */
export function placeSays(state: ConnectState, place: RunSlot, now: Pick<OnScreen, "asks" | "held"> & { calls: readonly Call[] }): MapWords | null {
  const run = state.run, id = place.chat;
  const call = callSays(now.calls, id);
  if (!run) return call;
  if (place.part === "lead") {
    const line = runLine(run, { ...now, items: state.items, before: state.before });
    // Where another chat waits for the person, that chat has the mark.
    if (line.tone === "look" && (run.ready || run.state === "paused")) return { words: run.ready ? `${n(run.look.length, "thing")} to look at` : line.head, tone: "you" };
    if (!call) return { words: line.head, tone: line.tone === "ok" ? "ok" : "" };
  }
  if (call) return call;
  const say = (words: string): MapWords => ({ words, tone: "" });
  const stops = pausedWords(run, id);
  if (id && run.finishing.includes(id)) return say("Finishing its turn");
  if (place.state !== "on" && !stops && run.state !== "finished") return say(placeWords(place));
  const open = id ? openTasksOf(state, id)[0] : undefined;
  if (place.part === "reviewer") {
    if (!open) return say(run.ready || run.state === "paused" ? "Nothing to do now" : run.after.some((a) => a.stage === "fixing") ? "Waits for the fixes" : openTasks(run, state) ? "Waits for work to review" : "Nothing to do now");
    if (stops) return say(stops);
    return say(open.status === "sent" ? taskWords(run, open.id, "sent", undefined, null, wokenOnly(state.items, open.id)).words : "Reviewing");
  }
  const next = inHand(run, state, place.slot)?.task;
  const task = next ?? run.after.filter((a) => a.slot === place.slot).pop()?.task;
  if (!task) return say("No task yet");
  if (next && stops) return say(stops);
  const after = afterOf(run, task);
  const at = taskWords(run, task, state.items.find((i) => i.id === task)?.status, after, null, wokenOnly(state.items, task, after));
  return { words: at.words, tone: at.tone === "ok" ? "ok" : "" };
}
