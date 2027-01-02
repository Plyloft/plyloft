import { useEffect, useState } from "react";
import { projectIgnorePlan } from "../../ipc";
import { folderVersionsStart } from "../../lib/folderOpenIpc";
import { causeText } from "../../lib/errorToast";
import { autoSetUp } from "../../lib/autoSetUp";
import { folderView, initialLeaveOut, saveSheet } from "../../lib/firstProject";
import { keepVersions, readVersions, useKeepVersions } from "../../store/keepVersions";
import { SaveFilesSheet } from "../setup/SaveFilesSheet";
import { WallButton, WallSheet } from "../wall";

export const NO_VERSIONS = "Plyloft can’t bring files back in this folder yet.";
export const KEEP_LINE = "Plyloft keeps versions of this folder with Git. Nothing is uploaded.";
export const KEEP_COPY = "To give it its own copy, Plyloft keeps versions of this folder with Git. Nothing is uploaded.";

/** Over the box of a folder with no saved version: what that means, and the
 *  press that changes it. */
export function WallVersionsLine({ workspaceId }: { workspaceId: string }) {
  const now = useKeepVersions((s) => s.byWorkspace[workspaceId]);
  const busy = useKeepVersions((s) => s.busy[workspaceId] === true);
  useEffect(() => {
    void readVersions(workspaceId);
    // Git may have been started in a terminal, or by a chat.
    const back = () => {
      if (useKeepVersions.getState().byWorkspace[workspaceId] !== "kept") void readVersions(workspaceId);
    };
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [workspaceId]);
  if (now !== "none" && now !== "no-git") return null;
  const keep = async () => {
    if ((await keepVersions(workspaceId, "line")) === "saved") void autoSetUp(workspaceId, { justAdded: true }).catch(() => {});
  };
  return (
    <div className="wall-box-line wall-box-line--quiet">
      <p>{NO_VERSIONS}</p>
      <WallButton look="quiet" aria-disabled={busy || undefined} onClick={() => !busy && void keep()}>Keep versions…</WallButton>
    </div>
  );
}

/** The one host, in the app: Setup's own sheet, for a project already open. */
export function KeepVersionsHost() {
  const asked = useKeepVersions((s) => s.asked);
  return asked && <KeepVersionsSheet key={asked.workspaceId} {...asked} />;
}

function KeepVersionsSheet({ workspaceId, why, insp, answer }: NonNullable<ReturnType<typeof useKeepVersions.getState>["asked"]>) {
  const [leaveOut, setLeaveOut] = useState(() => initialLeaveOut(insp));
  const [goOn, setGoOn] = useState(false);
  const [plan, setPlan] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { blocked } = folderView(insp);
  useEffect(() => {
    if (blocked) return;
    let live = true;
    setPlan(null);
    setError(null);
    projectIgnorePlan(insp.path, insp.secrets.map((f) => f.path), leaveOut).then((lines) => live && setPlan(lines), (e) => live && setError(causeText(e)));
    return () => {
      live = false;
    };
  }, [insp, leaveOut, blocked]);
  const title = `Keep versions of “${insp.name}”?`;
  const notNow = () => answer(false);
  if (blocked) {
    return <WallSheet title="Plyloft can’t keep versions of this folder yet" lede={blocked} size="confirm" onClose={notNow} actions={<WallButton look="main" onClick={notNow}>OK</WallButton>} />;
  }
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await folderVersionsStart(workspaceId, { leaveOut, acceptIncomplete: goOn });
      answer(true);
    } catch (e) {
      setError(causeText(e));
      setBusy(false);
    }
  };
  return (
    <div className="wall wall-sheet">
      <SaveFilesSheet
        insp={insp}
        words={saveSheet(insp, plan)}
        title={title}
        lede={why === "copy" ? KEEP_COPY : KEEP_LINE}
        confirm={busy ? "Saving…" : "Keep versions"}
        cancel="Not now"
        ready={plan !== null}
        busy={busy}
        error={error}
        leaveOut={leaveOut}
        onLeaveOut={setLeaveOut}
        goOn={goOn}
        onGoOn={setGoOn}
        onCancel={() => !busy && notNow()}
        onSave={() => void save()}
      />
    </div>
  );
}
