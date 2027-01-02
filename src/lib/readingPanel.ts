// 1.180.1: a file beside the chat. A path a Terminals tile printed opens, on
// one click, in a reading panel on the right of that workspace's tiles: the
// tiles stay where they are, narrower. Its width is remembered on this Mac in
// `settings.windows.readingPanelWidth` (CSS px); a file written before it has
// no such key and the panel opens at 45% of the Terminals area. Under a
// 900 px Terminals area the panel takes the whole area, over the tiles (which
// stay mounted underneath). Pure, so node can test it.

import type { Settings } from "./settingsShape.ts";

/** The words the owner approved (mockup file-panel.html, Words). */
export const OPEN_IN_CODE = "Open in Code";
export const CLOSE_READING = "Close";
export const READ_ONLY_NOTE = "Read only. Open in Code to edit.";
export const CANT_SHOW = "Plyloft can't show this file here.";

/** Below this Terminals-area width the panel takes the whole area. */
export const READING_WHOLE_BELOW = 900;
export const READING_MIN_WIDTH = 280;
/** What the tiles keep beside the panel. */
export const READING_GRID_MIN = 320;
/** The panel's share of the area before anyone dragged it. */
export const READING_DEFAULT_SHARE = 0.45;
/** The grip between tiles and panel. */
export const READING_GRIP_WIDTH = 5;
/** The width taken for an area not measured yet (jsdom, a first frame). */
export const READING_UNMEASURED = 1350;
/** One arrow-key step on the grip. */
export const READING_KEY_STEP = 16;
/** The largest file the panel shows (UTF-8 bytes): 1 MB. Code opens up to 5. */
export const READING_MAX_BYTES = 1024 * 1024;
/** At most this many rows of a text file are drawn, around the line asked for. */
export const READING_MAX_ROWS = 4000;

/** Files that are never text, by their extension: not read at all. */
const NOT_TEXT = /\.(png|jpe?g|gif|webp|bmp|ico|icns|heic|heif|tiff?|avif|pdf|zip|gz|tgz|xz|7z|rar|dmg|exe|dll|so|dylib|wasm|mp3|mp4|mov|m4a|wav|ogg|webm|woff2?|ttf|otf|sqlite|db)$/i;

export function isNeverText(path: string): boolean {
  return NOT_TEXT.test(path);
}

/** Text the panel can show: within the cap, in UTF-8 bytes. */
export function fitsReading(content: string): boolean {
  // A string's UTF-16 length is at most its UTF-8 byte count for ASCII and
  // at least a third of it otherwise: skip the encode when it can't matter.
  if (content.length * 3 <= READING_MAX_BYTES) return true;
  if (content.length > READING_MAX_BYTES) return false;
  return new TextEncoder().encode(content).length <= READING_MAX_BYTES;
}

/** The remembered width, or null (never dragged, or nonsense in the file). */
export function readingPanelWidthOf(
  windows: Partial<Settings["windows"]> | null | undefined,
): number | null {
  const saved = Number(windows?.readingPanelWidth);
  if (windows?.readingPanelWidth == null || !Number.isFinite(saved) || saved <= 0) return null;
  return Math.round(saved);
}

/** `latest` with the panel's width set — `latest` itself when nothing
 *  changes, so the settings queue sends nothing. Only that key is touched. */
export function withReadingPanelWidth(latest: Settings, width: number): Settings {
  const clean = Math.max(READING_MIN_WIDTH, Math.round(width));
  if (readingPanelWidthOf(latest.windows) === clean) return latest;
  return { ...latest, windows: { ...latest.windows, readingPanelWidth: clean } };
}

/** The panel's width beside tiles in an area `area` px wide: at least 280,
 *  and the tiles keep at least 320 (`tiles`: a chat of the Wall, its columns). */
export function clampReadingWidth(width: number, area: number, tiles = READING_GRID_MIN): number {
  const max = Math.max(READING_MIN_WIDTH, area - tiles - READING_GRIP_WIDTH);
  if (!Number.isFinite(width)) width = area * READING_DEFAULT_SHARE;
  return Math.round(Math.min(max, Math.max(READING_MIN_WIDTH, width)));
}

export type ReadingLayout = { kind: "beside"; width: number } | { kind: "whole" };

/** How the panel sits in an area `area` px wide (0: not measured yet, which
 *  reads as a wide area), given the remembered width. */
export function readingLayout(area: number, saved: number | null): ReadingLayout {
  if (area > 0 && area < READING_WHOLE_BELOW) return { kind: "whole" };
  const measured = area > 0 ? area : READING_UNMEASURED;
  return { kind: "beside", width: clampReadingWidth(saved ?? measured * READING_DEFAULT_SHARE, measured) };
}

/** The rows drawn for a file of `total` lines asked at `line` (1-based):
 *  all of them, or READING_MAX_ROWS around that line. `first` is 1-based. */
export function rowWindow(total: number, line: number | undefined): { first: number; last: number } {
  if (total <= READING_MAX_ROWS) return { first: 1, last: total };
  const at = Math.min(Math.max(1, line ?? 1), total);
  const first = Math.max(1, Math.min(at - Math.floor(READING_MAX_ROWS / 2), total - READING_MAX_ROWS + 1));
  return { first, last: first + READING_MAX_ROWS - 1 };
}
