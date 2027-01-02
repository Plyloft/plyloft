import { useEffect, useState, type CSSProperties } from "react";
import { mockIPC } from "@tauri-apps/api/mocks";
import { ModeHeader } from "../components/ModeHeader";
import { WorkspaceSidebar } from "../components/WorkspaceSidebar";
import { WallEmpty, WallSurface } from "../components/wall";
import { NONE_OPEN } from "../components/wallPage/WallPage";
import { WallRest } from "../components/wallPage/WallRest";
import type { WallRestRows } from "../hooks/useWallRest";
import "../components/wallPage/wallPage.css";
import { CONNECT_WAS_ON, WallBarActions } from "../components/wallPage/WallBarActions";
import { WallNoticeLine } from "../components/wallPage/WallNoChat";
import { WallBoard } from "../components/wallPage/WallBoard";
import { WallBox } from "../components/wallPage/WallBox";
import { useInboxQuestions } from "../store/askedInInbox";
import { useDoctor } from "../store/doctorStore";
import { syncedHere } from "../lib/firstProject";
import type { WallItem } from "../lib/wallItems";
import { ROW_FOLDER_GONE } from "../lib/terminalConversations";
import { wallTileProps, type SpeakerFacts } from "../lib/wallSentence";
import { usePaused } from "../store/pausedStore";
import { useReopenAll } from "../store/reopenAll";
import { useNotResumed } from "../store/wallResume";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import type { MachineLoad } from "../lib/machineLoad";
import { useMachineLoad } from "../store/machineLoadStore";
import { useClaudeAccounts } from "../store/claudeAccountsStore";
import { useUi } from "../store/uiStore";
import { useWallBox, type Box } from "../store/wallBox";
import { useWorkspaces } from "../store/workspaceStore";
import { ACCOUNTS, chat, item, NOW, state, why } from "./WallSentences";

/** What was opened, for a check from outside. */
const opened = (item: WallItem) => void (document.body.dataset.opened = `${document.body.dataset.opened ?? ""}${item.name}. `);
const over = state("yourTurn");
const work = { account: { known: true, id: "work" } } as const;
const own = { place: "copy" } as const;

/** One invented project, as many tiles as asked: a first one alone, then an
 *  ordinary day, then a full one. */
const TILES: [WallItem, SpeakerFacts?][] = [
  [item("Sign-in page", [chat("a", "claude", state("asks", "choice"), work)]), { waiting: "Should people stay signed in after they close the browser?" }],
  [item("Search in notes", [chat("b", "codex", state("working", undefined, 12))], own)],
  [item("Export to PDF", [chat("c", "claude", over, own)], { kind: "card", checked: true, reason: why("Ready to ship", "ship"), ...own })],
  [item("Calendar with weeks that start on Sunday", [
    chat("l", "claude", state("idle"), { role: "lead" }), chat("p", "claude", state("working"), { role: "worker", ...own }),
    chat("q", "codex", state("working"), { role: "worker", ...own }), chat("r", "codex", state("idle"), { role: "reviewer" }),
  ], { kind: "team", place: "mixed", state: { ...state("working", undefined, 38), by: "p" } })],
  [item("Broken links", [chat("d", "claude", over)]), { answer: { text: "Two links in the footer were broken; both now go to the help page.", asks: false } }],
  [item("Help page", [chat("e", "claude", state("paused", undefined, 65), { ...work, tileId: null })])],
  [item("Prices test", [chat("f", "codex", state("asks", "choice", 9))]), { question: "Would you like to run the following command? · $ npm test", permission: { does: "run", what: "npm test" } }],
  [item("Print a note", [chat("g", "claude", over, { ...work, ...own })], { kind: "card", checked: false, reason: why("Checks failed", "card"), ...own })],
  [item("Dark mode", [chat("h", "claude", over, own)], { kind: "copy", checked: false, ...own }), { answer: { text: "The settings page now has a dark mode.", asks: false } }],
  [item("Welcome email", [chat("i", "codex", state("working", undefined, 2), own)], { kind: "card", ...own })],
  [item("News page", [chat("j", "claude", state("paused", "usageLimit"), work)]), { resetsAt: "3:30pm (Europe/Rome)" }],
  [item("Menu on small screens", [chat("k", "claude", state("working", undefined, 4), { ...work, ...own })], own)],
  [item("Terminal", [chat("m", "shell", state("open"), { account: null })])],
  [item("Photos in the notes", [chat("n", "codex", state("paused", undefined, 200), { tileId: null })])],
];

useWorkspaces.setState({ workspaces: [{ id: "w", name: "Notes app", cwd: "/w" }] as never, activeId: "w" });
useDoctor.setState({ env: { claudePath: "/c", codexPath: "/x" } } as never);

/** `&ask=1`: Claude's questions as they wait with their setting on. The first
 *  fits its tile, a team's says whose it is, and a long one opens the chat. */
