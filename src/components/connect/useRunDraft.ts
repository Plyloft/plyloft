import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { copyStartPoint } from "../../ipc";
import type { CopyStartPoint } from "../../lib/copies";
import type { Provider, RunConsent, RunPart, RunPick, RunTrials } from "../../lib/connectIpc";
import { accountTrouble, inWords, settled } from "../../lib/connectAccounts";
import { pickTrouble, whose } from "../../lib/connectModels";
import { connectRunTools } from "../../lib/connectRunIpc";
import { chatsOf, GOAL_BYTES, launcherWords, MAX_CHATS, PROGRAM, sizeOf, trialsToAsk, wakesReach, withSize, type RunSize } from "../../lib/connectRunView";
import { FIRST_TEAM, goalWith, type RunDraft } from "../../lib/newTeam";
import { isNotNow } from "../../lib/notNow";
import { autoSetUpForStart } from "../../lib/autoSetUp";
import { useChecksConsent } from "../../store/checksConsentStore";
import { useCodexOut, useDoctor } from "../../store/doctorStore";
import { useModelCatalog } from "../../store/modelCatalogStore";
import { useTeamAccounts } from "../../store/teamAccounts";
import { useUi } from "../../store/uiStore";
import { notScriptsOf, scriptsOf, useProjectChecks } from "./ChecksToAllow";
import { useRunTools } from "./RunStatus";

/** What was written stays while Plyloft is open, until the team starts. */
const kept = new Map<string, RunDraft>();
export const forgetRunDrafts = () => kept.clear();

const PROVIDERS: Provider[] = ["Claude", "Codex"];

/** What was pressed is gone from the page: the keyboard goes on from there.
 *  Not when the person went elsewhere meanwhile. */
export const goOn = (to: () => HTMLElement | null | undefined) => setTimeout(() => {
  const at = document.activeElement;
  if (!at || at === document.body || at.matches(":disabled")) to()?.focus();
}, 0);

export interface RunFormProps {
  ws: string;
  /** Null, or why it didn't start. */
  onStart: (consent: RunConsent) => Promise<string | null>;
}

/** A team before it starts: what was chosen, what stops Start and the one
 *  press that starts it. Connect's form and the Wall's page (`NewTeam`) only
 *  draw it, so neither can ask less than the other. */
