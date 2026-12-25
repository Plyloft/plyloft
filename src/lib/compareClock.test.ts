import assert from "node:assert/strict";
import { compareClock } from "./compareClock.ts";
import { REDRAW_AFTER_RESIZE_MS } from "./tileScreen.ts";

let screen = "";
let reads = 0;
const make = () => compareClock(() => (reads++, screen));
const batch = (at: number, text: string, more = {}) => {
  screen = text;
  return { at, screen: text, scrolled: false, rebaselineUntil: 0, sizeChangedAt: 0, ...more };
};

// Not kept: nothing is read, any output may be work, nothing is known drawn.
{
  const c = make();
  c.drew(batch(1_000, "one"));
  assert.equal(reads, 0);
  assert.equal(c.keeping(), false);
  assert.equal(c.workAt(1_000), 1_000);
  assert.equal(c.workAt(0), null);
  assert.equal(c.drawnAt(), null);
}

// Kept from the tile's start (nothing printed): as before this file.
{
  const c = make();
  c.keep(true, 0);
  assert.equal(reads, 0);
  assert.equal(c.workAt(0), null);
  c.drew(batch(1_000, ""));
  assert.equal(c.workAt(1_000), 1_000);
  c.drew(batch(2_000, "one"));
  c.drew(batch(3_000, "one")); // the same screen painted again
  assert.equal(c.workAt(3_000), 2_000);
  assert.equal(c.drawnAt(), 2_000);
  // Its own resize redraw is drawn, but no work.
  c.drew(batch(4_000, "wrapped", { sizeChangedAt: 3_900 }));
  assert.equal(c.workAt(4_000), 2_000);
  assert.equal(c.drawnAt(), 4_000);
  c.drew(batch(3_900 + REDRAW_AFTER_RESIZE_MS, "more", { sizeChangedAt: 3_900 }));
  assert.equal(c.workAt(9_000), 8_900);
}

// Turned on later: one reading, the quiet starts at the last byte, and a
// repaint of what was there is not taken for the echo of keys just typed.
{
  const c = make();
  screen = "prompt";
  reads = 0;
  c.keep(true, 5_000);
  c.keep(true, 5_500); // already on: nothing starts over
  assert.equal(reads, 1);
  assert.equal(c.workAt(5_000), 5_000);
  assert.equal(c.drawnAt(), null);
  c.drew(batch(6_000, "prompt"));
  assert.equal(c.workAt(6_000), 5_000);
  assert.equal(c.drawnAt(), null);
  c.drew(batch(7_000, "prompt x"));
  assert.equal(c.workAt(7_000), 7_000);
  assert.equal(c.drawnAt(), 7_000);
  // Off and on again: what was known before says nothing of the time between.
  c.keep(false, 7_000);
  assert.equal(c.workAt(8_000), 8_000);
  assert.equal(c.drawnAt(), null);
  c.keep(true, 8_000);
  assert.equal(c.workAt(8_000), 8_000);
  assert.equal(c.drawnAt(), null);
}
console.log("compareClock: ok");