const option = (label: string, description = "") => ({ label, description });
const ASKED: Record<string, { question: string; options: { label: string; description: string }[] }> = {
  a: { question: "Should people stay signed in after they close the browser?", options: [option("Yes, for 30 days", "They sign in again once a month."), option("Only if they ask for it", "A box to tick on the sign-in page."), option("No", "They sign in each time.")] },
  r: { question: "Which day does the week start on?", options: [option("Sunday"), option("Monday"), option("The one of their country", "Read from the computer’s settings.")] },
  d: { question: "How should broken links be shown?", options: ["In the page", "In a list", "In an email", "Nowhere"].map((label) => option(label, "This is how it works, what it costs and what it leaves out, told at some length so that it can’t be all in view at once in a small window. ".repeat(2))) },
};
export function askOnTiles(): void {
  const askedAt = Date.now() - 4 * 60_000;
  useInboxQuestions.setState({
    waiting: Object.entries(ASKED).map(([ptyId, q]) => ({ id: `q-${ptyId}`, ptyId, askedAt, expiresAt: askedAt + 570_000, questions: [{ header: "", multiSelect: false, ...q }] })),
  });
  for (const [it] of TILES) {
    const m = it.members.find((x) => x.ptyId && ASKED[x.ptyId]);
    if (m) Object.assign(it, { state: { kind: "asks", since: NOW - 4 * 60_000, question: "choice", by: m.id } });
  }
}

/** After a restart: every chat that was open is paused. */
const LEFT = ["Sign-in page", "Search in notes", "Broken links", "Help page", "Calendar with weeks that start on Sunday"];
const RESTARTED: typeof TILES = LEFT.map((name, i) => [item(name, [chat(`p${i}`, i === 1 ? "codex" : "claude", state("paused", undefined, 65), { ...(i % 2 ? own : work), tileId: null })])]);
// Two that share a copy, and one paused beside one that went on.
RESTARTED[1] = [item(LEFT[1], ["p1", "p5"].map((id) => chat(id, "codex", state("paused", undefined, 65), { ...own, tileId: null })), { kind: "copy", ...own })];
RESTARTED[4] = [item(LEFT[4], [chat("u", "claude", state("working", undefined, 3), own), chat("p4", "claude", state("paused", undefined, 65), { ...own, tileId: null })], { kind: "copy", ...own, state: { ...state("working", undefined, 3), by: "u" } })];
usePaused.setState({ byWorkspace: { w: ["e", "n", "p0", "p1", "p2", "p3", "p4", "p5"].map((id, i) => ({ id, kind: "claude", cwd: "/w", cliSessionId: id, startedAt: i, live: false, title: LEFT[i - 2] })) } } as never);

export const sampleTiles = (count: number, of: typeof TILES = TILES) => of.slice(0, count).map(([it, facts], i) => {
  const its = { ...it, id: `chat:w:${i}`, workspaceId: "w", startedAt: i };
  return { item: its, spoken: its, tile: wallTileProps(its, { now: NOW, accounts: ACCOUNTS, of: () => facts ?? {} }) };
});

/** `&need=none`: no AI on this computer; `&need=out`: Codex signed out. */
function seedNeed(need: string): void {
  useDoctor.setState((need === "none" ? { env: {} } : { report: { tools: [{ id: "codex", auth: { signedIn: false } }] } }) as never);
}

/** `&rows=1`: the closed chats (`&rows=5`: as many as there can be) and the
 *  cards on the Board. */
const closed = (id: string, title: string, kind: "claude" | "codex", says: string, why: string | null = null) => ({ key: id, title, says, why, session: { id, kind, cwd: "/w", cliSessionId: id, title } });
const restOf = (many: boolean) => ({
  notStarted: many ? 12 : 1,
  closed: [
    closed("4", "Broken links", "claude", "Claude · 4 h ago"), closed("5", "Print a note", "codex", "Codex · yesterday"),
    ...(many ? [closed("6", "A calendar whose weeks start on the day of the country the person is in", "claude", "Claude · studio@work · yesterday"), closed("7", "Help page", "claude", "Claude · 2 days ago", ROW_FOLDER_GONE), closed("8", "Prices test", "codex", "Codex · 3 days ago")] : []),
  ],
  elsewhere: 0, chatsUnread: false, accountOf: () => null, reading: false,
}) as unknown as WallRestRows;

/** The Wall's page itself, with `count` tiles: for screenshots. `restarted`:
 *  as it is after a restart; `resuming`: with its chats being opened. */
