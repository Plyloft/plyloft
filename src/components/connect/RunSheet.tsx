import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { copyStartPoint } from "../../ipc";
import { copyBranch } from "../../lib/areaPicker";
import type { CopyStartPoint } from "../../lib/copies";
import type { Provider, RunConsent, RunPlace, RunTrials } from "../../lib/connectIpc";
import { chatsOf, COMPANY, GOAL_BYTES, MAX_CHATS, MAX_WORKERS, n, PROGRAM, trialsToAsk, wakesReach, wakesWords } from "../../lib/connectRunView";
import { stepWords } from "../../lib/checksConsent";
import { machineWords } from "../../lib/platform";
import { useAreasView, useCurrentArea } from "../../store/areaStore";
import { openProjectSetUp } from "../../store/uiStore";
import { CBtn, CheckLine, Segmented, Select, Sheet } from "../ux";
import { ChecksToAllow, notScriptsOf, scriptsOf, useProjectChecks } from "./ChecksToAllow";
import { TrialLines, useRunTools } from "./RunStatus";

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

function Line({ label, hint, children, id }: { label: string; hint?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <div className="ux-connect-run-field">
      {id ? <label htmlFor={id}>{label}</label> : <span>{label}</span>}
      <div>{children}{hint && <p className="ux-connect-panel-hint">{hint}</p>}</div>
    </div>
  );
}

/** One consent for a whole team. Everything it allows is on it, and what most
 *  people never change is behind one line that says its values. */
