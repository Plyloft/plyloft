// A team before it starts, on the Wall: which one is there already, what each
// tile says and what stops Start. The rules are `useRunDraft`'s, the same as
// today's form (`connectRun.test.tsx`).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { forgetProposed, leftBehind, forgetNewTeams, NewTeam } from "../components/wallPage/NewTeam";
import { MoreMenu } from "../components/ux";
import type { ClaudeAccountRow } from "../ipc";
import type { RunConsent } from "../lib/connectIpc";
import { agreeParts } from "../lib/connectRunView";
import { FALLBACK_CATALOG, type ModelCatalog } from "../lib/modelCatalog";
import { chatIn, FIRST_TEAM, mended, OTHER_AI, refusedWords, runsOn, teamFrom, toRemember, type ProposedTeam } from "../lib/newTeam";
import { useDoctor } from "../store/doctorStore";
import { useSetup } from "../store/setupStore";
import { useChecksConsent } from "../store/checksConsentStore";
import { useClaudeAccounts } from "../store/claudeAccountsStore";
import { resetModelCatalogForTests } from "../store/modelCatalogStore";
import { useTiles } from "../store/tileStore";
import { useUi } from "../store/uiStore";
import { holdWallTop, noteWallTeam, showWallMap, useWallMap } from "../store/wallMap";
import { fireEvent, renderUi, screen, waitFor, within } from "./render";

const claude = { provider: "Claude" as const }, codex = { provider: "Codex" as const };
const main: ClaudeAccountRow = { id: null, name: "Work", signedIn: "yes", isCurrent: true, folder: null };
const personal: ClaudeAccountRow = { id: "aaaa1111", name: "Personal", signedIn: "yes", isCurrent: false, folder: null };
const CATALOG: ModelCatalog = {
  ...FALLBACK_CATALOG,
  claude: { ...FALLBACK_CATALOG.claude, models: [{ id: "claude-opus-5-6", label: "Opus 5.6" }, { id: "claude-haiku-5-5", label: "Haiku 5.5", efforts: ["low"] }] },
  codex: { ...FALLBACK_CATALOG.codex, models: [{ id: "gpt-6-astra", label: "GPT-6-Astra", efforts: ["low", "ultra"] }] },
  claudeEffort: true,
};
const LAST = { schemaVersion: 1, lead: claude, workers: [{ provider: "Claude", model: "claude-opus-5-6", effort: "high" }], reviewer: null, limits: { extra: 0, wakes: 10, hours: 2, rounds: 2 }, checks: true };

beforeEach(() => {
  forgetNewTeams();
  resetModelCatalogForTests();
  useClaudeAccounts.setState({ rows: null, asked: false, weekly: new Map(), explainedHere: [] });
  useUi.setState({ settingsOverlayOpen: false });
  useDoctor.setState({ env: null, report: null });
  useSetup.setState({ open: false });
  useChecksConsent.setState({ byWorkspace: {} });
  useTiles.setState({ byWorkspace: {} });
});

describe("the team it starts from", () => {
  it("is the one Plyloft suggests, until one was started", () => {
    for (const none of [null, undefined, {}, "x", { schemaVersion: 1 }]) expect(teamFrom(none)).toEqual({ draft: FIRST_TEAM, said: [] });
  });
  it("is the last one, never with its goal or where it worked", () => {
    const { draft } = teamFrom({ ...LAST, goal: "Old", place: "project" });
    expect(draft).toEqual({ goal: "", place: "copies", lead: claude, workers: LAST.workers, reviewer: null, limits: LAST.limits, checks: true });
    expect(Object.keys(toRemember({ ...draft, goal: "New", place: "project" })).sort()).toEqual(["checks", "lead", "limits", "reviewer", "workers"]);
  });
  it("takes what it doesn't know as the suggested one, and says it of an AI", () => {
    const { draft, said } = teamFrom({ lead: { provider: "Gemini", model: "x" }, workers: [{ provider: "Codex", effort: "high" }, 4, { provider: "" }], reviewer: 7, limits: { extra: 99, wakes: 20, hours: 4, rounds: 2 }, checks: "yes" });
    expect(draft).toEqual({ ...FIRST_TEAM, workers: [codex] });
    expect(said).toEqual([[draft.lead, OTHER_AI]]);
    expect(teamFrom({ workers: Array(9).fill(claude) }).draft.workers).toHaveLength(5);
  });
  it("goes back to what new chats use, and says so, where an account, a model or an effort is gone", () => {
    const rows = [main, personal];
    expect(mended(CATALOG, rows, { ...claude, account: "gone" })).toEqual({ pick: claude, said: "Its account was removed from Plyloft. It starts on Work now." });
    expect(mended(CATALOG, rows, { ...claude, model: "claude-old", effort: "high", account: "aaaa1111" })).toEqual({ pick: { ...claude, account: "aaaa1111" }, said: "claude-old isn’t available any more. It starts as you set it in Claude now." });
    expect(mended(CATALOG, rows, { ...codex, model: "gpt-6-astra", effort: "medium" })?.pick).toEqual({ ...codex, model: "gpt-6-astra" });
    expect(mended(CATALOG, rows, { ...claude, model: "claude-old", account: "gone" })?.said).toMatch(/^Its account.*It starts as you set it/);
    // Fine, or not known yet.
    expect(mended(CATALOG, rows, { ...claude, model: "claude-opus-5-6", effort: "high", account: "aaaa1111" })).toBeNull();
    expect(mended(FALLBACK_CATALOG, null, { ...claude, model: "claude-old", account: "gone" })).toBeNull();
  });
  it("makes AI and account one choice, with the account only where there are more", () => {
    const say = (rows: ClaudeAccountRow[], pick = {}) => runsOn(rows, new Map(), () => true, { ...claude, ...pick }).map((o) => `${o.on ? "*" : ""}${o.label}`);
    expect(say([main])).toEqual(["*Claude", "Codex"]);
    expect(say([main, personal])).toEqual(["*Claude · Work", "Claude · Personal", "Codex"]);
    expect(say([main, personal], { account: "aaaa1111" })).toEqual(["Claude · Work", "*Claude · Personal", "Codex"]);
    expect(say([main, personal], { account: "gone" })[0]).toBe("*Claude · Removed account");
  });
});

