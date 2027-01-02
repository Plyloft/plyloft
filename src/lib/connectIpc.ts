import { invoke } from "@tauri-apps/api/core";

export interface Peer {
  name?: string | null;
  role?: string | null;
  id: string;
  pty: string;
  account: string | null;
  cwd: string;
  provider: string;
  version?: string | null;
  trial?: boolean;
  trialAvailable?: boolean;
  /** Its CLI runs through another program (Windows): no tools, by hand. */
  launcher?: boolean;
  ready: boolean;
  pending_resume?: boolean;
  /** Plyloft knows which conversation it is: only then is a link of it kept. */
  identified?: boolean;
  capable: boolean;
  paused: boolean;
  /** The person's mark on this launch. */
  orchestrator?: boolean;
}

/** The only words about a chat's screen that ever leave the window. */
/** `background`: at its prompt, while something it started still runs. */
export type ChatState = "working" | "yourTurn" | "background" | "asksPerson" | "usageLimit" | "unknown";

export interface Requirement {
  repo: string;
  kind: "ci" | "branch" | "merged";
  sha: string;
  target: string;
}

export interface Edge {
  requirements?: Requirement[];
  id: string;
  from: string;
  to: string;
  both: boolean;
  topic: string;
  paused: boolean;
  delegate: string | null;
  remaining?: number;
  until?: number;
  wake?: number;
  /** The end that takes tasks from the other one, an orchestrator. */
  tasksTo?: string | null;
}

/** Who else worked in a folder. `sameAs` are chats of this room. */
export interface SharedFolder {
  sharingKnown: boolean;
  sameAs: string[];
  others: number;
}

/** What Plyloft read with git in the folder a chat was opened in, now. */
export interface ChatFacts extends SharedFolder {
  folder: string;
  /** Null: not known. */
  git: boolean | null;
  branch: string | null;
  commit: string | null;
  /** Files not committed yet. */
  changed: number | null;
}

/** The same folder, compared with what it was when the chat got the task. */
export interface TaskFacts extends SharedFolder {
  folder: string;
  branch: string | null;
  commit: string | null;
  change: "none" | "seen" | "unknown";
  files: number | null;
  /** How many aren't in that commit. Null: not known. */
  uncommitted?: number | null;
}

export interface TeamFacts {
  chats: Record<string, ChatFacts>;
  tasks: Record<string, TaskFacts>;
}

export interface Item {
  /** Read by Plyloft when the chat reported the end of a task. */
  facts?: TaskFacts | null;
  /** When the chat took the task. */
  receivedAt?: number | null;
  topic?: string | null;
  reason?: string | null;
  evidence?: { rule: Requirement; state: "pending" | "verified" | "failed" | "different" | "unknown"; checked: number }[];
  progress?: { stage: "resumed" | "accepted" | "completed" | "blocked" | "declined"; text: string; at: number; note: string }[];
  id: string;
  from: string;
  to: string[];
  text: string;
  revision: string;
  kind: "note" | "ask" | "task";
  status:
    "waiting" | "manual" | "approved" | "rejected" | "cancelled" | "expired" | "uncertain" | "sent" | "read" |
    "received" | "accepted" | "completed" | "blocked" | "declined";
  /** Set by Plyloft on a report about a task, never by the text itself. */
  report?: { task: string; state: "completed" | "blocked" | "declined" } | null;
  reviews: { by: string; origin?: "agent" | "member"; approve: boolean; text: string }[];
  received: string[];
  /** Plyloft woke its chat for it. */
  woken?: boolean;
  notices?: Record<string, "sent" | "unavailable">;
  created: number;
  deadline?: number;
  delegated: boolean;
  held?: boolean;
  relayable?: boolean;
  origin?: "agent" | "member";
}

export interface RestoreOffer {
  target?: { id: string } | null;
  id: string;
  source: string;
  /** The source was the orchestrator, and the role typed for it. Restored
   *  only with the press that says so. */
  orchestrator?: boolean;
  role?: string | null;
  links: { requirements?: Requirement[]; id: string; counterpart: string; outgoing: boolean; both: boolean; topic: string;
    /** Who took tasks: the other chat, or the one that moved. */
    tasks?: "counterpart" | "chat" | null }[];
}

