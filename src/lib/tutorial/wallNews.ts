/**
 * Card 6.5: what a person coming from before 1.193.0 reads once, in place of
 * the "Updated to" toast: their projects open on the Wall now. Not a tour —
 * that is in Help. Pure, so node can test it.
 */
import type { TutorialProgress } from "../settingsShape.ts";
import { compareVersions, parseVersion } from "./whatsNew.ts";

export const WALL_VERSION = "1.193.0";
/** As `seenSections` keeps it: no field of its own, and an older Plyloft
 *  leaves it there. */
export const WALL_SEEN = "wall-news";

/** Somebody who used Plyloft before the Wall, and wasn't told yet. A new
 *  install is stamped with the version it starts on (`needsNewInstallStamp`). */
export function wallIsNews(record: TutorialProgress | null | undefined, firstRunCompletedAt: string | null | undefined): boolean {
  if (!firstRunCompletedAt) return false;
  if (Array.isArray(record?.seenSections) && record.seenSections.includes(WALL_SEEN)) return false;
  const seen = record?.seenVersion;
  return parseVersion(seen) == null || compareVersions(seen!, WALL_VERSION) < 0;
}

export function withWallNewsSeen(r: TutorialProgress | null | undefined): TutorialProgress {
  const cur = r ?? {};
  const seen = Array.isArray(cur.seenSections) ? cur.seenSections : [];
  return seen.includes(WALL_SEEN) ? cur : { ...cur, seenSections: [...seen, WALL_SEEN] };
}

export const WALL_NEWS_TITLE = "Your projects now open on the Wall";
export const WALL_NEWS: readonly { title: string; text: string }[] = [
  { title: "One tile for each chat", text: "Yours, your cards' and your teams'. An orange tile needs you. Press a tile to open its chat." },
  { title: "Start by writing", text: "Say what you want done at the bottom of the Wall. Claude or Codex works on it." },
  { title: "Everything you had is still here", text: "Board and Code are in the sidebar. Terminals, Library and History are under More." },
];
export const WALL_NEWS_DONE = "Got it";
export const WALL_NEWS_ALL = "All that’s new";
