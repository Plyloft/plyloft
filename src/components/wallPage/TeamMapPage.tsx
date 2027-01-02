import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { TeamRun } from "../../lib/connectIpc";
import { mapName } from "../../lib/connectRunView";
import { chatChangeFile, chatChanges, NOT_READ_AGAIN, WHERE_WORDS, type ChatChanges } from "../../lib/chatChanges";
import type { CopyView } from "../../lib/copies";
import { useWorkspaceCopies } from "../../store/copiesStore";
import { useDoctor } from "../../store/doctorStore";
import { focusWallMap } from "../../store/tileActions";
import { MAP_PAGE, showMapPage, type MapPage } from "../../store/wallMap";
import { CopiesView } from "../CopiesView";
import { ChangesView } from "../chatChanges/ChangesView";

/** A page in the place of the Map, with the keyboard in it. Esc is
 *  `WallPage`'s, for all of them. */
export function MapPagePlace({ at, hidden, children }: { at: MapPage["at"]; hidden?: boolean; children: ReactNode }) {
  const page = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // One that opens on a message has it there already.
    if (!hidden && !page.current?.contains(document.activeElement)) page.current?.focus();
  }, [hidden]);
  const look = at === "details" ? "wall-map-page wall-team" : at === "copies" ? "wall-map-page wall-sheet wall-copies"
    : at === "messages" ? "wall-map-page wall-sheet wall-map-messages ux-connect-inspector" : "wall-map-page wall-map-changes";
  return <div ref={page} hidden={hidden} tabIndex={-1} role="region" aria-label={MAP_PAGE[at]} className={look}>{children}</div>;
}

/** The team's copies that are still there, by the name of the chat in each. */
export function useTeamCopies(ws: string, run: TeamRun | null): { names: ReadonlyMap<string, string>; changed: readonly CopyView[] } {
  const copies = useWorkspaceCopies(ws);
  return useMemo(() => {
    const names = new Map((run?.slots ?? []).flatMap((s) => (s.copyId ? [[s.copyId, mapName(run!, s)] as const] : [])));
    return { names, changed: copies.filter((c) => names.has(c.id) && c.state === "active" && (c.changed.count > 0 || c.saved > 0)) };
  }, [copies, run]);
}

/** Terminals' Copies, with the team's alone. */
export function TeamCopies({ ws, names }: { ws: string; names: ReadonlyMap<string, string> }) {
  const env = useDoctor((s) => s.env);
  return (
    <MapPagePlace at="copies">
      <CopiesView workspaceId={ws} env={env} onWall only={{ names, onChanges: (copy) => showMapPage(ws, { at: "changes", copy, from: "copies" }) }} onShowTerminals={() => {}} />
    </MapPagePlace>
  );
}

/** What changed in one copy since it was made, as a chat's own changes show.
 *  Esc and its cross go one step back: the file, the list, the copies. */
export function TeamChanges({ ws, copy, name, from }: { ws: string; copy: CopyView | undefined; name: string; from: "copies" | null }) {
  const [path, setPath] = useState<string | null>(null);
  const [got, setGot] = useState<{ its: ChatChanges | null; failed: boolean } | null>(null);
  const [folder, since] = [copy?.path, copy?.createdAt];
  useEffect(() => {
    if (!folder || since === undefined) return;
    let over = false;
    const read = () => void chatChanges(ws, "", folder, since).catch(() => null)
      .then((its) => { if (!over) setGot((was) => ({ its: its ?? was?.its ?? null, failed: !its })); });
    read();
    window.addEventListener("focus", read);
    return () => {
      over = true;
      window.removeEventListener("focus", read);
    };
  }, [ws, folder, since]);
  const its = got?.its;
  // Since the copy was made, all of it: nobody worked there before.
  const files = useMemo(() => (its ? [
    ...its.files, ...its.before.map((p) => ({ path: p, kind: "modified" as const })), ...its.undated.map((p) => ({ path: p, kind: "removed" as const })),
  ].sort((a, b) => (a.path < b.path ? -1 : 1)) : []), [its]);
  const back = () => {
    showMapPage(ws, from && { at: from });
    if (!from) focusWallMap(ws);
  };
  const gone = !copy || copy.state !== "active";
  return (
    <MapPagePlace at="changes">
      {gone ? <p className="wall-map-none">This copy isn’t there any more.</p>
        : !got ? null
        : !its ? <p className="wall-map-none" role="status">Plyloft couldn’t read what changed in this copy.</p>
        : <ChangesView title={name} intro={WHERE_WORDS.copy} note={got.failed ? NOT_READ_AGAIN : undefined} files={files} more={its.count - its.files.length} path={path} onPath={setPath}
            readFile={(p) => chatChangeFile(copy.path, its.base, p)} version={its} onClose={back} whole />}
    </MapPagePlace>
  );
}
