import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { copyStartPoint } from "../../ipc";
import type { CopyStartPoint } from "../../lib/copies";
import type { Provider, RunConsent, RunPick, RunPlace, RunTrials } from "../../lib/connectIpc";
import { pickTrouble, samePick, whose } from "../../lib/connectModels";
import {
  agreeWords, chatsOf, GOAL_BYTES, MAX_CHATS, MAX_WORKERS, n, PROGRAM, reachWords, sizeOf, teamSentence, trialsToAsk, wakesReach, wakesWords, withSize,
  type RunSize,
} from "../../lib/connectRunView";
import { stepWords } from "../../lib/checksConsent";
import { machineWords } from "../../lib/platform";
import { autoSetUpForStart } from "../../lib/autoSetUp";
import { useChecksConsent } from "../../store/checksConsentStore";
import { useModelCatalog } from "../../store/modelCatalogStore";
import { openProjectSetUp, useUi } from "../../store/uiStore";
import { CBtn, CheckLine, Segmented, Select, Sheet } from "../ux";
import { ChecksToAllow, notScriptsOf, scriptsOf, useProjectChecks } from "./ChecksToAllow";
import { ModelPick } from "./ModelPick";
import { useRunTools } from "./RunStatus";

type Draft = Omit<RunConsent, "trials">;
const FIRST: Draft = {
  goal: "", lead: { provider: "Claude" }, workers: [{ provider: "Claude" }, { provider: "Claude" }], reviewer: { provider: "Codex" }, place: "copies",
  limits: { extra: 2, wakes: 20, hours: 4, rounds: 2 }, checks: true,
};
/** What was written stays while Plyloft is open, until the team starts. */
const kept = new Map<string, Draft>();
export const forgetRunDrafts = () => kept.clear();

const counts = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) + 1 }, (_, i) => ({ value: String(from + i), label: String(from + i) }));
const PROVIDERS: Provider[] = ["Claude", "Codex"];

/** What was pressed is gone from the page: the keyboard goes on from there.
 *  Not when the person went elsewhere meanwhile. */
