import { useEffect, useRef, useState } from "react";
import type { Provider, ResumePick, RunAction, RunPick, RunSlot, RunTrials, TeamRun } from "../../lib/connectIpc";
import { accountsOf, accountTrouble, hasTerminal, isAstray, isRemoved, lastRun, openAtLimit, openLimits, whereItRuns, type AccountTrouble } from "../../lib/connectAccounts";
import { pickTrouble, samePick, whose } from "../../lib/connectModels";
import { connectRunTools, resumeRun, type RunTools } from "../../lib/connectRunIpc";
import { comesBack, lasts, moreFor, moreWords, msLeft, n, PROGRAM, runLine, runState, trialsToAsk, wakesLeft } from "../../lib/connectRunView";
import { terminalSessionsHistoryAll, type TerminalHistorySession } from "../../ipc";
import { MAIN_ACCOUNT_ID } from "../../lib/claudeAccountNames";
import { continueOnHasConversation } from "../../lib/claudeAccountsIpc";
import { moveClosedConversation } from "../../store/continueOnActions";
import { useTeamAccounts } from "../../store/teamAccounts";
import { machineWords } from "../../lib/platform";
import { useUi } from "../../store/uiStore";
import { useModelCatalog } from "../../store/modelCatalogStore";
import { CBtn, CheckLine, Sheet } from "../ux";
import { ModelPick } from "./ModelPick";
import { RunCopies } from "./RunCopies";

/** The versions installed now, read again each time `on` turns true. Null:
 *  not known. The second sets what a later reading said. */
export function useRunTools(on: boolean): [RunTools | null, (now: RunTools) => void] {
  const [tools, setTools] = useState<RunTools | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    connectRunTools().then((t) => { if (live) setTools(t ?? null); }).catch(() => {});
    return () => { live = false; };
  }, [on]);
  return [tools, setTools];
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

type Records = readonly TerminalHistorySession[] | null;
const RETRY_MS = 3000;
const NOT_READ = "Plyloft couldn’t read where this team’s chats are. Try again in a moment.";
/** The conversations of a paused team in Terminals' record: it knows a later
 *  Continue on. Null until it was read, which is tried until it goes through. */
function useRecords(run: TeamRun, paused: boolean): { records: Records; readNow: () => Promise<Records> } {
  const [records, setRecords] = useState<Records>(null);
  const readNow = async () => {
    const all = await terminalSessionsHistoryAll().catch(() => null);
    if (all?.sessions) setRecords(all.sessions);
    return all?.sessions ?? null;
  };
  // Again when the team says something else of one of them.
  const of = paused ? run.slots.filter((s) => s.provider === "Claude" && s.conversation).map((s) => [s.conversation, s.account, s.state, s.pty].join()).join(" ") : "";
  useEffect(() => {
    if (!of) return;
    let live = true;
    let timer: number | undefined;
    const read = async () => {
      if (live && !(await readNow()) && live) timer = window.setTimeout(() => void read(), RETRY_MS);
    };
    void read();
    return () => { live = false; window.clearTimeout(timer); };
  }, [of]);
  return { records, readNow };
}
const Upper = (words: string) => words.replace(/^./, (c) => c.toUpperCase());

/** Resume, with what it needs first. `again`: the person asked to go on with a
 *  team that is over. */