/** The links saved before the last quit, while the person decides. */
export interface TeamOffer {
  chats: { id: string | null; provider: string; name?: string | null;
    /** Asks for its title (`connectTeamTitles`). */
    key?: string;
    /** Terminals' own title of a chat without a name. Added here, never saved. */
    title?: string; role: string | null; orchestrator: boolean;
    state: "open" | "unverified" | "missing" | "twice" | "paused" }[];
  /** Every link the press would make, and those it wouldn't. `from`, `to` and
   *  `tasksTo` are places in `chats`. */
  links: { from: number; to: number; both: boolean; topic: string; tasksTo: number | null;
    state: "ready" | "waiting" | "checks" | "paused" }[];
  /** By proposal: the place in `chats` of the chat that made it. */
  proposers?: Record<string, number>;
}

export type Provider = "Claude" | "Codex";
export type RunPart = "lead" | "worker" | "reviewer";
/** The orchestrator is always in the project folder. */
export type RunPlace = "copies" | "project";
export interface RunLimits { extra: number; wakes: number; hours: number; rounds: number }
/** `newer`: later versions too, while the team lasts. */
export type RunTrials = Partial<Record<Provider, { version: string | null; newer: boolean }>>;
/** `opening` and `messaging`: a window claimed that step. `held`: the person
 *  has to do something there first, `why` says what. */
export type SlotState = "toOpen" | "opening" | "toMessage" | "messaging" | "on" | "held" | "gone";
/** Why a place waits (`held`) or is empty (`gone`). `noAnswer`, `closed`,
 *  `ended` and `left` come from the backend. */
export type SlotWhy = "trust" | "signIn" | "permission" | "question" | "settingUp" | "setupFailed" | "noCopy" | "disk" |
  "trial" | "text" | "sentence" | "busy" | "unclear" | "failed" | "noTools" | "skipped" | "noAnswer" | "closed" | "ended" | "left";
/** The place of one chat in the team, also while no chat is in it. */
export interface RunSlot {
  slot: string;
  provider: Provider;
  part: RunPart;
  /** The orchestrator's own words, untrusted. Shown, never typed. */
  role: string | null;
  byLead: boolean;
  copyId: string | null;
  /** What the person chose. Null or absent: as they set it in that AI. */
  model?: string | null;
  effort?: string | null;
  /** Where its chat ran last as the team knows it, or what the person chose. */
  account?: string | null;
  /** While paused: the conversation Resume opens again. */
  conversation?: string | null;
  place: RunPlace;
  state: SlotState;
  why: SlotWhy | null;
  /** Its terminal, also before the chat is in `nodes`. */
  pty: string | null;
  /** The chat in it, as in `nodes`. */
  chat: string | null;
  /** The person closed it or went on without it: Resume leaves it out,
   *  unless it plans the work. Still known after a restart, unlike `why`. */
  closed?: boolean;
  /** Set by the window: it goes on in a terminal without a tile. */
  hidden?: boolean;
  /** Set by the window: what the person calls its chat. */
  called?: string;
}
/** The one step the window may claim now. */
export interface RunTodo {
  slot: string;
  /** `message`: the role message, the first time. `resume`: the other one. */
  do: "open" | "reopen" | "message" | "resume";
  provider: Provider;
  part: RunPart;
  place: RunPlace;
  copyId: string | null;
  /** For `message` and `resume`. */
  pty: string | null;
  /** For `reopen`: the conversation in Terminals' own record. */
  conversation: string | null;
  /** For `open`: a conversation opens where Terminals’ record has it. */
  account?: string | null;
}
/** What Plyloft does with one task, before the orchestrator hears of it. */
export interface RunAfter {
  task: string;
  slot: string;
  /** Fix rounds used. */
  round: number;
  /** `asksChecks`: the task changed the checks, or they are commands of the
   *  project (`commands`). `checksOk` answers. */
  stage: "working" | "reported" | "asksChecks" | "checking" | "reviewing" | "fixing" | "done";
  /** The fix or the review it waits for. */
  now: string | null;
  base: string | null;
  commit: string | null;
  checks: "passed" | "failed" | "sharedFolder" | "notAllowed" | "noneSet" | "noDisk" | "notRun" | null;
  /** Names of the steps that weren't run. */
  notRun: string[];
  checksOk: boolean | null;
  /** What it waits for an OK to run ("npm test"). None where the task changed
   *  the check files. */
  commands?: string[];
  review: "approve" | "changes" | "notDone" | null;
  resumed: boolean;
  told: boolean;
  /** Fix rounds the person gave it past the limit. */
  more?: number;
  /** The person took it as it is: over, never approved. */
  taken?: boolean;
}
/** A task that stopped with something still wrong, and what the person can
 *  answer. `mark` goes back with the answer: it is about exactly this. */