const goOn = (to: () => HTMLElement | null | undefined) => setTimeout(() => {
  const at = document.activeElement;
  if (!at || at === document.body) to()?.focus();
}, 0);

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
  useEffect(() => {
    goal.current?.focus();
  }, [goal]);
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
  const body = useRef<HTMLDivElement>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const inBody = (mark: string) => body.current?.querySelector<HTMLElement>(`.ux-connect-run-more [${mark}]`);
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
    const here = (pick: RunPick): RunPick => (pick.provider === one ? pick : { provider: one });
    setDraft((d) => ({ ...d, lead: here(d.lead), reviewer: d.reviewer && here(d.reviewer), workers: d.workers.map(here) }));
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
  /** The chats a smaller size took away, by place, while this is open. */
  const before = useRef<RunPick[]>([]);
  const resize = (to: RunSize) => {
    before.current = [...workers, ...before.current.slice(workers.length)];
    change(withSize(draft, to, before.current));
  };
  const setWorkers = (next: RunPick[]) => change({ workers: next });
  const setWorker = (at: number, pick: RunPick) => setWorkers(workers.map((w, i) => (i === at ? pick : w)));
  const chats = chatsOf({ workers, reviewer });
  const extra = Math.min(limits.extra, MAX_CHATS - chats);
  const consent: Draft = { ...draft, reviewer, limits: { ...limits, extra } };
  // Every chat with its menu, wherever that is asked for.
  const picks: { label: string; mark: string; who: string; pick: RunPick; set: (pick: RunPick) => void }[] = [
    { label: "Plans the work", mark: "lead", who: whose("lead"), pick: draft.lead, set: (lead) => change({ lead }) },
    ...workers.map((pick, i) => ({ label: `Chat ${i + 1} that does the work`, mark: `worker-${i + 1}`, who: whose("worker", i), pick, set: (next: RunPick) => setWorker(i, next) })),
    ...(reviewer ? [{ label: "Reviews it", mark: "reviewer", who: whose("reviewer"), pick: reviewer, set: (next: RunPick) => change({ reviewer: next }) }] : []),
  ];
  const { ask, no } = trialsToAsk(tools, picks.map((p) => p.pick.provider));
  const catalog = useModelCatalog();
  // Its menu stays while it is open: the effort comes after the model.
  const [asked, setAsked] = useState<{ mark: string; words: string } | null>(null);
  const wrong = picks.find((p) => p.mark === asked?.mark) ?? picks.find((p) => pickTrouble(catalog, p.pick, p.who));
  const wrongWords = wrong && (asked?.mark === wrong.mark ? asked.words : pickTrouble(catalog, wrong.pick, wrong.who));
  const bytes = new TextEncoder().encode(draft.goal.trim()).length;
  const asks = ask.find((a) => !trials[a.provider]);
  // One question at a time, the one that stops everything first.
  const question: "missing" | "setUp" | "model" | "trial" | "checks" | null = no.length ? "missing" : copies && noCopies ? "setUp"
    : wrong ? "model" : asks ? "trial" : checksOn && checks?.needsOk ? "checks" : null;
  const why = bytes > GOAL_BYTES ? `Too long: ${bytes} of ${GOAL_BYTES} bytes.`
    : wakesReach(consent).to < 1 ? "Too few turns: opening the chats uses almost all of them." : "";
  const size = sizeOf(draft);
  // The other AI sees what the first one misses.
  const other = PROVIDERS.find((p) => usable(p) && !workers.some((w) => w.provider === p)) ?? draft.lead.provider;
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
      <CBtn ref={startButton} tone="accent" data-run="start" disabled={busy || !bytes || !!why || !!question} aria-describedby={question ? `${field}-question` : why ? `${field}-why` : undefined}
        onClick={() => void go()}>{busy ? "Starting…" : "Start team"}</CBtn>
    ),
    body: (
      <div className="ux-connect-run-form" ref={body}>
        <div className="ux-connect-run-goalfield">
          <label htmlFor={`${field}-goal`}>What do you want done?</label>
          <textarea id={`${field}-goal`} data-run="goal" ref={goal} className="ux-card-textarea" rows={3} value={draft.goal} disabled={busy}
            aria-invalid={bytes > GOAL_BYTES || undefined}
            placeholder="Add a search box to the orders page, with tests."
            onChange={(e) => change({ goal: e.target.value })} />
        </div>
        <div className="ux-connect-run-size" data-run="size">
          <Segmented<RunSize | "own"> label="Size" value={size ?? "own"}
            onChange={(v) => { if (v !== "own") resize(v); }}
            options={[{ value: "small", label: "Small" }, { value: "normal", label: "Normal" }, { value: "large", label: "Large" },
              ...(size ? [] : [{ value: "own" as const, label: "Yours" }])]} />
          <span>{reachWords(consent)}</span>
        </div>
        <p className="ux-connect-run-sentence">
          {teamSentence(consent, branch, catalog)}
        </p>
        <div>
          <CBtn data-run="change" aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>Change the team</CBtn>
        </div>
        {open && (
          <div className="ux-connect-run-form ux-connect-run-more" role="group" aria-label="Change the team">
            <Line label="Plans the work" help="Splits what you want into tasks, gives them out and reads the results. It works in the project folder.">
              <div className="ux-connect-picks">{menu(picks[0])}</div>
            </Line>
            <Line label="Does the work" help={`More chats join only if ${draft.lead.provider} asks for them. Each is on the model of the last chat here with the same AI.`}>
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
                <label><Select aria-label="More chats that can join" value={String(extra)} onChange={(v) => limit({ extra: Number(v) })} options={counts(0, Math.min(6, MAX_CHATS - chats)).map((o) => ({ ...o, label: `up to ${o.value} more` }))} /></label>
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
            {question === "model" && wrong && <>
              <p>{wrongWords}</p>
              <div className="ux-connect-picks">{menu(wrong, undefined, (now) => {
                setAsked(now && wrongWords ? { mark: wrong.mark, words: wrongWords } : null);
                // Answered: the next question's own menu, or Start.
                if (!now) goOn(() => body.current?.querySelector<HTMLElement>("[data-run-question] button:not(:disabled)") ?? (startButton.current?.disabled ? goal.current : startButton.current));
              })}</div>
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
