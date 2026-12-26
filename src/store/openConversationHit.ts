import type { ShellEnvInfo } from "../ipc";
import type { FoundChat } from "../lib/foundChat";
import { machineWords } from "../lib/platform";
import { RESUME_IN_PROJECT, copyGoneMessage } from "../lib/terminalConversations";
import { resumeConversation } from "./resumeConversation";
import { pushToast } from "./toastStore";
import { useWorkspaces } from "./workspaceStore";

/** What opening a chat needs, and nothing of what was said in it: a notice's
 *  button holds it for as long as the notice is there. */
export type ChatToOpen = Pick<
  FoundChat,
  "workspaceId" | "cwd" | "inCopy" | "kind" | "cliSessionId" | "title" | "titleSource" | "livePtyId" | "account"
>;

export function chatToOpen(hit: FoundChat): ChatToOpen {
  const { workspaceId, cwd, inCopy, kind, cliSessionId, title, titleSource, livePtyId, account } = hit;
  return { workspaceId, cwd, inCopy, kind, cliSessionId, title, titleSource, livePtyId, account };
}

/**
 * 1.188.0: a past chat a search found, opened as History opens one
 * (`resumeConversation`): the tile that runs it, else a new session that
 * resumes it where it ran, after the same checks. One that can't be opened
 * says why, with the same ways on Resume… offers.
 */
export async function openConversationHit(
  hit: ChatToOpen,
  env: ShellEnvInfo | null | undefined,
  how: { anyway?: boolean; inProject?: string } = {},
): Promise<void> {
  const out = await resumeConversation(
    {
      workspaceId: hit.workspaceId,
      cwd: how.inProject ?? hit.cwd,
      kind: hit.kind,
      cliSessionId: hit.cliSessionId,
      title: hit.title,
      titleSource: hit.titleSource,
      livePtyId: hit.livePtyId,
      account: hit.account,
    },
    env,
    { anyway: how.anyway },
  );
  if (out.kind !== "failed") return;
  const copyGone = out.folderGone && hit.inCopy && !how.inProject;
  const project = useWorkspaces.getState().workspaces.find((w) => w.id === hit.workspaceId)?.cwd;
  const action = out.canOpenAnyway
    ? { label: "Open it anyway", onClick: () => void openConversationHit(hit, env, { ...how, anyway: true }) }
    : copyGone && hit.kind === "codex" && project
      ? { label: RESUME_IN_PROJECT, onClick: () => void openConversationHit(hit, env, { inProject: project }) }
      : undefined;
  pushToast({
    kind: "warn",
    title: "This chat wasn't opened",
    body: machineWords(copyGone ? copyGoneMessage(hit.kind) : out.message),
    ...(action ? { action } : {}),
  });
}