export function useRunDraft({ ws, onStart, first = FIRST_TEAM, drafts = kept, keep = ws, nameOf = whose, onMoved, onStarted }: RunFormProps & {
  first?: RunDraft; drafts?: Map<string, RunDraft>; /** Where among them: a project can have two. */ keep?: string; /** What a chat is called in a sentence. */ nameOf?: (part: RunPart, at: number, many: boolean) => string; /** The AI of `from` isn't here: `to` has its part. */ onMoved?: (part: RunPart, from: RunPick, to: RunPick) => void; onStarted?: (draft: RunDraft) => void;
}) {
  const [draft, setDraft] = useState<RunDraft>(() => drafts.get(keep) ?? first);
  const [trials, setTrials] = useState<RunTrials>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const change = (next: Partial<RunDraft>) => setDraft((d) => {
    const now = { ...d, ...next };
    drafts.set(keep, now);
    return now;
  });
  const limit = (next: Partial<RunDraft["limits"]>) => change({ limits: { ...draft.limits, ...next } });

  const [tools, setTools] = useRunTools(true);
  const usable = (p: Provider) => !tools || ["ok", "trial", "unread"].includes(tools[p].state);
  // Gone from the page while the versions were read: nothing starts.
  const here = useRef<string | null>(ws);
  useEffect(() => {
    here.current = ws;
    return () => { here.current = null; };
  }, [ws]);
  // Only one of the two here: it takes every part the other had.
  useEffect(() => {
    if (!tools) return;
    const only = PROVIDERS.filter(usable);
    if (only.length !== 1) return;
    const [one] = only;
    const its = (part: RunPart, pick: RunPick): RunPick => {
      if (pick.provider === one) return pick;
      const to: RunPick = { provider: one };
      onMoved?.(part, pick, to);
      return to;
    };
    setDraft((d) => ({ ...d, lead: its("lead", d.lead), reviewer: d.reviewer && its("reviewer", d.reviewer), workers: d.workers.map((w) => its("worker", w)) }));
  }, [tools]);

  // The reviewer Plyloft suggests is one that can work. Where the person, or
  // the last team, chose Codex it is asked below instead. Before the one
  // above has anything to say of it.
  const codexOut = useCodexOut();
  const noCodex = useDoctor((s) => !!s.env && !s.env.codexPath) || tools?.Codex.state === "missing";
  const claudeHere = useDoctor((s) => !s.env || !!s.env.claudePath) && usable("Claude");
  useLayoutEffect(() => {
    if (claudeHere && (codexOut || noCodex) && draft.reviewer === FIRST_TEAM.reviewer) setDraft((d) => ({ ...d, reviewer: { provider: "Claude" } }));
  }, [claudeHere, codexOut, noCodex, draft.reviewer]);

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
    let left = false;
    const said = await autoSetUpForStart(ws).catch((e) => ((left = isNotNow(e)), null));
    if (said) {
      await readAgain();
      said();
    }
    setSetUp(said || left ? null : "no");
  };
  const branch = start?.target?.trim();
  const noCopies = start !== undefined && (!branch || !!start?.gone);

  const checks = useProjectChecks(ws);
  const scripts = scriptsOf(checks);
  const others = notScriptsOf(checks);
  const copies = draft.place === "copies";
  const checksOn = copies && draft.checks && scripts.length > 0;

  const accounts = useTeamAccounts();
  // The limits the person goes on with, for this team only.
  const [anyway, setAnyway] = useState<ReadonlySet<string>>(new Set());
  const { limits } = draft;
  const { lead, workers, reviewer: reviews } = settled(accounts.rows, draft);
  // In one shared folder nobody can tell whose changes they are.
  const reviewer = copies ? reviews : null;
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
  const consent: RunDraft = { ...draft, lead, workers, reviewer, limits: { ...limits, extra } };
  // Every chat with its menu, wherever that is asked for.
  const picks: { label: string; mark: string; who: string; pick: RunPick; set: (pick: RunPick) => void }[] = [
    { label: "Plans the work", mark: "lead", who: nameOf("lead", 0, false), pick: lead, set: (next) => change({ lead: next }) },
    ...workers.map((pick, i) => ({ label: `Chat ${i + 1} that does the work`, mark: `worker-${i + 1}`, who: nameOf("worker", i, workers.length > 1), pick, set: (next: RunPick) => setWorker(i, next) })),
    ...(reviewer ? [{ label: "Reviews it", mark: "reviewer", who: nameOf("reviewer", 0, false), pick: reviewer, set: (next: RunPick) => change({ reviewer: next }) }] : []),
  ];
  const providers = picks.map((p) => p.pick.provider);
  const { no } = trialsToAsk(tools, providers);
  /** Why an AI that is here can't be in this team, said before Start. */
  const launchers = PROVIDERS.map((p) => launcherWords(tools, p)).filter((words): words is string => !!words);
  const catalog = useModelCatalog();
  type Chat = (typeof picks)[number];
  // Signed out, one AI is one thing to answer, for all its chats.
  const out = codexOut ? picks.filter((p) => p.pick.provider === "Codex") : [];
  const accountOf = (p: Chat) => accountTrouble(accounts.rows, accounts.limits, p.pick, out.includes(p) ? inWords(out.map((o) => o.who)) : p.who, "AI", anyway, codexOut);
  const trouble = (p: Chat) => pickTrouble(catalog, p.pick, p.who) ?? accountOf(p)?.words ?? null;
  // Its menu stays while it is open: the effort comes after the model.
  const [asked, setAsked] = useState<{ mark: string; words: string } | null>(null);
  const wrong = picks.find((p) => p.mark === asked?.mark) ?? picks.find((p) => trouble(p));
  const account = wrong && accountOf(wrong);
  const wrongWords = wrong && (trouble(wrong) ?? asked?.words);
  const goal = goalWith(draft.goal, draft.tasks, workers.length);
  const bytes = draft.goal.trim() ? new TextEncoder().encode(goal).length : 0;
  // The yes is for the version it named.
  const asks = trialsToAsk(tools, providers, trials).ask[0];
  // One question at a time, the one that stops everything first.
  const question: "missing" | "setUp" | "model" | "trial" | "checks" | null = no.length ? "missing" : copies && noCopies ? "setUp"
    : wrong ? "model" : asks ? "trial" : checksOn && checks?.needsOk ? "checks" : null;
  const why = bytes > GOAL_BYTES ? `Too long: ${bytes} of ${GOAL_BYTES} bytes.`
    : wakesReach(consent).to < 1 ? "Too few turns: opening the chats uses almost all of them." : "";
  const size = sizeOf(draft);
  /** Another AI for a chat whose own is signed out: for the others on it too. */
  const setAll = (pick: RunPick) => {
    const its = (was: RunPick): RunPick => (was.provider === "Codex" ? { ...pick } : was);
    change({ lead: its(draft.lead), workers: draft.workers.map(its), reviewer: draft.reviewer && its(draft.reviewer) });
  };
  // The other AI sees what the first one misses.
  const other = PROVIDERS.find((p) => usable(p) && !(p === "Codex" && codexOut) && !workers.some((w) => w.provider === p)) ?? draft.lead.provider;

  /** `answered`: the page's own way to whatever stops it now. `read`: what its
   *  words on screen allow (`readOn`). */
  const go = async (answered: () => void, read: Pick<RunConsent, "codexCommits">) => {
    if (busy || !bytes || why || question) return;
    setBusy(true);
    setError("");
    // Read again at the press: a program can update itself while this is open,
    // and nothing is made or opened with a version the person wasn't asked about.
    const now = await connectRunTools().catch(() => null);
    if (here.current !== ws) return setBusy(false);
    if (now) setTools(now);
    const unread = [...new Set(providers)].filter((p) => !now || now[p].state === "unread");
    const still = trialsToAsk(now, providers, trials);
    if (unread.length || still.ask.length || still.no.length) {
      if (unread.length) setError(`Plyloft couldn’t read the version of ${unread.map((p) => PROGRAM[p]).join(" and ")}, so the team didn’t start. Try again.`);
      setBusy(false);
      answered();
      return;
    }
    const given = trialsToAsk(now, providers).ask;
    const { tasks: _, ...agreed } = consent;
    const failed = await onStart({
      ...agreed, ...read, goal, checks: checksOn, ...(goal !== draft.goal.trim() ? { numbered: true as const } : {}),
      ...(given.length ? { trials: Object.fromEntries(given.map((a) => [a.provider, trials[a.provider]])) } : {}),
    });
    if (failed) {
      setError(failed);
      setBusy(false);
      return;
    }
    drafts.delete(keep);
    onStarted?.(draft);
  };

  return {
    draft, setDraft, change, limit, usable, start, branch, setUp, setUpHere, checks, scripts, others, copies, checksOn, accounts, catalog, consent, workers, reviewer, chats, extra, size, resize, before,
    setWorkers, setAll, other, picks, question, no, launchers, asks, setTrials, trials, wrong, account, wrongWords, setAsked, trouble, anyway, setAnyway, bytes, why, go, busy, error,
  };
}
