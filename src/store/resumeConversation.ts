import { plyloftsTitle } from "../lib/teamRunWords";
import { terminalResumeCheck, type ShellEnvInfo, type TileTitle } from "../ipc";
import {
  FOLDER_GONE,
  ORCHESTRATOR_READ_ONLY,
  OPEN_ELSEWHERE,
  goneMessage,
  type ConversationKind,
} from "../lib/terminalConversations";
import { ACCOUNT_REMOVED } from "../lib/claudeAccountNames";
import { usePaused } from "./pausedStore";
import { openCodexTile } from "./openCodexTile";
import { resumeArgs, useTiles } from "./tileStore";
import { showNewTile, showTile } from "./tileActions";

/**
 * Terminals block P4 (owner, 2026-10-21): one way to pick a conversation up
 * again — Resume… in New ▾ and History › Sessions. One a tile runs (in any
 * workspace) is shown, never opened twice; one another Claude on this
 * computer is in, or whose folder or file is gone, says so and starts
 * nothing (`terminal_resume_check`); any other opens a new tile of its kind
 * in the folder it ran in (`claude --resume <id>`, `codex resume <id> -C <folder>`),
 * through the tiles' own spawn (`pty_spawn`), named as the conversation was.
 */
export interface ResumeTarget {
  workspaceId: string;
  /** The folder it ran in: a conversation resumes there only. */
  cwd: string;
  kind: ConversationKind;
  cliSessionId: string;
  title?: string | null;
  titleSource?: TileTitle["titleSource"] | null;
  /** A tile that runs it now. */
  livePtyId?: string | null;
  /** 1.179.0 (C2): the Claude account it resumes on. 1.180.0 (E3): the one
   *  its conversation last ran on (`resumeAccount`); absent: Main, or the
   *  one the records say. */
  account?: string | null;
  /** `CliTileOpts.plain`. */
  plain?: string;
  /** `CliTileOpts.beganAt`. */
  beganAt?: number;
}

export type ResumeOutcome =
  | { kind: "shown"; tileId: string }
  | { kind: "opened"; tileId: string }
  | {
      kind: "failed";
      message: string;
      /** Challenger round 2: Claude's file says another Claude is in it — a
       *  hint only (a crash can leave one behind): the member may open it
       *  anyway. */
      canOpenAnyway?: boolean;
      /** 1.174.0: the folder it ran in is gone. */
      folderGone?: boolean;
      /** 1.186.0: nothing to try again: its folder, its conversation or its
       *  account is gone. */
      gone?: boolean;
      /** 1.191.0: a program has it open now. One that is ending lets it go. */
      busy?: boolean;
      /** 1.191.0: `start` said no. Nothing was opened. */
      stopped?: boolean;
    };

export async function resumeConversation(
  t: ResumeTarget,
  env: ShellEnvInfo | null | undefined,
  /** 1.186.0: `show: false` opens it where it is, the page as it was. */
  how: { anyway?: boolean; show?: boolean;
    /** 1.191.0: asked right before a new tile, never for one that is shown:
     *  the id of its terminal, or null to open nothing. */
    start?: () => Promise<string | null> } = {},
): Promise<ResumeOutcome> {
  const show = (ptyId: string | null | undefined): ResumeOutcome | null => {
    const live = ptyId ? useTiles.getState().getTileByPtyId(ptyId) : null;
    if (!live) return null;
    // QoL 1.168 (A1): Show it lands with the keyboard in the tile.
    if (how.show !== false) showTile(live.workspaceId, live.id);
    return { kind: "shown", tileId: live.id };
  };
  const shown = show(t.livePtyId);
  if (shown) return shown;
  if (t.kind === "claude" && !env?.claudePath) {
    return { kind: "failed", message: "Claude isn't installed on this computer, so this conversation can't be resumed here." };
  }
  if (t.kind === "codex" && !env?.codexPath) {
    return { kind: "failed", message: "Codex isn't installed on this computer, so this conversation can't be resumed here." };
  }
  const account = t.kind === "claude" ? (t.account ?? null) : null;
  const check = await terminalResumeCheck(t.kind, t.cliSessionId, t.cwd, account).catch(() => null);
  if (!check) return { kind: "failed", message: "Plyloft couldn't check this conversation. Try again in a moment." };
  if (check.kind === "inTile") {
    const there = show(check.ptyId);
    if (there) return there;
    return { kind: "failed", message: OPEN_ELSEWHERE, busy: true };
  }
  if (check.kind === "elsewhere" && !how.anyway) return { kind: "failed", message: OPEN_ELSEWHERE, canOpenAnyway: true, busy: true };
  if (check.kind === "folderGone") return { kind: "failed", message: FOLDER_GONE, folderGone: true, gone: true };
  if (check.kind === "conversationGone") return { kind: "failed", message: goneMessage(t.kind), gone: true };
  if (check.kind === "accountRemoved") return { kind: "failed", message: ACCOUNT_REMOVED, gone: true };
  if (check.kind === "orchestrator") return { kind: "failed", message: ORCHESTRATOR_READ_ONLY, gone: true };
  const pty = how.start ? await how.start() : undefined;
  if (pty === null) return { kind: "failed", message: "", stopped: true };
  // Asked for twice while the first tile's terminal is still being prepared:
  // the records name it only once it runs.
  const opening = Object.values(useTiles.getState().byWorkspace)
    .flatMap((w) => w.tiles)
    .find((x) => x.kind === t.kind && x.cliSessionId === t.cliSessionId && !x.ptyId && !x.pendingClose &&
      (x.status === "running" || x.status === "pending"));
  if (opening) {
    if (how.show !== false) showTile(opening.workspaceId, opening.id);
    return { kind: "shown", tileId: opening.id };
  }
  // Paused on the Wall, it keeps its place whatever way it is resumed.
  const beganAt = t.beganAt ?? usePaused.getState().byWorkspace[t.workspaceId]?.find((r) => r.kind === t.kind && r.cliSessionId === t.cliSessionId)?.startedAt;
  const opts = {
    args: resumeArgs(t.kind, t.cliSessionId, t.cwd),
    // Its tile takes the next plain name instead ("claude 2"), as when it was new.
    label: t.titleSource !== "user" && plyloftsTitle(t.title) ? undefined : t.title ?? undefined,
    // A name the member gave stays theirs; any other follows the CLI (P2).
    labelSource: t.titleSource === "user" ? ("user" as const) : ("auto" as const),
    cliSessionId: t.cliSessionId,
    ...(account ? { account } : {}),
    ...(pty ? { pty } : {}),
    ...(t.plain ? { plain: t.plain } : {}),
    ...(beganAt !== undefined ? { beganAt } : {}),
  };
  const tile =
    t.kind === "claude"
      ? useTiles.getState().addClaudeTile(t.workspaceId, t.cwd, opts)
      : openCodexTile(t.workspaceId, t.cwd, env, "codex", opts);
  if (!tile) return { kind: "failed", message: "Codex can't start on this computer right now. Settings › Setup and account › Diagnostics says why." };
  if (how.show !== false) showNewTile(tile);
  return { kind: "opened", tileId: tile.id };
}
