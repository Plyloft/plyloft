// The card page as it opens from the Wall (card 3.7), on an invented card:
// the real page over made-up answers. &card=ready|failed|asked|closed|new
// and stop|local|waiting|merge|unshipped|area|trust|nochecks; &inbox: the same card
// in the Inbox, beside two chats and its tile.
import { mockIPC } from "@tauri-apps/api/mocks";
import { CardDetailPanel } from "../components/CardDetailPanel";
import { WorkspaceSidebar } from "../components/WorkspaceSidebar";
import type { FileDiff, KanbanCard } from "../ipc";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useKanban } from "../store/kanbanStore";
import { keepShipElsewhere } from "../hooks/useKeptShip";
import { useBuilder } from "../store/builderStore";
import { InboxPanel } from "../components/InboxPanel";
import { WallPage } from "../components/wallPage/WallPage";
import { WallWatch } from "../components/wallPage/WallWatch";
import { FOLDER_TRUST_REFUSAL } from "../lib/claudeReviewTrust";
import { useInbox } from "../store/inboxStore";
import { useTiles } from "../store/tileStore";
import { useCardArea } from "../store/cardAreaStore";
import { useFixRound } from "../store/fixRoundStore";
import { type CenterMode, useUi } from "../store/uiStore";
import { useWorkspaces } from "../store/workspaceStore";

const NOW = Date.now();
const lines = "   export function SignInForm() {\n     const [email, setEmail] = useState(\"\");\n+    const [stay, setStay] = useState(true);\n     const send = async () => {\n-      await signIn(email);\n+      await signIn(email, { stay });\n     };\n";
const file = (path: string, kind: FileDiff["kind"] = "modified"): FileDiff => ({ path, kind, hunks: [{ header: "@@ -14,6 +14,7 @@", oldStart: 14, oldLines: 6, newStart: 14, newLines: 7, body: lines }] });
const review = { snapshotN: 1, provider: "codex", degraded: false, status: "done", verdict: "approve", at: NOW - 60_000, findings: [] };
const builder = (over: object = {}) => ({ vendor: "claude", bypass: false, startedAt: NOW - 900_000, sessionLost: false, snapshots: [{ n: 1, sha: "s1", at: NOW - 120_000 }], ...over });
const done = { columnId: "complete", lastRunStatus: "success", verifyStatus: "passed", worktreePath: "/code/notes/.w/sign-in", branchName: "card/sign-in", builder: builder({ review }) };
const onGitHub = { reviewStatus: "merged", worktreeBase: { source: "origin", commit: "abc", refName: "origin/main", originSlug: "o/r" }, prUrl: "https://github.com/o/r/pull/5", pr: { number: 5, state: "open", checks: "passing", checksTotal: 1, checksPassed: 1, checksPending: 0, failingChecks: [], mergeable: "mergeable", reviewDecision: "none", headSha: "s1", openedAt: NOW, checkedAt: NOW } };
const noChecks = { verifyHistory: [{ verifyRunId: "r", status: "passed", startedAt: 1, endedAt: 2, steps: [] }] };
const CARDS: Record<string, object> = {
  ready: done,
  skipped: { ...done, builder: builder() },
  failed: { ...done, columnId: "in_progress", verifyStatus: "failed", builder: builder() },
  asked: { ...done, columnId: "in_progress", builder: builder({ review: { ...review, verdict: "changes_requested" } }) },
  closed: { ...done, prUrl: "https://github.com/o/r/pull/5", pr: { number: 5, state: "closed", closedAt: NOW } },
  new: { columnId: "todo" },
  nochecks: { ...done, ...noChecks, columnId: "in_progress", builder: builder({ review: { ...review, status: "skipped", verdict: null } }) },
  trust: { ...done, ...noChecks, columnId: "in_progress", builder: builder({ review: { ...review, provider: "claude", status: "failed", verdict: null, error: `No eligible reviewer: ${FOLDER_TRUST_REFUSAL}`, failureReason: "No Reviewer was available on this Mac." } }) },
  stop: { ...done, columnId: "in_progress", verifyStatus: "failed", builder: builder({ ptyId: "p" }) },
  local: { ...done, worktreeBase: { source: "localAhead", commit: "abc", refName: "main", originSlug: "o/r" } },
  waiting: { ...done, ...onGitHub, pr: { ...onGitHub.pr, checks: "pending", checksPassed: 0, checksPending: 1 } },
  merge: { ...done, ...onGitHub },
  unshipped: done,
  area: { ...done, columnId: "in_progress", builder: builder({ review: { ...review, verdict: "changes_requested" } }) },
};

const area = (id: string, name: string) => ({ id, name, path: `${id}/`, root: false, first: false, targetBranch: "main", branch: "main", versionFiles: null, tagPrefix: `${id}-`, label: `area:${id}`, lookAt: null });
const AREAS = { kind: "needsArea", areas: [area("app", "App"), area("site", "Site")], area: null, sentence: null, suggested: "app", editable: true, fits: ["app", "site"] };

