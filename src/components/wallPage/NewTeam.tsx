import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode, type SyntheticEvent } from "react";
import { accountsOf, openLimits } from "../../lib/connectAccounts";
import type { RunConsent, RunPart, RunPick } from "../../lib/connectIpc";
import { asSetIn, labelOf, modelTrouble, modelWords, samePick, vendorOf } from "../../lib/connectModels";
import { agreeParts, readOn, LAUNCHER_TIP, GOAL_BYTES, MAX_CHATS, MAX_WORKERS, n, reachWords, SIZES, withSize, type RunSize } from "../../lib/connectRunView";
import { effortFit, effortOptions, modelSuggestions } from "../../lib/modelCatalog";
import { chatIn, chatName, doesWords, mended, movedWords, refusedWords, runsOn, runsOnWords, teamFrom, toRemember, withProposed, type ProposedTeam, type RunDraft } from "../../lib/newTeam";
import { checksAskWords, joinHelp, missingWords, NOT_SET_UP, RUN_ASKS, RUN_EXAMPLE, SET_UP_IN_SETTINGS, SHARED_FOLDER, trialWords } from "../../lib/runQuestions";
import { useDoctor } from "../../store/doctorStore";
import { loadLastTeam, saveLastTeam } from "../../store/lastTeam";
import { proposalDone } from "../../store/orchestrator";
import { holdWallTop } from "../../store/wallMap";
import { aiMissing } from "../../store/wallResume";
import { openProjectSetUp, useUi } from "../../store/uiStore";
import { ChecksToAllow } from "../connect/ChecksToAllow";
import { Line, MoreChats, RunLimits } from "../connect/RunSheet";
import { GrowingText } from "../connect/GrowingText";
import { goOn, useRunDraft } from "../connect/useRunDraft";
import { Icon, MoreMenu, type MenuItem } from "../ux";
import { StateMark, WallButton, WallFold, WallLines, WallReceives, WallSheet } from "../wall";
import { toSetup, useReadBack } from "./WallBoxNeed";
import { Mapped } from "./useTeamPage";
import "./teamMap.css";
import "./newTeam.css";
import { noCorrection } from "../../lib/noCorrection";

/** What was written and chosen here stays while Plyloft is open, until the
 *  team starts. Not where they work: that is chosen each time. */
const kept = new Map<string, RunDraft>();
/** A proposed team has a place of its own: it never takes the one of what the
 *  person was writing. */
const placeOf = (ws: string, proposed: ProposedTeam | null | undefined) => (proposed ? `${ws} ${proposed.id}` : ws);
export const forgetProposed = (ws: string, proposed: ProposedTeam) => void kept.delete(placeOf(ws, proposed));
/** The one being read when its orchestrator went, with what the person
 *  changed in it: there again, unless they have words of their own. */
export const leftBehind = (ws: string, proposed: ProposedTeam | null | undefined, waiting: string | undefined): ProposedTeam | null =>
  proposed && proposed.id !== waiting && kept.has(placeOf(ws, proposed)) && !kept.get(ws)?.goal.trim() ? proposed : null;
/** Its checks were left out as an answer, for this team only. */
const without = new Set<string>();
export const forgetNewTeams = () => { kept.clear(); without.clear(); };
/** A chat that isn't as it was in the last team, and why: until it is changed. */
const said = new WeakMap<RunPick, string>();
/** The chats as the last team had them, not looked at yet. */
const asBefore = new WeakSet<RunPick>();

/** The ones that are on the other AI only because theirs isn't here now: the
 *  team that is kept has them as they were. */
const movedFrom = new WeakMap<RunPick, RunPick>();
const asItWas = <T extends RunPick | null>(pick: T) => ((pick && movedFrom.get(pick)) ?? pick) as T;

interface NewTeamProps { ws: string; proposed?: ProposedTeam | null; onStart: (consent: RunConsent) => Promise<string | null> }

/** A team before it starts, drawn as its Map will be: one thing to write, and
 *  the team that is there already. Everything else is on the chat it is of. */
