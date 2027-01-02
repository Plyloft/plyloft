import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { RunPick, RunPlace } from "../../lib/connectIpc";
import { openLimits } from "../../lib/connectAccounts";
import { pickTrouble, samePick } from "../../lib/connectModels";
import { agreeWords, readOn, GOAL_BYTES, LAUNCHER_TIP, MAX_CHATS, MAX_WORKERS, n, reachWords, teamSentence, wakesWords, type RunSize } from "../../lib/connectRunView";
import { checksAskWords, checksHelp, copyHelp, joinHelp, missingWords, NOT_SET_UP, RUN_ASKS, RUN_EXAMPLE, SET_UP_IN_SETTINGS, SHARED_FOLDER, trialWords, TURN_ENDS } from "../../lib/runQuestions";
import { stepWords } from "../../lib/checksConsent";
import { machineWords } from "../../lib/platform";
import { openProjectSetUp, useUi } from "../../store/uiStore";
import { CBtn, CheckLine, Segmented, Select, Sheet } from "../ux";
import { ChecksToAllow } from "./ChecksToAllow";
import { ModelPick } from "./ModelPick";
import { toSetup, useReadBack } from "../wallPage/WallBoxNeed";
import { goOn, useRunDraft, type RunFormProps } from "./useRunDraft";
import { noCorrection } from "../../lib/noCorrection";
export { forgetRunDrafts } from "./useRunDraft";

const counts = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) + 1 }, (_, i) => ({ value: String(from + i), label: String(from + i) }));

/** One choice, one short line under it at most. The rest is behind its "?". */
export function Line({ label, hint, help, children }: { label: string; hint?: ReactNode; help?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="ux-connect-run-field">
      <span>
        {label}
        {help && <CBtn tone="quiet" size="sm" className="ux-connect-run-help" aria-expanded={open} aria-label={`About: ${label}`} onClick={() => setOpen(!open)}>?</CBtn>}
      </span>
      <div>
        {children}
        {hint && <p className="ux-connect-panel-hint">{hint}</p>}
        {open && <p className="ux-connect-panel-hint">{help}</p>}
      </div>
    </div>
  );
}

/** Opened over what is there already: a map with links, or an ended team. */
export function RunSheet({ onClose, ...props }: RunFormProps & { onClose: () => void }) {
  const form = useRunForm(props, onClose);
  return (
    <Sheet title="Start a team" asIs onClose={onClose} canDismiss={!form.busy} initialFocusRef={form.goal} footNote={form.why} agree={form.agree}
      actions={<><CBtn disabled={form.busy} onClick={onClose}>Cancel</CBtn>{form.start}</>}>
      {form.body}
    </Sheet>
  );
}

/** The same, as the first page of Connect. It is there because the person
 *  opened Connect, so they can write at once. */
export function RunHere(props: RunFormProps) {
  const form = useRunForm(props);
  const { goal } = form;
  useEffect(() => {
    goal.current?.focus();
  }, [goal]);
  return (
    <section className="ux-connect-run-here" aria-label="Start a team">
      {form.body}
      {form.agree}
      <div className="ux-connect-run-go">{form.start}{form.why}</div>
    </section>
  );
}

type RunDraftState = ReturnType<typeof useRunDraft>;
export function MoreChats({ it: { extra, chats, limit, busy } }: { it: RunDraftState }) {
  return <label><Select aria-label="More chats that can join" disabled={busy} value={String(extra)} onChange={(v) => limit({ extra: Number(v) })} options={counts(0, Math.min(6, MAX_CHATS - chats)).map((o) => ({ ...o, label: `up to ${o.value} more` }))} /></label>;
}
/** Where it works, its checks and when it stops: the same choices, with the
 *  same help, on the Wall's page of a new team. */
export function RunLimits({ it: { draft, change, limit, branch, copies, scripts, others, consent, busy } }: { it: RunDraftState }) {
  const { limits } = draft;
  return (
    <>
      <Line label="Where" hint={!copies && SHARED_FOLDER}
        help={copyHelp(branch)}>
        <Segmented<RunPlace> label="Where" disabled={busy} value={draft.place} onChange={(place) => change({ place })}
          options={[{ value: "copies", label: "A copy each" }, { value: "project", label: "The project folder" }]} />
      </Line>
      {copies && scripts.length > 0 && (
        <Line label="Checks" help={machineWords(checksHelp(others))}>
          <CheckLine checked={draft.checks} disabled={busy} onChange={(on) => change({ checks: on })}>Run {scripts.map(stepWords).join(", ")}</CheckLine>
        </Line>
      )}
      <Line label="Stops after" help={`${wakesWords(consent)} ${TURN_ENDS}`}>
        <span className="ux-connect-run-counts">
          <label><Select aria-label="Hours" disabled={busy} value={String(limits.hours)} onChange={(v) => limit({ hours: Number(v) })} options={[2, 4, 8, 12].map((v) => ({ value: String(v), label: `${v} hours` }))} /></label>
          <label><Select aria-label="Turns" disabled={busy} value={String(limits.wakes)} onChange={(v) => limit({ wakes: Number(v) })} options={[10, 20, 40].map((v) => ({ value: String(v), label: `${v} turns` }))} /></label>
          <label><Select aria-label="Fixes for each task" disabled={busy} value={String(limits.rounds)} onChange={(v) => limit({ rounds: Number(v) })} options={[1, 2, 3].map((v) => ({ value: String(v), label: n(v, "fix a task", "fixes a task") }))} /></label>
        </span>
      </Line>
    </>
  );
}

