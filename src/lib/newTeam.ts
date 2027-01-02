import type { Provider, RunConsent, RunPart, RunPick } from "./connectIpc.ts";
import { accountIn, accountsOf, accountWords, isRemoved, limitKey, REMOVED_ACCOUNT, type AccountLimits, type AccountRows } from "./connectAccounts.ts";
import { labelOf, modelTrouble, modelWords } from "./connectModels.ts";
import { MAX_HOURS, MAX_WAKES, MAX_WORKERS } from "./connectRunView.ts";
import type { ModelCatalog } from "./modelCatalog.ts";

// A team before it starts, as the Wall's page of a new one shows it: which
// team it starts from, and what its tiles say. Pure: `src/test/newTeam.test.tsx`.

/** All of it but the versions tried for the first time: those are asked. */
export type RunDraft = Omit<RunConsent, "trials" | "numbered" | "codexCommits"> & {
  /** By place, one for each chat that works, where the orchestrator proposed
   *  the team. Without them the page is as it always was. */
  tasks?: string[];
};

// ── A team the orchestrator proposed (`orchestrator/team.rs`) ──────────

export type ProposedTeam = { id: string; goal: string; tasks: { text: string; /** Null: the one the last team had there. */ provider: Provider | null; account: string | null }[] };
const AGREED = "Tasks I agreed on, one for each chat. The number is the chat's role in peers:";
/** What the planner gets: the goal, and under it each chat's task. A task's
 *  other lines are set in, so that none reads as another chat's. */
export function goalWith(goal: string, tasks: readonly string[] | undefined, workers: number): string {
  const its = (tasks ?? []).slice(0, workers).flatMap((t, i) => (t.trim() ? [`Worker ${i + 1}: ${t.trim().replace(/\r\n?|\n/g, "\n  ")}`] : []));
  return its.length ? `${goal.trim()}\n\n${AGREED}\n${its.join("\n")}` : goal.trim();
}
/** The last team with these words in it. Its planner, reviewer, limits and
 *  checks are the person's, and so are the models. */
export function withProposed(last: RunDraft, { goal, tasks }: Pick<ProposedTeam, "goal" | "tasks">): RunDraft {
  return {
    ...last, goal, tasks: tasks.map((t) => t.text),
    workers: tasks.map(({ provider, account }, i) => {
      const there = last.workers[i] ?? last.workers[0];
      const was = !provider || there.provider === provider ? there : (last.workers.find((w) => w.provider === provider) ?? { provider });
      return account ? { ...was, account } : was;
    }),
  };
}
/** The one Plyloft suggests. */
export const FIRST_TEAM: RunDraft = {
  goal: "", lead: { provider: "Claude" }, workers: [{ provider: "Claude" }, { provider: "Claude" }], reviewer: { provider: "Codex" }, place: "copies",
  limits: { extra: 2, wakes: 20, hours: 4, rounds: 2 }, checks: true,
};

// ── The last team of the project (`last_team.rs`) ──────────────────────

/** Never the goal, and never where it worked: "The project folder" is chosen
 *  each time. */
export type LastTeam = Pick<RunDraft, "lead" | "workers" | "reviewer" | "limits" | "checks">;
export const toRemember = ({ lead, workers, reviewer, limits, checks }: RunDraft): LastTeam => ({ lead, workers, reviewer, limits, checks });

const words = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const whole = (v: unknown, from: number, to: number): v is number => Number.isInteger(v) && (v as number) >= from && (v as number) <= to;
export const OTHER_AI = "It ran on an AI this Plyloft can’t use in a team. It starts on Claude now.";

/** A new team, from what the disk has: any field can be missing, or say
 *  something this Plyloft doesn't know. Then it is as Plyloft suggests, and
 *  `said` has the words for the chats that changed. */
export function teamFrom(kept: unknown): { draft: RunDraft; said: [RunPick, string][] } {
  const all = (kept && typeof kept === "object" ? kept : {}) as Record<string, unknown>;
  const said: [RunPick, string][] = [];
  const pick = (v: unknown): RunPick | null => {
    const its = v as Partial<Record<keyof RunPick, unknown>> | null;
    if (!its || typeof its !== "object" || !words(its.provider)) return null;
    if (its.provider !== "Claude" && its.provider !== "Codex") {
      const other: RunPick = { provider: "Claude" };
      said.push([other, OTHER_AI]);
      return other;
    }
    const [model, effort, account] = [words(its.model), words(its.effort), words(its.account)];
    return { provider: its.provider, ...(model ? { model } : {}), ...(model && effort ? { effort } : {}), ...(account ? { account } : {}) };
  };
  const workers = Array.isArray(all.workers) ? all.workers.slice(0, MAX_WORKERS).flatMap((w) => pick(w) ?? []) : [];
  const l = (all.limits ?? {}) as Record<string, unknown>;
  const limits = whole(l.extra, 0, 6) && whole(l.wakes, 1, MAX_WAKES) && whole(l.hours, 1, MAX_HOURS) && whole(l.rounds, 1, 3)
    ? { extra: l.extra, wakes: l.wakes, hours: l.hours, rounds: l.rounds } : FIRST_TEAM.limits;
  return {
    draft: {
      goal: "", place: "copies", limits,
      lead: pick(all.lead) ?? FIRST_TEAM.lead,
      workers: workers.length ? workers : FIRST_TEAM.workers,
      reviewer: all.reviewer === null ? null : pick(all.reviewer) ?? FIRST_TEAM.reviewer,
      checks: typeof all.checks === "boolean" ? all.checks : FIRST_TEAM.checks,
    },
    said,
  };
}