export interface RunBlock {
  task: string;
  slot: string;
  what: "findings" | "checksFailed";
  round: number;
  rounds: number;
  commit: string | null;
  /** That commit came after the one that was looked at. */
  moved?: boolean;
  /** What was found, whole. Null: no longer known, or `tooLong`. */
  found: string | null;
  tooLong?: boolean;
  can: ("again" | "take")[];
  mark: string;
}
export type RunWhy = "person" | "time" | "used" | "usageLimit" | "failures" | "pausedAll" | "lead" | "quit";
export interface RunLook {
  what: "blocked" | "declined" | "noAnswer" | "findings" | "checksFailed" | "checksNotRun" | "notReviewed" | "chatEnded" | "noChange" | "lost" | "chatPaused";
  task: string | null;
  slot: string | null;
}
/** One consent of the person for a team that works to the end. */
export interface TeamRun {
  id: string;
  /** `finished`: it was ready for the person when Plyloft was closed, and no
   *  chat of it is open since. `ready` is true then, as it was. */
  state: "on" | "paused" | "finished";
  why: RunWhy | null;
  goal: string;
  startedAt: number;
  until: number | null;
  limits: RunLimits;
  used: { extra: number; wakes: number; ms: number };
  place: RunPlace;
  checks: boolean;
  trials: RunTrials;
  slots: RunSlot[];
  /** At most one. */
  todo: RunTodo[];
  after: RunAfter[];
  /** Over. With nothing in `look`: "Ready for you". */
  ready: boolean;
  look: RunLook[];
  /** Empty while it is paused. */
  blocks?: RunBlock[];
  /** The proposals of the chat that plans, by ID: also while it isn’t here. */
  proposals?: string[];
  /** Chats still in a turn while it is paused. */
  finishing: string[];
  /** Paused with no wake or no time left: Resume needs `more`. */
  spent: boolean;
  /** Where something is due and nothing has moved for some minutes,
   *  whatever the reason (`run/still.rs`). */
  still?: RunStill[];
}
export interface RunStill { slot: string; what: "open" | "background" | "plan" | "start" | "check" | "line" | "copy" | "rest" }
/** One chat as the person chose it. No model: as they set it in that AI,
 *  and nothing is passed to it. */
/** `account`: an id of that AI's accounts (Claude's Main is `"main"`). Absent:
 *  the one its new chats start on. */
export interface RunPick { provider: Provider; model?: string; effort?: string; account?: string }
/** At Resume. `fresh`: its conversation can't be had, so it starts a new one. */
export interface ResumePick extends RunPick { fresh?: boolean }
/** What the person's sheet says, whole. */
export interface RunConsent {
  goal: string;
  lead: RunPick;
  workers: RunPick[];
  reviewer: RunPick | null;
  place: RunPlace;
  limits: RunLimits;
  checks: boolean;
  trials?: RunTrials;
  /** The goal has a task for each chat that works, by number: "Worker 2" is
   *  what the planner sees of the second. */
  numbered?: true;
  /** The page with Start said that Codex commits in its copy without asking
   *  (`readOn`). Without it Codex asks. */
  codexCommits?: true;
}
export type CardStep = "waiting" | "starting" | "working" | "ready" | "needsYou" | "merged";
/** Cards the person read and ticked, started a few at a time. */
export interface CardRun {
  proposal: string;
  /** In the order to start them. */
  cards: { id: string; step: CardStep }[];
  atOnce: number;
  afterMerge: boolean;
  hours: number;
  /** Time used, up to the last pause. */
  ms: number;
  until: number | null;
  /** Null: it is on. `team`: the team was stopped. */
  why: "person" | "time" | "refused" | "asked" | "team" | "quit" | null;
}