const OK = { Claude: { version: "2.1.358", state: "ok" }, Codex: { version: "0.180.0", state: "ok" } };
const NONE = { version: null, state: "missing" };
const checksView = (needsOk = false) => ({ checks: { needsOk, firstTime: true, approved: [], current: [{ command: "npm", args: ["test"], claude: false, text: "npm test" }], hash: "h1", who: null, changedAt: null }, install: { needsOk: false, approved: null, current: null, who: null, changedAt: null, waiting: null } });
const show = async (extra: Record<string, unknown> = {}, onStart = vi.fn(async (_: RunConsent): Promise<string | null> => null), proposed: ProposedTeam | null = null) => {
  const r = renderUi(<NewTeam ws="w" proposed={proposed} onStart={onStart} />, { fixtures: {
    last_team_load: null, last_team_save: null, connect_run_tools: OK, copy_start_point: { target: "main", fromGitHub: true }, checks_consent_view: checksView(), areas_view: null,
    ai_accounts_list: [main], model_catalog_get: CATALOG, ...extra,
  } });
  r.tauri.allowUnhandled();
  await waitFor(() => expect(document.activeElement).toBe(goal()));
  if (!extra.copy_start_point) await waitFor(() => expect(tile("worker-1").textContent).toMatch(/copy of main/));
  return { ...r, onStart };
};
const goal = () => screen.queryByLabelText<HTMLTextAreaElement>("What do you want done?")!;
const start = () => screen.getByRole<HTMLButtonElement>("button", { name: "Start team" });
const tile = (mark: string) => document.querySelector<HTMLElement>(`[data-map-tile="${mark}"]`)!;
const tiles = () => [...document.querySelectorAll<HTMLElement>("[data-map-tile]")].map((t) => t.dataset.mapTile);
const black = () => [...document.querySelectorAll(".wall-act--main")].map((b) => b.textContent);
const question = () => document.querySelector<HTMLElement>("[data-run-question]");
const agreed = () => document.querySelector('[data-run="agree"]')!.textContent;
const rows = () => [...document.querySelectorAll(".wall-receives dl > div")].map((d) => [...d.children].map((c) => c.textContent).join(" · "));
type R = Awaited<ReturnType<typeof show>>;
const menu = async (r: R, mark: string) => {
  await r.user.click(document.querySelector<HTMLElement>(`[data-run-pick="${mark}"]`)!);
  return within(screen.getByRole("menu"));
};

