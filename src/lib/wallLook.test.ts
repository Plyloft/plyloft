// The Wall's look (src/components/wall/wall.css), in every theme.
// Run with Node 22+:  node --experimental-strip-types src/lib/wallLook.test.ts
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { wallSentence, wallStateLine } from "../components/wall/wallState.ts";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const plain = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "");
const css = plain(readFileSync(join(SRC, "components/wall/wall.css"), "utf8"));

const ux = plain(readFileSync(join(SRC, "components/ux/ux.css"), "utf8"));
const rule = (text: string, selector: string) => text.match(new RegExp(`(?:^|\\n)${selector.replace(/[.>()]/g, "\\$&")} \\{([^}]*)\\}`))?.[1] ?? "";

// A sheet's first field may have the keyboard: its ring (2px, 2px away) has
// room inside what scrolls, which cuts the rest, and nothing moves for it.
{
  const body = rule(ux, ".wall-sheet .ux-sheet-body");
  const app = plain(readFileSync(join(SRC, "App.css"), "utf8"));
  const px = (name: string): number => {
    const [, value = ""] = app.match(new RegExp(`${name}:\\s*([^;]+);`)) ?? [];
    const other = value.match(/^var\((--[\w-]+)\)$/);
    return other ? px(other[1]) : parseFloat(value);
  };
  assert.match(body, /padding-top: var\(--page-space-xs\);/, "the ring of a sheet's first field isn't cut");
  assert.ok(px("--page-space-xs") >= 4, "its room is as wide as the ring");
  assert.match(body, /margin-top: calc\(-1 \* var\(--page-space-xs\)\);/, "and the field stays where it was");
}

// In the Inbox the mark keeps its place beside the title's first word: out of
// the line, in a room only the first line leaves, so a long title never goes
// under it.
{
  const label = rule(ux, ".ux-inbox--wall .ux-inbox-label:has(> .wall-mark)");
  assert.equal(rule(ux, ".ux-inbox--wall .ux-inbox-label"), "", "a row with no mark leaves no room for one");
  assert.match(label, /display: block;/, "a title too long for one line doesn't leave its mark");
  assert.match(label, /text-indent: calc\(var\(--wall-mark\) \+ var\(--wall-gap\)\);/);
  assert.match(rule(ux, ".ux-inbox--wall .ux-inbox-label > .wall-mark"), /position: absolute;/);
}

