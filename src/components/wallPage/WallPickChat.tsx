import { conversationTitle } from "../../lib/terminalConversations";
import { useDoctor } from "../../store/doctorStore";
import { resumePicked, stopPicking, usePicking } from "../../store/wallResume";
import { useWorkspaces } from "../../store/workspaceStore";
import { ResumeConversationSheet } from "../ResumeConversationSheet";

/** Which conversation a paused Codex chat was in, when Plyloft can't tell. */
export function WallPickChat({ workspaceId }: { workspaceId: string }) {
  const env = useDoctor((s) => s.env);
  const row = usePicking((s) => (s.workspaceId === workspaceId ? s.row : null));
  const project = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId));
  if (!row || !project) return null;
  return (
    <ResumeConversationSheet
      workspaceId={workspaceId}
      workspaceName={project.name}
      cwd={project.cwd}
      env={env}
      recovery={{ title: conversationTitle(row), onPicked: (talk) => resumePicked(workspaceId, row, talk) }}
      onClose={stopPicking}
    />
  );
}