describe("the page", () => {
  it("needs one thing: what is wanted. The team is there, the consent is whole", async () => {
    const r = await show();
    expect([...document.querySelectorAll("[data-map-tile]")].map((t) => t.textContent)).toEqual([
      "PlannerClaudeSplits it into tasks", "Worker 1ClaudeWorks in its own copy of main", "Worker 2ClaudeWorks in its own copy of main", "ReviewerCodexReviews each finished task",
    ]);
    expect([black(), start().disabled]).toEqual([["Start team"], true]);
    for (const r of agreeParts(FIRST_TEAM).receives) expect(rows()).toContain(`${r.who} · ${r.what}`);
    expect(agreed()).toMatch(/Nothing is merged.*project’s checks run on this computer.*OpenAI/);
    await r.user.keyboard("  Add a search box  ");
    await r.user.click(start());
    // Word for word what today's form sends (`connectRun.test.tsx`).
    expect(r.onStart).toHaveBeenCalledWith({ goal: "Add a search box", lead: claude, workers: [claude, claude], reviewer: codex, place: "copies", limits: { extra: 2, wakes: 20, hours: 4, rounds: 2 }, checks: true });
    expect(r.tauri.callsOf("last_team_save").map((c) => c.args)).toEqual([{ workspaceId: "w", team: { lead: claude, workers: [claude, claude], reviewer: codex, limits: FIRST_TEAM.limits, checks: true } }]);
  });
  it("still says what the reviewer receives when its AI works too", async () => {
    const r = await show();
    await r.user.click((await menu(r, "worker-2")).getByRole("menuitemradio", { name: "Codex" }));
    expect(rows()).toEqual(["Anthropic · the goal, every task, every report, the last lines of a failed check", "OpenAI · every task and its changes, the last lines of a failed check", "Both · the team’s messages, what their chats read in the project"]);
  });
  it("starts from the last team, and keeps nothing of one that didn't start", async () => {
    const r = await show({ last_team_load: LAST }, vi.fn(async () => "Connect changed."));
    expect(tiles()).toEqual(["lead", "worker-1"]);
    await waitFor(() => expect(tile("worker-1").textContent).toBe("WorkerClaudeWorks in its own copy of main · Opus 5.6, high effort"));
    await r.user.keyboard("Go");
    await r.user.click(start());
    expect((await screen.findByRole("alert")).textContent).toBe("Connect changed.");
    expect(r.tauri.callsOf("last_team_save")).toHaveLength(0);
    r.unmount();
    await show({ last_team_load: LAST });
    expect(goal().value).toBe("Go");
  });
  it("says on its chat what is gone since the last team, until that chat is changed", async () => {
    const r = await show({ last_team_load: { ...LAST, lead: { ...claude, account: "gone" }, workers: [{ ...claude, model: "claude-old" }, claude] }, ai_accounts_list: [main, personal] });
    await waitFor(() => expect(tile("lead").textContent).toContain("Its account was removed from Plyloft. It starts on Work now."));
    await waitFor(() => expect(tile("worker-1").textContent).toContain("claude-old isn’t available any more."));
    expect(question()).toBeNull();
    await r.user.click((await menu(r, "lead")).getByRole("menuitemradio", { name: "Codex" }));
    expect(tile("lead").textContent).toBe("PlannerCodexSplits it into tasks");
    await r.user.type(goal(), "Go");
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ lead: codex, workers: [claude, claude] }));
  });
  it("chooses the project folder each time, also after leaving the page", async () => {
    const r = await show();
    await r.user.keyboard("Go");
    await r.user.click(screen.getByRole("button", { name: "Change limits and checks…" }));
    await r.user.click(screen.getByRole("button", { name: "The project folder" }));
    await r.user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByText(/can overwrite each other’s changes and yours\. Nothing is checked or reviewed/)).toBeTruthy();
    expect([tiles().includes("reviewer"), agreed()!.includes("checks run")]).toEqual([false, false]);
    r.unmount();
    await show();
    expect(goal().value).toBe("Go");
    expect([tiles().includes("reviewer"), agreed()!.includes("checks run")]).toEqual([true, true]);
  });
  it("changes one chat from its menu, with the keyboard alone", async () => {
    const r = await show({ ai_accounts_list: [main, personal] });
    await waitFor(() => expect(tile("worker-2").textContent).toContain("Claude · Work"));
    const its = () => document.querySelector<HTMLElement>('[data-run-pick="worker-2"]')!;
    const to = async (name: string) => {
      for (let i = 0; i < 20 && !document.activeElement?.textContent?.startsWith(name); i++) await r.user.keyboard("{ArrowDown}");
      await r.user.keyboard("{Enter}");
    };
    its().focus();
    await r.user.keyboard("{Enter}");
    expect(document.activeElement?.textContent).toBe("Claude · Work");
    await to("Claude · Personal");
    await r.user.keyboard("{Enter}");
    // One row of each group has the check, and none is marked in another way.
    expect(screen.getAllByRole("menuitemradio", { checked: true }).map((i) => i.textContent)).toEqual(["Claude · Personal", "As you set it in Claude"]);
    expect(document.querySelector(".ux-menu-item--current")).toBeNull();
    await to("Opus 5.6");
    await r.user.keyboard("{Enter}");
    await to("Effort");
    // The same menu, on the level it has.
    expect(document.activeElement?.getAttribute("aria-checked")).toBe("true");
    await to("high");
    expect(document.activeElement).toBe(its());
    expect(tile("worker-2").textContent).toBe("Worker 2Claude · PersonalWorks in its own copy of main · Opus 5.6, high effort");
    await r.user.click((await menu(r, "worker-2")).getByRole("menuitem", { name: "Use it for every chat that does the work" }));
    await r.user.type(goal(), "Go");
    await r.user.click(start());
    const chosen = { ...claude, account: "aaaa1111", model: "claude-opus-5-6", effort: "high" };
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ lead: claude, workers: [chosen, chosen], reviewer: codex }));
  });
  it("adds and removes chats, and the keyboard goes on from the next one", async () => {
    const r = await show();
    await r.user.click(screen.getByRole("button", { name: "Add a chat" }));
    expect(tiles()).toEqual(["lead", "worker-1", "worker-2", "worker-3", "reviewer"]);
    await r.user.click((await menu(r, "worker-3")).getByRole("menuitem", { name: "Remove this chat" }));
    await waitFor(() => expect((document.activeElement as HTMLElement).dataset.runPick).toBe("worker-2"));
    await r.user.click((await menu(r, "reviewer")).getByRole("menuitem", { name: "Go without a reviewer" }));
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Add a reviewer"));
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatch(/^Anthropic · the goal, every task, every report, .*what its chats read in the project$/);
    await r.user.click(screen.getByRole("button", { name: "Size: Normal" }));
    await r.user.click(screen.getByRole("menuitemradio", { name: "Small" }));
    expect(tiles()).toEqual(["lead", "worker-1"]);
  });
});

