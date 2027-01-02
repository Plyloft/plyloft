// Card 6.4: Settings on the Wall. Every row of today's index is asked for the
// way a link asks for it, and has to be found, drawn and marked at its place.
import { afterEach, describe, expect, it, vi } from "vitest";
import { within } from "@testing-library/react";
import { SettingsOverlay } from "../components/SettingsOverlay";
import { Row, RowBriefContext, RowSays } from "../components/ux";
import { SETTINGS_INDEX } from "../lib/settingsIndex";
import { rowToken } from "../lib/settingsSearch";
import type { Settings } from "../lib/settingsShape";
import { WALL_NAV, WALL_PAGES, wallMoveOf, wallPath } from "../lib/wallSettings";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useToasts } from "../store/toastStore";
import { useUi } from "../store/uiStore";
import { useWorkspaces } from "../store/workspaceStore";
import { setPlatformForTests } from "../lib/platform";
import { useAccount } from "../store/accountStore";
import { useLicense } from "../store/licenseStore";
import { setTeamAllowed } from "./planGates";
import { clearLeaveGuard, setLeaveGuard, type LeaveGuard } from "../lib/leaveGuard";
import { act, renderUi, screen, tauri, waitFor } from "./render";

const WS = { id: "w", name: "Notes app", cwd: "/p/notes", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null };
const OTHER = { ...WS, id: "x", name: "Shop", cwd: "/p/shop" };

const PLAN = {
  signedIn: true, login: "owner", sub: "1", plan: "team", teamRepo: "owner/team", teamRole: "owner", status: "active",
  periodEnd: Date.UTC(2099, 0, 1), exp: Date.UTC(2099, 0, 1), comp: false, entitlementValid: true, lastCheckedAt: 1,
  offline: false, lastKnownPlan: "team", deviceName: "Mac",
  team: { state: "here", device: null, teamRepo: "owner/team", role: "owner" },
};
const FREE = { ...PLAN, plan: "free", teamRepo: null, teamRole: null, lastKnownPlan: "free", team: null };
const TEAM = {
  teamRepo: "owner/team", teamName: "Our team", ownerLogin: "owner", isOwner: true, login: "owner", membership: "member",
  members: [{ login: "owner", owner: true }, { login: "friend", owner: false }], membershipReason: null, membershipStale: false,
  ignoredRepos: ["owner/old"], cloneRoot: "/code", cloneRootIsDefault: true, hasClone: true, workspaces: [], skills: [],
  refusedSkills: [], canWriteLibrary: true, writeLibraryReason: null, libraryDivergence: null, libraryInterruption: null, error: null,
};
const DOCTOR = {
  tools: [], projectSkills: null, microphone: null, whisperModel: null, dictationShell: null, sharedDefinition: null,
  probeError: null, allRequiredOk: true, aiReady: true, gitIdentity: null, teamSkills: { detail: "2 skills", blocked: null },
};

interface Play {
  wall?: boolean;
  workspaces?: object[];
  page?: string | null;
  behavior?: Partial<Settings["behavior"]>;
  /** With the owner's own team, on the Team plan. */
  team?: boolean;
}

function open({ wall = true, workspaces = [WS], page = null, behavior = {}, team = false }: Play = {}) {
  tauri().allowUnhandled();
  let stored: Settings = {
    ...DEFAULT_SETTINGS,
    behavior: { ...DEFAULT_SETTINGS.behavior, wall, ...behavior },
    windows: { settings: null, settingsPage: page },
  };
  useSettings.setState({ settings: stored, loaded: true } as never);
  useWorkspaces.setState({ workspaces, activeId: workspaces.length ? "w" : null } as never);
  useAccount.setState({ info: team ? PLAN : FREE, loaded: true } as never);
  setTeamAllowed(team);
  useLicense.setState({ info: team ? { status: "valid", team: "Our team", teamRepo: "owner/team" } : null, loaded: true } as never);
  const r = renderUi(<SettingsOverlay />, {
    fixtures: {
      settings_get: () => stored,
      settings_set: ({ settings: next }: Record<string, unknown>) => (stored = next as Settings),
      dependency_doctor: () => DOCTOR,
      dictation_status: () => ({ whisperCli: null, models: [] }),
      build_cache_status: () => ({ workspaceId: "w", workspaceName: "Notes app", enabled: true, status: { exists: true, bytes: 5 } }),
      ...(team
        ? {
            team_status: () => TEAM,
            team_refresh: () => TEAM,
            team_work_mode: { mode: "team", chosen: true },
            team_member_states: { members: [], problems: [] },
            team_member_ids: { members: [{ sub: "1", login: "owner" }], unresolved: [] },
            team_create_defaults: { login: "owner", workspaces: [] },
            team_billing_get: () => ({ stage: "manage", error: null, team: { teamRepo: "owner/team", owner: { sub: "1", login: "owner" }, seats: 3, assigned: [], status: "active", periodEnd: null } }),
          }
        : {}),
    },
  });
  act(() => useUi.getState().setSettingsOverlayOpen(true));
  return r;
}

