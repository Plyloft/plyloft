import { useEffect } from "react";
import type { ConnectState, RunAction, TeamRun } from "../../lib/connectIpc";
import { givenTasks, keptTasks, runLine, runState, taskWords } from "../../lib/connectRunView";
import { copyChangedWords } from "../../lib/copyWords";
import { useCopies, useWorkspaceCopies } from "../../store/copiesStore";
import { CBtn } from "../ux";
import { ChecksSheet } from "./ChecksToAllow";
import { useResume } from "./RunStatus";
import { chatOf, useTeamWaiting, type TeamProps } from "./Team";

const firstLine = (text: string) => text.trim().split("\n")[0];

/** The map numbers its chats, this page has no numbers. */
const name = (who: string) => who.replace(/^#\d+ /, "");

/** A team at first sight: what it is doing, what waits for the person, its
 *  tasks, and Stop. The map, the links and the messages are one press away. */
export function RunPage(props: Omit<TeamProps, "act" | "ws"> & {
  ws: string; run: TeamRun; act: (action: RunAction) => Promise<boolean>; onEnd: () => void; onOpenCopies: () => void;
}) {
  const { ws, run, state, nodes, act: send, onEnd, onOpenCopies, onFocus, onSlot } = props;
  const { waiting, refused, allowing, setAllowing } = useTeamWaiting({ ...props, act: undefined });
  const resume = useResume(run, send);
  const now = { asks: nodes, items: state.items, before: state.before, held: props.wakeHeld };
  const line = runLine(run, now);
  const copies = useWorkspaceCopies(ws);
  const over = run.state === "on" && run.ready;
  useEffect(() => { if (over) void useCopies.getState().refresh(ws); }, [ws, over]);
  const lead = run.slots.find((s) => s.part === "lead");
  const tasks = tasksOf(run, state);
  /** The task a chat that waits is on: its own, or the one it reviews. */
  const taskAt = ({ key, item }: { key: string; item?: string }) => {
    if (item) return tasks.find((t) => t.id === item || t.after?.now === item);
    const slot = run.slots.find((s) => key === `place-${s.slot}`);
    return slot?.chat ? tasks.find((t) => t.tone === "work" && (t.after?.now ? state.items.find((i) => i.id === t.after?.now)?.to[0] === slot.chat : t.slot === slot)) : undefined;
  };
  const held = new Set(waiting.map((w) => taskAt(w)?.id));
  const used = run.slots.filter((s) => s.copyId);
  const kept = used.filter((s) => copies.some((c) => c.id === s.copyId && c.state === "active" && (c.changed.count > 0 || c.saved > 0)));
  return (
    <div className="ux-connect-team-page">
      <section aria-label="Your team" data-run-state={runState(run, now)} data-run-why={run.why ?? undefined}>
        <header className="ux-connect-page-head">
          <div>
            <h2 role="status"><i className="ux-connect-run-dot" data-tone={line.tone} aria-hidden />{line.head}</h2>
            <p title={run.goal}>{firstLine(run.goal)}</p>
          </div>
          {run.state === "paused" ? resume.button : !over && <CBtn data-run="stop" onClick={() => void send({ op: "pauseRun" })}>Stop</CBtn>}
        </header>
        {run.state === "paused" && resume.extra}
        {waiting.length > 0 && (
          <section className="ux-connect-panel-list" aria-label="Waits for you">
            <h3>{over ? "Look at" : "Waits for you"}</h3>
            <ul>
              {waiting.map((w) => (
                <li key={w.key} className="ux-connect-page-row" data-run-need={w.key} data-run-why={w.why} data-run-what={w.key.startsWith("look-") ? w.why : undefined}>
                  <span><b>{w.what}</b><small>{[name(w.who), firstLine(taskAt(w)?.text ?? "")].filter(Boolean).join(" · ")}</small></span>
                  {w.second && <CBtn tone="quiet" aria-label={`${w.second.button}: ${w.who}`} onClick={w.second.open}>{w.second.button}</CBtn>}
                  {w.button && <CBtn tone="strong" aria-label={`${w.button}: ${w.who}`} onClick={w.open}>{w.button}</CBtn>}
                </li>
              ))}
            </ul>
          </section>
        )}
        {refused && <p role="alert">{refused}</p>}
        {over && (
          <div className="ux-connect-page-next">
            <p>{lead?.provider ?? "Claude"} says what was done and what is left. {line.detail}</p>
            {lead && <CBtn tone={waiting.length ? undefined : "strong"} data-run="open-lead" onClick={() => onSlot?.(lead)}>Read the summary</CBtn>}
          </div>
        )}
        <section className="ux-connect-panel-list" aria-label="Tasks">
          <h3>{over ? "What was done" : "Tasks"}</h3>
          {tasks.length ? (
            <ul>
              {tasks.map(({ id, item, after, text, slot }) => {
                const now = taskWords(run, id, item?.status, after, held.has(id));
                const chat = slot?.chat ?? item?.to[0];
                const node = nodes.find((n) => n.id === chat);
                const copy = over && copies.find((c) => c.id === slot?.copyId);
                return (
                  <li key={id}>
                    <CBtn tone="quiet" className="ux-connect-page-row" title={text} disabled={!node} onClick={() => node && onFocus([node.id])}>
                      <span><b>{firstLine(text)}</b><small>{[node?.name ?? (slot && name(chatOf(run, slot, nodes, ws))), copy && copy.changed.count > 0 && copyChangedWords(copy.changed).split(":")[0]].filter(Boolean).join(" · ")}</small></span>
                      <span className="ux-connect-page-state"><i className="ux-connect-run-dot" data-tone={now.tone} aria-hidden />{now.words}</span>
                    </CBtn>
                  </li>
                );
              })}
            </ul>
          ) : <p>{over ? "No task was needed." : `${lead?.provider ?? "Claude"} splits the work into tasks. They appear here.`}</p>}
        </section>
        {over && (
          <div className="ux-connect-page-next">
            <p>{run.place === "project" ? "The work is in the project folder, not committed or merged by Plyloft."
              : kept.length ? `The work is in ${kept.length === 1 ? "a copy" : `${kept.length} copies`} of the project. Nothing is merged yet.` : "No copy of the project has changes."}</p>
            {run.place === "copies" && <CBtn onClick={onOpenCopies}>See the copies</CBtn>}
          </div>
        )}
        <footer className="ux-connect-page-foot">
          <small>{over ? "" : run.state === "paused" ? line.detail : `${line.detail} Keep Plyloft open.`.trim()}</small>
          {!over && lead?.chat && <CBtn size="sm" tone="quiet" data-run="open-lead" onClick={() => onSlot?.(lead)}>Open the chat that plans</CBtn>}
          <CBtn size="sm" tone="quiet" data-run="end" onClick={onEnd}>End team…</CBtn>
        </footer>
      </section>
      {allowing && <ChecksSheet ws={ws} onClose={() => setAllowing(false)} />}
    </div>
  );
}

/** The tasks the planner gave, each once: its review and fixes are its state. */
function tasksOf(run: TeamRun, state: ConnectState) {
  const kept = keptTasks(run, state.before);
  return [
    ...run.after.map((after) => {
      const item = state.items.find((i) => i.id === after.task);
      return { id: after.task, item, after, slot: run.slots.find((s) => s.slot === after.slot), text: item?.text ?? state.before?.find((t) => t.id === after.task)?.text ?? "A task from before" };
    }),
    ...kept.map((t) => ({ id: t.id, item: undefined, after: undefined, slot: run.slots.find((s) => s.slot === t.slot), text: t.text })),
    ...givenTasks(run, state.items).filter((i) => !kept.some((t) => t.id === i.id)).reverse().map((item) => ({ id: item.id, item, after: undefined, slot: run.slots.find((s) => s.chat === item.to[0]), text: item.text })),
  ].map((t) => ({ ...t, ...taskWords(run, t.id, t.item?.status, t.after) }));
}