export function useResume(run: TeamRun, act: Act, again = false) {
  const paused = run.state === "paused" || (again && run.state === "finished");
  const [tools] = useRunTools(paused);
  const [given, setGiven] = useState<RunTrials>({});
  const [busy, setBusy] = useState(false);
  const { ask, no } = trialsToAsk(tools, run.slots.filter((s) => s.why !== "skipped").map((s) => s.provider), run.trials);
  // The chats Resume opens again whose model or account can't be used now.
  // The conversation stays, so the AI does too.
  const catalog = useModelCatalog();
  const { rows, limits } = useTeamAccounts(paused);
  const { records, readNow } = useRecords(run, paused);
  const [chosen, setChosen] = useState<Record<string, RunPick>>({});
  const [anyway, setAnyway] = useState<ReadonlySet<string>>(new Set());
  const [refused, setRefused] = useState("");
  // Whether an account that can't be used took the conversation with it.
  const [gone, setGone] = useState<Record<string, "yes" | "no" | "unknown">>({});
  const box = useRef<HTMLButtonElement>(null);
  const workers = run.slots.filter((s) => s.part === "worker");
  const whoIs = (s: RunSlot) => whose(s.part, workers.indexOf(s));
  // One whose terminal is open keeps what it started with: nothing to choose.
  const back = !paused ? [] : run.slots.filter((s) => !s.chat && !hasTerminal(s) && comesBack(s));
  const lostIn = (from: Records) => back.flatMap((slot) => {
    const who = whoIs(slot);
    const record = lastRun(from, slot.conversation);
    const at = whereItRuns(slot, record);
    const now: RunPick = { ...pickOf(slot), ...(at ? { account: at } : {}) };
    const astray = isAstray(record) && !isRemoved(rows, now);
    const judge = (pick: RunPick): { words: string; account: AccountTrouble | null } | null => {
      const model = pickTrouble(catalog, pick, who);
      if (model) return { words: model, account: null };
      const account = astray && pick.account === at
        ? { why: "astray" as const, key: "", words: "Plyloft can’t find this chat’s conversation on the account it last ran on. Choose another account." }
        : accountTrouble(rows, limits, pick, who, null, anyway);
      return account && { words: account.words, account };
    };
    const first = judge(now);
    const pick = chosen[slot.slot] ?? now;
    const still = judge(pick);
    // A choice made stays in sight until the team took it.
    if (!first && samePick(pick, now)) return [];
    return [{ slot, who, words: (still ?? first)?.words, account: still?.account ?? null, pick, open: !!still, at, record, astray, removed: isRemoved(rows, now) }];
  });
  type Lost = ReturnType<typeof lostIn>[number];
  const lost = lostIn(records);
  const hasStill = async ({ slot, record, at }: Lost): Promise<"yes" | "no" | "unknown"> => {
    const has = !record ? false : await continueOnHasConversation({ workspaceId: record.workspaceId, cwd: record.cwd, ptyId: null, conversationId: slot.conversation!, from: at, to: null }).catch(() => null);
    const is = has === false ? "yes" : has ? "no" : "unknown";
    setGone((g) => ({ ...g, [slot.slot]: is }));
    return is;
  };
  const asks = lost.filter((l) => l.removed && l.slot.conversation && records);
  const asked = asks.map((l) => l.slot.slot).join(" ");
  useEffect(() => { asks.forEach((l) => void hasStill(l)); }, [asked]);
  const open = !paused ? [] : run.slots.filter(hasTerminal);
  const said = [...open.flatMap((s) => openAtLimit(rows, limits, s, whoIs(s)) ?? []),
    ...openLimits(rows, limits, back.map((s) => ({ pick: { ...s, account: whereItRuns(s, lastRun(records, s.conversation)) }, who: whoIs(s) })))];

  /** The choices as the team takes them, each conversation moved first the
   *  way Continue on moves it. Null: one wasn't, and nothing is resumed. */
  const moved = async (all: Lost[]): Promise<Record<string, ResumePick> | null> => {
    const out: Record<string, ResumePick> = {};
    const no = (l: Lost, words: string) => {
      setRefused(`${Upper(l.who)}: ${words}`);
      return null;
    };
    for (const l of all) {
      const { slot, pick, at, record } = l;
      const { account, ...rest } = pick;
      if (!account || account === at) {
        out[slot.slot] = rest;
        continue;
      }
      if (!slot.conversation) {
        out[slot.slot] = { ...rest, account };
        continue;
      }
      const is = !l.removed ? "no" : gone[slot.slot] === "yes" ? "yes" : await hasStill(l);
      if (is === "yes") {
        out[slot.slot] = { ...rest, account, fresh: true };
        continue;
      }
      if (is === "unknown") return no(l, "Plyloft couldn’t check whether its conversation is still there. Try again, or start a new one.");
      const to = accountsOf(rows, "Claude").find((a) => a.id === account);
      if (!record || !to) {
        setRefused(NOT_READ);
        return null;
      }
      const done = await moveClosedConversation({ workspaceId: record.workspaceId, cwd: record.cwd, conversationId: slot.conversation, from: l.astray && (record.resumeAccount ?? MAIN_ACCOUNT_ID) !== account ? record.resumeAccount ?? null : at }, { account, name: to.name }, rows ?? []);
      if (done !== true) return done ? no(l, done) : null;
      out[slot.slot] = { ...rest, account };
    }
    return out;
  };
  const press = async () => {
    setRefused("");
    // The person can have moved one since: what is true now decides.
    const reads = back.some((s) => s.provider === "Claude" && s.conversation);
    const from = reads ? await readNow() : records;
    if (reads && !from && ((rows?.length ?? 0) > 1 || lost.length)) return setRefused(NOT_READ);
    const now = lostIn(from);
    if (now.some((l) => l.open)) return;
    const picks = await moved(now);
    if (picks && (await act(resumeRun(more, given, picks)))) {
      setChosen({});
      setGone({});
    } else if (picks || reads) await readNow();
  };
  const more = run.spent ? moreFor(run) : null;
  const stuck = run.spent && !more;
  const untried = ask.some((a) => !given[a.provider]);
  const waits = untried || lost.some((l) => l.open);
  /** The press itself, for a page that draws its own button. Null: nothing
   *  is left that Resume could add. */
  const go = stuck ? null : {
    label: more ? "Add and resume" : "Resume team",
    disabled: busy || waits,
    title: untried ? "Tick the version first, or end the team." : waits ? "Answer what is asked first, or end the team." : undefined,
    run: async () => {
      setBusy(true);
      try {
        await press();
      } finally {
        setBusy(false);
      }
    },
  };
  const button = go && (
    <CBtn ref={box} tone="strong" data-run="resume" disabled={go.disabled} title={go.title} onClick={go.run}>{go.label}</CBtn>
  );
  const extra = (ask.length > 0 || no.length > 0 || lost.length > 0 || said.length > 0 || !!refused) && (
    <div className="ux-connect-run-extra">
      <TrialLines ask={ask} given={given} onChange={setGiven} />
      {lost.map((l) => (
        <div key={l.slot.slot} className="ux-connect-run-lost">
          {l.words && <p>{l.words}{l.removed && gone[l.slot.slot] === "yes" && " It starts a new conversation: the one it had can’t be opened any more."}</p>}
          <div className="ux-connect-picks">
            <ModelPick label={Upper(l.who)} mark={`resume-${l.slot.slot}`} pick={l.pick} disabled={busy}
              usable={(p) => p === l.pick.provider} onPick={(pick) => setChosen((c) => ({ ...c, [l.slot.slot]: pick }))} />
            {l.account?.why === "limit" && <CBtn tone="quiet" data-run="anyway" disabled={busy} onClick={() => {
              setAnyway(new Set([...anyway, l.account!.key]));
              setTimeout(() => box.current?.focus(), 0);
            }}>Use it anyway</CBtn>}
            {l.account?.why === "signedOut" && <CBtn tone="quiet" onClick={() => useUi.getState().openSettingsSection("claude-codex", { row: l.account!.row })}>Open Settings</CBtn>}
            {l.removed && gone[l.slot.slot] === "unknown" && <CBtn tone="quiet" data-run="fresh" disabled={busy} onClick={() => setGone((g) => ({ ...g, [l.slot.slot]: "yes" }))}>Start a new conversation</CBtn>}
          </div>
        </div>
      ))}
      {said.map((words) => <p key={words}>{words}</p>)}
      {refused && <p role="alert">{refused}</p>}
      {no.map((p) => <p key={p}>{PROGRAM[p]}{tools?.[p].version ? ` ${tools[p].version}` : ""} can’t join a team now. Its chats stay closed to Connect.</p>)}
    </div>
  );
  return { button, extra, more, go, box };
}

