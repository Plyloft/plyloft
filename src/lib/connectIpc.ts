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
  ready: boolean;
  pending_resume?: boolean;
  capable: boolean;
  paused: boolean;
}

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
}

export interface Item {
  topic?: string | null;
  reason?: string | null;
  evidence?: { rule: Requirement; state: "pending" | "verified" | "failed" | "different" | "unknown"; checked: number }[];
  progress?: { stage: "resumed" | "completed" | "blocked"; text: string; at: number; note: string }[];
  id: string;
  from: string;
  to: string[];
  text: string;
  revision: string;
  kind: "note" | "ask";
  status:
    "waiting" | "manual" | "approved" | "rejected" | "cancelled" | "expired" | "uncertain" | "sent" | "read";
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
  links: { requirements?: Requirement[]; id: string; counterpart: string; outgoing: boolean; both: boolean; topic: string }[];
}

export interface ConnectState {
  restores?: RestoreOffer[];
  trials?: Record<string, string>;
  /** A verified receive call is open. An idle session with tools is not listening. */
  listening?: string[];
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
}

export type ConnectAction =
  | { op: "view" }
  | { op: "names"; names: Record<string, string | null> }
  | { op: "role"; id: string; role: string | null }
  | { op: "retireCodex"; id: string; pty: string }
  | { op: "rememberLinks"; pty: string; to: string | null }
  | { op: "restoreLinks"; id: string; target: string }
  | { op: "dismissRestore"; id: string }
  | { op: "standby"; id: string; enabled: boolean }
  | { op: "wake"; id: string; enabled: boolean }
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
export function connectControl(
  workspaceId: string,
  action: ConnectAction,
  version: number | null,
): Promise<ConnectState>;
export function connectControl(workspaceId: string, action: ConnectAction, version: number | null) {
  return invoke<ConnectState | null>("connect_control", { workspaceId, action, version });
}


export function linkPaused(state: ConnectState, edge: Edge) {
  return state.paused || edge.paused ||
    state.nodes.some((p) => p.paused && (p.id === edge.from || p.id === edge.to));
}
