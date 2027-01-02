/** The line card checks wait in (`check_queue.rs`), as the window is told it. */
export interface CheckQueueStatus {
  /** The workspace of each running one. */
  running: string[];
  waiting: number;
  /** Those of them whose turn it is and that wait for memory. */
  held?: number;
}

/** Checks whose turn it is, on a computer short of memory
 *  (`check_memory.rs`: its longest wait is ten minutes, a little more for each one that waits). */
export const MEMORY_WAIT_SENTENCE =
  "This computer is short of memory. They start by themselves when there's room, or after about 10 minutes.";
export const START_ANYWAY_LABEL = "Start anyway";
export const START_ANYWAY_TITLE = "Run this card's checks now. The computer may slow down.";

/** The settings row's sentence, and what a search shows. */
export const CARD_CHECKS_HINT =
  "How many cards run their checks together, in all your workspaces. The others wait their turn. Cards of the same workspace always go one at a time. Only the checks Plyloft runs on a card are counted.";

/** Why a card's checks haven't started, after "Queued": what they wait for
 *  when it isn't their turn, or their number in line. */
export function queuedWords(
  state: { position: number; workspace?: string; memory?: boolean },
  nameOf: (id: string) => string | undefined,
): string {
  if (state.memory) return " · waiting for memory";
  const name = state.workspace ? nameOf(state.workspace) : undefined;
  if (name) return ` · waiting for the checks in ${name}`;
  return state.position > 0 ? ` (number ${state.position} in line)` : "";
}

/** 1 to 4, and a higher number somebody wrote by hand. */
export function cardChecksChoices(current: number): { value: string; label: string }[] {
  const numbers = [1, 2, 3, 4];
  if (current > 4) numbers.push(current);
  return numbers.map((n) => ({ value: String(n), label: String(n) }));
}

/** Only those whose turn it is wait for memory. */
function waitingWords(waiting: number, held: number): string | null {
  if (waiting === 0) return null;
  if (held === 0) return `${waiting} queued`;
  return held < waiting ? `${waiting} queued, ${held} for memory` : `${waiting} queued for memory`;
}

/** The sidebar's line, or null with nothing running and nobody waiting. */
export function cardChecksLine(
  status: CheckQueueStatus | null,
  nameOf: (id: string) => string | undefined,
  places = "workspaces",
): { running: string; waiting: string | null; title: string } | null {
  if (!status || (status.running.length === 0 && status.waiting === 0)) return null;
  const names = status.running.map(nameOf).filter((name) => name !== undefined);
  const count = status.running.length;
  return {
    running: count > 1 ? `Card checks in ${count} ${places}` : names.length ? `Card checks in ${names[0]}` : "Card checks",
    waiting: waitingWords(status.waiting, status.held ?? 0),
    title:
      (names.length > 0 ? `Running now: ${names.join(", ")}. ` : "") +
      (status.held ? "This computer is short of memory, so new checks wait. " : "") +
      "Settings › Cards › AI and models sets how many run at once.",
  };
}
