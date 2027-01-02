/**
 * What waits, or is worth knowing, and is no chat and no card (card 2.12): the
 * *For you* tile, the release tile, the one notice over the tiles, the ideas
 * under them. All of it is read from today's data, in today's words.
 *
 * Pure: `wallNoChat.test.ts`.
 */
import type { WallTileProps } from "../components/wall/WallTile.tsx";
import type { ReactNode } from "react";
import type { NoteSaid } from "./boardNotices.ts";
import type { InboxEvent, InboxFeed, ReleaseScope } from "../ipc.ts";
import { isFailureRow, isIdeasRow, needsYouOrder } from "./inboxView.ts";
import { countedFeedRow, needYou } from "./needsYou.ts";
import { newSinceWords } from "./releaseSheet.ts";

export const FOR_YOU = "For you";

/** The team's, whichever project the feed files them under. */
const OF_THE_TEAM: ReadonlySet<InboxEvent["kind"]> = new Set<InboxEvent["kind"]>(["skill_needs_ok", "team_plugin_refused", "library_access_lost"]);

/** These only tell: read once, there is nothing left to decide here. A refused
 *  plugin is the team owner's to change. */
const TELLS: ReadonlySet<InboxEvent["kind"]> = new Set<InboxEvent["kind"]>(["run_done", "run_failed", "team_plugin_refused"]);

/** What needs the person and no tile speaks of: a team's scripts, a setting
 *  to choose, a review asked for. What failed first. What is decided here stays,
 *  read or not, until the feed drops it. The Inbox's own number counts
 *  only what is unread (`countedFeedRow`). */
export function forYouRows(feed: Pick<InboxFeed, "events"> | null): InboxEvent[] {
  const rows = (feed?.events ?? []).filter((e) => e.cardId === null && countedFeedRow(TELLS.has(e.kind) ? e : { ...e, seenAt: null }));
  return needsYouOrder(rows.map((row) => ({ row, failure: isFailureRow(row) }))).map((x) => x.row);
}

/** `many`: more than one project is there, and a project's row says whose. */
export function forYouTile(rows: readonly InboxEvent[], many: boolean): WallTileProps | null {
  const first = rows[0];
  if (!first) return null;
  const say = many && !OF_THE_TEAM.has(first.kind) ? `${first.workspaceName}: ${first.title}` : first.title;
  return { name: FOR_YOU, state: "needs-you", ai: needYou(rows.length), say };
}

export interface ReleaseTile {
  tile: WallTileProps;
  /** Undefined: several areas, and the Release sheet asks which. */
  areaId: string | null | undefined;
}

const released = (name: string | null) => (name?.trim() ? `Release ${name.trim()}` : "Release");

/** Cards that are on the branch and in no version yet, in a project that makes
 *  versions. Nothing while one is on its way (the sidebar says it) or can't be
 *  made. `area`: the one chosen; null for all. */
export function releaseTile(scopes: readonly ReleaseScope[] | null, area: string | null): ReleaseTile | null {
  const its = (scopes ?? []).filter((s) => (area === null || s.area === area) && s.cardsTotal > 0 && s.sinceTag !== null && !s.inFlight && s.refusal === null);
  if (!its.length) return null;
  const quiet = { state: "quiet", stateWords: "Not released yet" } as const;
  if (its.length === 1) return { tile: { ...quiet, name: released(its[0].name), say: newSinceWords(its[0]) }, areaId: its[0].area };
  const cards = its.reduce((n, s) => n + s.cardsTotal, 0);
  return { tile: { ...quiet, name: released(null), say: `${cards} cards in ${its.length} areas` }, areaId: undefined };
}

/** This project's rounds of ideas that wait for an answer, seen or not. */
export function ideasOf(feed: Pick<InboxFeed, "events"> | null, workspaceId: string): InboxEvent[] {
  return (feed?.events ?? []).filter((e) => e.workspaceId === workspaceId && isIdeasRow(e));
}

/** What the project has to say over its tiles. Drawn whole in its sheet; over
 *  the tiles only its title, as a sentence. */
export type WallNotice = NoteSaid & { kind: "folder-gone" | "areas" | "cards" | "connect" | "folder" | "sharing"; details?: string | null; seen?: ReactNode; /** Nothing of it goes on until the person presses. */ waits?: true };

/** One the person has to put right, marked so. */
export const noticeWaits = (notice: Pick<WallNotice, "kind" | "waits"> | undefined): boolean => notice?.waits === true || notice?.kind === "folder-gone" || notice?.kind === "areas";

/** What is broken, then what the next press here needs to know, then the
 *  rest. The first is over the tiles, and the others are a count beside it.
 *  The folder and the setup are there only with something to decide. */
export function wallNotices<T extends Pick<WallNotice, "kind" | "choices">>(its: { gone: T | null; areas: T | null; cards?: T | null; connect: T | null; folder: T | null; sharing: T | null }): T[] {
  const asks = (n: T | null) => (n && n.choices.length > 0 ? n : null);
  return [its.gone, its.areas, its.cards ?? null, its.connect, asks(its.folder), asks(its.sharing)].filter((n): n is T => n !== null);
}

/** The line: a sentence, its one button, and how many more there are. A
 *  notice with nothing to press leaves the button to the others. */
export function noticeLine(notices: readonly Pick<WallNotice, "kind" | "title" | "choices">[]): { words: string; press: string | null; opens: "answer" | "sheet"; more: string | null } | null {
  const [first] = notices;
  if (!first) return null;
  const more = notices.length > 1 ? `${notices.length - 1} more` : null;
  const words = first.title.replace(/([^.!?])$/, "$1.");
  if ((first.kind === "areas" || first.kind === "connect") && !more) return { words, press: first.choices[0]?.label ?? null, opens: "answer", more };
  // Stop is one press.
  if (first.kind === "cards" && first.choices.length === 1 && !more) return { words, press: first.choices[0].label, opens: "answer", more };
  if (first.kind === "connect") return { words, press: more && `${more}…`, opens: "sheet", more: null };
  return { words, press: first.choices.length > 1 || more ? CHOOSE : DETAILS, opens: "sheet", more };
}
export const CHOOSE = "Choose…";
export const DETAILS = "Details";
