import { machineWords } from "../../lib/platform";
import type { ConnectAction, ConnectState, KeptTask, ReadTrouble } from "../../lib/connectIpc";
import { afterOf, keptTasks } from "../../lib/connectRunView";
import { offeredNames, openProposals, proposer, proposes } from "../../lib/connectTeam";
import { confirmSheet } from "../../store/confirmStore";
import { CBtn } from "../ux";
import type { GraphNode } from "./Graph";
import { TaskFactLines } from "./Team";
import "../ux/connectRestore.css";

type Props = {
  state: ConnectState;
  nodes: readonly GraphNode[];
  act: (action: ConnectAction) => Promise<boolean>;
  busy: boolean;
};

const STATE: Record<KeptTask["state"], string> = {
  toResume: "To resume", completed: "Reported completed", blocked: "Reported blocked", declined: "Declined",
  expired: "Expired", uncertain: "Receipt uncertain",
};
const NEEDS: Record<Exclude<KeptTask["needs"], "chats" | null>, string> = {
  links: "Recreate their link first",
  unknown: "Plyloft doesn’t know which conversation it was. Give the task again",
};

/** The texts of last time leave this computer, whether Connect is on or not. */
export function ForgetWork({ onForget, busy }: { onForget: () => Promise<unknown>; busy: boolean }) {
  return (
    <CBtn size="sm" tone="quiet" disabled={busy} onClick={async () => {
      if (await confirmSheet({
        title: "Forget the tasks, reports and proposed cards of last time?",
        body: "Their texts are deleted from this computer, with the goal of a paused team, which can’t be resumed then. If Plyloft kept a copy of a damaged file, that copy is deleted too, and it may hold other projects’ texts. Your links and the cards on the Board stay.",
        confirmLabel: "Forget them",
        destructive: true,
      })) await onForget();
    }}>Forget them</CBtn>
  );
}

/** What is left of the last time Plyloft ran: tasks to resume or read, and
 *  proposals whose chat isn't here. Nothing in it moves without a press. */
export function Earlier({ state, nodes, act, busy, onReview }: Props & { onReview: (id: string) => void }) {
  // A team takes its own up again by itself, a paused one at its Resume.
  const tasks = (state.before ?? []).filter((t) => !(t.state === "toResume" && (afterOf(state.run, t.id) || keptTasks(state.run, [t]).length)));
  const proposals = openProposals(state).filter((p) => p.who);
  if (!tasks.length && !proposals.length) return null;
  const listed = state.team ? offeredNames(state.team, nodes) : [];
  const name = (end: KeptTask["to"]) => {
    if (end.place != null && listed[end.place]) return listed[end.place];
    const node = nodes.find((n) => n.id === end.id);
    if (!node) return end.name ?? `${end.provider} chat`;
    return node.sessionNumber == null ? node.name : `#${node.sessionNumber} ${node.name}`;
  };
  const open = tasks.filter((t) => t.state === "toResume");
  // A chat without the tools can do nothing with the setup message.
  const byHand = state.nodes.some((p) => !p.capable);
  const over = tasks.filter((t) => t.state !== "toResume");
  const row = (t: KeptTask) => (
    <li key={t.id} className="ux-connect-team-row">
      <div>
        <b>{name(t.from)} → {name(t.to)}</b>
        <small>{[STATE[t.state], t.state === "toResume" && t.needs && (t.needs === "chats"
          ? `Open ${[t.from, t.to].filter((end) => !end.id).map(name).join(" and ")} again first. ${byHand
            ? machineWords("Open without Connect? Close it, then choose New → Resume… to reopen it") : "Already open? Send it the setup message"}` : NEEDS[t.needs])].filter(Boolean).join(" · ")}</small>
        <p className="ux-connect-team-task" title={t.text}>{t.text}</p>
        {t.report && (
          <details>
            <summary>{t.state === "toResume" ? "Its last word" : "Its report"}</summary>
            <p className="ux-connect-message-text">{t.report}</p>
          </details>
        )}
        {t.facts && <TaskFactLines facts={t.facts} ended name={() => ""} />}
      </div>
      <span className="ux-connect-earlier-actions">
        {t.state === "toResume" && t.needs !== "unknown" && (
          <CBtn size="sm" disabled={busy || t.needs != null} aria-label={`Resume: ${t.text}`} onClick={() => void act({ op: "resumeTask", id: t.id })}>Resume</CBtn>
        )}
        <CBtn size="sm" tone="quiet" disabled={busy} aria-label={`Remove: ${t.text}`} onClick={() => void act({ op: "dropTask", id: t.id })}>Remove</CBtn>
      </span>
    </li>
  );
  return (
    <section className="ux-connect-restore" aria-label="From last time">
      <div className="ux-connect-restore-head">
        <strong>From last time</strong>
        {over.length > 1 && (
          <div className="ux-connect-restore-actions">
            <CBtn tone="quiet" disabled={busy} onClick={() => void act({ op: "dropTask", id: "*" })}>Remove finished tasks</CBtn>
          </div>
        )}
      </div>
      {open.length > 0 && (
        <span className="ux-connect-restore-note">
          Nothing is sent again by itself. Resume gives the task to the same chat once more, and tells it that it may have begun already.
        </span>
      )}
      {open.length + proposals.length > 0 && <ul className="ux-connect-team-rows ux-connect-earlier">
        {proposals.map((p) => (
          <li key={p.id} className="ux-connect-team-row">
            <span><b>{listed[state.team?.proposers?.[p.id] ?? -1] ?? proposer(p, () => "")}</b><small>{proposes(p)}</small></span>
            <span className="ux-connect-earlier-actions">
              <CBtn size="sm" aria-label={`Review: ${proposes(p)}`} onClick={() => onReview(p.id)}>Review</CBtn>
            </span>
          </li>
        ))}
        {open.map(row)}
      </ul>}
      {over.length > 0 && (
        <details>
          <summary>{over.length} finished</summary>
          <ul className="ux-connect-team-rows ux-connect-earlier">{over.map(row)}</ul>
        </details>
      )}
    </section>
  );
}