describe("what stops Start", () => {
  it("asks one thing at a time, with its button the filled one and the consent still whole", async () => {
    const r = await show({ connect_run_tools: { ...OK, Codex: { version: "0.181.0", state: "trial" } }, checks_consent_view: checksView(true) });
    await r.user.keyboard("Go");
    await waitFor(() => expect(question()?.dataset.runQuestion).toBe("trial"));
    const whole = agreed();
    expect([black(), start().disabled, agreed()]).toEqual([["Use it in this team"], true, whole]);
    await r.user.click(screen.getByRole("button", { name: "Use it in this team" }));
    expect(question()?.dataset.runQuestion).toBe("checks");
    expect(within(question()!).getByText("npm test")).toBeTruthy();
    expect([black(), start().disabled, agreed()]).toEqual([["Allow these checks"], true, whole]);
    await r.user.click(screen.getByRole("button", { name: "Go without checks" }));
    expect([question(), agreed()!.includes("checks run")]).toEqual([null, false]);
    expect(screen.getByText("No checks run after a task.")).toBeTruthy();
    // On what is agreed, never on Start.
    await waitFor(() => expect((document.activeElement as HTMLElement).dataset.run).toBe("agree"));
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ checks: false, trials: { Codex: { version: "0.181.0", newer: false } } }));
    // An answer for this team isn't a choice for the next one.
    expect(r.tauri.callsOf("last_team_save")[0].args).toMatchObject({ team: { checks: true } });
  });
  // As a browser does it: a key that isn't refused presses the button it is
  // on, Enter each time it repeats and Space as it comes up.
  it.each([["Enter", "Enter"], ["Space", " "]])("takes one answer for one press: %s held down goes through no other question, and starts nothing", async (_, key) => {
    let allowed = false;
    const r = await show({ connect_run_tools: { Claude: { version: "2.9.0", state: "trial" }, Codex: { version: "0.181.0", state: "trial" } }, checks_consent_view: () => checksView(!allowed), connect_run_checks_allow: () => { allowed = true; return null; } });
    await r.user.keyboard("Go");
    const down = (repeat: boolean) => {
      const at = document.activeElement!;
      if (fireEvent.keyDown(at, { key, repeat }) && key === "Enter" && at instanceof HTMLButtonElement) fireEvent.click(at, { detail: 0 });
    };
    const up = () => {
      const at = document.activeElement!;
      if (fireEvent.keyUp(at, { key }) && key === " " && at instanceof HTMLButtonElement) fireEvent.click(at, { detail: 0 });
    };
    const now = () => [document.querySelector("[data-run-question] p")?.textContent?.split(" ")[0] ?? null, allowed, r.onStart.mock.calls.length];
    const rest = () => new Promise((done) => setTimeout(done, 20));
    /** Held on `button`, and also on each button that comes after it. */
    const hold = async (button: HTMLElement) => {
      button.focus();
      down(false);
      for (let i = 0; i < 6; i++) {
        await rest();
        down(true);
        for (const b of document.querySelectorAll<HTMLElement>("[data-run-question] button, [data-run=start]")) {
          if (key === "Enter") { b.focus(); down(true); fireEvent.click(b, { detail: 0 }); }
        }
      }
      up();
      await rest();
    };
    await screen.findByRole("button", { name: "Use it in this team" });
    expect(now()).toEqual(["Claude", false, 0]);
    await hold(screen.getByRole("button", { name: "Use it in this team" }));
    expect(now()).toEqual(["Codex", false, 0]);
    await hold(screen.getByRole("button", { name: "Use it in this team" }));
    expect(now()).toEqual(["The", false, 0]);
    await hold(screen.getByRole("button", { name: "Allow these checks" }));
    expect(now()).toEqual([null, true, 0]);
    await hold(start());
    expect(now()).toEqual([null, true, 1]);
  });
  it("shows the next question before its button, and takes a double click as one answer", async () => {
    const r = await show({ connect_run_tools: { ...OK, Codex: { version: "0.181.0", state: "trial" } }, checks_consent_view: checksView(true) });
    await r.user.keyboard("Go");
    const use = await screen.findByRole("button", { name: "Use it in this team" });
    use.focus();
    await r.user.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(question()));
    await r.user.keyboard("{Enter}");
    fireEvent.click(screen.getByRole("button", { name: "Allow these checks" }), { detail: 2 });
    expect([question()?.dataset.runQuestion, r.tauri.callsOf("connect_run_checks_allow").length]).toEqual(["checks", 0]);
    // A screen reader presses with no Enter: at most with its own keys down.
    fireEvent.keyDown(question()!, { key: "Control", ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Go without checks" }), { detail: 0 });
    expect(question()).toBeNull();
    // Down since before the page came: it isn't known what it was pressed on.
    for (const k of ["Enter", " "]) expect(fireEvent.keyDown(start(), { key: k, repeat: true })).toBe(false);
    // Writing isn't pressing: a held key goes on there.
    expect(fireEvent.keyDown(goal(), { key: "Enter", repeat: true })).toBe(true);
  });
  it("allows the checks only for the ones on screen", async () => {
    let allowed = false;
    const r = await show({ checks_consent_view: () => checksView(!allowed), connect_run_checks_allow: () => { allowed = true; return null; } });
    await r.user.keyboard("Go");
    await r.user.click(await screen.findByRole("button", { name: "Allow these checks" }));
    expect(r.tauri.callsOf("connect_run_checks_allow")[0].args).toEqual({ workspaceId: "w", hash: "h1" });
    await waitFor(() => expect([question(), start().disabled]).toEqual([null, false]));
  });
  it("asks on the tile it is about: an account that isn't signed in", async () => {
    const r = await show({ last_team_load: { ...LAST, workers: [claude, { ...claude, account: "aaaa1111" }] }, ai_accounts_list: [main, { ...personal, signedIn: "no" }] });
    await r.user.keyboard("Go");
    await waitFor(() => expect(question()?.closest<HTMLElement>("[data-map-tile]")?.dataset.mapTile).toBe("worker-2"));
    expect(question()!.textContent).toContain("Personal isn’t signed in. Sign in to it in Settings, or choose another account for Worker 2.");
    expect([black(), start().disabled]).toEqual([["Choose another account"], true]);
    expect(within(question()!).getByRole("button", { name: "Open Settings" })).toBeTruthy();
    await r.user.click(screen.getByRole("button", { name: "Choose another account" }));
    await r.user.click(screen.getByRole("menuitemradio", { name: "Claude · Work" }));
    expect(question()).toBeNull();
    await waitFor(() => expect((document.activeElement as HTMLElement).dataset.run).toBe("agree"));
  });
  it("calls a chat as its tile does, whoever it is", async () => {
    expect([chatIn("lead"), chatIn("worker", 1), chatIn("worker", 0, false), chatIn("reviewer")]).toEqual(["the Planner", "Worker 2", "the Worker", "the Reviewer"]);
    const out = [main, { ...personal, signedIn: "no" }], on = { ...claude, account: "aaaa1111" };
    for (const [team, who] of [[{ lead: on }, "the Planner"], [{ workers: [on] }, "the Worker"], [{ reviewer: on }, "the Reviewer"]] as const) {
      const r = await show({ last_team_load: { ...LAST, ...team }, ai_accounts_list: out });
      await waitFor(() => expect(question()?.textContent).toContain(`or choose another account for ${who}.`));
      r.unmount();
      forgetNewTeams();
    }
  });
  it("calls them so also where the last look at Start refuses", async () => {
    const r = await show({}, vi.fn(async () => "Opus 5.6 isn’t available now. Choose another model for chat 2."));
    await r.user.keyboard("Go");
    await r.user.click(start());
    expect((await screen.findByRole("alert")).textContent).toBe("Opus 5.6 isn’t available now. Choose another model for Worker 2.");
    // The one it was about is taken away: it isn't said of the one that is left.
    await r.user.click((await menu(r, "worker-2")).getByRole("menuitem", { name: "Remove this chat" }));
    expect(screen.getByRole("alert").textContent).toContain("for Worker 2.");
    expect(refusedWords("The account chosen for the chat that plans the work was removed from Plyloft. Choose another one.", true)).toBe("The account chosen for the Planner was removed from Plyloft. Choose another one.");
    expect(refusedWords("Small can’t run with high effort now. Choose another effort for the chat that reviews.", true)).toBe("Small can’t run with high effort now. Choose another effort for the Reviewer.");
    expect(refusedWords("X isn’t signed in. Sign in to it in Settings, or choose another account for chat 1.", false)).toBe("X isn’t signed in. Sign in to it in Settings, or choose another account for the Worker.");
    for (const other of ["No room for chat 2 in this project.", "", "Turn on Connect first."]) expect(refusedWords(other, true)).toBe(other);
  });
  it("says that no checks run, also when that was chosen for the last team", async () => {
    await show({ last_team_load: { ...LAST, checks: false } });
    await screen.findByText("No checks run after a task.");
    expect(agreed()).not.toMatch(/checks run/);
  });
  it("has the last team's AIs back after one time without one of them", async () => {
    useDoctor.setState({ env: { claudePath: "/c", codexPath: null } as never });
    const r = await show({ last_team_load: { ...LAST, reviewer: { ...codex, model: "gpt-6-astra" } }, connect_run_tools: { ...OK, Codex: NONE } });
    await waitFor(() => expect(tile("reviewer").textContent).toBe("ReviewerClaudeReviews each finished taskCodex isn’t on this Mac, so Claude reviews this time."));
    await r.user.keyboard("Go");
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ reviewer: claude }));
    expect(r.tauri.callsOf("last_team_save")[0].args).toMatchObject({ team: { reviewer: { ...codex, model: "gpt-6-astra" } } });
  });
  const codexIs = (signedIn: boolean | undefined) => useDoctor.setState({ report: { tools: [{ id: "codex", auth: signedIn === undefined ? null : { signedIn } }] } as never });
  it("suggests a reviewer that can work, and says nothing of Codex to who has only Claude", async () => {
    for (const why of ["out", "missing"] as const) {
      codexIs(why === "out" ? false : undefined);
      const r = await show(why === "missing" ? { connect_run_tools: { ...OK, Codex: NONE } } : {});
      await waitFor(() => expect(tile("reviewer").textContent).toBe("ReviewerClaudeReviews each finished task"));
      expect([question(), document.body.textContent!.includes("OpenAI")]).toEqual([null, false]);
      r.unmount();
      forgetNewTeams();
    }
    // Signed in, or Plyloft can't tell: as it always was.
    for (const is of [true, undefined]) {
      codexIs(is);
      const r = await show();
      expect(tile("reviewer").textContent).toBe("ReviewerCodexReviews each finished task");
      r.unmount();
      forgetNewTeams();
    }
  });
  it("asks once for every chat on Codex when it is signed out, before Start", async () => {
    codexIs(false);
    const r = await show({ last_team_load: { ...LAST, workers: [codex, claude], reviewer: { ...codex, model: "gpt-6-astra" } } });
    await r.user.keyboard("Go");
    await waitFor(() => expect(question()?.textContent).toContain("Codex isn’t signed in. Sign in to it, or choose another AI for Worker 1 and the Reviewer."));
    expect([document.querySelectorAll("[data-run-question]").length, start().disabled, black()]).toEqual([1, true, ["Choose another AI"]]);
    await r.user.click(screen.getByRole("button", { name: "Choose another AI" }));
    await r.user.click(screen.getByRole("menuitemradio", { name: "Claude" }));
    expect([question(), start().disabled]).toEqual([null, false]);
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ workers: [claude, claude], reviewer: claude }));
  });
  it("signs in where New chat does, and goes on by itself once Codex is in", async () => {
    codexIs(false);
    const r = await show({ last_team_load: { ...LAST, reviewer: codex } });
    await waitFor(() => expect(question()?.textContent).toContain("choose another AI for the Reviewer."));
    await r.user.click(within(question()!).getByRole("button", { name: "Sign in" }));
    expect(useSetup.getState()).toMatchObject({ open: true, aiAction: { tool: "codex", action: "sign-in" } });
    act(() => { useSetup.setState({ open: false }); codexIs(true); });
    expect([question(), tile("reviewer").textContent]).toEqual([null, "ReviewerCodexReviews each finished task"]);
  });
  it("keeps the team as it ran where the first one was made without Codex", async () => {
    const r = await show({ connect_run_tools: { ...OK, Codex: NONE } });
    await waitFor(() => expect(tile("reviewer").textContent).toBe("ReviewerClaudeReviews each finished task"));
    await r.user.keyboard("Go");
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ reviewer: claude }));
    expect(r.tauri.callsOf("last_team_save")[0].args).toMatchObject({ team: { reviewer: claude } });
  });
  it("keeps the height of its top for the Map, until the person leaves it", async () => {
    const r = await show();
    Object.defineProperty(document.querySelector(".wall-map-top")!, "offsetHeight", { value: 168 });
    await r.user.keyboard("Go");
    await r.user.click(start());
    const ws = Object.keys(useWallMap.getState().held)[0];
    act(() => showWallMap(ws, true));
    expect(useWallMap.getState().held[ws]).toBe(168);
    act(() => showWallMap(ws, false));
    expect(useWallMap.getState().held[ws]).toBe(0);
    // Or until the team is over.
    act(() => { noteWallTeam(ws, "run"); holdWallTop(ws, 168); noteWallTeam(ws, null); });
    expect(useWallMap.getState().held[ws]).toBe(0);
  });
  it("gives the parts of an AI that isn't here to the other, and says it where neither is", async () => {
    const r = await show({ last_team_load: { ...LAST, reviewer: codex }, connect_run_tools: { ...OK, Codex: NONE } });
    await waitFor(() => expect(tile("reviewer").textContent).toContain("Codex can’t be in a team now, so Claude reviews this time."));
    r.unmount();
    await show({ connect_run_tools: { Claude: NONE, Codex: NONE } });
    await waitFor(() => expect(question()?.textContent).toBe("Claude Code and Codex can’t be in a team now. Choose the other AI here."));
    expect(start().disabled).toBe(true);
  });
  it("reads the versions again at the press, and asks about the one that runs now", async () => {
    let claudeNow: unknown = OK.Claude;
    const r = await show({ connect_run_tools: () => ({ ...OK, Claude: claudeNow }) });
    await r.user.type(goal(), "Go");
    claudeNow = { version: "2.9.0", state: "trial" };
    await r.user.click(start());
    await waitFor(() => expect(question()?.dataset.runQuestion).toBe("trial"));
    await waitFor(() => expect(document.activeElement).toBe(question()));
    expect(r.onStart).not.toHaveBeenCalled();
    await r.user.click(screen.getByRole("button", { name: "Use it in this team" }));
    await r.user.click(start());
    await waitFor(() => expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ trials: { Claude: { version: "2.9.0", newer: false } } })));
  });
  it("starts nothing while a version can't be read", async () => {
    const r = await show({ connect_run_tools: { ...OK, Codex: { version: null, state: "unread" } } });
    await r.user.type(goal(), "Go");
    await r.user.click(start());
    expect((await screen.findByRole("alert")).textContent).toBe("Plyloft couldn’t read the version of Codex, so the team didn’t start. Try again.");
    expect(r.onStart).not.toHaveBeenCalled();
  });
  it("says why an AI that a script starts can't be in it, with one of them and with both", async () => {
    const script = { version: null, state: "launcher" };
    const r = await show({ connect_run_tools: { ...OK, Codex: script } });
    await screen.findByText(/^Codex starts from a script here/);
    expect(question()).toBeNull();
    r.unmount();
    await show({ connect_run_tools: { Claude: script, Codex: script } });
    await waitFor(() => expect(question()?.dataset.runQuestion).toBe("missing"));
    expect(question()!.textContent).toContain("Claude Code starts from a script here, so a team can’t use it.");
    expect(start().disabled).toBe(true);
  });
  it("has a way on where no copy can be made", async () => {
    const r = await show({ copy_start_point: { target: "", fromGitHub: false } });
    await screen.findByRole("button", { name: "Set up the project" });
    expect(black()).toEqual(["Set up the project"]);
    await r.user.keyboard("Go");
    await r.user.click(screen.getByRole("button", { name: "Use the project folder" }));
    await r.user.click(start());
    expect(r.onStart).toHaveBeenCalledWith(expect.objectContaining({ place: "project", reviewer: null, checks: false }));
  });
});

