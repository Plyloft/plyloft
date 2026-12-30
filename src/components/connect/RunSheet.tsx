import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { copyStartPoint } from "../../ipc";
import type { CopyStartPoint } from "../../lib/copies";
import type { Provider, RunConsent, RunPlace, RunTrials } from "../../lib/connectIpc";
import {
  agreeWords, chatsOf, GOAL_BYTES, MAX_CHATS, MAX_WORKERS, n, PROGRAM, reachWords, sizeOf, teamSentence, trialsToAsk, wakesReach, wakesWords, withSize,
  type RunSize,
} from "../../lib/connectRunView";
import { stepWords } from "../../lib/checksConsent";
import { machineWords } from "../../lib/platform";
import { autoSetUpForStart } from "../../lib/autoSetUp";
import { useChecksConsent } from "../../store/checksConsentStore";
import { openProjectSetUp, useUi } from "../../store/uiStore";
import { CBtn, CheckLine, Segmented, Select, Sheet } from "../ux";
import { ChecksToAllow, notScriptsOf, scriptsOf, useProjectChecks } from "./ChecksToAllow";
import { useRunTools } from "./RunStatus";

type Draft = Omit<RunConsent, "trials">;
const FIRST: Draft = {
  goal: "", lead: "Claude", workers: { claude: 2, codex: 0 }, reviewer: "Codex", place: "copies",
  limits: { extra: 2, wakes: 20, hours: 4, rounds: 2 }, checks: true,
};
/** What was written stays while Plyloft is open, until the team starts. */
const kept = new Map<string, Draft>();
export const forgetRunDrafts = () => kept.clear();

const counts = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) + 1 }, (_, i) => ({ value: String(from + i), label: String(from + i) }));
const PROVIDERS: Provider[] = ["Claude", "Codex"];

