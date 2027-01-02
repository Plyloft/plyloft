import type { ConnectState, Edge } from "./connectIpc";
import { between, openTasksOf, tasksFrom } from "./connectTeam";
import { inRun } from "./teamRun";

// What the person can do on a line of the Wall's Map, and which chats can be
// linked by hand. The words for both, and nothing that acts. Pure:
// `src/test/wallLinks.test.tsx`.

/** `hand`: linked by the person. `worker` and `reviewer`: a team's own, from
 *  who plans to that chat (`tasksTo`). */
export type LinePart = "hand" | "worker" | "reviewer";

export const linePart = (state: ConnectState, edge: Edge): LinePart =>
  !edge.tasksTo ? "hand" : state.run?.slots.some((s) => s.part === "reviewer" && s.chat === edge.tasksTo) ? "reviewer" : "worker";

/** The link that reaches a chat of a team: its reviews or its tasks come
 *  through it, since who does the work and who reviews it have none of their
 *  own. */
export const lineTo = (state: ConnectState, chat: string | null | undefined): Edge | undefined => {
  const lead = state.run?.slots.find((s) => s.part === "lead")?.chat ?? (chat ? tasksFrom(state, chat)[0]?.id : undefined);
  return chat && lead ? state.edges.find((e) => e.tasksTo === chat && between(e, lead, chat)) : undefined;
};

/** The reviews a chat has now: pausing it stops them all. */
export const reviewsOf = (state: ConnectState, chat: string): number =>
  (state.run?.after ?? []).filter((a) => a.stage === "reviewing" && state.items.some((i) => i.id === a.now && i.to[0] === chat)).length;

export interface LinePause {
  label: string;
  /** Asked before it stops anything. Null: nothing is stopped. */
  ask: { title: string; body: string; press: string } | null;
}

/** The button that pauses a line, or that resumes it. `name`: of a chat, as
 *  its tile says it. */
export function linePause(state: ConnectState, edge: Edge, name: (chat: string) => string): LinePause {
  const part = linePart(state, edge), to = `“${name(edge.tasksTo ?? edge.to)}”`;
  if (part === "reviewer") {
    const n = reviewsOf(state, edge.tasksTo!);
    if (edge.paused) return { label: "Resume reviews", ask: null };
    const what = n > 1 ? `${n} reviews` : n === 1 ? "review" : "reviews";
    return { label: `Pause ${what}…`, ask: {
      title: n === 1 ? `Pause the review in ${to}?` : n ? `Pause all ${n} reviews in ${to}?` : `Pause the reviews in ${to}?`,
      body: `It gets no reviews until you resume them.${n ? ` ${n === 1 ? "The one it has is" : "The ones it has are"} cancelled, and resuming doesn’t bring ${n === 1 ? "it" : "them"} back.` : ""}`,
      press: `Pause ${what}`,
    } };
  }
  if (part === "worker") {
    if (edge.paused) return { label: "Resume its tasks", ask: null };
    // The task it works on goes too, not only what is on its way.
    const n = openTasksOf(state, edge.tasksTo!).length;
    return { label: "Pause its tasks…", ask: { title: `Pause the tasks of ${to}?`, press: "Pause its tasks", body: n
      ? `It gets no tasks until you resume them. The ${n === 1 ? "task" : `${n} tasks`} it has and any message on its way are cancelled, and resuming doesn’t bring them back. The chat itself goes on with what it is doing.`
      : "It gets no tasks until you resume them. What is on its way is cancelled, and resuming doesn’t bring it back." } };
  }
  // A pause takes back both permissions, and resuming gives neither.
  const ends = [edge.delegate && "you decide on reviews again", edge.wake && "Claude isn’t woken any more"].filter(Boolean).join(" and ");
  return edge.paused ? { label: "Resume this line", ask: null } : { label: "Pause this line…", ask: { title: `Pause the line between “${name(edge.from)}” and “${name(edge.to)}”?`, body: `They can’t write to each other until you resume it. What is on its way is cancelled, and resuming doesn’t bring it back.${ends ? ` After this, ${ends}.` : ""}`, press: "Pause this line" } };
}

/** The links the person made from a chat, and who is at their other end. */
export const handLinks = (links: readonly Edge[], chat: string | null): { edge: Edge; with: string }[] =>
  links.flatMap((edge) => (!edge.tasksTo && chat && (edge.from === chat || edge.to === chat) ? [{ edge, with: edge.from === chat ? edge.to : edge.from }] : []));

/** Every link the person made, outside any team. */
export const madeByHand = (links: readonly Edge[]): Edge[] => links.filter((e) => !e.tasksTo);

/** A team's own line has no Rules: setting them makes the link again, and the
 *  new one takes no tasks, so the chat would leave its team. */
export const hasRules = (edge: Pick<Edge, "tasksTo">): boolean => !edge.tasksTo;

/** Who a Codex chat would hear in Timed listening: none, nothing to offer. In
 *  a run nobody listens, Plyloft wakes them. */
export function listensTo(state: ConnectState, chat: string): string[] {
  const ok = (id: string) => state.nodes.some((p) => p.id === id && p.ready && p.capable && !p.paused);
  if (state.paused || inRun(state, chat) || !ok(chat) || state.nodes.find((p) => p.id === chat)?.provider.toLowerCase() !== "codex") return [];
  return state.edges.flatMap((e) => {
    const from = e.to === chat ? e.from : e.both && e.from === chat ? e.to : null;
    return from && !e.paused && ok(from) ? [from] : [];
  });
}

export interface LinkTarget {
  id: string;
  /** Why it can't be linked, in place of “Link here”. */
  why: string | null;
}

/** Whether a link can start from a chat. Null: it can. */
export function cantLink(state: ConnectState, chat: string): string | null {
  const peer = state.nodes.find((p) => p.id === chat);
  return !peer ? "This chat isn’t ready to be linked" : peer.paused ? "Its messages are stopped" : null;
}

/** The other chats, once the first one is chosen. One already linked isn't
 *  offered again: that would replace its link and cancel what is on it. */
export const linkTargets = (state: ConnectState, from: string, chats: readonly string[]): LinkTarget[] =>
  chats.filter((id) => id !== from).map((id) => ({
    id, why: state.edges.some((e) => between(e, from, id)) ? "Already linked" : cantLink(state, id),
  }));