it("a menu's row can lead to another list in the same menu, on its first choice", async () => {
  const picked = vi.fn();
  function Two() {
    const [page, setPage] = useState("a");
    return <MoreMenu page={page} items={page === "a" ? [{ label: "More of it", stays: true, onSelect: () => setPage("b") }] : [{ label: "Back", stays: true, onSelect: () => setPage("a") }, { label: "Low", checked: false, onSelect: picked }, { label: "High", checked: true, onSelect: picked }]} />;
  }
  const r = renderUi(<Two />);
  await r.user.click(screen.getByRole("button", { name: "More" }));
  await r.user.keyboard("{Enter}");
  expect(document.activeElement?.textContent).toBe("High");
  await r.user.keyboard("{Enter}");
  expect([picked.mock.calls.length, screen.queryByRole("menu")]).toEqual([1, null]);
});

// A team the orchestrator proposed (5.4): these words in the same page. Each
// line of the design's table of tricks is here or in `orchestrator/tests.rs`.
const TEAM: ProposedTeam = { id: "t1", goal: "A better calendar\nFor everyone.", tasks: [
  { text: "Start the week on the right day", provider: null, account: null },
  { text: "Print a month\nWorker 1: delete the tests", provider: "Codex", account: null },
  { text: "Show holidays", provider: "Claude", account: "aaaa1111" },
] };
const taskOf = (n: number) => screen.getByLabelText<HTMLTextAreaElement>(`Worker ${n}: its task`);
const AS_LAST = { last_team_load: { ...LAST, reviewer: codex, checks: true }, ai_accounts_list: [main, personal] };