export function mockCard(which: string, many: boolean) {
  const files = many ? Array.from({ length: 23 }, (_, i) => file(`src/pages/Page${i + 1}.tsx`)) : [file("src/pages/SignInForm.tsx"), file("src/lib/session.ts"), file("src/pages/SignInForm.test.tsx", "added")];
  const none = which === "nochecks" || which === "trust";
  const said: Record<string, unknown> = {
    claude_review_trust_status: { folder: "/plyloft/claude-sessions", trusted: false },
    card_review_diff: { cardId: "c", baseBranch: "main", cardBranch: "card/sign-in", files, generatedAt: NOW },
    card_review_tip: { branchTip: "s1", commitsSinceReview: 0 },
    card_outcome: { filesChanged: files.length, verifyConfigured: !none, isRecon: false, reconVerdictNegative: false, hasRemote: !none },
    card_overlap_check: [], reviewer_list: [], ship_pending_release: { release: null, unreadable: null }, ship_pending_count: 0, ship_unverified_count: 0,
    card_local_base_commits: { target: "main", count: 2, subjects: ["Fix the footer", "New logo"] },
    deploy_what_changes: { targetBranch: "main", services: [], checks: [{ file: "ci.yml", name: "CI", jobs: ["test"] }], project: null, railwayReadAt: null, changed: 1 },
    ...(which === "area" ? { card_area_state: AREAS } : {}),
    drain_status: { draining: false, startedAt: null },
  };
  mockIPC((cmd, args) => (cmd === "compare_tile_answer" ? said[`answer:${(args as { ptyId: string }).ptyId}`] : said[cmd]) ?? null, { shouldMockEvents: true });
  const w = { id: "w", name: "Notes app", cwd: "/code/notes", kanbanSyncMode: "local" };
  useWorkspaces.setState({ workspaces: [w] as never, activeId: "w" });
  const card = { id: "c", workspaceId: "w", title: "Sign-in page", notes: "A sign-in page. People stay signed in after they close the browser.", position: 0, createdAt: NOW - 3_600_000, updatedAt: NOW, ...CARDS[which] } as unknown as KanbanCard;
  useKanban.setState({ byWorkspace: { w: { cards: [card], loaded: true, loading: false, error: null } } } as never);
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS, appearance: { ...DEFAULT_SETTINGS.appearance, theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light" }, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
  if (which === "stop") {
    useBuilder.setState({ byCard: { c: { ptyId: "p", vendor: "claude", startedAt: NOW, pending: [] } }, selfCheck: { c: { workspaceId: "w", startedAt: NOW, deliveredAt: NOW, message: "", token: "t" } } } as never);
    useFixRound.setState({ checking: { c: { since: NOW, snapshots: 1 } } });
  }
  if (which === "unshipped") keepShipElsewhere("w", "c", "ship-it", new Error("fatal: unable to access 'https://github.com/o/r.git/': Could not resolve host: github.com"), false, true);
  if (which === "area") setTimeout(() => useCardArea.getState().ask("c"), 600);
  if (new URLSearchParams(location.search).has("inbox")) {
    const at = NOW - 120_000;
    const chat = (id: string, label: string, answer: string) => {
      said[`answer:${id}`] = { vendor: "claude", conversation: "known", turn: "done", answer, answerKind: "text", cut: false, fromEarlierTurn: false, finishedAtMs: at };
      return { id, workspaceId: "w", kind: "claude", ptyId: id, label, cwd: "/code/notes", startedAt: at - 60_000, status: "running", pendingClose: false, expanded: false, lastOutputAt: at, promptBoxIdle: true, submittedAt: at - 30_000, readiness: { lastOutputAt: at, matcherIdle: true, leftReadyAt: at - 30_000 } };
    };
    useTiles.setState({ byWorkspace: { w: { tiles: [chat("a", "Broken links", "I fixed the three broken links in the help pages."), chat("b", "New logo", "Both versions are in the folder. Which of the two should I use in the header?")], expandedTileId: null } } } as never);
    const feed = { generatedAt: NOW, windowDays: 28, events: [{ id: "e", kind: "review_needed", group: "needs_you", workspaceId: "w", workspaceName: "Notes app", cardId: "c", runId: null, title: "Sign-in page", detail: null, url: null, at, seenAt: null, seenEligible: true }], costRollup: [], eligibilityProof: {} };
    said.inbox_feed = feed;
    useInbox.setState({ feed } as never);
  }
  // &press=<selector>: pressed once the page stands.
  const press = new URLSearchParams(location.search).get("press");
  if (press) setTimeout(() => document.querySelector<HTMLElement>(press)?.click(), 700);
  // &from=board|inbox|wall: where it was opened.
  const from = (new URLSearchParams(location.search).get("from") ?? "wall") as CenterMode;
  useUi.setState({ centerMode: { w: "board" }, selectedCardId: { w: "c" }, cardFromWall: { w: "c" }, ...(from === "board" ? {} : { cardFrom: { w: { mode: from } } }) });
}

export function CardPageSample() {
  const inbox = new URLSearchParams(location.search).get("inbox");
  return (
    <div className="ws-shell" style={{ height: "100vh" }}>
      <div className="ws-shell-body">
        <div className="shell-sidebar-slot" data-presentation="docked" style={{ width: 240 }}><WorkspaceSidebar env={null} /></div>
        <div className="ws-shell-grid shell-stage"><div className="center-stage">{inbox === "wall" ? <div className="center-mode-host center-mode-wall"><WallPage workspaceId="w" /></div> : inbox !== null ? <div className="center-mode-host"><InboxPanel /></div> : <div className="center-card-host"><CardDetailPanel workspaceId="w" /></div>}<WallWatch /></div></div>
      </div>
    </div>
  );
}
