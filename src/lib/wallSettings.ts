/**
 * Card 6.4: Settings while the Wall is on — five pages, and one for each
 * project. Today's pages stay the names everything else uses (links, search,
 * the remembered page, the tour); this file says where each of them, and each
 * of their rows, is now. `wallSettings.test.ts` walks the whole index and
 * fails on a row with no place here.
 *
 * Pure: no React, no zustand, no Tauri, so node runs the test.
 */

import {
  movedRow,
  movedRowFoundBy,
  settingsLinkTarget,
  type EntryId,
} from "./settingsNav.ts";
import {
  parseRowToken,
  rowToken,
  searchSettings,
  type SearchContext,
  type SettingsSearchEntry,
} from "./settingsSearch.ts";
import { machineWords } from "./platform.ts";
import { howManyWaitLabel } from "./settingsShape.ts";
import type { FieldKey } from "./repositoryPage.ts";

// ── The pages ───────────────────────────────────────────────────────────

export type WallPageId = "look" | "ai" | "account" | "team" | "advanced" | "project";

export type WallSubId =
  | "dictation"
  | "claude-models"
  | "codex-models"
  | "add-project"
  | "broken"
  | "terminal"
  | "files"
  | "computer"
  | "changed"
  | "reset"
  | "sharing"
  | "areas"
  | "review"
  | "checklist"
  | "releases"
  | "version-files"
  | "copies"
  | "worktree-copy"
  | "cache-paths"
  | "project-ai"
  | "team-models";

export const WALL_PAGES: Record<WallPageId, { label: string; lede: string }> = {
  look: { label: "Look and sound", lede: "How Plyloft looks, and when it calls you." },
  ai: { label: "AI", lede: "Which account, which AI and which model do the work." },
  account: { label: "Account and plan", lede: "Your Plyloft account, your plan and your name on GitHub." },
  team: { label: "Team", lede: "The people you work with and the projects you share." },
  advanced: { label: "Advanced", lede: "You rarely need these. Everything works as it comes." },
  project: { label: "Project settings", lede: "" },
};

/** The left column, in order. A project's page is opened from its own menu. */
export const WALL_NAV: readonly Exclude<WallPageId, "project">[] = ["look", "ai", "account", "team", "advanced"];

export const WALL_SUBS: Record<WallSubId, { page: WallPageId; parent?: WallSubId; label: string; lede: string }> = {
  dictation: { page: "look", label: "Dictation", lede: "Hold Space and speak. What you say is written on this Mac and never sent anywhere." },
  "claude-models": { page: "ai", label: "Claude models", lede: "The model and the effort Claude uses for each role." },
  "codex-models": { page: "ai", label: "Codex models", lede: "The model and the effort Codex uses for each role." },
  "add-project": { page: "team", label: "Add a project", lede: "Give the team a project that is on GitHub." },
  broken: { page: "advanced", label: "Something isn’t working", lede: "What needs fixing comes first." },
  terminal: { page: "advanced", label: "Terminal", lede: "For the terminals on your Wall." },
  files: { page: "advanced", label: "Files", lede: "How the files you open read." },
  computer: { page: "advanced", label: "This computer", lede: "What Plyloft does and keeps on this Mac." },
  changed: { page: "advanced", label: "Changed before", lede: "Choices you made that no longer have a place of their own. They still hold until you put them back." },
  reset: { page: "advanced", label: "Put things back", lede: "Your projects, chats and cards stay as they are." },
  sharing: { page: "project", label: "Sharing", lede: "Where the cards live, and whether others get this project’s setup." },
  areas: { page: "project", label: "Areas", lede: "The parts of this project that ship on their own." },
  review: { page: "project", label: "Review", lede: "What a card goes through before it can ship." },
  checklist: { page: "project", parent: "review", label: "Checklist classes", lede: "What the Reviewer looks for in this project, besides what it always checks." },
  releases: { page: "project", label: "Releases", lede: "What a release does, and the files that hold its number." },
  "version-files": { page: "project", parent: "releases", label: "Version files", lede: "The files a release writes the new version number in." },
  copies: { page: "project", label: "Copies", lede: "What each card’s own copy of the project starts with." },
  "worktree-copy": { page: "project", parent: "copies", label: "Files copied in", lede: "Files git leaves out that a card needs, like a .env. Only their names are kept here, never what they hold." },
  "cache-paths": { page: "project", parent: "copies", label: "Extra cache paths", lede: "More folders that builds share. Only folders git ignores are ever shared." },
  "project-ai": { page: "project", label: "AI for this project", lede: "Only where this project should differ from the rest." },
  "team-models": { page: "project", parent: "project-ai", label: "Models suggested for the team", lede: "Anyone can still choose their own." },
};

