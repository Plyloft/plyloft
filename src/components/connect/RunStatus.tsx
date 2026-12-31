import { useEffect, useRef, useState } from "react";
import type { Provider, RunAction, RunPick, RunSlot, RunTrials, TeamRun } from "../../lib/connectIpc";
import { pickTrouble, whose } from "../../lib/connectModels";
import { connectRunTools, resumeRun, type RunTools } from "../../lib/connectRunIpc";
import { lasts, moreFor, moreWords, msLeft, n, PROGRAM, runLine, runState, trialsToAsk, wakesLeft } from "../../lib/connectRunView";
import { useModelCatalog } from "../../store/modelCatalogStore";
import { CBtn, CheckLine, Sheet } from "../ux";
import { ModelPick } from "./ModelPick";
import { RunCopies } from "./RunCopies";

/** The versions installed now, read again each time `on` turns true. Null:
 *  not known, and then the backend's own refusal is what the person reads. */
export function useRunTools(on: boolean): RunTools | null {
  const [tools, setTools] = useState<RunTools | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    connectRunTools().then((t) => { if (live) setTools(t ?? null); }).catch(() => {});
    return () => { live = false; };
  }, [on]);
  return tools;
}

/** A version not proved here, allowed for this team only. */
export function TrialLines({ ask, given, onChange }: {
  ask: { provider: Provider; version: string }[]; given: RunTrials; onChange: (next: RunTrials) => void;
}) {
  return ask.map(({ provider, version }) => {
    const on = given[provider];
    return (
      <div key={provider} className="ux-connect-run-trial">
        <CheckLine checked={!!on} onChange={(yes) => {
          const next = { ...given };
          if (yes) next[provider] = { version, newer: false };
          else delete next[provider];
          onChange(next);
        }} hint={`${PROGRAM[provider]} ${version} is newer than what this Plyloft was tried with. If it doesn’t work, its chat waits.`}>
          Use {PROGRAM[provider]} {version} in this team
        </CheckLine>
        {on && <CheckLine checked={on.newer} onChange={(newer) => onChange({ ...given, [provider]: { version, newer } })}
          hint={`${PROGRAM[provider]} can update itself while the team works.`}>
          Also newer versions of {PROGRAM[provider]} during this team
        </CheckLine>}
      </div>
    );
  });
}

type Act = (action: RunAction) => Promise<boolean>;

const pickOf = (s: RunSlot): RunPick => ({ provider: s.provider, ...(s.model ? { model: s.model } : {}), ...(s.effort ? { effort: s.effort } : {}) });

/** Resume, with what it needs first. */
export function useResume(run: TeamRun, act: Act) {
  const tools = useRunTools(run.state === "paused");
  const [given, setGiven] = useState<RunTrials>({});
  const [busy, setBusy] = useState(false);
  const { ask, no } = trialsToAsk(tools, run.slots.filter((s) => s.why !== "skipped").map((s) => s.provider), run.trials);
  // The chats Resume opens again, on a model that isn't there any more. The
  // conversation stays, so the AI does too.
  const catalog = useModelCatalog();
  const [chosen, setChosen] = useState<Record<string, RunPick>>({});
  const workers = run.slots.filter((s) => s.part === "worker");
  const lost = run.state !== "paused" ? [] : run.slots.filter((s) => !s.chat && s.why !== "skipped" && s.why !== "closed").flatMap((slot) => {
    const who = whose(slot.part, workers.indexOf(slot));
    const words = pickTrouble(catalog, pickOf(slot), who);
    const pick = chosen[slot.slot] ?? pickOf(slot);
    return words ? [{ slot: slot.slot, who, words, pick, open: !!pickTrouble(catalog, pick, who) }] : [];
  });
  const more = run.spent ? moreFor(run) : null;
  const stuck = run.spent && !more;
  const untried = ask.some((a) => !given[a.provider]);
  const waits = untried || lost.some((l) => l.open);
  const button = stuck ? null : (
    <CBtn tone="strong" data-run="resume" disabled={busy || waits} title={untried ? "Tick the version first, or end the team." : waits ? "Choose the model first, or end the team." : undefined} onClick={async () => {
      setBusy(true);
      try {
        await act(resumeRun(more, given, Object.fromEntries(lost.map((l) => [l.slot, l.pick]))));
      } finally {
        setBusy(false);
      }
    }}>{more ? "Add and resume" : "Resume team"}</CBtn>
  );
  const extra = (ask.length > 0 || no.length > 0 || lost.length > 0) && (
    <div className="ux-connect-run-extra">
      <TrialLines ask={ask} given={given} onChange={setGiven} />
      {lost.map((l) => (
        <div key={l.slot} className="ux-connect-run-lost">
          <p>{l.words}</p>
          <div className="ux-connect-picks">
            <ModelPick label={l.who.replace(/^./, (c) => c.toUpperCase())} mark={`resume-${l.slot}`} pick={l.pick} disabled={busy}
              usable={(p) => p === l.pick.provider} onPick={(pick) => setChosen((c) => ({ ...c, [l.slot]: pick }))} />
          </div>
        </div>
      ))}
      {no.map((p) => <p key={p}>{PROGRAM[p]}{tools?.[p].version ? ` ${tools[p].version}` : ""} can’t join a team now. Its chats stay closed to Connect.</p>)}
    </div>
  );
  return { button, extra, more };
}

