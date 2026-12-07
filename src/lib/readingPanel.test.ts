// 1.180.1: a file beside the chat — the reading panel's layout, width and caps.
// Run with Node 22+:  node --experimental-strip-types src/lib/readingPanel.test.ts
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS } from "./settingsShape.ts";
import {
  clampReadingWidth,
  fitsReading,
  isNeverText,
  READING_MAX_BYTES,
  READING_MAX_ROWS,
  readingLayout,
  readingPanelWidthOf,
  rowWindow,
  withReadingPanelWidth,
} from "./readingPanel.ts";

// A settings file written before 1.180.1 has no width: 45% of the area.
assert.equal(readingPanelWidthOf(DEFAULT_SETTINGS.windows), null);
assert.equal(readingPanelWidthOf({ settings: null }), null);
assert.equal(readingPanelWidthOf(undefined), null);
assert.equal(readingPanelWidthOf({ settings: null, readingPanelWidth: 512.4 }), 512);
assert.equal(readingPanelWidthOf({ settings: null, readingPanelWidth: -3 }), null);
assert.deepEqual(readingLayout(1200, null), { kind: "beside", width: 540 });
assert.deepEqual(readingLayout(1200, 600), { kind: "beside", width: 600 });

// Clamped: the panel at least 280, the tiles at least 320 (+ the grip).
assert.equal(clampReadingWidth(100, 1200), 280);
assert.equal(clampReadingWidth(1100, 1200), 1200 - 320 - 5);
assert.deepEqual(readingLayout(1000, 900), { kind: "beside", width: 675 });

// Under 900 px the panel takes the whole area; unmeasured reads as wide.
assert.deepEqual(readingLayout(899, 600), { kind: "whole" });
assert.equal(readingLayout(0, null).kind, "beside");

// Saving touches only that key, and nothing when it is the same.
{
  const next = withReadingPanelWidth(DEFAULT_SETTINGS, 444.6);
  assert.equal(next.windows.readingPanelWidth, 445);
  assert.equal(next.windows.sidebar, DEFAULT_SETTINGS.windows.sidebar);
  assert.equal(withReadingPanelWidth(next, 445), next);
  assert.equal(withReadingPanelWidth(DEFAULT_SETTINGS, 10).windows.readingPanelWidth, 280);
}

// The size cap is 1 MB of UTF-8.
assert.equal(fitsReading("a".repeat(READING_MAX_BYTES)), true);
assert.equal(fitsReading("a".repeat(READING_MAX_BYTES + 1)), false);
assert.equal(fitsReading("é".repeat(READING_MAX_BYTES / 2 + 1)), false);
assert.equal(isNeverText("assets/logo.PNG"), true);
assert.equal(isNeverText("src/app.ts"), false);
assert.equal(isNeverText("icon.svg"), false);

// A long file draws a window of rows around the line asked for.
assert.deepEqual(rowWindow(10, 4), { first: 1, last: 10 });
assert.deepEqual(rowWindow(READING_MAX_ROWS * 3, 1), { first: 1, last: READING_MAX_ROWS });
{
  const w = rowWindow(READING_MAX_ROWS * 3, READING_MAX_ROWS * 2);
  assert.ok(w.first <= READING_MAX_ROWS * 2 && w.last >= READING_MAX_ROWS * 2);
  assert.equal(w.last - w.first + 1, READING_MAX_ROWS);
}
assert.deepEqual(rowWindow(READING_MAX_ROWS * 3, READING_MAX_ROWS * 3), {
  first: READING_MAX_ROWS * 2 + 1,
  last: READING_MAX_ROWS * 3,
});

console.log("readingPanel: ok");