export function NewTeam(props: NewTeamProps) {
  const { ws, proposed } = props, place = placeOf(ws, proposed);
  const [first, setFirst] = useState<RunDraft | null>(() => {
    const was = kept.get(place);
    if (!was) return null;
    const now = { ...was, place: "copies" as const };
    kept.set(place, now);
    return now;
  });
  useEffect(() => {
    if (first) return;
    let live = true;
    loadLastTeam(ws).catch(() => null).then((last) => {
      if (!live) return;
      const { draft: before, said: words } = teamFrom(last);
      const draft = proposed ? withProposed(before, proposed) : before;
      if (proposed) kept.set(place, draft);
      for (const [pick, why] of words) said.set(pick, why);
      if (last) for (const pick of [before.lead, ...before.workers, ...(before.reviewer ? [before.reviewer] : [])]) asBefore.add(pick);
      setFirst(draft);
    });
    return () => { live = false; };
  }, [ws, first]);
  return first && <Page {...props} first={first} />;
}

/** Each answer, and Start, takes a press of its own. A key held down, one that
 *  was down before its button came, and the second press of a double click
 *  answer nothing. */
function usePressesOnce() {
  /** What the Enter or Space that is down now was pressed on. Others press
   *  nothing, and a screen reader holds some of them for its own press. */
  const down = useRef<{ on: EventTarget | null } | null>(null);
  useEffect(() => {
    const press = (e: globalThis.KeyboardEvent) => { if (!e.repeat && (e.key === "Enter" || e.key === " ")) down.current = { on: e.target }; };
    // Space presses as it comes up, after this.
    const up = () => setTimeout(() => { down.current = null; }, 0);
    const gone = () => { down.current = null; };
    window.addEventListener("keydown", press, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", gone);
    return () => {
      window.removeEventListener("keydown", press, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", gone);
    };
  }, []);
  const no = (e: SyntheticEvent) => { e.preventDefault(); e.stopPropagation(); };
  return {
    onKeyDownCapture: (e: KeyboardEvent) => {
      if (e.repeat && (e.key === "Enter" || e.key === " ") && (e.target as Element).closest("button")) no(e);
    },
    onClickCapture: (e: MouseEvent) => {
      const button = (e.target as Element).closest("button");
      if (!button) return;
      // 0: from the keyboard, or from a screen reader, which has no key down.
      if (e.detail === 0 ? down.current && down.current.on !== button : e.detail > 1 && button.closest('[data-run-question], [data-run="start"]')) no(e);
      // It has had its press, also if the next question draws the same button.
      else if (down.current) down.current.on = null;
    },
  };
}

const FROM_ORCHESTRATOR = "Your orchestrator wrote the goal and the tasks. Read them and change what you want before you start.";
const GIVES_OUT = "Gives out these tasks, and adds one if the goal needs it";
/** What somebody else wrote is as tall as it is: nothing of it is below an edge. */
const WHOLE = "wall-new-text wall-new-whole";
const NO_TASK = "The planner decides what it does";

const NAMES: Record<RunSize, string> = { small: "Small", normal: "Normal", large: "Large" };

function Page({ ws, proposed, onStart, first }: NewTeamProps & { first: RunDraft }) {
  const field = useId(), place = placeOf(ws, proposed);
  const page = useRef<HTMLElement>(null);
  const goal = useRef<HTMLTextAreaElement>(null);
  const env = useDoctor((s) => s.env);
  // Named as the tiles were then: a chat taken away later changes no name.
  const startAs = async (consent: RunConsent) => {
    const refused = await onStart(consent);
    return refused && refusedWords(refused, consent.workers.length > 1);
  };
  const it = useRunDraft({ ws, onStart: startAs, first, drafts: kept, keep: place, nameOf: chatIn, onMoved: (part, from, to) => {
    movedFrom.set(to, asItWas(from));
    said.set(to, movedWords(part, aiMissing(from.provider === "Codex" ? "codex" : "claude", env), from.provider, to.provider));
  }, onStarted: (draft) => {
    saveLastTeam(ws, toRemember({ ...draft, lead: asItWas(draft.lead), workers: draft.workers.map(asItWas), reviewer: asItWas(draft.reviewer), checks: draft.checks || without.has(place) }));
    without.delete(place);
    if (proposed) void proposalDone(ws, proposed.id);
    // Its Map is in this place now.
    goOn(() => document.querySelector<HTMLElement>('.wall-page-bar [role="tab"][aria-selected="true"]'));
  } });
  const { draft, setDraft, change, usable, start, branch, setUp, setUpHere, checks, scripts, others, copies, checksOn, accounts, catalog, consent, workers, reviewer, chats, extra, size, resize, before,
    setWorkers, setAll, other, picks, question, no, launchers, asks, setTrials, trials, wrong, account, wrongWords, anyway, setAnyway, bytes, why, go, busy, error } = it;
  const [limitsOpen, setLimitsOpen] = useState(false);
  const [efforts, setEfforts] = useState<string | null>(null);
  useEffect(() => goal.current?.focus(), []);

  // An account or a model of the last team can be gone. Said on that chat,
  // once it is known, and before anything asks about it.
  useLayoutEffect(() => {
    const now = (pick: RunPick): RunPick => {
      const it = asBefore.has(pick) ? mended(catalog, accounts.rows, pick) : null;
      if (!it) return pick;
      asBefore.add(it.pick);
      said.set(it.pick, [said.get(pick), it.said].filter(Boolean).join(" "));
      return it.pick;
    };
    const next = { lead: now(draft.lead), workers: draft.workers.map(now), reviewer: draft.reviewer && now(draft.reviewer) };
    if (next.lead !== draft.lead || next.reviewer !== draft.reviewer || next.workers.some((w, i) => w !== draft.workers[i])) setDraft((d) => ({ ...d, ...next }));
  }, [catalog, accounts.rows, draft]);

  const [details, setDetails] = useState(false);
  const inPage = (what: string) => page.current?.querySelector<HTMLElement>(what);
  /** To the words of the next question, or of what is agreed: never to a
   *  button, which the same key would press before they are read. */
  const answered = () => goOn(() => inPage("[data-run-question]") ?? (goal.current?.value.trim() ? inPage('[data-run="agree"]') : goal.current));
  const pressesOnce = usePressesOnce();
  const toChat = (mark: string) => goOn(() => inPage(`[data-run-pick="${mark}"]`) ?? inPage('[data-run="add-reviewer"]'));

  // The chat a question is about has it on its tile; the others are over Start.
  const asked = question === "missing" ? picks.find((p) => no.includes(p.pick.provider)) : question === "model" ? wrong : undefined;
  const about = asked && (question === "missing" ? missingWords(no, "Choose the other AI here.") : wrongWords);
  const wrongModel = asked && question === "model" ? modelTrouble(catalog, asked.pick) : null;
  const another = question === "missing" ? "AI" : wrongModel ?? (asked && accountsOf(accounts.rows, asked.pick.provider).length < 2 ? "AI" : "account");

  /** The chat that asks for all the ones on an AI that is signed out. */
  const signedOut = question === "model" && !wrongModel && account?.why === "signedOut" && !account.row ? asked?.mark : undefined;
  useReadBack(signedOut ? "signIn" : null);

  const menuOf = (part: RunPart, at: number, { mark, pick, set }: (typeof picks)[number]): MenuItem[] => {
    const v = vendorOf(pick.provider);
    if (efforts === mark && pick.model) return [
      { label: "Back", stays: true, onSelect: () => setEfforts(null) },
      { heading: "Effort" },
      ...effortOptions(catalog, v, pick.model, pick.effort, [{ value: "", label: asSetIn(pick.provider) }]).map((o): MenuItem => ({
        label: o.label, checked: (pick.effort ?? "") === o.value, onSelect: () => set({ ...pick, effort: o.value || undefined }),
      })),
    ];
    const model = (id?: string): MenuItem => ({
      label: id ? labelOf(catalog, pick.provider, id) : asSetIn(pick.provider), checked: (pick.model ?? "") === (id ?? ""),
      onSelect: () => {
        const { model: _, effort, ...rest } = pick;
        set({ ...rest, ...(id ? { model: id } : {}), ...(id && effort && effortFit(catalog, v, id, effort) === "ok" ? { effort } : {}) });
      },
    });
    return [
      { heading: "Runs on" },
      ...runsOn(accounts.rows, accounts.limits, usable, pick).map((o): MenuItem => ({ label: o.label, checked: o.on, hint: o.hint, disabled: o.off, onSelect: () => (signedOut === mark && o.pick.provider !== pick.provider ? setAll(o.pick) : set(o.pick)) })),
      { heading: "Model" },
      model(), ...modelSuggestions(catalog, v).map((m) => model(m.value)),
      ...(pick.model ? ["divider" as const, { label: "Effort", value: pick.effort ?? "As you set it", stays: true, onSelect: () => setEfforts(mark) }] : []),
      ...(part === "worker" && workers.some((w) => !samePick(w, pick)) ? ["divider" as const, { label: "Use it for every chat that does the work", onSelect: () => setWorkers(workers.map((_, i) => (i === at ? draft.workers[at] : { ...pick }))) }] : []),
      ...(part === "worker" && workers.length > 1 ? ["divider" as const, { label: "Remove this chat", onSelect: () => {
        before.current = [];
        change({ workers: draft.workers.filter((_, i) => i !== at), ...(draft.tasks ? { tasks: draft.tasks.filter((_, i) => i !== at) } : {}) });
        toChat(`worker-${Math.min(at + 1, workers.length - 1)}`);
      } }] : []),
      ...(part === "reviewer" ? ["divider" as const, { label: "Go without a reviewer", onSelect: () => { change({ reviewer: null }); toChat("reviewer"); } }] : []),
    ];
  };

  const tile = (part: RunPart, at: number, style: CSSProperties) => {
    const chat = picks[part === "lead" ? 0 : part === "reviewer" ? picks.length - 1 : at + 1];
    const { mark, pick } = chat, name = chatName(part, at, workers.length > 1), its = asked?.mark === mark;
    const own = part === "lead" ? draft.lead : part === "reviewer" ? draft.reviewer : draft.workers[at];
    // The chats copied from one that was changed weren't in the last team.
    const note = own && (part !== "worker" || draft.workers.indexOf(own) === at) ? said.get(own) : undefined;
    const on = runsOnWords(accounts.rows, pick);
    const chooses = (look: "main" | "quiet", words: ReactNode, name_?: string) => (
      <MoreMenu label={`${name}: what it runs on`} items={menuOf(part, at, chat)} disabled={busy} page={efforts === mark ? "effort" : "chat"}
        onOpen={() => setEfforts(look === "main" && wrongModel === "effort" ? mark : null)}
        trigger={({ ref, props }) => <WallButton look={look} ref={ref} aria-label={name_} data-run-pick={mark} {...props}>{words}</WallButton>} />
    );
    return (
      <article className="wall-map-tile" data-map-tile={mark} data-waits={its || undefined} style={style} aria-labelledby={`${field}-${mark}`}>
        <div className="wall-new-head">
          <StateMark state={its ? "needs-you" : "quiet"} />
          <h3 id={`${field}-${mark}`}>{name}</h3>
          {its ? <span className="wall-new-on">{on}</span> : chooses("quiet", <><span className="wall-new-on">{on}</span><Icon name="expand" size="sm" /></>, `${name}: ${on}`)}
        </div>
        <p className="wall-new-does">{draft.tasks && part === "lead" ? [GIVES_OUT, modelWords(catalog, pick)].filter(Boolean).join(" · ") : doesWords(part, draft, branch, catalog, pick)}</p>
        {draft.tasks && part === "worker" && <GrowingText data-new-team-goal="" className={`${WHOLE} wall-new-task`} aria-label={`${name}: its task`} value={draft.tasks[at] ?? ""} placeholder={NO_TASK} disabled={busy}
          onChange={(task) => { const tasks = [...draft.tasks!]; while (tasks.length < at) tasks.push(""); tasks[at] = task; change({ tasks }); }} />}
        {note && !its && <p className="wall-new-does" role="status">{note}</p>}
        {its && <div className="wall-new-asks" id={`${field}-question`} role="group" tabIndex={-1} aria-label="One thing first" data-run-question={question}>
          {question === "missing" && launchers.map((words) => <p key={words} title={LAUNCHER_TIP}>{words}</p>)}
          <p>{about}</p>
          <div className="wall-map-acts">
            {(["Claude", "Codex"] as const).some(usable) && chooses("main", `Choose another ${another}`)}
            {question === "model" && !wrongModel && account?.why === "limit" && <WallButton data-run="anyway" onClick={() => { setAnyway(new Set([...anyway, account.key])); answered(); }}>Use it anyway</WallButton>}
            {question === "model" && !wrongModel && account?.why === "signedOut" && <WallButton onClick={() => (account.row ? useUi.getState().openSettingsSection("claude-codex", { row: account.row }) : toSetup("codex", "sign-in"))}>{account.row ? "Open Settings" : "Sign in"}</WallButton>}
          </div>
        </div>}
      </article>
    );
  };
  // A question answered on its tile leaves the keyboard nowhere.
  const askedNow = asked?.mark;
  const askedWas = useRef(askedNow);
  useEffect(() => {
    if (askedWas.current && askedWas.current !== askedNow) answered();
    askedWas.current = askedNow;
  }, [askedNow]);

  const sizes: MenuItem[] = (Object.keys(SIZES) as RunSize[]).map((s) => ({ label: NAMES[s], checked: size === s, hint: reachWords(withSize(consent, s)), onSelect: () => resize(s) }));
  const more = workers.length < MAX_WORKERS && chats < MAX_CHATS;
  const agreed = agreeParts({ ...consent, checks: checksOn }), says = agreed.says.join(" ");
  const trunk = (i: number) => ({ "data-up": i > 0 || undefined, "data-down": i < workers.length - 1 || undefined });
  const two = "1 / span 2";
  return (
    <section className="wall-map wall-new" aria-label="New team" ref={page} {...pressesOnce}>
      <div className="wall-map-top">
        <div>
          <label className="wall-new-goal"><span>{RUN_ASKS}</span>
            {proposed ? <GrowingText field={goal} className={WHOLE} data-run="goal" data-new-team-goal="" value={draft.goal} disabled={busy} placeholder={RUN_EXAMPLE}
              aria-invalid={bytes > GOAL_BYTES || undefined} aria-describedby={why ? `${field}-why` : undefined} onChange={(goal) => change({ goal })} />
              : <textarea {...noCorrection} ref={goal} data-run="goal" data-new-team-goal="" className="wall-new-text" rows={3} value={draft.goal} disabled={busy} placeholder={RUN_EXAMPLE}
              aria-invalid={bytes > GOAL_BYTES || undefined} aria-describedby={why ? `${field}-why` : undefined} onChange={(e) => change({ goal: e.target.value })} />}
          </label>
          {why && <p id={`${field}-why`} role="status">{why}</p>}
          {proposed && <p>{FROM_ORCHESTRATOR}</p>}
        </div>
      </div>
      <div className="wall-map-lanes" data-checked="">
        {tile("lead", 0, { gridRow: two, gridColumn: 1 })}
        <ul aria-label="Chats that do the work">
          {workers.map((_, i) => (
            <li key={i}>
              <span className="wall-map-line" data-side="left" {...trunk(i)} style={{ gridRow: i + 1, gridColumn: 2 }} aria-hidden="true" />
              {tile("worker", i, { gridRow: i + 1, gridColumn: 3 })}
              {reviewer && <span className="wall-map-line" data-side="right" {...trunk(i)} style={{ gridRow: i + 1, gridColumn: 4 }} aria-hidden="true" />}
            </li>
          ))}
        </ul>
        <div className="wall-new-add" style={{ gridRow: workers.length + 1, gridColumn: 3 }}>
          {more && <WallButton look="quiet" data-run="add-worker" disabled={busy} onClick={() => change({ workers: [...draft.workers, { ...draft.workers[workers.length - 1] }], ...(draft.tasks ? { tasks: draft.tasks.slice(0, workers.length) } : {}) })}>Add a chat</WallButton>}
          {extra > 0 && <span>{`Up to ${extra} more can join if the planner asks.`}</span>}
        </div>
        {reviewer ? tile("reviewer", 0, { gridRow: two, gridColumn: 5 }) : (
          <div className="wall-new-add" style={{ gridRow: two, gridColumn: 5 }}>
            <WallButton data-run="add-reviewer" disabled={busy || !copies} onClick={() => { change({ reviewer: { provider: other } }); toChat("reviewer"); }}>Add a reviewer</WallButton>
            <span>{copies ? "Nobody reviews it." : "Only when each chat has its own copy."}</span>
          </div>
        )}
      </div>
      <div className="wall-new-foot">
        {question && !asked && <div key={`${question} ${asks?.provider}`} className="wall-new-asks" id={`${field}-question`} role="group" tabIndex={-1} aria-label="One thing first" data-run-question={question}>
          {question === "setUp" && <>
            <p role="status">{start?.gone ?? (setUp === "no" ? SET_UP_IN_SETTINGS : NOT_SET_UP)}</p>
            <div className="wall-map-acts">
              {start?.gone || setUp === "no" ? <WallButton look="main" onClick={() => openProjectSetUp(ws)}>Open Settings</WallButton>
                : <WallButton look="main" disabled={setUp === "busy"} onClick={() => void setUpHere()}>{setUp === "busy" ? "Setting up…" : "Set up the project"}</WallButton>}
              <WallButton disabled={setUp === "busy"} onClick={() => { change({ place: "project" }); answered(); }}>Use the project folder</WallButton>
            </div>
          </>}
          {question === "trial" && asks && <>
            <p>{trialWords(asks.provider, asks.version)}</p>
            <div className="wall-map-acts"><WallButton look="main" data-run={`trial-${asks.provider}`} onClick={() => { setTrials({ ...trials, [asks.provider]: { version: asks.version, newer: false } }); answered(); }}>Use it in this team</WallButton></div>
          </>}
          {question === "checks" && checks && <>
            <p>{checksAskWords(others)}</p>
            <Mapped><ChecksToAllow ws={ws} checks={checks} onAllowed={answered} press={(its) => (
              <span className="wall-new-two">
                <WallButton look="main" {...its} />
                <WallButton disabled={its.disabled} onClick={() => { without.add(place); change({ checks: false }); answered(); }}>Go without checks</WallButton>
              </span>
            )} /></Mapped>
          </>}
        </div>}
        <div className="wall-new-size">
          <MoreMenu label="Size" items={sizes} disabled={busy} trigger={({ ref, props }) => <WallButton ref={ref} data-run="size" aria-label={`Size: ${size ? NAMES[size] : "Yours"}`} {...props}>{size ? NAMES[size] : "Yours"} <Icon name="expand" size="sm" /></WallButton>} />
          <span>{reachWords(consent)}</span>
          <WallButton look="quiet" disabled={busy} data-run="limits" onClick={() => setLimitsOpen(true)}>Change limits and checks…</WallButton>
        </div>
        {!copies && <p>{SHARED_FOLDER}</p>}
        {copies && scripts.length > 0 && !checksOn && <p>No checks run after a task.</p>}
        {copies && !question && !!start?.projectChanged && <p>{n(start.projectChanged, "file")} you haven’t committed won’t be in the copies.</p>}
        {question !== "missing" && launchers.map((words) => <p key={words} role="status" title={LAUNCHER_TIP}>{words}</p>)}
        {!question && openLimits(accounts.rows, accounts.limits, picks).map((words) => <p key={words} role="status">{words}</p>)}
        <div className="wall-new-go">
          <div className="wall-new-agree" id={`${field}-agree`} data-run="agree" tabIndex={-1}>
            <p>{says}</p>
            <WallReceives rows={agreed.receives} />
            <WallFold label="Details" open={details} onToggle={() => setDetails(!details)} />
            {details && <div className="wall-new-more" role="group" aria-label="Details" tabIndex={0}><WallLines lines={agreed.more} /></div>}
          </div>
          <WallButton look={question ? "plain" : "main"} data-run="start" disabled={busy || !bytes || !!why || !!question} aria-describedby={question ? `${field}-question` : `${field}-agree`} onClick={() => { holdWallTop(ws, inPage(".wall-map-top")?.offsetHeight ?? 0); void go(answered, readOn(says)); }}>{busy ? "Starting…" : "Start team"}</WallButton>
        </div>
        {error && <p role="alert">{error}</p>}
      </div>
      {limitsOpen && (
        <WallSheet title="Limits and checks" onClose={() => setLimitsOpen(false)} actions={<WallButton onClick={() => setLimitsOpen(false)}>Close</WallButton>}>
          <div className="wall-new-limits">
            <Line label="More chats" help={joinHelp(draft.lead.provider, (accounts.rows?.length ?? 0) > 1)}><MoreChats it={it} /></Line>
            <RunLimits it={{ ...it, change: (next) => { if ("checks" in next) without.delete(place); change(next); } }} />
          </div>
        </WallSheet>
      )}
    </section>
  );
}