export interface WallPlace {
  page: WallPageId;
  sub?: WallSubId;
  /** The row's words there (`Section › Label` where a page has two). */
  row?: string;
  /** It has no row to mark: the page's own ⋯ holds it, or the place is it. */
  at?: "menu" | "page";
}

/** Where a place is, in words: the page, then the way down to it. */
export function wallPath(place: WallPlace, projectName?: string | null): string[] {
  const subs: string[] = [];
  for (let s = place.sub; s; s = WALL_SUBS[s].parent) subs.unshift(WALL_SUBS[s].label);
  const top = place.page === "project" && projectName ? [projectName] : place.page === "project" ? [] : ["Settings"];
  return [...top, WALL_PAGES[place.page].label, ...subs];
}

/** The place one step up. */
export function wallParent(place: WallPlace): WallPlace | null {
  if (!place.sub) return null;
  const parent = WALL_SUBS[place.sub].parent;
  return parent ? { page: place.page, sub: parent } : { page: place.page };
}

// ── Where each of today's rows is now ───────────────────────────────────

/** Somewhere that isn't Settings, and what a press on it opens. */
export type WallElsewhere = "copies" | "whats-new" | "first-card" | "tour" | "quick-tour" | "help";

export type WallMove =
  | { here: WallPlace }
  /** No longer a choice: what Plyloft does now. */
  | { gone: string }
  /** Kept, in a place that isn't Settings. `opens`: what a press does there. */
  | { elsewhere: string; opens?: WallElsewhere };

const here = (page: WallPageId, sub?: WallSubId, row?: string): WallMove => ({
  here: { page, ...(sub ? { sub } : {}), ...(row ? { row } : {}) },
});

const held = (at: "menu" | "page", page: WallPageId, sub?: WallSubId): WallMove => ({
  here: { page, ...(sub ? { sub } : {}), at },
});

export const WALL_ROW = {
  textSize: "Text size",
  waiting: "When a chat answers or asks",
  dictation: "Dictation",
  whoBuilds: "Who builds",
  howItAsks: "How it asks you",
  questions: "Answer Claude’s questions",
  runHistory: "Run history",
  addProject: "Add a project",
  putBack: "Put back",
  checkAgain: "Check again",
  setup: "Setup",
} as const;

const RESET = here("advanced", "reset", WALL_ROW.putBack);