const link = (page: string, row?: string, workspaceId = "w") =>
  act(() => useUi.getState().openSettingsSection(page, { workspaceId, row }));
const title = (name: string) => screen.findByRole("heading", { level: 1, name });

/** What has to be so for a row to be there. */
const WHEN: Record<string, Play & { windows?: boolean }> = {
  "appearance › When I close the window": { windows: true },
  "editor-terminals › Which shell": { behavior: { commandBlocksEnabled: true } },
  "plan › Subscription": { team: true },
  "plan › This device": { team: true },
};

describe("Settings on the Wall", () => {
  const rows = SETTINGS_INDEX.filter((e) => e.kind === "setting");
  for (const e of rows) {
    const move = wallMoveOf(e);
    if (!("here" in move) || move.here.at) continue;
    const key = `${e.page} › ${rowToken(e)}`;
    const { windows, ...play } = WHEN[key] ?? { team: e.page === "team-workspaces" && !/Join or create/.test(e.label) };
    it(`finds ${key} on ${wallPath(move.here).join(" › ")}`, async () => {
      if (windows) setPlatformForTests("windows");
      open(play);
      link(e.page, rowToken(e));
      await waitFor(() => expect(document.querySelector(".ux-row-found")).toBeTruthy(), { timeout: 1500 });
    });
  }

  it("has five pages, and a project's own is opened by its link and not remembered", async () => {
    const { user } = open({ page: "appearance" });
    await title("Look and sound");
    const nav = screen.getByRole("navigation", { name: "Settings" });
    expect(within(nav).getAllByRole("button").map((b) => b.textContent)).toEqual(WALL_NAV.map((id) => WALL_PAGES[id].label));
    await user.click(within(nav).getByRole("button", { name: "AI" }));
    await title("AI");
    await waitFor(() => expect(useSettings.getState().settings.windows.settingsPage).toBe("claude-codex"));
    link("general");
    await title("Project settings");
    expect(useSettings.getState().settings.windows.settingsPage).toBe("claude-codex");
  });

  it("goes back one step at a time with Esc, then closes", async () => {
    const { user } = open();
    link("dictation");
    await title("Dictation");
    await user.keyboard("{Escape}");
    await title("Look and sound");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull());
  });

  it("finds a row by its old name and says what became of one that is gone", async () => {
    const { user } = open();
    const field = await screen.findByPlaceholderText("Search settings");
    await user.type(field, "accent colour");
    expect(await screen.findByText("The Wall is black and white, so there is no color to choose.")).toBeTruthy();
    await user.clear(field);
    await user.type(field, "terminal text size");
    await user.click(await screen.findByRole("button", { name: /Text size.*was Terminal text size/ }));
    await title("Look and sound");
    await waitFor(() => expect(document.querySelector(".ux-row-found")).toBeTruthy());
  });

  it("asks which project a row is for, when there is more than one", async () => {
    const { user } = open({ workspaces: [WS, OTHER] });
    await user.type(await screen.findByPlaceholderText("Search settings"), "checks before shipping");
    await user.click(await screen.findByRole("button", { name: /Checks before shipping/ }));
    const sheet = await screen.findByRole("dialog", { name: "In which project?" });
    const shop = within(sheet).getByText("Shop").closest(".ux-row") as HTMLElement;
    await user.click(within(shop).getByRole("button", { name: "Open" }));
    await title("Project settings");
    expect(useWorkspaces.getState().activeId).toBe("x");
    await waitFor(() => expect(document.querySelector(".ux-row-found")).toBeTruthy());
  });

  it("refuses checks it can't read as steps, and keeps what was typed", async () => {
    const { user } = open();
    link("build-release", "Checks before shipping");
    const field = await screen.findByRole("textbox", { name: "Checks before shipping" });
    await user.clear(field);
    await user.type(field, "npm test → /other{Enter}");
    expect(await screen.findByText(/“\/other” is a command for Claude/)).toBeTruthy();
    expect((field as HTMLInputElement).value).toBe("npm test → /other");
    expect(tauri().calls.some((c) => /set|save|publish/.test(c.cmd) && JSON.stringify(c).includes("/other"))).toBe(false);
  });

  it("asks once about a draft before a link opens another project", async () => {
    open({ workspaces: [WS, OTHER] });
    link("general");
    await title("Project settings");
    let leave: (() => void) | null = null;
    let asked = 0;
    const guard: LeaveGuard = (proceed) => {
      asked += 1;
      leave = proceed;
      return false;
    };
    setLeaveGuard(guard);
    link("shipping", undefined, "x");
    expect([asked, useWorkspaces.getState().activeId]).toEqual([1, "w"]);
    clearLeaveGuard(guard);
    act(() => leave!());
    await waitFor(() => expect(useWorkspaces.getState().activeId).toBe("x"));
    expect(asked).toBe(1);
  });

  const ASKS = "Claude asks before it changes a file or runs a command, unless you changed that in Claude.";
  const whole = /^Plyloft adds nothing: .* Your project itself changes only when you press Ship it\.$/;
  const box = () => document.querySelector(".ux-row-whole");

  it("says each row in a line, and the whole of it to a screen reader", async () => {
    open();
    link("claude-codex");
    const line = await screen.findByText(ASKS);
    const control = screen.getByRole("combobox", { name: "How it asks you" });
    expect(line.getAttribute("aria-hidden")).toBe("true");
    expect(document.getElementById(control.getAttribute("aria-describedby")!)).toBe(line.parentElement);
    expect(line.nextElementSibling!.textContent).toMatch(whole);
    expect(screen.getByText("Each account signs in on its own.")).toBeTruthy();
    expect(screen.getByText("Builder: Codex’s own default · Reviewer: Codex’s own default")).toBeTruthy();
  });

  it("shows the whole of it in a box of its own, and the line stays as it is", async () => {
    const { user } = open();
    link("claude-codex");
    const line = await screen.findByText(ASKS);
    const row = line.closest(".ux-row")!;
    const before = line.parentElement!.outerHTML;
    await user.hover(line);
    await waitFor(() => expect(box()?.textContent).toMatch(whole));
    // Over the page: nothing in the row's own flow is another.
    expect([box()!.parentElement, line.parentElement!.outerHTML]).toEqual([row, before]);
    await user.unhover(line);
    expect(box()).toBeNull();
  });

  it("opens the box for the keyboard, and Esc closes that alone", async () => {
    const { user } = open();
    link("general");
    const field = await screen.findByRole("textbox", { name: "Before the Builder starts, run" });
    act(() => field.focus());
    await waitFor(() => expect(box()?.textContent).toContain("$PLYLOFT_PORT_BASE"));
    await user.keyboard("{Escape}");
    expect(box()).toBeNull();
    await title("Project settings");
    expect(document.activeElement).toBe(field);
  });

  // The walk of join 21: a press in an empty command and out of it said "None".
  for (const wall of [true, false]) {
    it(`says and saves nothing for a field that is left as it was, Wall ${wall ? "on" : "off"}`, async () => {
      const { user } = open({ wall });
      const saves = () => tauri().calls.filter((c) => /worktree_settings_set|workspace_rename|project_config_set/.test(c.cmd));
      link(wall ? "general" : "build-release");
      const command = await screen.findByRole("textbox", { name: "Before the Builder starts, run" });
      await user.click(command);
      await user.keyboard("{Enter}");
      await user.tab();
      link("general");
      const name = await screen.findByRole("textbox", { name: "Name" });
      await user.click(name);
      await user.keyboard("{Enter}");
      await user.tab();
      await act(async () => void (await new Promise((done) => setTimeout(done, 50))));
      expect(saves()).toEqual([]);
      expect(useToasts.getState().toasts).toEqual([]);
    });
  }

  it("saves a command once, and again only when it is another one", async () => {
    let kept: string | null = null;
    const { user } = open();
    tauri().fixture("worktree_settings_get", () => ({ worktreeSetup: kept }));
    tauri().fixture("worktree_settings_set", ({ worktreeSetup }: Record<string, unknown>) => ({ worktreeSetup: (kept = (worktreeSetup as string) || null) }));
    const sent = () => tauri().callsOf("worktree_settings_set").map((c) => (c.args as { worktreeSetup: string }).worktreeSetup);
    link("general");
    const command = await screen.findByRole("textbox", { name: "Before the Builder starts, run" });
    await user.type(command, "npm ci{Enter}");
    await user.tab();
    await waitFor(() => expect(sent()).toEqual(["npm ci"]));
    await user.clear(command);
    await user.tab();
    await waitFor(() => expect(sent()).toEqual(["npm ci", ""]));
  });

  const MISSING = "Plyloft can't find npm in the program folders new tiles get.";
  const notFound = ({ kind, value }: Record<string, unknown>) => ({
    kind, value, windows: false, level: value === "npm ci" ? "warn" : "ok", resolved: null, saveAs: value, fix: null, broken: false,
    findings: value === "npm ci" ? [{ kind: "commandNotFound", word: "npm" }] : [],
  });

  // The walk of join 21: the warning beside the field moved it under the name
  // and pushed the rows below down.
  it("says what a command can't find in the line under the name, never beside the field", async () => {
    let kept: string | null = null;
    const { user } = open();
    tauri().fixture("setting_check", notFound);
    tauri().fixture("worktree_settings_get", () => ({ worktreeSetup: kept }));
    tauri().fixture("worktree_settings_set", ({ worktreeSetup }: Record<string, unknown>) => ({ worktreeSetup: (kept = (worktreeSetup as string) || null) }));
    link("general");
    const command = await screen.findByRole("textbox", { name: "Before the Builder starts, run" });
    const row = command.closest<HTMLElement>(".ux-row")!;
    const line = () => row.querySelector(".ux-row-hint")!;
    // The place a screen reader listens to is there before the words are.
    const heard = within(row).getByRole("status");
    expect([heard.textContent, line().textContent]).toEqual(["", expect.stringContaining("In each card’s copy")]);
    await user.type(command, "npm ci{Enter}");
    await waitFor(() => expect(heard.textContent).toBe(MISSING));
    expect(line().querySelector("[aria-hidden]")!.textContent).toBe("New chats and terminals can’t find npm.");
    expect(line().querySelector(".ux-row-says-sign")).toBeTruthy();
    expect(row.querySelector(".ux-row-side")!.textContent).not.toContain("find npm");
    // The explanation isn't lost: in the box, and read with the field.
    await waitFor(() => expect(box()?.textContent).toMatch(/^Plyloft can't find npm .* \$PLYLOFT_PORT_BASE/));
    expect(document.getElementById(command.getAttribute("aria-describedby")!)).toBe(line());
    await user.clear(command);
    await user.type(command, "make{Enter}");
    await waitFor(() => expect(heard.textContent).toBe(""));
    expect(line().querySelector("[aria-hidden]")!.textContent).toContain("In each card’s copy");
  });

  it("keeps that warning beside the field with the Wall off", async () => {
    open({ wall: false });
    tauri().fixture("setting_check", notFound);
    tauri().fixture("worktree_settings_get", () => ({ worktreeSetup: "npm ci" }));
    link("build-release");
    const said = await screen.findByText(MISSING);
    expect(said.className).toBe("ux-row-value");
    expect(said.closest(".ux-row-side")).toBeTruthy();
    expect(said.closest(".ux-row")!.querySelector("[role=status]")).toBeNull();
  });

  it("gives a refused value, a plain word and a changed row the same line", () => {
    const page = (says: React.ReactNode, changed = false) => (
      <RowBriefContext.Provider value={(hint) => hint}>
        <Row kind="text" label="Size" hint="From 10 to 24." changed={changed ? { hint: "Changed here." } : undefined}>
          <input />
          {says}
        </Row>
      </RowBriefContext.Provider>
    );
    const r = renderUi(page(<RowSays text="Write a number." warn alert />));
    const line = () => document.querySelector(".ux-row-hint")!;
    expect(screen.getByRole("alert").textContent).toBe("Write a number.");
    expect(line().querySelector(".ux-row-says-sign")).toBeTruthy();
    r.rerender(page(<RowSays text="Saved as 10." />));
    expect(line().querySelector(".ux-row-says")!.textContent).toBe("Saved as 10.");
    expect(line().querySelector(".ux-row-says-sign")).toBeNull();
    // A change not published yet keeps its words, after the warning's.
    r.rerender(page(<RowSays text="Not there." warn />, true));
    expect(line().textContent).toBe("Not there.Not there. Changed here.");
    r.rerender(page(null));
    expect(line().textContent).toBe("From 10 to 24.");
  });

  it("keeps what each of a row's two fields says, and opens the box for the keyboard already there", async () => {
    const page = (days: string | null, runs: string | null) => (
      <RowBriefContext.Provider value={(hint) => hint}>
        <Row kind="text" label="Keep runs" hint="Older ones go.">
          <input aria-label="Days" />
          <RowSays text={days} warn alert />
          <input aria-label="At most" />
          <RowSays text={runs} warn alert />
        </Row>
      </RowBriefContext.Provider>
    );
    const r = renderUi(page(null, null));
    const shown = () => document.querySelector(".ux-row-says-text")?.textContent;
    act(() => screen.getByLabelText("Days").focus());
    expect(box()).toBeNull();
    r.rerender(page("Days is a number.", null));
    expect([shown(), box()?.textContent]).toEqual(["Days is a number.", "Days is a number. Older ones go."]);
    r.rerender(page("Days is a number.", "At most is a number."));
    expect([shown(), box()?.textContent]).toEqual(["Days is a number.", "Days is a number. At most is a number. Older ones go."]);
    expect(screen.getAllByRole("alert").map((a) => a.textContent)).toEqual(["Days is a number.", "At most is a number."]);
    r.rerender(page("Days is a number.", null));
    expect(shown()).toBe("Days is a number.");
    r.rerender(page(null, "At most is a number."));
    expect(shown()).toBe("At most is a number.");
    // With the keyboard elsewhere, new words open nothing.
    r.rerender(page(null, null));
    act(() => (document.activeElement as HTMLElement).blur());
    r.rerender(page("Days is a number.", null));
    expect(box()).toBeNull();
  });

  it("takes the first press below a field that has its box open", async () => {
    const { user } = open();
    link("general");
    await user.click(await screen.findByRole("textbox", { name: "Before the Builder starts, run" }));
    await waitFor(() => expect(box()).toBeTruthy());
    await user.click(screen.getByRole("button", { name: /^Checks before shipping — choose/ }));
    expect(await screen.findByRole("menu")).toBeTruthy();
    expect(box()).toBeNull();
  });

  it("doesn't open the box again by itself, and leaves Esc to a sheet over it", async () => {
    const heard = vi.fn();
    window.addEventListener("keydown", heard);
    const page = (changed: boolean) => (
      <RowBriefContext.Provider value={() => "Short."}>
        <Row kind="text" label="Setup" hint="The whole of it." changed={changed ? { hint: "Changed here." } : undefined}>
          <input aria-label="Setup" />
        </Row>
        <div role="dialog" aria-label="Sheet"><button>In the sheet</button></div>
      </RowBriefContext.Provider>
    );
    const r = renderUi(page(false));
    const field = () => screen.getByRole("textbox", { name: "Setup" });
    const sheet = () => screen.getByRole("button", { name: "In the sheet" });
    act(() => field().focus());
    expect(box()).toBeTruthy();
    r.rerender(page(true));
    expect(box()).toBeNull();
    act(() => sheet().focus());
    r.rerender(page(false));
    expect(box()).toBeNull();

    await r.user.hover(screen.getByText("Short."));
    await waitFor(() => expect(box()).toBeTruthy());
    await r.user.keyboard("{Escape}");
    expect([heard.mock.calls.length, !!box()]).toEqual([1, true]);
    window.removeEventListener("keydown", heard);
  });

  it("is today's Settings with the Wall off", async () => {
    open({ wall: false });
    await title("Appearance");
    expect(screen.getByRole("navigation", { name: "Settings sections" })).toBeTruthy();
    expect(document.querySelector(".wall-settings")).toBeNull();
  });
});

afterEach(() => setPlatformForTests(null));