/** One consent for a whole team: what they want, who does it and how much, in
 *  words. The choices are one press away, and a question is there only when
 *  something has to be decided, one at a time. */
function useRunForm({ ws, onStart }: RunFormProps, onClose?: () => void) {
  const field = useId();
  const goal = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const inBody = (mark: string) => body.current?.querySelector<HTMLElement>(`.ux-connect-run-more [${mark}]`);
  const it = useRunDraft({ ws, onStart, onStarted: onClose });
  const { draft, change, usable, start, branch, setUp, setUpHere, checks, others, copies, checksOn, accounts, catalog, consent, workers, reviewer, chats, size, resize, before,
    setWorkers, setAll, other, picks, question, no, launchers, asks, setTrials, trials, wrong, account, wrongWords, setAsked, anyway, setAnyway, bytes, why, go, busy, error } = it;
  const codexAsks = question === "model" && account?.why === "signedOut" && !account.row;
  useReadBack(codexAsks ? "signIn" : null);
  const [open, setOpen] = useState(false);
  const menu = ({ label, mark, pick, set }: (typeof picks)[number], onAll?: () => void, onOpen?: (open: boolean) => void) =>
    <ModelPick key={mark} label={label} mark={mark} pick={pick} usable={usable} disabled={busy} onPick={set} onAll={onAll} onOpen={onOpen} />;
  const removeWorker = (at: number) => {
    before.current = [];
    setWorkers(workers.filter((_, x) => x !== at));
    goOn(() => inBody(`data-run-pick="worker-${Math.min(at + 1, workers.length - 1)}"`));
  };
  const setReviewer = (next: RunPick | null) => {
    change({ reviewer: next });
    goOn(() => inBody(next ? 'data-run-pick="reviewer"' : 'data-run="add-reviewer"'));
  };

  /** The next question's own menu, or Start. */
  const answered = () => goOn(() => body.current?.querySelector<HTMLElement>("[data-run-question] button:not(:disabled)") ?? (startButton.current?.disabled ? goal.current : startButton.current));

  const agree = agreeWords({ ...consent, checks: checksOn });

  return {
    goal, busy,
    why: why && <span className="ux-connect-run-why" id={`${field}-why`} role="status">{why}</span>,
    start: (
      <CBtn ref={startButton} tone="accent" data-run="start" disabled={busy || !bytes || !!why || !!question} aria-describedby={question ? `${field}-question` : why ? `${field}-why` : undefined}
        onClick={() => void go(answered, readOn(agree))}>{busy ? "Starting…" : "Start team"}</CBtn>
    ),
    /** Beside Start, never in what scrolls. */
    agree: <>
      <p className="ux-connect-panel-hint">{agree}</p>
      {error && <p role="alert">{error}</p>}
    </>,
    body: (
      <div className="ux-connect-run-form" ref={body}>
        <div className="ux-connect-run-goalfield">
          <label htmlFor={`${field}-goal`}>{RUN_ASKS}</label>
          <textarea {...noCorrection} id={`${field}-goal`} data-run="goal" ref={goal} className="ux-card-textarea" rows={3} value={draft.goal} disabled={busy}
            aria-invalid={bytes > GOAL_BYTES || undefined}
            placeholder={RUN_EXAMPLE}
            onChange={(e) => change({ goal: e.target.value })} />
        </div>
        <div className="ux-connect-run-size" data-run="size">
          <Segmented<RunSize | "own"> label="Size" disabled={busy} value={size ?? "own"}
            onChange={(v) => { if (v !== "own") resize(v); }}
            options={[{ value: "small", label: "Small" }, { value: "normal", label: "Normal" }, { value: "large", label: "Large" },
              ...(size ? [] : [{ value: "own" as const, label: "Yours" }])]} />
          <span>{reachWords(consent)}</span>
        </div>
        <p className="ux-connect-run-sentence">
          {teamSentence(consent, branch, catalog, accounts.rows)}
        </p>
        <div>
          <CBtn data-run="change" aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>Change the team</CBtn>
        </div>
        {open && (
          <div className="ux-connect-run-form ux-connect-run-more" role="group" aria-label="Change the team">
            <Line label="Plans the work" help="Splits what you want into tasks, gives them out and reads the results. It works in the project folder.">
              <div className="ux-connect-picks">{menu(picks[0])}</div>
            </Line>
            <Line label="Does the work" help={joinHelp(draft.lead.provider, (accounts.rows?.length ?? 0) > 1)}>
              <ul className="ux-connect-picks" aria-label="Chats that do the work">
                {workers.map((w, i) => (
                  <li key={i}>
                    {menu(picks[i + 1], workers.some((o) => !samePick(o, w)) ? () => setWorkers(workers.map(() => w)) : undefined)}
                    {workers.length > 1 && <CBtn tone="quiet" disabled={busy} aria-label={`Remove chat ${i + 1}`} onClick={() => removeWorker(i)}>Remove</CBtn>}
                  </li>
                ))}
              </ul>
              <div className="ux-connect-picks">
                {workers.length < MAX_WORKERS && chats < MAX_CHATS && <CBtn data-run="add-worker" disabled={busy} onClick={() => {
                  setWorkers([...workers, workers[workers.length - 1]]);
                  goOn(() => inBody(`data-run-pick="worker-${workers.length + 1}"`));
                }}>Add a chat</CBtn>}
                <MoreChats it={it} />
              </div>
            </Line>
            <Line label="Reviews it" hint={!copies ? "Only when each chat has its own copy." : !reviewer && "Nobody reviews it."}
              help="Reads the changes of each finished task. What it finds goes back to be fixed.">
              <div className="ux-connect-picks" data-run="reviewer">
                {reviewer ? <>
                  {menu(picks[picks.length - 1])}
                  <CBtn tone="quiet" data-run="no-reviewer" disabled={busy} aria-label="Remove the reviewer" onClick={() => setReviewer(null)}>Remove</CBtn>
                </> : <CBtn data-run="add-reviewer" disabled={busy || !copies} onClick={() => setReviewer({ provider: other })}>Add a reviewer</CBtn>}
              </div>
            </Line>
            <RunLimits it={it} />
          </div>
        )}
        {!copies && !open && <p className="ux-connect-panel-hint">{SHARED_FOLDER}</p>}
        {copies && !question && !!start?.projectChanged && <p className="ux-connect-panel-hint">{n(start.projectChanged, "file")} you haven’t committed won’t be in the copies.</p>}
        {question !== "missing" && launchers.map((words) => <p key={words} className="ux-connect-panel-hint" role="status" title={LAUNCHER_TIP}>{words}</p>)}
        {!question && openLimits(accounts.rows, accounts.limits, picks).map((words) => <p key={words} className="ux-connect-panel-hint" role="status">{words}</p>)}
        {question && (
          <div className="ux-connect-run-question" id={`${field}-question`} role="group" aria-label="One thing first" data-run-question={question}>
            {question === "missing" && launchers.map((words) => <p key={words} title={LAUNCHER_TIP}>{words}</p>)}
            {question === "missing" && <p>{missingWords(no, "Choose the other AI in Change the team.")}</p>}
            {question === "setUp" && <>
              <p role="status">{start?.gone ?? (setUp === "no" ? SET_UP_IN_SETTINGS : NOT_SET_UP)}</p>
              <span>
                {start?.gone || setUp === "no"
                  ? <CBtn onClick={() => { onClose?.(); openProjectSetUp(ws); }}>Open Settings</CBtn>
                  : <CBtn disabled={setUp === "busy"} onClick={() => void setUpHere()}>{setUp === "busy" ? "Setting up…" : "Set up the project"}</CBtn>}
                <CBtn tone="quiet" disabled={setUp === "busy"} onClick={() => change({ place: "project" })}>Use the project folder</CBtn>
              </span>
            </>}
            {question === "model" && wrong && <>
              <p>{wrongWords}</p>
              <div className="ux-connect-picks">{menu(codexAsks ? { ...wrong, set: (to) => (to.provider === "Codex" ? wrong.set(to) : setAll(to)) } : wrong, undefined, (now) => {
                setAsked(now && wrongWords ? { mark: wrong.mark, words: wrongWords } : null);
                if (!now) answered();
              })}</div>
              {account && !pickTrouble(catalog, wrong.pick, wrong.who) && account.why !== "removed" && <span>
                {account.why === "limit"
                  ? <CBtn tone="quiet" data-run="anyway" onClick={() => { setAnyway(new Set([...anyway, account.key])); answered(); }}>Use it anyway</CBtn>
                  : <CBtn tone="quiet" onClick={() => (account.row ? useUi.getState().openSettingsSection("claude-codex", { row: account.row }) : toSetup("codex", "sign-in"))}>{account.row ? "Open Settings" : "Sign in"}</CBtn>}
              </span>}
            </>}
            {question === "trial" && asks && <>
              <p>{trialWords(asks.provider, asks.version)}</p>
              <span><CBtn data-run={`trial-${asks.provider}`} onClick={() => setTrials({ ...trials, [asks.provider]: { version: asks.version, newer: false } })}>Use it in this team</CBtn></span>
            </>}
            {question === "checks" && checks && <>
              <p>{checksAskWords(others)}</p>
              <ChecksToAllow ws={ws} checks={checks} />
              <span><CBtn tone="quiet" onClick={() => change({ checks: false })}>Go without checks</CBtn></span>
            </>}
          </div>
        )}
      </div>
    ),
  };
}