export function WallPageSample({ count, height = "100vh", restarted, resuming, need, synced, rows }: { count: number; height?: string; restarted?: boolean; resuming?: boolean; need?: string | null; synced?: boolean; rows?: string | null }) {
  useState(() => need && seedNeed(need));
  const tiles = sampleTiles(count, restarted ? RESTARTED : TILES).map(({ item: its, tile }) => {
    const gone = resuming && its.members[0].id === "p1" ? ({ state: "quiet", stateWords: "Paused", alone: true, say: ROW_FOLDER_GONE } as const) : null;
    return { item: its, spoken: its, tile: gone ? { ...tile, time: undefined, ...gone } : tile };
  });
  useEffect(() => {
    if (!resuming) return;
    useNotResumed.setState({ byRow: { p1: { words: ROW_FOLDER_GONE, can: "gone" } } });
    useReopenAll.setState({ run: { queue: ["w"], asked: [{ workspaceId: "w", rows: ["p2", "p3", "p4"].map((id) => ({ id, title: "" })), open: async () => null }], now: { workspaceId: "w", title: LEFT[2], rowId: "p2" }, done: 2, total: 5, stopping: false } });
  }, [resuming]);
  return (
    <div className="center-mode-host center-mode-wall" style={{ height, "--stage-wall-top": "56px" } as CSSProperties}>
      <WallSurface>
        <div className="wall-page-bar"><ModeHeader mode="wall" workspaceId="w" title={null} /><WallBarActions workspaceId="w" items={tiles.map((t) => t.item)} out={new Set()} waits={tiles.some((t) => t.tile.state === "needs-you")} now={NOW} /></div>
        <div className="wall-page"><div className="wall-page-tiles">
        {restarted && !resuming && <WallNoticeLine workspaceId="w" notices={[{ kind: "connect", title: CONNECT_WAS_ON, text: "", choices: [] }]} />}
        {(count > 0 || rows) && (
          <div className="wall-board-scroll">
            {count > 0 && <WallBoard label="Chats and cards" tiles={tiles} onOpen={opened} />}
            {rows && !count && need === "none" && <WallEmpty>{NONE_OPEN}</WallEmpty>}
            {rows && <WallRest workspaceId="w" rest={restOf(rows === "5")} />}
          </div>
        )}
        <WallBox workspaceId="w" resume={!rows} usual={need === "out" ? "codex" : "claude"} alone={count === 0 && !rows} under={synced ? syncedHere("icloud") : null} />
        </div></div>
      </WallSurface>
    </div>
  );
}

/** The whole window: the app's own sidebar beside it. Nothing is saved. */
export function WallWindowSample({ count }: { count: number }) {
  return (
    <div className="ws-shell" style={{ height: "100vh" }}>
      <div className="ws-shell-body">
        <div className="shell-sidebar-slot" data-presentation="docked" style={{ width: 240 }}>
          <WorkspaceSidebar env={null} />
        </div>
        <div className="ws-shell-grid shell-stage">
          <div className="center-stage">
            <WallPageSample count={count} height="100%" />
          </div>
        </div>
      </div>
    </div>
  );
}
/** `?box=full`: everything the box can say at once. */
const FULL: Box = {
  loaded: true, pick: { provider: "claude", account: "work" }, said: { why: "limit", who: "Claude · Work" },
  text: "Make the export to PDF keep the pictures of the notes.\nThe one in the picture is missing.",
  files: [{ path: "/a.png", name: "Pasted image 2026-12-31 17.02.11.png" }],
  unsent: [{ id: "u", tileId: "t", who: "Codex", text: "Check that the search finds words with accents", files: [], why: "trust", back: false }],
  gone: [], notKept: false,
};
const GB = 1024 ** 3;
const sampleLoad = (slow: boolean) => ({
  cores: 10, busyCores: slow ? 9.6 : 3.1, endedCores: 0, busy: slow, says: null, heaviest: null, saidCores: null, memory: "good", memoryTotal: 16 * GB, live: true, trend: null, reading: false,
  sessions: [], plyloft: { cores: 0.4, memoryBytes: GB, programs: [] }, unplaced: null, beside: [],
});

/** `slow`: the computer has been full for a minute. */
export function mockWindow(slow = false) {
  // A page drawn for a picture may count as hidden, and asks nothing.
  useMachineLoad.setState({ load: sampleLoad(slow) as MachineLoad });
  useClaudeAccounts.setState({ rows: ACCOUNTS as never });
  if (new URLSearchParams(location.search).get("box") === "full") useWallBox.setState({ byWorkspace: { w: FULL } });
  mockIPC((cmd) => (cmd === "machine_load" ? sampleLoad(slow) : cmd === "machine_cpu_percent" ? (slow ? 96 : 31) : cmd === "drain_status" ? { draining: false, startedAt: null } : cmd === "ship_pending_count" || cmd === "ship_unverified_count" ? 0 : cmd === "workspace_adoption_status" && new URLSearchParams(location.search).has("notices") ? { action: { kind: "ask" }, githubRepo: "acme/notes-app", boardRepo: null, repoBoard: null } : null), { shouldMockEvents: true });
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall: true } }, loaded: true });
  useUi.setState({ centerMode: { w: "wall" } });
}