/** One line on the team, and what the person can do in that state. */
export function RunStatus({ run, now, act, onOpenChats, onEnd }: {
  run: TeamRun; now?: Parameters<typeof runLine>[1]; act: Act; onOpenChats: (ids: string[]) => void; onEnd: () => void;
}) {
  const line = runLine(run, now);
  const resume = useResume(run, act);
  const lead = run.slots.find((s) => s.part === "lead")?.chat;
  const over = run.state !== "paused" && run.ready;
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
  const chats = run.slots.filter(comesBack).length;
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
export function EndTeamSheet({ ws, run, open, name, act, onClose, onOpenCopies }: {
  ws: string; run: TeamRun; /** Its tasks still open. */ open: number; /** What each chat is called. */ name?: (slot: RunSlot) => string; act: Act; onClose: () => void; onOpenCopies: () => void;
}) {
  const keep = useRef<HTMLButtonElement>(null);
  const [failed, setFailed] = useState(false);
  return (
    <Sheet title="End this team?" asIs onClose={onClose} initialFocusRef={keep}
      lede={`${open ? `${n(open, "open task is", "open tasks are")} cancelled. ` : ""}Its chats stay open${run.place === "copies" ? machineWords(", and its copies stay in Terminals › Copies") : ""}. A chat in the middle of a turn finishes it. An ended team can’t be resumed.`}
      actions={<>
        <CBtn ref={keep} onClick={onClose}>Keep team</CBtn>
        <CBtn tone="strong" onClick={async () => { if (await act({ op: "endRun" })) onClose(); else setFailed(true); }}>End team</CBtn>
      </>}>
      <h3 className="ux-connect-run-heading">Where the work is</h3>
      <RunCopies ws={ws} run={run} byChat name={name} onOpenCopies={onOpenCopies} />
      {failed && <p role="alert">Plyloft couldn’t confirm that the team ended. Try again.</p>}
    </Sheet>
  );
}
