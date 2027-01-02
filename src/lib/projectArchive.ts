/**
 * Archiving a project: what the person reads before it, and after. Not Remove,
 * which forgets the project's board and chats: here everything stays, and one
 * press brings it back.
 *
 * Pure: `projectArchive.test.ts`.
 */
import { fmtDate } from "./planPage.ts";

/** What archiving the project now would stop, as the backend and the window
 *  read it when the person pressed Archive. */
export interface ArchiveStops {
  /** Why it can't be archived now: a whole sentence. */
  held: string | null;
  /** Chats and Builders at work, or whose state can't be told. */
  working: number;
  /** Those that wait for the person's answer. */
  waiting: number;
  /** Conversations about a card that answer now. */
  answering: number;
  /** Terminals running a command. */
  terminals: number;
  /** All its terminals, at rest too. */
  shells: number;
  team: boolean;
  /** Cards of a Create and start that it would still start. */
  starting: number;
  /** Pull requests Plyloft merges once their checks pass. */
  merges: number;
  /** Files with unsaved changes. */
  files: number;
  /** All the chats that are open, at work or not. */
  open: number;
}

const n = (count: number, one: string, many: string) => (count === 1 ? `1 ${one}` : `${count} ${many}`);

export const KEPT = "Its folder, conversations, cards and copies stay where they are.";

/** One line for each thing the archive would stop; none: nothing to ask. */
export function archiveLines(s: ArchiveStops): string[] {
  const out: string[] = [];
  if (s.working) out.push(n(s.working, "chat is working. It stops, and you can resume it later.", "chats are working. They stop, and you can resume them later."));
  if (s.waiting) out.push(n(s.waiting, "chat is waiting for your answer. It stops there, and you can resume it later.", "chats are waiting for your answer. They stop there, and you can resume them later."));
  if (s.answering) out.push(n(s.answering, "card’s conversation is being answered. The answer stops halfway.", "cards’ conversations are being answered. The answers stop halfway."));
  if (s.terminals) out.push(n(s.terminals, "terminal may be running a command. It closes.", "terminals may be running a command. They close."));
  if (s.team) out.push("The team pauses.");
  if (s.starting) out.push(n(s.starting, "card is waiting to start. It doesn’t start until you bring the project back and press Resume.", "cards are waiting to start. They don’t start until you bring the project back and press Resume."));
  if (s.merges) out.push(n(s.merges, "pull request is waiting for its checks. Plyloft won’t merge it while the project is archived.", "pull requests are waiting for their checks. Plyloft won’t merge them while the project is archived."));
  if (s.files) out.push(n(s.files, "file has changes that aren’t saved. Plyloft saves it first.", "files have changes that aren’t saved. Plyloft saves them first."));
  return out;
}

/** The button that does it, naming what it does. */
export function archivePress(s: ArchiveStops): string {
  if (s.working + s.waiting + s.answering + s.terminals > 0) return "Stop and archive";
  return s.files ? "Save and archive" : "Archive";
}

/** The message after it. */
export function archivedSays(open: number, shells: number): string {
  const said = [open ? `${n(open, "chat is", "chats are")} paused` : "", shells ? `${n(shells, "terminal is", "terminals are")} closed` : ""].filter(Boolean);
  return said.length ? `${said.join(", ")}. ${KEPT}` : KEPT;
}

export function archivedOn(at: number | null | undefined): string {
  return at ? `Archived on ${fmtDate(at)}` : "Archived";
}