/** `page › label`, or `page › section › label` where a page says it twice. */
export const WALL_MOVES: Readonly<Record<string, WallMove>> = {
  // Appearance
  "appearance › Theme": here("look"),
  "appearance › Accent colour on this Mac": { gone: "The Wall is black and white, so there is no color to choose." },
  "appearance › Screen reader support": here("look"),
  "appearance › Open on": { gone: "Plyloft opens on your projects." },
  "appearance › When I close the window": here("advanced", "computer"),
  "appearance › Ask before quitting while a session is working": here("advanced", "computer"),
  "appearance › Show the sidebar": { elsewhere: "The button at the top left of the window hides it and shows it." },
  "appearance › Show how many wait in the menu bar": here("advanced", "computer"),
  "appearance › Reset this page to defaults": RESET,
  // Editor and terminals
  "editor-terminals › What a new tile opens": { gone: "A new chat opens with the AI you chose last." },
  "editor-terminals › Terminal text size": here("look", undefined, WALL_ROW.textSize),
  "editor-terminals › Scrollback": here("advanced", "terminal"),
  "editor-terminals › Tile shell": here("advanced", "terminal"),
  "editor-terminals › Program folders": here("advanced", "terminal"),
  "editor-terminals › Mark where each command starts and ends": here("advanced", "terminal"),
  "editor-terminals › Which shell": here("advanced", "terminal"),
  "editor-terminals › Editor text size": here("look", undefined, WALL_ROW.textSize),
  "editor-terminals › Tab size": here("advanced", "files"),
  "editor-terminals › Line numbers": { gone: "Files always show their line numbers." },
  "editor-terminals › Wrap long lines": here("advanced", "files"),
  "editor-terminals › Show hidden files": { elsewhere: "It is in the ⋯ menu of the files." },
  "editor-terminals › Watch files for changes": here("advanced", "files"),
  "editor-terminals › When a file changes outside Plyloft": { gone: "Plyloft asks only when you have changes you haven’t saved." },
  "editor-terminals › Reset this page to defaults": RESET,
  // AI and models
  "claude-codex › Who builds new cards": here("ai", undefined, WALL_ROW.whoBuilds),
  "claude-codex › After a fix round, check by itself": { gone: "A fix is always checked by itself. Each card can turn that off." },
  "claude-codex › How the Builder asks you": here("ai", undefined, WALL_ROW.howItAsks),
  "claude-codex › Who writes up a discussion": { elsewhere: "You choose it when you start a discussion, and it is remembered." },
  "claude-codex › Models › Claude": here("ai", undefined, "Models › Claude"),
  "claude-codex › Models › Codex": here("ai", undefined, "Models › Codex"),
  "claude-codex › Models › Only in this project": held("page", "project", "project-ai"),
  "claude-codex › Claude accounts › Claude accounts": here("ai", undefined, "Claude accounts"),
  "claude-codex › Pick up where a run left off": { gone: "It was for swarms, which are gone. Chats and cards come back by themselves." },
  "claude-codex › Keep run history for": here("advanced", "computer", WALL_ROW.runHistory),
  "claude-codex › Keep at most": here("advanced", "computer", WALL_ROW.runHistory),
  "claude-codex › Close a run's tile when it finishes": { gone: "A tile a card opened closes by itself when its work is done." },
  "claude-codex › Card checks at once": here("advanced", "computer"),
  "claude-codex › Give card work the notes kept on this Mac": here("advanced", "computer"),
  "claude-codex › Answer Claude's questions in the Inbox": here("ai", undefined, WALL_ROW.questions),
  "claude-codex › Answer Claude’s questions": here("ai", undefined, WALL_ROW.questions),
  "claude-codex › Reset this page to defaults": RESET,
  // Notifications
  "notifications › Tell me about my cards": here("look"),
  "notifications › Tell me when a session is waiting for me": here("look", undefined, WALL_ROW.waiting),
  "notifications › Reset this page to defaults": RESET,
  // Dictation
  "dictation › Hold Space to dictate": here("look", "dictation"),
  "dictation › Model": here("look", "dictation"),
  "dictation › Language": here("look", "dictation"),
  "dictation › The model file": here("look", "dictation"),
  "dictation › whisper.cpp": here("look", "dictation"),
  "dictation › Reset this page to defaults": RESET,
  // Building and checking
  "build-release › Read the repository again": held("menu", "project"),
  "build-release › How to start your app": here("project"),
  "build-release › Findings that block approval": here("project", "review"),
  "build-release › Checks before shipping": here("project"),
  "build-release › The Builder checks its own work first": here("project", "review"),
  "build-release › Checklist classes": here("project", "review"),
  "build-release › Shared build cache": here("project", "copies"),
  "build-release › Extra cache paths": here("project", "copies"),
  "build-release › Files copied in": here("project", "copies"),
  "build-release › Before the Builder starts, run": here("project"),
  // Shipping
  "shipping › Cards go to": here("project"),
  "shipping › How Ship it ships": here("project"),
  "shipping › Fix failing checks by itself": here("project", "review"),
  "shipping › Delete card branches when their trash expires": here("project", "copies"),
  "shipping › Kept after shipping": { elsewhere: "Copies, in the project’s ⋯ menu", opens: "copies" },
  "shipping › After a release, run": here("project"),
  "shipping › Default release": here("project", "releases"),
  "shipping › Version files": here("project", "releases"),
  // General
  "general › Name": here("project"),
  "general › Workspace colour": { gone: "The Wall is black and white, so a project has no color to choose." },
  "general › Board": here("project", "sharing"),
  "general › Back the board with GitHub Issues": here("project", "sharing"),
  "general › Shared setup": here("project", "sharing"),
  "general › Models suggested for the team › Claude": held("page", "project", "team-models"),
  "general › Models suggested for the team › Codex": held("page", "project", "team-models"),
  // Areas and cards' copies
  "areas › Areas": here("project", "areas"),
  "board-worktrees › Look again": { elsewhere: "Copies, in the project’s ⋯ menu, is read again each time it opens", opens: "copies" },
  // Members and library
  "team-workspaces › Join or create a team": here("team"),
  "team-workspaces › Where team workspaces are cloned": here("team"),
  "team-workspaces › Read the team again": held("menu", "team"),
  "team-workspaces › Add somebody": here("team"),
  "team-workspaces › Everyone's access": here("team"),
  "team-workspaces › Seats": here("team"),
  "team-workspaces › Give the team a workspace › Another repository": here("team", "add-project", "Another repository"),
  "team-workspaces › Look through your repositories": here("team", "add-project"),
  "team-workspaces › Repositories you told Plyloft to stop proposing": here("team", "add-project"),
  "team-workspaces › Team skills": here("team"),
  "team-workspaces › Leave this team": here("team"),
  // Setup
  "setup › Setup": here("advanced", "broken"),
  "setup › How setup explains things": { elsewhere: "Setup asks it when it opens." },
  "setup › Projects folder": here("advanced", "computer"),
  "setup › GitHub accounts": here("account"),
  "setup › Guided first card": { elsewhere: "Help › Guided first card", opens: "first-card" },
  "setup › Getting started tour": { elsewhere: "Help › Getting started", opens: "tour" },
  "setup › Take a 1-minute tour": { elsewhere: "Help › Take a 1-minute tour", opens: "quick-tour" },
  "setup › Tips when I open a section": { elsewhere: "Help › Tips when I open a section", opens: "help" },
  "setup › Work with a team": held("page", "team"),
  // Diagnostics
  "diagnostics › Team skills": here("advanced", "broken"),
  "diagnostics › Responsiveness": here("advanced", "broken"),
  "diagnostics › Build cache": here("advanced", "computer"),
  "diagnostics › Reveal log folder": here("advanced", "broken"),
  "diagnostics › Copy tutorial report": here("advanced", "broken"),
  "diagnostics › Look again, from scratch": here("advanced", "broken", WALL_ROW.checkAgain),
  "diagnostics › Reset all settings on this Mac": here("advanced", "reset"),
  // Plan
  "plan › Plan": here("account"),
  "plan › Subscription": here("account"),
  "plan › Billing": here("account", undefined, "Plan"),
  "plan › Start a team": here("account"),
  "plan › Plyloft account": here("account"),
  "plan › This device": here("account"),
  "plan › Last checked": here("account", undefined, "Plan"),
  // Profile
  "profile-licence › Git identity": here("account"),
  "profile-licence › Plyloft": here("advanced"),
  "profile-licence › Updates": here("advanced"),
  "profile-licence › Trademarks": { elsewhere: "Help › New in this version, at the end", opens: "whats-new" },
};