export interface ConnectState {
  run?: TeamRun | null;
  cardRun?: CardRun | null;
  team?: TeamOffer | null;
  restores?: RestoreOffer[];
  trials?: Record<string, string>;
  /** While Connect is off: whose installed version would need a trial. */
  asksTrial?: string[];
  /** Terminals whose Claude went on to another conversation: outside Connect. */
  left?: string[];
  /** A verified receive call is open. An idle session with tools is not listening. */
  listening?: string[];
  /** By chat: until when it waits, or when its last wait was over. */
  waits?: Record<string, { until: number | null; ended: number | null; /** Nothing came in 35 minutes. */ ranOut: boolean }>;
  /** By orchestrator: the person let Plyloft start its team's chats again. */
  waking?: Record<string, { left: number; of: number; until: number; stopped: "used" | "time" | "paused" | "usageLimit" | "person" | null }>;
  standby?: Record<string, {
    until: number;
    remaining: number;
    started: boolean;
    waiting: boolean;
    sources: string[];
  }>;
  enabled: boolean;
  paused: boolean;
  version: number;
  nodes: Peer[];
  edges: Edge[];
  items: Item[];
  proposals?: Proposal[];
  lost?: LostProposal[];
  /** Tasks from before the last quit. None of them runs. */
  before?: KeptTask[];
  /** The line about it above the terminals was put away. */
  hushed?: boolean;
  /** Why some of that isn't here. */
  trouble?: ReadTrouble | null;
  /** The same, for the team of last time. */
  runTrouble?: ReadTrouble | null;
}
export interface ReadTrouble { why: "damaged" | "partly" | "newer" | "unread"; file: string | null }

/** One end of a task from last time. The ID is there while that same
 *  conversation is open. */
type KeptEnd = { id: string | null; name: string | null; provider: string; /** Its place in the offered links' `chats`. */ place?: number | null };
export interface KeptTask {
  id: string;
  from: KeptEnd;
  to: KeptEnd;
  text: string;
  state: "toResume" | "completed" | "blocked" | "declined" | "expired" | "uncertain";
  received: boolean;
  created: number;
  at: number;
  report: string | null;
  facts: TaskFacts | null;
  needs: "chats" | "links" | "unknown" | null;
  /** Its place in the run, while somebody can be in it: the team has it. */
  slot?: string | null;
}

/** Cards an orchestrator proposes. Untrusted text. */
export interface Proposal {
  id: string;
  from: string;
  /** Whose it was, while that chat isn't here. */
  who?: { name: string | null; provider: string } | null;
  at: number;
  /** open: waits for the person. creating: Create was pressed. */
  stage: "open" | "creating" | "decided";
  /** Hidden characters were taken out of the text. */
  cleaned: boolean;
  cards: { id: string; title: string; text: string; area: string | null; created: boolean }[];
}

/** A proposal that went away with its chat before the person decided. */
export interface LostProposal {
  id: string;
  from: string;
  name: string | null;
  provider: string;
  at: number;
  /** The ones that weren't created. */
  cards: number;
  /** The chat is still there, but Plyloft can't verify it any more. */
  unverified: boolean;
}

export type ProposedCard = { id: string; title: string; text: string; area: string | null };
/** The board the sheet was opened on. The backend creates on no other. */
export type ProposalBoard = { mode: "local" | "githubIssues"; repo: string | null };
export type ProposalOutcome = { created: string[]; failed: { id: string; reason: string } | null; /** Issues still on their way to GitHub. */ following: number; /** Issues the next Sync makes. */ waiting: number };

export type StateBeat = { op: "states"; states: Record<string, ChatState>; /** At their prompt with the person’s text in the box. */ drafts?: string[] };