/** One line on the team, and what the person can do in that state. */
export function RunStatus({ run, now, act, onOpenChats, onEnd }: {
  run: TeamRun; now?: Parameters<typeof runLine>[1]; act: Act; onOpenChats: (ids: string[]) => void; onEnd: () => void;
}) {
  const line = runLine(run, now);
  const resume = useResume(run, act);
  const lead = run.slots.find((s) => s.part === "lead")?.chat;
  const over = run.state === "on" && run.ready;
  return (
    <section className="ux-connect-run" aria-label="Your team" data-run-state={runState(run, now)} data-run-why={run.why ?? undefined}>
      <div className="ux-connect-run-line">
        <span className="ux-connect-run-dot" data-tone={line.tone} aria-hidden />
        <div className="ux-connect-run-words">
          <span role="status"><strong>{line.head}</strong></span>
          <span className="ux-connect-run-detail">{line.detail}</span>
          <span className="ux-connect-run-goal" title={run.goal}>{run.goal}</span>
        </div>
        <div className="ux-connect-run-actions">
          {run.state === "paused" ? <>
            {run.finishing.length > 0 && <CBtn onClick={() => onOpenChats(run.finishing.slice(0, 3))}>{run.finishing.length === 1 ? "Open chat" : "Open chats"}</CBtn>}
            <CBtn data-run="end" onClick={onEnd}>End team…</CBtn>
            {resume.button}
          </> : over ? <>
            <CBtn data-run="end" onClick={onEnd}>End team…</CBtn>
            {lead && <CBtn tone="strong" data-run="open-lead" onClick={() => onOpenChats([lead])}>Open chat</CBtn>}
          </> : <CBtn data-run="stop" onClick={() => void act({ op: "pauseRun" })}>Stop</CBtn>}
        </div>
      </div>
      {resume.extra}
    </section>
  );
}

const cut = (goal: string) => {
  const first = goal.trim().split("\n")[0].trimEnd().replace(/\.$/, "");
  return [...first].length > 90 ? `${[...first].slice(0, 90).join("").trimEnd()}…` : first;
};

/** Above the terminals after a restart. Nothing began by itself. */
export function RunAfterRestart({ run, tasks, act, onLater }: { run: TeamRun; tasks: number; act: Act; onLater: () => void }) {
  const resume = useResume(run, act);
  const chats = run.slots.filter((s) => s.why !== "closed" && s.why !== "skipped").length;
  return (
    <section className="ux-connect-restore" aria-label="Your team from last time" data-run="again">
      <div className="ux-connect-restore-head">
        <span className="ux-connect-run-again">
          <span title={run.goal}>Your team was working on “{cut(run.goal)}”. {tasks ? `${n(tasks, "task is", "tasks are")} open.` : "No task is open."}</span>
          <small>
            {resume.more ? `Nothing is left to use: this adds ${moreWords(resume.more)}. ` : run.spent ? "It used all that one team can have. End it in Connect. " : `${n(wakesLeft(run), "turn")} and ${lasts(msLeft(run))} left. `}
            {resume.button && `Resume opens its ${n(chats, "chat")} again and sends each a message, which uses ${n(chats, "turn")}.`}
          </small>
        </span>
        <div className="ux-connect-restore-actions">
          {resume.button}
          <CBtn tone="quiet" onClick={onLater}>Not now</CBtn>
        </div>
      </div>
      {resume.extra}
    </section>
  );
}

/** End, with where the work is: the list goes with the team. */
export function EndTeamSheet({ ws, run, open, act, onClose, onOpenCopies }: {
  ws: string; run: TeamRun; /** Its tasks still open. */ open: number; act: Act; onClose: () => void; onOpenCopies: () => void;
}) {
  const keep = useRef<HTMLButtonElement>(null);
  const [failed, setFailed] = useState(false);
  return (
    <Sheet title="End this team?" asIs onClose={onClose} initialFocusRef={keep}
      lede={`${open ? `${n(open, "open task is", "open tasks are")} cancelled. ` : ""}Its chats stay open${run.place === "copies" ? ", and its copies stay in Terminals › Copies" : ""}. A chat in the middle of a turn finishes it. An ended team can’t be resumed.`}
      actions={<>
        <CBtn ref={keep} onClick={onClose}>Keep team</CBtn>
        <CBtn tone="strong" onClick={async () => { if (await act({ op: "endRun" })) onClose(); else setFailed(true); }}>End team</CBtn>
      </>}>
      <h3 className="ux-connect-run-heading">Where the work is</h3>
      <RunCopies ws={ws} run={run} onOpenCopies={onOpenCopies} />
      {failed && <p role="alert">Plyloft couldn’t confirm that the team ended. Try again.</p>}
    </Sheet>
  );
}