/** Today's pages, and the parts of them that were pages once. */
const PAGE_MOVES: Readonly<Record<string, WallMove>> = {
  appearance: here("look"),
  "appearance › Startup": here("advanced", "computer"),
  "editor-terminals": here("advanced", "terminal"),
  "editor-terminals › Editor": here("advanced", "files"),
  "editor-terminals › Terminals and shell": here("advanced", "terminal"),
  notifications: here("look"),
  dictation: here("look", "dictation"),
  "claude-codex": here("ai"),
  "claude-codex › Builds and runs": here("ai"),
  "build-release": here("project"),
  shipping: here("project"),
  general: here("project"),
  "general › Board": here("project", "sharing"),
  areas: here("project", "areas"),
  "board-worktrees": { elsewhere: "Copies, in the project’s ⋯ menu", opens: "copies" },
  "team-workspaces": here("team"),
  setup: here("advanced", "broken"),
  diagnostics: here("advanced", "broken"),
  "diagnostics › Reset": here("advanced", "reset"),
  plan: here("account"),
  "profile-licence": here("account"),
};

const moveKey = (e: { page: string; section?: string; label: string }) => `${e.page} › ${rowToken(e)}`;

/** The same rows by the name each has on Windows too ("this PC"). */
const PLACES: Readonly<Record<string, WallMove>> = {
  ...WALL_MOVES,
  ...Object.fromEntries(Object.entries(WALL_MOVES).map(([row, move]) => [machineWords(row, "windows"), move])),
  [`appearance › ${howManyWaitLabel(true)}`]: WALL_MOVES[`appearance › ${howManyWaitLabel(false)}`],
};

/** Whether an entry has a place of its own, and not only its page's. */
export const wallPlaced = (e: SettingsSearchEntry): boolean =>
  e.kind === "page" ? !!(PAGE_MOVES[`${e.page} › ${e.label}`] ?? PAGE_MOVES[e.page]) : !!PLACES[moveKey(e)];

/** Where an entry of today's index is now. One that was given no place is
 *  where its page is: the tests stop it, Settings open all the same. */