/** A chat of the last team whose account or model isn't there any more: as a
 *  new chat of that AI starts, and the words that say so. Null: it can start
 *  as it was, or it isn't known yet. */
export function mended(catalog: ModelCatalog, rows: AccountRows, was: RunPick): { pick: RunPick; said: string } | null {
  let pick = was;
  const said: string[] = [];
  if (isRemoved(rows, pick)) {
    const { account: _, ...rest } = pick;
    pick = rest;
    said.push(`Its account was removed from Plyloft. It starts on ${accountWords(rows, pick) ?? "your Claude account"} now.`);
  }
  const wrong = modelTrouble(catalog, pick);
  if (wrong) {
    const { model, effort, ...rest } = pick;
    const name = labelOf(catalog, pick.provider, model!);
    if (wrong === "model") {
      pick = rest;
      said.push(`${name} isn’t available any more. It starts as you set it in ${pick.provider} now.`);
    } else {
      pick = { ...rest, model };
      said.push(`${name} can’t run with ${effort} effort now. It starts with the effort you set in ${pick.provider}.`);
    }
  }
  return said.length ? { pick, said: said.join(" ") } : null;
}

/** Its AI isn't here, so the other one has its part. `missing`: why. */
export const movedWords = (part: RunPart, missing: string | null, from: Provider, to: Provider) =>
  `${missing ? missing.replace(/\.$/, "") : `${from} can’t be in a team now`}, so ${to} ${part === "lead" ? "plans" : part === "reviewer" ? "reviews" : "does this work"} this time.`;

// ── What its tiles say ─────────────────────────────────────────────────

/** As the Map calls them. `many`: more than one does the work. */
export const chatName = (part: RunPart, at = 0, many = true) => (part === "lead" ? "Planner" : part === "reviewer" ? "Reviewer" : many ? `Worker ${at + 1}` : "Worker");
/** The same, inside a sentence. */
export const chatIn = (part: RunPart, at = 0, many = true) => `${part === "worker" && many ? "" : "the "}${chatName(part, at, many)}`;
/** Why it didn't start, from the last look at Start (`models.rs`,
 *  `accounts.rs`): those words are Connect's form's too, and name the chats as
 *  it does. Any others stay as they are. */
export const refusedWords = (said: string, many: boolean) =>
  said.replace(/ for (?:the chat that (plans the work|reviews)|chat (\d+))(?=(?: was removed from Plyloft\. Choose another one)?\.$)/, (_, side?: string, n?: string) =>
    ` for ${chatIn(n ? "worker" : side === "reviews" ? "reviewer" : "lead", Number(n) - 1, many)}`);

/** "Claude", and with more than one account "Claude · Work". */
export const runsOnWords = (rows: AccountRows, pick: RunPick) => [pick.provider, accountWords(rows, pick)].filter(Boolean).join(" · ");
/** What it will do, and its model where one was chosen. */
export function doesWords(part: RunPart, { place }: Pick<RunDraft, "place">, branch: string | undefined, catalog: ModelCatalog, pick: RunPick): string {
  const does = part === "lead" ? "Splits it into tasks" : part === "reviewer" ? "Reviews each finished task"
    : place === "project" ? "Works in the project folder" : `Works in its own copy${branch ? ` of ${branch}` : ""}`;
  return [does, modelWords(catalog, pick)].filter(Boolean).join(" · ");
}

export interface RunsOn { pick: RunPick; label: string; on: boolean; /** What to know before choosing it. */ hint?: string; off?: boolean }
/** AI and account are one choice: each AI, or each of its accounts where it
 *  has more than one. The model stays with its AI. */
export function runsOn(rows: AccountRows, limits: AccountLimits, usable: (p: Provider) => boolean, now: RunPick): RunsOn[] {
  const { account: _, ...bare } = now;
  return (["Claude", "Codex"] as const).flatMap((provider): RunsOn[] => {
    const own: RunPick = provider === now.provider ? bare : { provider };
    const off = usable(provider) ? {} : { off: true, hint: "Can’t be in a team now" };
    const all = accountsOf(rows, provider);
    const at = (id: string) => limits.get(limitKey(provider, id));
    const limit = (id: string) => (at(id) ? `At its usage limit${at(id)!.resets ? ` until ${at(id)!.resets}` : ""}` : undefined);
    const gone = provider === now.provider && isRemoved(rows, now) ? [{ pick: now, label: `${provider} · ${REMOVED_ACCOUNT}`, on: true }] : [];
    if (all.length < 2) return [...gone, { pick: own, label: provider, on: !gone.length && provider === now.provider, hint: limit(accountIn(rows, own)), ...off }];
    return [...gone, ...all.map((a) => ({
      pick: { ...own, account: a.id }, label: `${provider} · ${a.name}`, on: provider === now.provider && !gone.length && accountIn(rows, now) === a.id,
      hint: a.signedOut ? "Not signed in" : limit(a.id), ...off,
    }))];
  });
}