// ── The tokens, read from the stylesheet that ships ───────────────────────
function block(selector: string): Record<string, string> {
  const at = css.indexOf(`${selector} {`);
  assert.ok(at >= 0, `wall.css has ${selector}`);
  const body = css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
  return Object.fromEntries([...body.matchAll(/(--wall-[\w-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
}
// Void has no set of its own: the dark one names both.
const DARK = ':root:is([data-theme="dark"], [data-theme="void"]) .wall';
const themes = { light: block(".wall"), "dark and void": block(DARK) };
const names = Object.keys(themes.light);
assert.equal(names.length, 11, "eleven colours");
assert.deepEqual(Object.keys(themes["dark and void"]), names, "dark sets every colour light sets");

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
assert.equal(contrast("#000000", "#ffffff"), 21);

for (const [theme, t] of Object.entries(themes)) {
  // Text, and the marks: contrast is luminance alone, so a mark that passes
  // here is as visible in greyscale.
  for (const ink of ["ink", "soft", "turn", "fine"]) {
    for (const ground of ["page", "tile", "hover"]) {
      const got = contrast(t[`--wall-${ink}`], t[`--wall-${ground}`]);
      assert.ok(got >= 4.5, `${theme}: ${ink} on ${ground} is ${got.toFixed(2)}:1`);
    }
  }
  // On the row the person is on there are words, a grey number and a mark.
  for (const [ink, least] of [["ink", 4.5], ["soft", 4.5], ["turn", 3]] as const) {
    const got = contrast(t[`--wall-${ink}`], t["--wall-chosen"]);
    assert.ok(got >= least, `${theme}: ${ink} on chosen is ${got.toFixed(2)}:1`);
  }
  // It stands out more than the one under the mouse.
  assert.ok(contrast(t["--wall-chosen"], t["--wall-page"]) > 1.05 + (contrast(t["--wall-hover"], t["--wall-page"]) - 1), `${theme}: chosen is stronger than hover`);
  const main = contrast(t["--wall-on-main"], t["--wall-main"]);
  assert.ok(main >= 4.5, `${theme}: the filled button's text is ${main.toFixed(2)}:1`);

  // Pure greys everywhere but the two colours that mean something.
  for (const name of names) {
    const [r, g, b] = rgb(t[name]);
    if (name === "--wall-turn") assert.ok(r > g && g > b, `${theme}: ${name} is orange`);
    else if (name === "--wall-fine") assert.ok(g > r && g > b, `${theme}: ${name} is green`);
    else assert.ok(r === g && g === b, `${theme}: ${name} is a pure grey`);
  }
}

// ── The rules around them ─────────────────────────────────────────────────
// (Every selector inside the Wall, no colour outside the tokens: ux-check's
// checkWallCss.)
for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  const selector = sel.trim();
  if (/var\(--wall-turn\)/.test(body)) assert.match(selector, /--needs-you$/, "orange only when it is the person's turn");
  if (/var\(--wall-fine\)/.test(body)) assert.match(selector, /--ready$/, "green only when it is fine");
  assert.doesNotMatch(body, /font-family|font:/, `${selector}: the font is the app's, the system's own`);
  // WebKit, the Mac app's engine, ignores line-clamp on a <button>.
  if (/line-clamp/.test(body)) assert.doesNotMatch(selector, /-open|-act\b|button/, `${selector}: clamp what is inside the button`);
  // What stands in the Wall and isn't one of its pieces (the card page, a
  // sheet's words) keeps its own rules.
  assert.doesNotMatch(selector, /^\.wall(\s|\s*>)/, `${selector}: style the piece, not what stands on the ground`);
}
// The accent the person picked for today's screens changes nothing here.
assert.doesNotMatch(css, /data-accent|var\(--(claude-accent|accent-|shell-accent)/);

// No other stylesheet defines a Wall token, so none exists outside `.wall`.
for (const name of readdirSync(SRC, { recursive: true, encoding: "utf8" })) {
  if (!name.endsWith(".css") || join(SRC, name) === join(SRC, "components/wall/wall.css")) continue;
  assert.doesNotMatch(plain(readFileSync(join(SRC, name), "utf8")), /--wall-[\w-]+\s*:/, `${name} leaves --wall-* to the Wall`);
}

// ── The state line, and the sentence ──────────────────────────────────────
const MIN = 60_000;
/** With its unbreakable spaces read as spaces. */
const line = (input: Parameters<typeof wallStateLine>[0]) => wallStateLine(input).replace(/\u00a0/g, " ");
assert.equal(wallStateLine({ state: "working", time: { forMs: 4.9 * MIN } }), "Working · 4\u00a0min");
assert.equal(line({ state: "working", time: { forMs: 65 * MIN } }), "Working · 1 h 5 min");
assert.equal(line({ state: "needs-you", time: { forMs: 50 * 60 * MIN } }), "Needs you · 2 days");
for (const forMs of [0, 59_999, -5, NaN]) assert.equal(line({ state: "working", time: { forMs } }), "Working");
assert.equal(line({ state: "needs-you" }), "Needs you");
// "ago" is the caller's, whatever the state.
assert.equal(line({ state: "ready", time: { agoMs: 12 * MIN } }), "Ready · 12 min ago");
assert.equal(line({ state: "quiet", stateWords: "Paused", time: { agoMs: 65 * MIN } }), "Paused · 1 h ago");
assert.equal(line({ state: "quiet", stateWords: "Paused", time: { forMs: 65 * MIN } }), "Paused · 1 h 5 min");

assert.equal(wallSentence({ state: "working" }), null);
assert.equal(wallSentence({ state: "needs-you", say: "Which one?" }), "Which one?");
// A quiet one always says what it is, and never where it could be cut.
const unchecked = { state: "quiet", stateWords: "Not checked yet" } as const;
assert.equal(wallSentence({ ...unchecked, say: "Done, all tests pass" }), "Done, all tests pass. Not checked yet.");
assert.ok(wallSentence({ ...unchecked, say: "All tests pass. ".repeat(12) })!.startsWith("Not checked yet. All tests pass."));
assert.equal(wallSentence(unchecked), null);

// One class, one piece: the pages' stylesheets are all in one window, so the
// same bare class in two of them dresses both.
const home = new Map<string, string>();
for (const file of ["wall/wall.css", ...readdirSync(join(SRC, "components/wallPage")).filter((n) => n.endsWith(".css")).map((n) => `wallPage/${n}`)]) {
  const its = new Set([...plain(readFileSync(join(SRC, "components", file), "utf8")).matchAll(/^(\.wall-[\w-]+) \{/gm)].map((m) => m[1]));
  for (const c of its) {
    assert.ok(!home.has(c), `${c} is in ${home.get(c)} and in ${file}`);
    home.set(c, file);
  }
}

console.log("wallLook: colours, rules, state line and sentence hold in light, dark and void");
