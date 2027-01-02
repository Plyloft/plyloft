import { useEffect, useRef, useState } from "react";
import { archivedOn, archiveLines, archivePress, KEPT } from "../lib/projectArchive";
import type { Failure } from "../lib/failure";
import { archiveAsked, bringBack, closeArchiveAsk, closeArchived, readArchived, useArchive } from "../store/archiveStore";
import { useWorkspaces } from "../store/workspaceStore";
import { FailureText } from "./ux";
import { WallButton, WallRow, WallRows, WallSheet } from "./wall";

/** Archive's question and the list of the archived projects, over whatever is
 *  on the screen. Mounted once, in the App. */
export function ArchiveSheets() {
  const workspaces = useWorkspaces((s) => s.workspaces);
  // One can come back another way: its folder added again, `ply <folder>`.
  useEffect(() => void readArchived(), [workspaces]);
  const asks = useArchive((s) => s.ask !== null);
  const listOpen = useArchive((s) => s.listOpen);
  return (
    <>
      {asks && <ArchiveAsk />}
      {listOpen && !asks && <ArchivedList />}
    </>
  );
}

function ArchiveAsk() {
  const { of, stops } = useArchive((s) => s.ask)!;
  const busy = useArchive((s) => s.busy === of.id);
  const [failed, setFailed] = useState<Failure | null>(null);
  const cancel = useRef<HTMLButtonElement | null>(null);
  if (stops.held) {
    return (
      <WallSheet title={`${of.name} can’t be archived yet`} lede={`${stops.held} Archive the project when that’s done.`} size="confirm" onClose={closeArchiveAsk} actions={<WallButton onClick={closeArchiveAsk}>Close</WallButton>} />
    );
  }
  const lines = archiveLines(stops);
  const press = () => {
    setFailed(null);
    void archiveAsked().then(setFailed);
  };
  return (
    <WallSheet
      title={`Archive ${of.name}?`}
      lede={`It leaves your projects and its alerts until you bring it back. ${KEPT}`}
      size="confirm"
      canDismiss={!busy}
      onClose={closeArchiveAsk}
      initialFocusRef={cancel}
      actions={
        <>
          <WallButton look="quiet" ref={cancel} disabled={busy} onClick={closeArchiveAsk}>
            Cancel
          </WallButton>
          <WallButton look="main" disabled={busy} onClick={press}>
            {busy ? "Archiving…" : archivePress(stops)}
          </WallButton>
        </>
      }
    >
      {lines.length > 0 && (
        <WallRows label="What archiving it stops">
          {lines.map((line) => (
            <WallRow key={line} label={line} />
          ))}
        </WallRows>
      )}
      {failed && (
        <div className="ux-sheet-alert" role="alert">
          <FailureText failure={failed} />
        </div>
      )}
    </WallSheet>
  );
}

function ArchivedList() {
  const projects = useArchive((s) => s.projects);
  const busy = useArchive((s) => s.busy !== null);
  return (
    <WallSheet title="Archived projects" lede="Press one to bring it back as you left it." size="confirm" canDismiss={!busy} onClose={closeArchived} actions={<WallButton onClick={closeArchived}>Close</WallButton>}>
      <WallRows label="Archived projects">
        {projects.map((p) => (
          <WallRow key={p.id} label={p.name} title={p.cwd} detail={archivedOn(p.archivedAt)} value="Bring back" onPress={() => void bringBack(p)} />
        ))}
      </WallRows>
    </WallSheet>
  );
}