/** None of these needs the version: each says whole what it changes. */
export type RunAction =
  | { op: "startRun"; consent: RunConsent }
  /** Refused when another window already does it. */
  | { op: "claimSlot"; slot: string }
  | { op: "joinRun"; slot: string; pty: string; copy?: string | null }
  /** `opening` with `pty` before the terminal is started, and again now and
   *  then: a claim nobody speaks of for two minutes is given back. */
  | { op: "slotState"; slot: string; state: SlotState; why?: SlotWhy | null; pty?: string | null; copy?: string | null }
  /** The person's press on a chat without a tile. Its terminal is ended after. */
  | { op: "bringBack"; slot: string }
  | { op: "checksOk"; task: string; ok: boolean }
  | { op: "pauseRun" | "endRun" | "endCards" }
  /** `more` is added. The sum stays within 40 wakes and 12 hours. */
  /** `trials`: ticked with this press, in place of the ones of that program. */
  | { op: "resumeRun"; more?: { wakes: number; hours: number } | null; trials?: RunTrials; /** By place: another model or account for one that can't be used. */ chosen?: Record<string, ResumePick> }
  | { op: "startCards"; consent: { proposal: string; ids: string[]; atOnce: number; afterMerge: boolean; hours: number } }
  /** `starting` is refused when it was already taken. */
  | { op: "cardStep"; id: string; step: CardStep }
  | { op: "pauseCards"; why: NonNullable<CardRun["why"]> }
  | { op: "resumeCards"; hours?: number | null };

export type ConnectAction =
  | RunAction
  | { op: "view" }
  | { op: "names"; names: Record<string, string | null> }
  | { op: "role"; id: string; role: string | null }
  | { op: "retireCodex"; id: string; pty: string }
  | { op: "rememberLinks"; pty: string; to: string | null }
  | { op: "restoreLinks"; id: string; target: string; team?: boolean }
  | { op: "dismissRestore"; id: string }
  | { op: "standby"; id: string; enabled: boolean }
  | { op: "wake"; id: string; enabled: boolean }
  | { op: "orchestrate"; id: string; topic: string; links: { id: string; tasks: boolean }[] }
  | { op: "stopOrchestrating" | "dismissProposal"; id: string }
  | { op: "restoreTeam" | "dismissTeam" | "dismissTrouble" }
  | { op: "resumeTask" | "dropTask"; id: string }
  | { op: "keepListening"; ids: string[] }
  | { op: "allowWaking"; id: string; wakes: number; hours: number }
  | { op: "stopWaking"; id: string }
  | { op: "forgetWork" }
  | { op: "hushWork" }
  | { op: "enable"; enabled: boolean }
  | { op: "trial"; id: string; version: string }
  | { op: "link"; repeat?: boolean; requirements?: Requirement[]; from: string; to: string; both: boolean; topic: string; delegate: string | null }
  | { op: "revoke" | "unlink" | "takeover" | "cancel" | "checkRelay"; id: string }
  | { op: "pause"; id: string; paused: boolean }
  | { op: "decide"; id: string; approve: boolean; reason?: string }
  | { op: "review"; id: string; by: string; approve: boolean; text: string }
  | { op: "post"; from: string; to: string[]; text: string; revision: string; ask: boolean };

export function connectControl(
  workspaceId: string,
  action: { op: "view" },
  version: number | null,
): Promise<ConnectState | null>;
/** A state beat has no answer: the room it would return can be large. */
export function connectControl(
  workspaceId: string,
  action: StateBeat,
  version: null,
): Promise<null>;
export function connectControl(
  workspaceId: string,
  action: ConnectAction,
  version: number | null,
): Promise<ConnectState>;
export function connectControl(workspaceId: string, action: ConnectAction | StateBeat, version: number | null) {
  return invoke<ConnectState | null>("connect_control", { workspaceId, action, version });
}

/** Folders read off the window's thread. Asked only while a team is shown. */
/** By `key`, for the chats of the offer the person gave no name. */
export const connectTeamTitles = (workspaceId: string) => invoke<Record<string, string>>("connect_team_titles", { workspaceId });
export const connectTeamFacts = (workspaceId: string) => invoke<TeamFacts>("connect_team_facts", { workspaceId });

/** Whether another copy fits on the disk. `free`: null when not known. */
export const connectRunDisk = (folder: string) => invoke<{ enough: boolean; free: number | null }>("connect_run_disk", { folder });

/** The person's press. */
export const connectCardsCreate = (workspaceId: string, proposal: string, cards: ProposedCard[], board: ProposalBoard) =>
  invoke<ProposalOutcome>("connect_cards_create", { workspaceId, proposal, cards, board });

export function linkPaused(state: ConnectState, edge: Edge) {
  return state.paused || edge.paused ||
    state.nodes.some((p) => p.paused && (p.id === edge.from || p.id === edge.to));
}