export function wallMoveOf(entry: SettingsSearchEntry): WallMove {
  if (entry.kind === "page") return PAGE_MOVES[`${entry.page} › ${entry.label}`] ?? PAGE_MOVES[entry.page] ?? here("look");
  const move = PLACES[moveKey(entry)] ?? PAGE_MOVES[entry.page] ?? here("look");
  return "here" in move && !move.here.row && !move.here.at ? { here: { ...move.here, row: entry.label } } : move;
}

// ── Links ───────────────────────────────────────────────────────────────

/** Ids a link can name that stand for a part of a page. */
const LINK_MOVES: Readonly<Record<string, WallMove>> = {
  board: here("project", "sharing"),
  "board-repo": here("project", "sharing"),
  worktrees: PAGE_MOVES["board-worktrees"],
  "terminals-shell": here("advanced", "terminal"),
  shell: here("advanced", "terminal", "Tile shell"),
  terminals: here("advanced", "terminal"),
  editor: here("advanced", "files"),
  startup: here("advanced", "computer"),
  reset: here("advanced", "reset"),
};

/** A link (an id, and the row it names) to its place; null: nobody's id. A
 *  row it names that has no place of its own stays as it was said: a Claude
 *  account's row is named after the account. */
export function wallLink(id: string, row?: string | null): WallMove | null {
  const moved = movedRow(id, row);
  const page = moved ? moved.to : settingsLinkTarget(id);
  if (!page) return null;
  const label = moved ? moved.now : row;
  if (!label) return LINK_MOVES[id] ?? PAGE_MOVES[page];
  const { section, label: bare } = parseRowToken(label);
  const exact = PLACES[`${page} › ${label}`];
  const key = exact
    ? `${page} › ${label}`
    : Object.keys(PLACES).find((k) => k.startsWith(`${page} › `) && k.endsWith(` › ${bare}`) && (!section || k.includes(section)));
  const move = key ? PLACES[key] : null;
  if (!move) {
    const at = LINK_MOVES[id] ?? PAGE_MOVES[page];
    return "here" in at ? { here: { ...at.here, row: label } } : at;
  }
  return "here" in move && !move.here.row && !move.here.at ? { here: { ...move.here, row: bare } } : move;
}

/** The page remembered on this computer stays one of today's, so that turning
 *  the Wall off finds it. A project's page is never remembered. */
export const REMEMBERED: Record<Exclude<WallPageId, "project">, EntryId> = {
  look: "appearance",
  ai: "claude-codex",
  account: "plan",
  team: "team-workspaces",
  advanced: "diagnostics",
};

export function wallReopen(remembered: string | null | undefined): Exclude<WallPageId, "project"> {
  const entry = remembered ? settingsLinkTarget(remembered) : null;
  const move = entry ? PAGE_MOVES[entry] : null;
  return move && "here" in move && move.here.page !== "project" ? move.here.page : "look";
}

/** The pages as the app's sentences name them, and as they are named now; the
 *  longer names first. `wallSettings.test.ts` reads every sentence. */
const SAID: readonly (readonly [string, string])[] = [
  ["Settings › Cards › AI and models sets how many", "Settings › Advanced › This computer sets how many"],
  ["Settings › Cards › AI and models › How the Builder asks you", "Settings › AI › How it asks you"],
  ["Settings › Cards › AI and models", "Settings › AI"],
  ["Settings › Cards › Building and checking", "Project settings"],
  ["Settings › This repository › Build and release", "Project settings"],
  ["Settings › Cards › Shipping", "Project settings"],
  ["Settings › Shipping", "Project settings"],
  ["Settings › Project › General", "Project settings › Sharing"],
  ["Settings › Project › Areas", "Project settings › Areas"],
  ["Settings › Project › Cards' copies", "Copies, in the project’s ⋯ menu,"],
  ["Settings › Look and feel › Editor and terminals › Command blocks", "Settings › Advanced › Terminal"],
  ["Settings › Look and feel › Editor and terminals", "Settings › Advanced › Terminal"],
  ["Settings › Look and feel › Dictation", "Settings › Look and sound › Dictation"],
  ["Settings › Look and feel › Appearance", "Settings › Look and sound"],
  ["Settings › Look and feel › Notifications", "Settings › Look and sound"],
  ["Settings › Team › Members and library › Library", "Settings › Team"],
  ["Settings › Team › Members and library", "Settings › Team"],
  ["Settings › Setup and account › Setup › GitHub accounts", "Settings › Account and plan"],
  ["Settings › Setup and account › Setup › GitHub", "Settings › Account and plan"],
  ["Settings › Setup and account › Setup › Account for each project", "Project settings › Sharing"],
  ["Settings › Setup and account › Setup", "Settings › Advanced › Something isn’t working"],
  ["Settings › Setup and account › Diagnostics", "Settings › Advanced › Something isn’t working"],
  ["Settings › Setup and account › Plan", "Settings › Account and plan"],
  ["Settings › Setup and account › Profile", "Settings › Account and plan"],
];

