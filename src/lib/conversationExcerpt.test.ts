// 1.188.0: the excerpt of a past chat, masked first and cut after.
//   node --experimental-strip-types src/lib/conversationExcerpt.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EXCERPT_MAX, conversationExcerpt, fold } from "./conversationExcerpt.ts";

const cases = JSON.parse(readFileSync("src/test/fixtures/conversationFold.json", "utf8")) as [string, string][];
for (const [text, want] of cases) assert.equal(fold(text), want, text);

const whole = { before: false, after: false };
const cut = (text: string, query: string, more = whole) => conversationExcerpt(text, query, more);

assert.equal(cut("Move the\n login   page", "login"), "Move the login page");
assert.equal(cut("the end", "end", { before: true, after: true }), "•••");

// Around the words, whatever their case or accents.
const long = `${"uno due tre ".repeat(60)}la Città vecchia ${"quattro cinque ".repeat(60)}`;
const got = cut(long, "citta VECCHIA");
assert.ok(got.includes("la Città vecchia"), got);
assert.ok(got.startsWith("…") && got.endsWith("…"));
assert.ok([...got].length <= EXCERPT_MAX + 2);
assert.ok(/^…(uno|due|tre) /.test(got), got);

// The words apart: around the longest one.
assert.ok(cut(long, "vecchia uno").includes("vecchia"));

// A secret is hidden before the cut, also when it is what was looked for,
// and when the cut would have left its end without its name.
const key = `sk-ant-${"a1B2c3D4".repeat(12)}`;
for (const [text, query, secret] of [
  [`the key is ${key} ok`, "key", key.slice(-30)],
  [`${"word ".repeat(40)}password=hunter2 and more ${"word ".repeat(40)}`, "hunter2", "hunter2"],
  [`password: "correct horse battery ${"x ".repeat(120)}staple" then login`, "login", "staple"],
  [`curl -H "Authorization:\x20Bearer\x20abc.def-123" https://x.test/a`, "curl", "abc.def"],
] as const) {
  const shown = cut(text, query);
  assert.ok(!shown.includes(secret), shown);
}
// Emoji are never cut in two.
assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(cut(`${"🙂".repeat(300)} login`, "login")));

// Next to a cut made before the mask nothing is shown, however short the
// hidden text makes the rest.
const half = `ter2-ter2 ${"a1B2c3D4".repeat(1200)} deploy now ${"b1C2d3E4".repeat(1200)} user:pa`;
const near = cut(half, "deploy", { before: true, after: true });
assert.ok(near.includes("deploy now") && !near.includes("ter2") && !near.includes("user"), near);
assert.equal(cut("x".repeat(9000), "xx", { before: true, after: true }), "•••");
// What was looked for is hidden: the words around it, not the middle.
const hid = cut(`${"far ".repeat(300)}API_TOKEN=hunter2 next ${"far ".repeat(900)}`, "hunter2");
assert.ok(hid.includes("API_TOKEN=••• next") && !hid.includes("hunter2"), hid);

// The word is in sight wherever it is in the message: a row shows about 80
// characters in the smallest window, fewer of wide letters.
for (let n = 0; n <= 60; n++) {
  for (const after of [0, 3, 200]) {
    const got = cut(`${"parola ".repeat(n)}siderale${" ancora".repeat(after)}`, "siderale");
    const at = got.indexOf("siderale");
    assert.ok(at >= 0 && at + "siderale".length <= 45, `${n}/${after}: ${got}`);
    // From the start of a word, and some of what comes before it.
    assert.ok(n === 0 ? at === 0 : /^…?parola /.test(got), got);
    assert.ok(n < 5 || at >= 15, got);
  }
}
const far = cut(`La password: Finta88Segreta! ${"si legge il quaderno ".repeat(40)}siderale.`, "siderale");
assert.ok(far.length < 45 && far.endsWith("siderale."), far);
