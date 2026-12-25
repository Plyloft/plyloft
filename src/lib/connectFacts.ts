import { useEffect, useState } from "react";
import { usePageVisible } from "../hooks/usePageVisible";
import { connectTeamFacts, type ChatFacts, type SharedFolder, type TaskFacts, type TeamFacts } from "./connectIpc";

// What Plyloft reads of a folder, in words. Always about the folder, never
// about who changed it: a chat, another one or the person can have.

const EVERY = 10_000;
const NONE: TeamFacts = { chats: {}, tasks: {} };

/** Read while the team is on screen, and only then. */
export function useTeamFacts(ws: string | undefined, shown: boolean): TeamFacts {
  const [facts, setFacts] = useState(NONE);
  const page = usePageVisible();
  const active = shown && page && !!ws;
  useEffect(() => {
    if (!active) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      // A failed reading leaves nothing old on screen as if it were now.
      const next = await connectTeamFacts(ws).catch(() => NONE);
      if (!live) return;
      setFacts(next ?? NONE);
      timer = setTimeout(read, EVERY);
    };
    void read();
    return () => { live = false; clearTimeout(timer); };
  }, [ws, active]);
  return facts;
}

const files = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;
const lastPart = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

function place(folder: string, branch: string | null, commit: string | null) {
  return [lastPart(folder), commit && !branch ? "no branch" : branch, commit?.slice(0, 7)].filter(Boolean).join(" · ");
}

/** Null when nobody else was seen there. */
export function sharedWords(f: SharedFolder, name: (id: string) => string): string | null {
  const who = f.sameAs.map(name);
  if (f.others) who.push(f.others === 1 ? "another session" : `${f.others} other sessions`);
  if (who.length) return `Same folder as ${who.join(", ")}. Plyloft can’t say who changed what.`;
  return f.sharingKnown ? null : "Plyloft can’t tell if another chat uses this folder.";
}

export function chatFactWords(f: ChatFacts | undefined): string {
  if (!f || f.git === null) return "Not known";
  if (!f.git) return `${lastPart(f.folder)} · No git here, so changes aren’t known`;
  return `${place(f.folder, f.branch, f.commit)} · ${f.changed ? `${files(f.changed)} not committed` : "all committed"}`;
}

/** `ended`: the chat reported completed or blocked, and this was read then. */
export function taskFactWords(f: TaskFacts | undefined, ended: boolean): string {
  if (!f || f.change === "unknown") return "Changes since it got the task: not known";
  if (f.change === "none") return ended ? "No change seen in its folder since it got the task" : "No change in its folder yet";
  if (f.files === null) return "Its folder changed since it got the task, and Plyloft can’t count the files";
  if (!f.files) return "A new commit with no files since it got the task";
  return `${files(f.files)} changed in its folder since it got the task`;
}

export const taskPlaceWords = (f: TaskFacts | undefined) => (f?.commit || f?.branch ? place(f.folder, f.branch, f.commit) : null);
