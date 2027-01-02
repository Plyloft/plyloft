import { mockIPC } from "@tauri-apps/api/mocks";
import { ModeHeader } from "../components/ModeHeader";
import { WallSurface } from "../components/wall";
import type { ProposedTeam } from "../lib/newTeam";
import { NewTeam } from "../components/wallPage/NewTeam";
import { FALLBACK_CATALOG } from "../lib/modelCatalog";
import { useClaudeAccounts } from "../store/claudeAccountsStore";

const claude = { provider: "Claude" }, codex = { provider: "Codex" };
const ROWS = (out: boolean) => [
  { id: null, name: "Work", signedIn: "yes", isCurrent: true, folder: null },
  { id: "p", name: "Personal", signedIn: out ? "no" : "yes", isCurrent: false, folder: null },
];
const CATALOG = {
  ...FALLBACK_CATALOG, claudeEffort: true,
  claude: { ...FALLBACK_CATALOG.claude, models: [{ id: "claude-opus-5-6", label: "Opus 5.6" }, { id: "claude-sonnet-5-5", label: "Sonnet 5.5" }, { id: "claude-haiku-5-5", label: "Haiku 5.5" }] },
  codex: { ...FALLBACK_CATALOG.codex, models: [{ id: "gpt-6-astra", label: "GPT-6-Astra" }] },
};
const LAST = {
  lead: claude, workers: [claude, { ...claude, account: "p", model: "claude-opus-5-6", effort: "high" }], reviewer: codex,
  limits: { extra: 2, wakes: 20, hours: 4, rounds: 2 }, checks: true,
};

/** `now`: `checks` (they need an OK), `account` (one isn't signed in), `gone`
 *  (one of the last team was removed). */
export function mockNewTeam(now: string) {
  const rows = ROWS(now === "account");
  useClaudeAccounts.setState({ rows: rows as never });
  const last = now === "gone" ? { ...LAST, workers: [claude, { ...claude, account: "old", model: "claude-opus-5-6" }] } : LAST;
  const checks = { needsOk: now === "checks", firstTime: true, approved: [], hash: "h", who: null, changedAt: null, current: ["npm run lint", "npm test"].map((text) => ({ command: "npm", args: text.split(" ").slice(1), claude: false, text })) };
  mockIPC((cmd) => ({
    last_team_load: last, ai_accounts_list: rows, model_catalog_get: CATALOG, copy_start_point: { target: "main", fromGitHub: true },
    connect_run_tools: { Claude: { version: "2.1.358", state: "ok" }, Codex: { version: "0.180.0", state: "ok" } },
    checks_consent_view: { checks, install: { needsOk: false, approved: null, current: null, who: null, changedAt: null, waiting: null } },
  } as Record<string, unknown>)[cmd] ?? null, { shouldMockEvents: true });
}

/** One the orchestrator proposed. */
export const PROPOSED: ProposedTeam = { id: "t", goal: "A better calendar\nThe week starts on the right day, a month can be printed and public holidays show.", tasks: [
  { text: "Start the week on the right day\nIn the month and in the week view, from the setting. Add a test for Sunday and one for Monday.\n\nThe setting is the one the settings page already has. Where somebody never chose, use the day of their region.\nCheck it on a year that begins on a Sunday, on one that begins on a Monday, and across the change of the year, in both views.\nChange no stored date.", provider: null, account: null },
  { text: "Print a month\nOne page, with each day’s notes cut to two lines. Nothing else of the page is printed.", provider: "Codex", account: null },
  { text: "Show public holidays\nTheir names under the day’s number, for the chosen country. A setting turns them off.", provider: "Claude", account: "p" },
] };

/** A team before it starts: for screenshots. */
export function NewTeamSample({ proposed }: { proposed?: ProposedTeam }) {
  return (
    <WallSurface>
      <div className="wall-page-bar"><ModeHeader mode="wall" workspaceId="w" title={null} trail={["New team"]} onModeCrumb={() => {}} /></div>
      <div className="wall-map-place"><NewTeam ws="w" proposed={proposed} onStart={async () => null} /></div>
    </WallSurface>
  );
}