const TROUBLE: Record<ReadTrouble["why"], (file: string) => string> = {
  damaged: (file) => `Plyloft couldn’t read the tasks and proposed cards of last time. The file is kept${file} for 30 days. Your links, projects and cards aren’t affected.`,
  partly: (file) => `Some tasks or proposed cards of last time couldn’t be read and are missing here. A copy of the whole file is kept${file} for 30 days.`,
  newer: () => "A newer Plyloft saved the tasks and proposed cards of last time. They are left as they are, and this version won’t find today’s again after a restart.",
  unread: () => "Plyloft couldn’t open the tasks and proposed cards of last time. They are left as they are, and today’s won’t be found again after a restart.",
};

const RUN_TROUBLE: Record<ReadTrouble["why"], (file: string) => string> = {
  damaged: (file) => `Plyloft couldn’t read the team of last time, so it can’t be resumed. The file is kept${file} for 30 days. Its chats, copies and cards aren’t affected.`,
  partly: (file) => `A team or a line of cards of last time couldn’t be read and is missing here. A copy of the whole file is kept${file} for 30 days.`,
  newer: () => "A newer Plyloft saved the team of last time. It is left as it is, and a team started in this version can’t be resumed after a restart.",
  unread: () => "Plyloft couldn’t open the team of last time. It is left as it is, and a team started today can’t be resumed after a restart.",
};

/** Said until the person has read it, also while Connect is off. */
export function WorkTrouble({ state, act, busy }: Omit<Props, "nodes">) {
  const { trouble, runTrouble } = state;
  if (!trouble && !runTrouble) return null;
  const kept = (t: ReadTrouble) => (t.file ? ` as ${t.file} in Plyloft’s app data` : "");
  return (
    <section className="ux-connect-restore" role="status" aria-label="Tasks from last time">
      <div className="ux-connect-restore-head">
        <span>{[trouble && TROUBLE[trouble.why](kept(trouble)), runTrouble && RUN_TROUBLE[runTrouble.why](kept(runTrouble))].filter(Boolean).join(" ")}</span>
        <div className="ux-connect-restore-actions">
          <CBtn tone="quiet" disabled={busy} onClick={() => void act({ op: "dismissTrouble" })}>Dismiss</CBtn>
        </div>
      </div>
    </section>
  );
}
