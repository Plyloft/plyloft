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
export type ChatState = "working" | "yourTurn" | "asksPerson" | "usageLimit" | "unknown";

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

export interface ConnectState {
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
  trouble?: { why: "damaged" | "partly" | "newer" | "unread"; file: string | null } | null;
}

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

export type StateBeat = { op: "states"; states: Record<string, ChatState> };

export type ConnectAction =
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

/** The person's press. */
export const connectCardsCreate = (workspaceId: string, proposal: string, cards: ProposedCard[], board: ProposalBoard) =>
  invoke<ProposalOutcome>("connect_cards_create", { workspaceId, proposal, cards, board });

export function linkPaused(state: ConnectState, edge: Edge) {
  return state.paused || edge.paused ||
    state.nodes.some((p) => p.paused && (p.id === edge.from || p.id === edge.to));
}