/** One choice, one short line under it at most. The rest is behind its "?". */
function Line({ label, hint, help, children }: { label: string; hint?: ReactNode; help?: ReactNode; children: ReactNode }) {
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

interface RunFormProps {
  ws: string;
  /** Null, or why it didn't start. */
  onStart: (consent: RunConsent) => Promise<string | null>;
}

/** Opened over what is there already: a map with links, or an ended team. */
export function RunSheet({ onClose, ...props }: RunFormProps & { onClose: () => void }) {
  const form = useRunForm(props, onClose);
  return (
    <Sheet title="Start a team" asIs onClose={onClose} canDismiss={!form.busy} initialFocusRef={form.goal} footNote={form.why}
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
  useEffect(() => goal.current?.focus(), [goal]);
  return (
    <section className="ux-connect-run-here" aria-label="Start a team">
      {form.body}
      <div className="ux-connect-run-go">{form.start}{form.why}</div>
    </section>
  );
}

/** One consent for a whole team: what they want, who does it and how much, in
 *  words. The choices are one press away, and a question is there only when
 *  something has to be decided, one at a time. */
function useRunForm({ ws, onStart }: RunFormProps, onClose?: () => void) {
  const field = useId();
  const goal = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState<Draft>(() => kept.get(ws) ?? FIRST);
  const [trials, setTrials] = useState<RunTrials>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const change = (next: Partial<Draft>) => setDraft((d) => {
    const now = { ...d, ...next };
    kept.set(ws, now);
    return now;
  });
  const limit = (next: Partial<Draft["limits"]>) => change({ limits: { ...draft.limits, ...next } });

  const tools = useRunTools(true);
  const usable = (p: Provider) => !tools || tools[p].state === "ok" || tools[p].state === "trial";
  // Only one of the two here: it takes every part the other had.
  useEffect(() => {
    if (!tools) return;
    const only = PROVIDERS.filter(usable);
    if (only.length !== 1) return;
    const [one] = only;
    setDraft((d) => {
      const all = d.workers.claude + d.workers.codex;
      return { ...d, lead: one, reviewer: d.reviewer && one, workers: one === "Claude" ? { claude: all, codex: 0 } : { claude: 0, codex: all } };
    });
  }, [tools]);

  const [start, setStart] = useState<CopyStartPoint | null | undefined>();
  const [reads, setReads] = useState(0);
  // The checks first: Start must not open while the ones just found aren't known here.
  const readAgain = async () => {
    await useChecksConsent.getState().load(ws);
    setReads((r) => r + 1);
  };
  useEffect(() => setStart(undefined), [ws]);
  useEffect(() => {
    let live = true;
    // The project's own branch, as the team's copies are made: not the area on screen.
    copyStartPoint(ws, null).then((s) => live && setStart(s)).catch(() => live && setStart(null));
    return () => { live = false; };
  }, [ws, reads]);
  // The project can have been set up, or changed, in Settings.
  const settingsOpen = useUi((s) => s.settingsOverlayOpen);
  const wasOpen = useRef(settingsOpen);
  useEffect(() => {
    if (wasOpen.current && !settingsOpen) void readAgain();
    wasOpen.current = settingsOpen;
  }, [settingsOpen]);
  // "no": Plyloft couldn't choose by itself, so the person does it in Settings.
  const [setUp, setSetUp] = useState<"busy" | "no" | null>(null);
  const setUpHere = async () => {
    setSetUp("busy");
    const said = await autoSetUpForStart(ws).catch(() => null);
    if (said) {
      await readAgain();
      said();
    }
    setSetUp(said ? null : "no");
  };
  const branch = start?.target?.trim();
  const noCopies = start !== undefined && (!branch || !!start?.gone);

  const checks = useProjectChecks(ws);
  const scripts = scriptsOf(checks);
  const others = notScriptsOf(checks);
  const copies = draft.place === "copies";
  const checksOn = copies && draft.checks && scripts.length > 0;

  const { workers, limits } = draft;
  // In one shared folder nobody can tell whose changes they are.
  const reviewer = copies ? draft.reviewer : null;
  const all = workers.claude + workers.codex;
  const chats = chatsOf({ workers, reviewer });
  const extra = Math.min(limits.extra, MAX_CHATS - chats);
  const consent: Draft = { ...draft, reviewer, limits: { ...limits, extra } };
  const used = [draft.lead, ...(workers.claude ? ["Claude" as const] : []), ...(workers.codex ? ["Codex" as const] : []), ...(reviewer ? [reviewer] : [])];
  const { ask, no } = trialsToAsk(tools, used);
  const bytes = new TextEncoder().encode(draft.goal.trim()).length;
  const asks = ask.find((a) => !trials[a.provider]);
  // One question at a time, the one that stops everything first.
  const question: "missing" | "setUp" | "trial" | "checks" | null = no.length ? "missing" : copies && noCopies ? "setUp"
    : asks ? "trial" : checksOn && checks?.needsOk ? "checks" : null;
  const why = bytes > GOAL_BYTES ? `Too long: ${bytes} of ${GOAL_BYTES} bytes.` : all < 1 ? "Choose at least one chat that does the work."
    : wakesReach(consent).to < 1 ? "Too few turns: opening the chats uses almost all of them." : "";
  const size = sizeOf(draft);
  const providerOptions = PROVIDERS.map((p) => ({ value: p, label: p, disabled: !usable(p) }));

  const go = async () => {
    if (busy || !bytes || why || question) return;
    setBusy(true);
    setError("");
    const failed = await onStart({
      ...consent, goal: draft.goal.trim(), checks: checksOn,
      ...(ask.length ? { trials: Object.fromEntries(ask.map((a) => [a.provider, trials[a.provider]])) } : {}),
    });
    if (failed) {
      setError(failed);
      setBusy(false);
      return;
    }
    kept.delete(ws);
    onClose?.();
  };

  return {
    goal, busy,
    why: why && <span className="ux-connect-run-why" id={`${field}-why`} role="status">{why}</span>,
    start: (
      <CBtn tone="accent" data-run="start" disabled={busy || !bytes || !!why || !!question} aria-describedby={question ? `${field}-question` : why ? `${field}-why` : undefined}
        onClick={() => void go()}>{busy ? "Starting…" : "Start team"}</CBtn>
    ),
    body: (
      <div className="ux-connect-run-form">
        <div className="ux-connect-run-goalfield">
          <label htmlFor={`${field}-goal`}>What do you want done?</label>
          <textarea id={`${field}-goal`} data-run="goal" ref={goal} className="ux-card-textarea" rows={3} value={draft.goal} disabled={busy}
            aria-invalid={bytes > GOAL_BYTES || undefined}
            placeholder="Add a search box to the orders page, with tests."
            onChange={(e) => change({ goal: e.target.value })} />
        </div>
        <div className="ux-connect-run-size" data-run="size">
          <Segmented<RunSize | "own"> label="Size" value={size ?? "own"}
            onChange={(v) => { if (v !== "own") setDraft((d) => { const now = withSize(d, v); kept.set(ws, now); return now; }); }}
            options={[{ value: "small", label: "Small" }, { value: "normal", label: "Normal" }, { value: "large", label: "Large" },
              ...(size ? [] : [{ value: "own" as const, label: "Yours" }])]} />
          <span>{reachWords(consent)}</span>
        </div>
        <p className="ux-connect-run-sentence">
          {teamSentence(consent, branch)}{" "}
          {!open && <CBtn tone="quiet" size="sm" className="ux-connect-run-change" data-run="change" aria-expanded={false} onClick={() => setOpen(true)}>Change the team</CBtn>}
        </p>
        {open && (
          <div className="ux-connect-run-form ux-connect-run-more" role="group" aria-label="Change the team">
            <Line label="Plans the work" help="Splits what you want into tasks, gives them out and reads the results. It works in the project folder.">
              <Segmented<Provider> label="Plans the work" value={draft.lead} onChange={(lead) => change({ lead })} options={providerOptions} />
            </Line>
            <Line label="Does the work" help={`More chats join only if ${draft.lead} asks for them.`}>
              <span className="ux-connect-run-counts">
                {([["claude", "Claude"], ["codex", "Codex"]] as const).map(([key, p]) => (
                  <label key={key}>{p}
                    <Select aria-label={`${p} chats that do the work`} value={String(workers[key])} disabled={busy || !usable(p)}
                      options={counts(0, MAX_WORKERS - (all - workers[key]))}
                      onChange={(v) => change({ workers: { ...workers, [key]: Number(v) } })} />
                  </label>
                ))}
                <label><Select aria-label="More chats that can join" value={String(extra)} onChange={(v) => limit({ extra: Number(v) })} options={counts(0, Math.min(6, MAX_CHATS - chats)).map((o) => ({ ...o, label: `up to ${o.value} more` }))} /></label>
              </span>
            </Line>
            <Line label="Reviews it" hint={!copies && "Only when each chat has its own copy."}
              help="Reads the changes of each finished task. What it finds goes back to be fixed.">
              <span data-run="reviewer">
                <Segmented label="Reviews it" value={reviewer ?? "None"} onChange={(v) => change({ reviewer: v === "None" ? null : v })}
                  options={[...providerOptions.map((o) => ({ ...o, disabled: o.disabled || !copies })), { value: "None" as const, label: "Nobody" }]} />
              </span>
            </Line>
            <Line label="Where" hint={!copies && "They can overwrite each other’s changes and yours. Nothing is checked or reviewed."}
              help={`A copy starts from ${branch ?? "the project’s target branch"}, without what you haven’t committed. The chats don’t see each other’s work until you merge it.`}>
              <Segmented<RunPlace> label="Where" value={draft.place} onChange={(place) => change({ place })}
                options={[{ value: "copies", label: "A copy each" }, { value: "project", label: "The project folder" }]} />
            </Line>
            {copies && scripts.length > 0 && (
              <Line label="Checks" help={machineWords(`They run on this Mac after each task, on the project’s code as the chats changed it, without asking you again. If a task changes the check scripts, Plyloft asks first. It can’t see changes in what they start, such as tests.${others.length ? ` Not run by a team: ${others.map((s) => s.text).join(", ")}.` : ""}`)}>
                <CheckLine checked={draft.checks} disabled={busy} onChange={(on) => change({ checks: on })}>Run {scripts.map(stepWords).join(", ")}</CheckLine>
              </Line>
            )}
            <Line label="Stops after" help={`${wakesWords(consent)} A turn already going has no time limit: its chat finishes it.`}>
              <span className="ux-connect-run-counts">
                <label><Select aria-label="Hours" value={String(limits.hours)} onChange={(v) => limit({ hours: Number(v) })} options={[2, 4, 8, 12].map((v) => ({ value: String(v), label: `${v} hours` }))} /></label>
                <label><Select aria-label="Turns" value={String(limits.wakes)} onChange={(v) => limit({ wakes: Number(v) })} options={[10, 20, 40].map((v) => ({ value: String(v), label: `${v} turns` }))} /></label>
                <label><Select aria-label="Fixes for each task" value={String(limits.rounds)} onChange={(v) => limit({ rounds: Number(v) })} options={[1, 2, 3].map((v) => ({ value: String(v), label: n(v, "fix a task", "fixes a task") }))} /></label>
              </span>
            </Line>
          </div>
        )}
        {!copies && !open && <p className="ux-connect-panel-hint">They can overwrite each other’s changes and yours. Nothing is checked or reviewed.</p>}
        {copies && !question && !!start?.projectChanged && <p className="ux-connect-panel-hint">{n(start.projectChanged, "file")} you haven’t committed won’t be in the copies.</p>}
        {question && (
          <div className="ux-connect-run-question" id={`${field}-question`} role="group" aria-label="One thing first" data-run-question={question}>
            {question === "missing" && <p>{no.map((p) => PROGRAM[p]).join(" and ")} can’t be in a team now. Choose the other AI in Change the team.</p>}
            {question === "setUp" && <>
              <p role="status">{start?.gone ?? (setUp === "no"
                ? "Plyloft couldn’t set up this project by itself. In Settings, press Re-detect next to “Read the repository again”, then come back here."
                : "This project isn’t set up yet, so Plyloft can’t make copies of it.")}</p>
              <span>
                {start?.gone || setUp === "no"
                  ? <CBtn onClick={() => { onClose?.(); openProjectSetUp(ws); }}>Open Settings</CBtn>
                  : <CBtn disabled={setUp === "busy"} onClick={() => void setUpHere()}>{setUp === "busy" ? "Setting up…" : "Set up the project"}</CBtn>}
                <CBtn tone="quiet" disabled={setUp === "busy"} onClick={() => change({ place: "project" })}>Use the project folder</CBtn>
              </span>
            </>}
            {question === "trial" && asks && <>
              <p>{PROGRAM[asks.provider]} {asks.version} is newer than what this Plyloft was tried with. If it doesn’t work, its chat waits.</p>
              <span><CBtn data-run={`trial-${asks.provider}`} onClick={() => setTrials({ ...trials, [asks.provider]: { version: asks.version, newer: false } })}>Use it in this team</CBtn></span>
            </>}
            {question === "checks" && checks && <>
              <p>The project’s checks need your OK before the team runs them.{others.length > 0 && ` Not run by a team: ${others.map((o) => o.text).join(", ")}.`}</p>
              <ChecksToAllow ws={ws} checks={checks} />
              <span><CBtn tone="quiet" onClick={() => change({ checks: false })}>Go without checks</CBtn></span>
            </>}
          </div>
        )}
        <p className="ux-connect-panel-hint">{agreeWords({ ...consent, checks: checksOn })}</p>
        {error && <p role="alert">{error}</p>}
      </div>
    ),
  };
}
