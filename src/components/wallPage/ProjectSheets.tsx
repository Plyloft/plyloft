import { useRef, useState } from "react";
import { useWorkspaces, type Workspace } from "../../store/workspaceStore";
import { failure, type Failure } from "../../lib/failure";
import { CBtn, TextField } from "../ux";
import { FailureText } from "../ux/FailureText";
import { WallButton, WallSheet } from "../wall";

/** One press that may fail: the sheet stays, and says why. */
function useDoing(does: () => Promise<unknown>, failed: string, onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<Failure | null>(null);
  const run = async () => {
    if (busy) return;
    setBusy(true);
    setWhy(null);
    try {
      await does();
      onClose();
    } catch (e) {
      setWhy(failure(failed, e));
      setBusy(false);
    }
  };
  return { busy, run: () => void run(), alert: why && <div className="ux-sheet-alert" role="alert"><FailureText failure={why} /></div> };
}

export function RenameProjectSheet({ project, onClose }: { project: Workspace; onClose: () => void }) {
  const [name, setName] = useState(project.name);
  const to = name.trim();
  const { busy, run, alert } = useDoing(async () => { if (to !== project.name) await useWorkspaces.getState().rename(project.id, to); }, "The name wasn’t changed. Try again.", onClose);
  return (
    <WallSheet
      title="Rename the project"
      size="confirm"
      canDismiss={!busy}
      onClose={onClose}
      actions={
        <>
          <WallButton look="quiet" disabled={busy} onClick={onClose}>Cancel</WallButton>
          <WallButton look="main" disabled={busy || !to} onClick={run}>{busy ? "Renaming…" : "Rename"}</WallButton>
        </>
      }
    >
      <TextField wide autoFocus label="Name" value={name} onChange={setName} onEnter={() => { if (to) run(); }} onFocus={(e) => e.target.select()} />
      {alert}
    </WallSheet>
  );
}

export function RemoveProjectSheet({ project, onClose }: { project: Workspace; onClose: () => void }) {
  // Enter never removes: the keyboard starts on Cancel (SHEET.md).
  const cancel = useRef<HTMLButtonElement | null>(null);
  const { busy, run, alert } = useDoing(() => useWorkspaces.getState().remove(project.id), "It wasn’t removed. Try again.", onClose);
  return (
    <WallSheet
      title={`Remove ${project.name} from Plyloft?`}
      lede="Its board and chats leave Plyloft for good. The folder on disk stays as it is. To put it away and keep them, choose Archive instead."
      size="confirm"
      canDismiss={!busy}
      onClose={onClose}
      initialFocusRef={cancel}
      actions={
        <>
          <WallButton ref={cancel} look="quiet" disabled={busy} onClick={onClose}>Cancel</WallButton>
          <CBtn tone="danger" className="ux-danger-fill" disabled={busy} onClick={run}>{busy ? "Removing…" : "Remove"}</CBtn>
        </>
      }
    >
      {alert}
    </WallSheet>
  );
}