export function RunSheet({ ws, onStart, onClose }: {
  ws: string;
  /** Null, or why it didn't start. */
  onStart: (consent: RunConsent) => Promise<string | null>;
  onClose: () => void;
}) {
  const field = useId();
  const goal = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState<Draft>(() => kept.get(ws) ?? FIRST);
  const [trials, setTrials] = useState<RunTrials>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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

  const areas = useAreasView(ws);
  const target = copyBranch(areas, useCurrentArea(ws)?.id ?? null);
  const [start, setStart] = useState<CopyStartPoint | null | undefined>();
  useEffect(() => {
    let live = true;
    setStart(undefined);
    copyStartPoint(ws, target).then((s) => live && setStart(s)).catch(() => live && setStart(null));
    return () => { live = false; };
  }, [ws, target]);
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
  const why = !bytes ? "Write what the team should do."
    : bytes > GOAL_BYTES ? "Shorten what the team should do."
    : all < 1 ? "Choose at least one chat that does the work."
    : no.length ? `${no.map((p) => PROGRAM[p]).join(" and ")} can’t join a team now.`
    : ask.some((a) => !trials[a.provider]) ? "Tick the version that hasn’t been proved, or choose the other AI."
    : copies && noCopies ? "Set the project up first, or choose the project folder."
    : wakesReach(consent).to < 1 ? "Choose more wakes: opening the chats uses almost all of them."
    : "";
  const providerOptions = PROVIDERS.map((p) => ({ value: p, label: p, disabled: !usable(p) }));
  const summary = [
    n(limits.wakes, "wake"), n(limits.hours, "hour"), extra ? `up to ${n(extra, "more chat")}` : "no more chats", n(limits.rounds, "fix round"),
  ].join(", ");

  const go = async () => {
    if (busy || why) return;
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
    onClose();
  };

  return (
    <Sheet
      title="Start a team" asIs
      lede="You say what you want done. One chat splits it into tasks, others do them, and Plyloft opens the chats, passes the work along and stops at your limits."
      onClose={onClose} canDismiss={!busy} initialFocusRef={goal}
      footNote={<span id={`${field}-why`} role="status">{why || `Opens ${n(chats, "chat")}. Stop is always there.`}</span>}
      actions={<>
        <CBtn disabled={busy} onClick={onClose}>Cancel</CBtn>
        <CBtn tone="strong" disabled={busy || !!why} aria-describedby={`${field}-why`} onClick={() => void go()}>{busy ? "Starting…" : "Start team"}</CBtn>
      </>}
    >
      <div className="ux-connect-run-form">
        <div className="ux-connect-run-goalfield">
          <label htmlFor={`${field}-goal`}>What should the team do?</label>
          <textarea id={`${field}-goal`} ref={goal} className="ux-card-textarea" rows={4} value={draft.goal} disabled={busy}
            aria-invalid={bytes > GOAL_BYTES || undefined}
            placeholder="e.g. Add a search box to the orders page, with tests. Keep the page as fast as it is."
            onChange={(e) => change({ goal: e.target.value })} />
          {bytes > GOAL_BYTES && <p role="alert">Too long: {bytes} of {GOAL_BYTES} bytes.</p>}
        </div>
        <Line label="Orchestrator" hint="It splits the goal into tasks and reads the reports. It works in the project folder.">
          <Segmented<Provider> label="Orchestrator" value={draft.lead} onChange={(lead) => change({ lead })} options={providerOptions} />
        </Line>
        <Line label="Chats that do the work">
          <span className="ux-connect-run-counts">
            {([["claude", "Claude"], ["codex", "Codex"]] as const).map(([key, p]) => (
              <label key={key}>{p}
                <Select aria-label={`${p} chats that do the work`} value={String(workers[key])} disabled={busy || !usable(p)}
                  options={counts(0, MAX_WORKERS - (all - workers[key]))}
                  onChange={(v) => change({ workers: { ...workers, [key]: Number(v) } })} />
              </label>
            ))}
          </span>
        </Line>
        <Line label="Reviewer" hint={reviewer
          ? `Reads the changes of each finished task, so ${COMPANY[reviewer]} receives them.`
          : !copies ? "Only with a copy of the project each: in one folder Plyloft can’t tell whose changes they are."
          : "Nobody reads the changes before the orchestrator hears that a task is done."}>
          <Segmented label="Reviewer" value={reviewer ?? "None"} onChange={(v) => change({ reviewer: v === "None" ? null : v as Provider })}
            options={[...providerOptions.map((o) => ({ ...o, disabled: o.disabled || !copies })), { value: "None", label: "None" }]} />
        </Line>
        <Line label="Where they work" hint={copies
          ? noCopies ? (start?.gone ?? "This project has no branch to start a copy from yet.")
            : `Each copy starts from ${branch ?? "the branch your cards start from"}, without changes you haven’t committed. The chats don’t see each other’s work until you merge it.`
          : "They all change the files you have open now, on the branch you are on, and can overwrite each other’s work and yours. Plyloft doesn’t check or review the work there."}>
          <Segmented<RunPlace> label="Where they work" value={draft.place} onChange={(place) => change({ place })}
            options={[{ value: "copies", label: "A copy of the project each" }, { value: "project", label: "The project folder" }]} />
          {copies && noCopies && <CBtn onClick={() => { onClose(); openProjectSetUp(ws); }}>Set up the project</CBtn>}
        </Line>
        {copies && (scripts.length > 0 || others.length > 0 || checks) && (
          <Line label="Checks">
            {scripts.length ? <>
              <CheckLine checked={draft.checks} disabled={busy} onChange={(on) => change({ checks: on })}
                hint={machineWords("They run the project’s code as the chats changed it, on this Mac and without asking you again. If a task changes the check scripts, Plyloft asks first. It can’t see changes in what they start, such as tests.")}>
                Run the project’s checks after each task: {scripts.map(stepWords).join(", ")}
              </CheckLine>
              {others.length > 0 && <p className="ux-connect-panel-hint">Not run by a team: {others.map((s) => s.text).join(", ")}.</p>}
              {draft.checks && checks?.needsOk && <ChecksToAllow ws={ws} checks={checks} />}
              {draft.checks && checks?.needsOk && <p className="ux-connect-panel-hint">You can start without it: then the checks aren’t run.</p>}
            </> : <p className="ux-connect-panel-hint">{others.length
              ? `This project has only checks that Claude runs (${others.map((s) => s.text).join(", ")}). A team doesn’t run those.`
              : "This project has no checks yet, so nothing is run after a task."}</p>}
          </Line>
        )}
        <TrialLines ask={ask} given={trials} onChange={setTrials} />
        <details className="ux-connect-panel-help ux-connect-run-more">
          <summary>Limits · {summary}</summary>
          <div className="ux-connect-run-form">
            <Line label="Wakes" id={`${field}-wakes`} hint={<>A wake is Plyloft starting a chat’s turn, and each turn uses your plan. {wakesWords(consent)}</>}>
              <Select id={`${field}-wakes`} value={String(limits.wakes)} onChange={(v) => limit({ wakes: Number(v) })} options={[10, 20, 40].map((v) => ({ value: String(v), label: String(v) }))} />
            </Line>
            <Line label="For" id={`${field}-hours`} hint="A turn already going has no time limit: when the time is over, or you press Stop, its chat finishes it.">
              <Select id={`${field}-hours`} value={String(limits.hours)} onChange={(v) => limit({ hours: Number(v) })} options={[2, 4, 8, 12].map((v) => ({ value: String(v), label: `${v} hours` }))} />
            </Line>
            <Line label="More chats" id={`${field}-extra`} hint="How many the orchestrator may ask for later, of the kinds above. Plyloft opens them.">
              <Select id={`${field}-extra`} value={String(extra)} onChange={(v) => limit({ extra: Number(v) })} options={counts(0, Math.min(6, MAX_CHATS - chats))} />
            </Line>
            <Line label="Fix rounds" id={`${field}-rounds`} hint="How often a task goes back to its chat when the checks fail or the review finds something. Then the orchestrator hears of it as it is.">
              <Select id={`${field}-rounds`} value={String(limits.rounds)} onChange={(v) => limit({ rounds: Number(v) })} options={counts(1, 3)} />
            </Line>
          </div>
        </details>
        <p className="ux-connect-panel-hint">
          Claude and Codex still ask you for permissions, folder trust and sign-ins, and a chat waits until you answer. Keep Plyloft open and the computer awake. Nothing is merged, pushed or published.
        </p>
        {error && <p role="alert">{error}</p>}
      </div>
    </Sheet>
  );
}