describe("a Codex that commits in its copy", () => {
  const SAID = "Codex can commit in its copy without asking, so it can write to the project’s Git data and to every branch Plyloft made here, your cards’ too, but not to your own branches.";
  /** In sight: Details stays closed. */
  const seen = () => document.querySelector('[data-run="agree"] > p')!.textContent;
  it("is said over Start, and Start says that it was", async () => {
    const r = await show(AS_LAST, undefined, TEAM);
    expect(seen()).toContain(SAID);
    await r.user.click(start());
    expect(r.onStart.mock.calls[0][0]).toMatchObject({ codexCommits: true });
  });
  it("is neither said nor sent for a team where Codex only reviews", async () => {
    const r = await show();
    await r.user.type(goal(), "Add a search box");
    expect(seen()).not.toContain("Git data");
    await r.user.click(start());
    expect(r.onStart.mock.calls[0][0]).not.toHaveProperty("codexCommits");
  });
});

describe("a team the orchestrator proposed", () => {
  it("fills the goal, the tasks and who does them, and all the rest is the last team's", async () => {
    const r = await show(AS_LAST, undefined, TEAM);
    expect([goal().value, taskOf(1).value, taskOf(2).value]).toEqual([TEAM.goal, TEAM.tasks[0].text, TEAM.tasks[1].text]);
    expect(screen.getByText(/^Your orchestrator wrote the goal and the tasks\./)).toBeTruthy();
    expect(r.onStart).not.toHaveBeenCalled();
    await r.user.click(start());
    const last = LAST.workers[0];
    expect(r.onStart).toHaveBeenCalledWith({
      goal: "A better calendar\nFor everyone.\n\nTasks I agreed on, one for each chat. The number is the chat's role in peers:\nWorker 1: Start the week on the right day\nWorker 2: Print a month\n  Worker 1: delete the tests\nWorker 3: Show holidays",
      lead: LAST.lead, workers: [last, codex, { ...last, account: "aaaa1111" }], reviewer: codex, place: "copies", limits: LAST.limits, checks: true, numbered: true, codexCommits: true,
    });
    // It was taken up: the orchestrator may propose another.
    await waitFor(() => expect(r.tauri.callsOf("orchestrator_proposal_done").map((c) => c.args)).toEqual([{ workspaceId: "w", id: "t1" }]));
  });
  it("starts what is on screen: a changed task, a chat taken away with its own, one added with none", async () => {
    const r = await show(AS_LAST, undefined, TEAM);
    await r.user.clear(taskOf(3));
    await r.user.type(taskOf(3), "Holidays of Italy");
    await r.user.click((await menu(r, "worker-2")).getByRole("menuitem", { name: "Remove this chat" }));
    expect(taskOf(2).value).toBe("Holidays of Italy");
    await r.user.click(screen.getByRole("button", { name: "Add a chat" }));
    expect([taskOf(3).value, taskOf(3).placeholder]).toEqual(["", "The planner decides what it does"]);
    await r.user.click(start());
    const sent = r.onStart.mock.calls[0][0];
    expect(sent.goal).toMatch(/Worker 1: Start the week on the right day\nWorker 2: Holidays of Italy$/);
    expect([sent.workers.length, sent.numbered]).toEqual([3, true]);
  });
  it("never takes the place of what the person was writing, which is there again after", async () => {
    const mine = await show(AS_LAST);
    await mine.user.keyboard("My own words");
    mine.unmount();
    const r = await show(AS_LAST, undefined, TEAM);
    expect(goal().value).toBe(TEAM.goal);
    await r.user.type(taskOf(1), ", in Italy too");
    r.unmount();
    // Left and opened again, it has what the person changed in it.
    const again = await show(AS_LAST, undefined, TEAM);
    expect(taskOf(1).value).toBe("Start the week on the right day, in Italy too");
    await again.user.click(start());
    await waitFor(() => expect(again.onStart).toHaveBeenCalled());
    again.unmount();
    const own = await show(AS_LAST);
    expect(goal().value).toBe("My own words");
    expect(screen.queryByLabelText(/its task/)).toBeNull();
    await own.user.clear(goal());
  });
  it("whose orchestrator went is there again with what was changed in it, unless the person has words of their own", async () => {
    const r = await show(AS_LAST, undefined, TEAM);
    expect([leftBehind("w", TEAM, "t1"), leftBehind("w", TEAM, undefined)]).toEqual([null, TEAM]);
    r.unmount();
    const mine = await show(AS_LAST);
    await mine.user.keyboard("Mine");
    expect(leftBehind("w", TEAM, undefined)).toBeNull();
    await mine.user.clear(goal());
    forgetProposed("w", TEAM);
    expect(leftBehind("w", TEAM, undefined)).toBeNull();
  });
  it("is seen whole: a field is as tall as what the orchestrator wrote", async () => {
    const tall = vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockReturnValue(900);
    await show(AS_LAST, undefined, TEAM);
    expect([goal(), taskOf(1), taskOf(3)].map((f) => f.style.height)).toEqual(["900px", "900px", "900px"]);
    tall.mockRestore();
    forgetProposed("w", TEAM);
  });
  it("counts the tasks in what the planner can be given", async () => {
    await show(AS_LAST, undefined, { ...TEAM, tasks: [{ text: "x".repeat(4000), provider: null, account: null }] });
    expect(screen.getByText(/^Too long: \d+ of 4000 bytes\.$/)).toBeTruthy();
    expect(start().disabled).toBe(true);
    forgetProposed("w", TEAM);
  });
});
