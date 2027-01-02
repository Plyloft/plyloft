import assert from "node:assert/strict";
import { isOffScreen } from "./hiddenFocus.ts";

const shown = { rects: 1, visibility: "visible" };
const visibilityHidden = { rects: 1, visibility: "hidden" };
const displayNone = { rects: 0, visibility: "visible" };

// Both ways a host is hidden count: the sticky and warmed hosts use
// `visibility`, the Terminals mode host uses `display: none`.
assert.equal(isOffScreen(shown), false);
assert.equal(isOffScreen(visibilityHidden), true);
assert.equal(isOffScreen(displayNone), true);

// What is done with it: `hiddenEditor.test.tsx`, `dialogFocus.test.tsx`.
console.log("hidden focus tests passed");
