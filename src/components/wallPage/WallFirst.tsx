import "./wallFirst.css";
import { useEffect, useRef, useState } from "react";
import { causeText } from "../../lib/errorToast";
import { failure, type Failure } from "../../lib/failure";
import { folderOpenNewLook } from "../../lib/folderOpenIpc";
import { openDialog } from "../../lib/nativeDialog";
import { windowDragRegion } from "../../lib/platform";
import { openArchived, useArchive } from "../../store/archiveStore";
import { chooseFolder, getFromGithub, openFolder, startEmpty, type NotOpened } from "../../store/openFolder";
import { TextField } from "../ux";
import { FailureText } from "../ux/FailureText";
import { WallButton, WallSheet, WallSurface } from "../wall";

/** A folder, an empty one, or one from GitHub: the three ways into a project,
 *  on the first screen and in "Add a project". `onDone`: one is open. `onLeave`: the way goes on
 *  in Setup or in another sheet. */
export function FolderWays({ onDone, onLeave }: { onDone?: () => void; onLeave?: () => void }) {
  const [busy, setBusy] = useState<"folder" | "github" | null>(null);
  const [not, setNot] = useState<NotOpened | null>(null);
  const [why, setWhy] = useState<Failure | null>(null);
  const [empty, setEmpty] = useState(false);
  const run = async (what: "folder" | "github", does: () => Promise<NotOpened | null | undefined>) => {
    if (busy) return;
    setBusy(what);
    setNot(null);
    setWhy(null);
    try {
      const no = await does();
      if (no) setNot(no);
      else if (no === null) onDone?.();
    } catch (e) {
      setWhy(failure(what === "folder" ? "The folder wasn’t opened. Try again." : "Plyloft couldn’t look at GitHub. Try again.", e));
    } finally {
      setBusy(null);
    }
  };
  const choose = () => run("folder", async () => {
    const path = await chooseFolder();
    return path === null ? undefined : openFolder(path);
  });
  const whole = not?.inside;
  return (
    <div className="wall-ways">
      <div className="wall-ways-main">
        <WallButton look="main" aria-disabled={busy !== null || undefined} onClick={() => void choose()}>
          {busy === "folder" ? "Opening…" : "Open a folder…"}
        </WallButton>
      </div>
      <div className="wall-ways-others">
        <WallButton look="quiet" aria-disabled={busy !== null || undefined} onClick={() => !busy && setEmpty(true)}>Start an empty one</WallButton>
        <WallButton look="quiet" aria-disabled={busy !== null || undefined} onClick={() => void run("github", async () => { await getFromGithub(onLeave); return undefined; })}>
          {busy === "github" ? "Looking at GitHub…" : "Get one from GitHub"}
        </WallButton>
      </div>
      <div className="wall-ways-not" role="alert">
        {not && <p>{not.words}</p>}
        {whole && <WallButton onClick={() => void run("folder", () => openFolder(whole.path))}>{`Open “${whole.name}” instead`}</WallButton>}
        {why && <FailureText failure={why} />}
      </div>
      {empty && <EmptyProject onClose={() => setEmpty(false)} onDone={() => { setEmpty(false); onDone?.(); }} />}
    </div>
  );
}

const TYPED_MS = 200;

/** A name, and where its folder goes. */
function EmptyProject({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState("");
  const [parent, setParent] = useState<string>();
  const [at, setAt] = useState<{ for: string; path?: string; no?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const typed = name.trim();
  const key = `${typed}\n${parent ?? ""}`;
  useEffect(() => {
    setWhy(null);
    if (!typed) return setAt(null);
    let live = true;
    const t = setTimeout(() => {
      folderOpenNewLook(typed, parent).then((path) => live && setAt({ for: key, path }), (e) => live && setAt({ for: key, no: causeText(e) }));
    }, TYPED_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [typed, parent, key]);
  const can = !busy && at?.for === key && !!at.path;
  const start = async () => {
    if (!can) return;
    setBusy(true);
    setWhy(null);
    try {
      const no = await startEmpty(typed, parent);
      if (!no) return onDone();
      setWhy(no.words);
    } catch (e) {
      setWhy(causeText(e));
    }
    setBusy(false);
  };
  const change = async () => {
    const picked = await openDialog({ directory: true, multiple: false, title: "Choose where to put it" }).catch(() => null);
    if (typeof picked === "string") setParent(picked);
  };
  const no = why ?? at?.no;
  return (
    <WallSheet
      title="Start an empty project"
      size="confirm"
      canDismiss={!busy}
      onClose={onClose}
      actions={
        <>
          <WallButton look="quiet" disabled={busy} onClick={onClose}>Cancel</WallButton>
          <WallButton look="main" disabled={!can} onClick={() => void start()}>Start</WallButton>
        </>
      }
    >
      <TextField wide autoFocus label="Name" placeholder="Name" value={name} onChange={setName} onEnter={() => void start()} />
      <div className="wall-first-place" role="status">
        <p>{no ?? (at?.path ? `It goes in ${at.path}` : parent ? `It goes in ${parent}` : "It goes in your Projects folder.")}</p>
        <WallButton look="quiet" disabled={busy} onClick={() => void change()}>Change…</WallButton>
      </div>
    </WallSheet>
  );
}

/** Plyloft with no project: one thing to do, and the chat comes after it. */
export function WallFirst() {
  const archived = useArchive((s) => s.projects.length);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) title.current?.focus({ preventScroll: true });
  }, []);
  return (
    <WallSurface>
      <div className="wall-first-bar" data-tauri-drag-region={windowDragRegion()} />
      <div className="wall-first">
        <h1 ref={title} tabIndex={-1}>Open a folder and write</h1>
        <p>Claude or Codex works on the files in it. You see every step.</p>
        <FolderWays />
        {archived > 0 && <WallButton look="quiet" onClick={openArchived}>{`Archived projects (${archived})`}</WallButton>}
      </div>
    </WallSurface>
  );
}