/** The same places named without their first step. After `SAID`. */
const SHORT: readonly (readonly [string, string])[] = [
  ["New › Resume… or History › Sessions", "History › Sessions"],
  [". Terminals › Copies", ". The project’s Copies"],
  ["Terminals › Copies", "the project’s Copies"],
  ["in Editor and terminals", "in Settings › Advanced › Terminal"],
  ["choose New → Resume…", "go to History › Sessions"],
];

/** A sentence of the app, with the places it names as the Wall has them. */
export function wallWords(text: string): string {
  if (!/ › |New → |Editor and terminals/.test(text)) return text;
  return [...SAID, ...SHORT].reduce((said, [then, now]) => said.split(then).join(now), text);
}

// ── A project's fields ──────────────────────────────────────────────────

const FIELD_SUB: Partial<Record<FieldKey, WallSubId>> = {
  selfCheck: "review",
  reviewChecklist: "review",
  versionFiles: "releases",
  releaseKind: "releases",
  areas: "releases",
  worktreeCopy: "copies",
  sharedBuildCache: "copies",
  cachePaths: "copies",
};

/** Where the publish bar's jump finds a changed field. */
export function subOfField(key: string): WallSubId | null {
  return FIELD_SUB[key as FieldKey] ?? null;
}

// ── Search ──────────────────────────────────────────────────────────────

export interface WallResult {
  /** The row's name now. */
  label: string;
  /** "Settings › AI › Claude models", or what became of it. */
  trail: string;
  value: string | null;
  /** Its name on today's pages, when that is how it was found. */
  was: string | null;
  move: WallMove;
}

export interface WallResultGroup {
  name: string;
  results: WallResult[];
}

/**
 * Today's search, with today's words and the new ones, and each result where
 * it is now. One result for each place: Terminal and Editor text size are one
 * row.
 */
export function searchWall(query: string, index: readonly SettingsSearchEntry[], ctx: SearchContext = {}): WallResultGroup[] {
  const source = new Map<SettingsSearchEntry, SettingsSearchEntry>();
  const words = index.map((e) => {
    const move = wallMoveOf(e);
    const label = e.kind === "setting" && "here" in move && move.here.at ? e.label : (nameOf(move) ?? e.label);
    const now: SettingsSearchEntry = label === e.label ? { ...e } : { ...e, label, synonyms: [e.label, ...e.synonyms] };
    source.set(now, e);
    return now;
  });
  const found = searchSettings(query, words, {
    ...ctx,
    currentValue: ctx.currentValue && ((e) => ctx.currentValue!(source.get(e) ?? e)),
  });
  const groups = new Map<string, WallResult[]>();
  const seen = new Set<string>();
  for (const r of found) {
    const old = source.get(r.entry)!;
    const move = wallMoveOf(old);
    const key = "here" in move ? `${move.here.page}/${move.here.sub ?? ""}/${move.here.row ?? (move.here.at ? old.label : "")}` : `${old.label}/${JSON.stringify(move)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const older = movedRowFoundBy(old.page, old.label, query)?.row ?? null;
    const result: WallResult = {
      label: r.entry.label,
      trail: "here" in move ? [...wallPath(move.here), ...(move.here.at === "menu" ? ["⋯"] : [])].join(" › ") : "gone" in move ? move.gone : move.elsewhere,
      value: "here" in move ? r.value : null,
      was: older ?? (old.label !== r.entry.label && old.kind === "setting" && !matches(r.entry.label, query) ? old.label : null),
      move,
    };
    const name = "here" in move ? WALL_PAGES[move.here.page].label : "gone" in move ? "Not a choice any more" : "Not in Settings any more";
    groups.set(name, [...(groups.get(name) ?? []), result]);
  }
  return [...groups].map(([name, results]) => ({ name, results }));
}

function matches(label: string, query: string): boolean {
  const l = label.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => l.includes(w));
}

/** What a place is called in a list of results. */
function nameOf(move: WallMove): string | null {
  if (!("here" in move)) return null;
  const { row, sub, page } = move.here;
  if (row) return parseRowToken(row).label;
  return sub ? WALL_SUBS[sub].label : WALL_PAGES[page].label;
}
